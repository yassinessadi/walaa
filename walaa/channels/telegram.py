"""Control Walaa from your phone with your own Telegram bot.

Setup (in the dashboard, Settings → Telegram): make a bot with @BotFather, paste
its token, then open the link Walaa shows on your phone. That sends a one-time
6-digit code (valid 15 minutes, 5 tries) and pairs your Telegram account. From
then on the bot obeys only that account, in a private chat; everyone else is ignored.

What it can do: understand a plain message ("open youtube lofi", "run my price watch",
"every morning tell me the PS5 prices") and propose one action with a "Do it" button;
show status, list and run skills and blocs, stop what is running, schedule them, show
history, search the web, open a site on the computer, write a new bloc from a description,
plan a new task to show Walaa, and ask you "Go ahead?" with buttons when a step needs
your OK. Every approval, and every proposal, is still one explicit tap by you.

What Telegram's servers see: the messages exchanged with the bot. That includes
step descriptions and the values a step will use (never secret fields: Walaa
doesn't store them). The token is kept in the vault, never in a message or log."""

import json
import logging
import re
import secrets
import shlex
import threading
from datetime import UTC, datetime, timedelta

import httpx

from walaa import DATA
from walaa.channels import tgflags
from walaa.core import approvals, i18n, settings, vault
from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.core.store import read_json, write_json

logging.getLogger("httpx").setLevel(logging.WARNING)  # its request log would show the token

STATE_FILE = DATA / "telegram.json"
TOKEN_RE = re.compile(r"^\d{5,12}:[A-Za-z0-9_-]{30,50}$")
TIME_RE = re.compile(r"^([01]?\d|2[0-3])[:h.]([0-5]\d)$")
PAIR_MINUTES = 15
MAX_WRONG_CODES = 5
VAULT_KEY = "telegram_token"
DAYS = {
    "weekdays": "1-5",
    "daily": "*",
    "everyday": "*",
    "every-day": "*",
    "sunday": "0",
    "monday": "1",
    "tuesday": "2",
    "wednesday": "3",
    "thursday": "4",
    "friday": "5",
    "saturday": "6",
    "sun": "0",
    "mon": "1",
    "tue": "2",
    "wed": "3",
    "thu": "4",
    "fri": "5",
    "sat": "6",
}

HELP = """Here's what I can do:

🔎 Find
/find PS5 under 4000 – offers, cheapest first
/search Morocco news – a quick web search
/youtube lofi – the top videos

🧰 Use a tool now
/tool use -yt "lofi music" – YouTube
/tool use calc "10 + 4" – Calculator on your computer
/tool use notepad "buy milk" – write it in Notepad
/tools – every tool that's ready

⚡ Your tasks
/skills – your skills, with Run buttons
/make check PS5 prices every morning – I write it, you save it
/schedule price-watch daily 09:00 – run it on a schedule
/status – what's running and what needs you
/stop – stop what's running

Or just write what you want, in any language. Anything that sends, posts, pays or deletes waits for your tap.
More: add --help to a command, like /find --help"""

COMMANDS = [
    ("status", "What's running and what needs you"),
    ("skills", "Your skills"),
    ("run", "Run a skill now"),
    ("schedule", "Run a skill on a schedule"),
    ("schedules", "Your schedules"),
    ("history", "The last runs"),
    ("find", "Search the web for something"),
    ("search", "Quick web search, no AI"),
    ("teach", "Plan a new task"),
    ("blocs", "Your lang-bloc scripts"),
    ("bloc", "Run a lang-bloc script"),
    ("make", "Write a new bloc from a description"),
    ("open", "Open a site on the computer"),
    ("openwith", "Which app opens each kind of file"),
    ("stop", "Stop what is running"),
    ("approvals", "Steps waiting for you"),
    ("searches", "Your last searches"),
    ("youtube", "Top videos on YouTube"),
    ("top", "Best anime, K-dramas or movies of a year"),
    ("tools", "Tools Walaa can use"),
    ("tool", "Use one tool now"),
    ("help", "What I can do"),
]


class TelegramError(Exception):
    pass


def say(text: str) -> str:
    """A message in the language of Settings, line by line (walaa/i18n/<language>.json)."""
    if not text or i18n.language() == "en":
        return text
    return "\n".join(i18n.translate(line) for line in text.split("\n"))


def said(buttons):
    """Button rows with their words in the language of Settings."""
    return [[{**b, "text": say(b.get("text", ""))} for b in row] for row in buttons]


def call(token: str, method: str, **params):
    """One Bot API call. Errors never include the URL, which contains the token."""
    upload = params.pop("_files", None)  # a picture of your folders: sent as the file itself
    try:
        if upload:
            form = {k: (v if isinstance(v, str) else json.dumps(v)) for k, v in params.items()}
            r = httpx.post(
                f"{address('telegram.api')}/bot{token}/{method}",
                data=form,
                files=upload,
                timeout=httpx.Timeout(60.0, connect=10.0),
            )
        else:
            r = httpx.post(
                f"{address('telegram.api')}/bot{token}/{method}", json=params, timeout=httpx.Timeout(40.0, connect=10.0)
            )
    except httpx.HTTPError:
        raise TelegramError("couldn't reach Telegram (no internet?)") from None
    try:
        data = r.json()
    except ValueError:
        raise TelegramError(f"Telegram answered {r.status_code}") from None
    if not data.get("ok"):
        raise TelegramError(str(data.get("description") or f"Telegram answered {r.status_code}"))
    return data["result"]


def now():
    return datetime.now(UTC)


# ------------------------------------------------------------------ setup


def new_pair_code() -> dict:
    code = f"{secrets.randbelow(10**6):06d}"
    return settings.update(
        "telegram",
        pairCode=code,
        wrongCodes=0,
        pairExpires=(now() + timedelta(minutes=PAIR_MINUTES)).isoformat(timespec="seconds"),
    )["telegram"]


def connect(token: str, api=None) -> dict:
    """Check the token with Telegram, keep it in the vault, and make a pairing code."""
    api = api or call
    token = (token or "").strip()
    if not TOKEN_RE.match(token):
        raise TelegramError("That doesn't look like a bot token. It looks like 123456789:AAH…, from @BotFather.")
    me = api(token, "getMe")
    set_commands(token, api)
    hook = webhook_host(api(token, "getWebhookInfo"))
    vault.put(VAULT_KEY, token)
    settings.update("telegram", botName=me.get("username"), chatId=None, chatName=None, webhook=hook)
    write_json(STATE_FILE, {"sent": {}})
    return new_pair_code()


def set_commands(token=None, api=None) -> bool:
    """The bot's command menu, in the language of Settings (again when the language changes)."""
    api = api or call
    token = token or vault.get(VAULT_KEY)
    if not token:
        return False
    try:
        api(token, "setMyCommands", commands=[{"command": c, "description": say(d)} for c, d in COMMANDS])
        return True
    except TelegramError:
        return False  # only the command menu; not needed


def webhook_host(info) -> str | None:
    """If the bot already sends its messages to another service (a webhook), that
    service's host name. Only the host is kept: the full address can hold a secret."""
    from urllib.parse import urlsplit

    url = (info or {}).get("url") if isinstance(info, dict) else None
    if not url:
        return None
    return urlsplit(url).hostname or "another service"


def take_over(api=None):
    """Stop the bot's webhook so Walaa receives its messages. The other service
    stops getting them: only done when you press the button in Settings."""
    api = api or call
    token = vault.get(VAULT_KEY)
    if not token:
        raise TelegramError("Connect a bot first.")
    api(token, "deleteWebhook", drop_pending_updates=False)
    settings.update("telegram", webhook=None)
    BOT["problem"] = None


def disconnect():
    vault.delete(VAULT_KEY)
    settings.update(
        "telegram", botName=None, chatId=None, chatName=None, pairCode=None, pairExpires=None, wrongCodes=0, webhook=None
    )


def status() -> dict:
    tg = settings.load()["telegram"]
    found = vault.info(VAULT_KEY)
    connected = bool(found)
    code = tg.get("pairCode") if tg.get("pairExpires") and now() < datetime.fromisoformat(tg["pairExpires"]) else None
    link = f"https://t.me/{tg['botName']}?start={code}" if connected and code and tg.get("botName") else None
    return {
        "connected": connected,
        "botName": tg.get("botName") if connected else None,
        "paired": connected and tg.get("chatId") is not None,
        "chatName": tg.get("chatName"),
        "pairCode": code if connected else None,
        "pairLink": link,
        "pairExpires": tg.get("pairExpires") if code else None,
        "running": BOT["bot"] is not None,
        "webhook": tg.get("webhook") if connected else None,
        "problem": BOT["problem"] if connected else None,
        "fromEnv": bool(found) and found.get("from") != "vault",  # Disconnect can't remove it: it is in .env
    }


# ------------------------------------------------------------------ text


TOP_RE = re.compile(
    r"^\s*(?:what (?:are|is) )?(?:the )?(?:top|best)\s+(?:\d+\s+)?(anime|k-?dramas?|korean dramas?|c-?dramas?|j-?dramas?|movies?|films?|series|tv shows?)"
    r"\s+(?:of\s+|in\s+|from\s+)?(\d{4})\s*\??$",
    re.IGNORECASE,
)


def top_request(text: str) -> str | None:
    """“top kdrama in 2026”, “best anime of 2025” → “kdrama 2026”; anything else → None."""
    m = TOP_RE.match(text or "")
    if not m:
        return None
    kind = m.group(1).lower().replace("-", "")
    kind = {
        "kdramas": "kdrama",
        "korean drama": "kdrama",
        "korean dramas": "kdrama",
        "cdramas": "cdrama",
        "jdramas": "jdrama",
        "movies": "movie",
        "films": "movie",
        "film": "movie",
        "tv show": "series",
        "tv shows": "series",
    }.get(kind, kind)
    return f"{kind} {m.group(2)}"


def wants_youtube(text: str) -> bool:
    return bool(re.search(r"youtube|يوتيوب|يوتوب|\byt\b", text or "", re.IGNORECASE))


def youtube_words(text: str) -> str:
    """“find me the top 10 anime of 2026 on youtube” → “top 10 anime of 2026”."""
    t = re.sub(
        r"\b(on|in|from|sur|في|على|من)\s+(youtube|يوتيوب|يوتوب)\b|youtube|يوتيوب|يوتوب", " ", text or "", flags=re.IGNORECASE
    )
    t = re.sub(
        r"^\s*(please\s+)?(find|search|look for|show|get|give)(\s+me)?(\s+the)?\s+|^\s*(ابحث|دور)(\s+لي)?(\s+عن)?\s+",
        "",
        t,
        flags=re.IGNORECASE,
    )
    return " ".join(t.split()).strip(" ,.") or " ".join((text or "").split())


def ago(iso):
    if not iso:
        return ""
    try:
        s = (now() - datetime.fromisoformat(iso)).total_seconds()
    except ValueError:
        return ""
    if s < 60:
        return "just now"
    if s < 3600:
        return f"{int(s // 60)} min ago"
    if s < 86400:
        return f"{int(s // 3600)} h ago"
    return f"{int(s // 86400)} days ago"


def local_time(iso):
    try:
        return datetime.fromisoformat(iso).astimezone().strftime("%a %H:%M")
    except (TypeError, ValueError):
        return "?"


RESULT_WORDS = {"done": "✓ Done", "failed": "✗ Failed", "waiting": "⏸ Waited for you", "stopped": "■ Stopped"}


def approval_text(a: dict) -> str:
    if a.get("showMe"):
        lines = [
            f"🖐 {a['skill']} · step {a['step']} of {a['total']}",
            "",
            f"Show me: {a['description'].rstrip('.')}",
            f"Why: {a['showMe'].get('why') or a.get('reason') or ''}",
            "Do it yourself in Walaa's browser on your computer, then press “I did it”. I'll learn it.",
        ]
        if a.get("expiresAt"):
            lines += ["", f"I'll wait until {local_time(a['expiresAt'])}."]
        return "\n".join(lines)
    lines = [f"⏸ {a['skill']} · step {a['step']} of {a['total']}", "", f"Go ahead: {a['description'].rstrip('.')}?"]
    if a.get("reason"):
        lines.append(f"Why I'm asking: {a['reason']}")
    for k, v in (a.get("values") or {}).items():
        lines.append(f"  {k}: {v}")
    if a.get("expiresAt"):
        lines += ["", f"I'll wait until {local_time(a['expiresAt'])}."]
    return "\n".join(lines)


def find_request(query: str, opts: dict) -> dict:
    """What /find sends to the finder, from its options (walaa/channels/tgflags.py)."""
    needs = list(opts.get("need") or [])
    if opts.get("used"):
        needs.append("used or second hand only")
    if opts.get("new"):
        needs.append("new only")
    if opts.get("site"):
        needs.append(f"offers from {opts['site']} first")
    return {
        "query": query,
        "budget": str(opts["max"]) if opts.get("max") else "",
        "location": str(opts.get("in") or ""),
        "needs": "; ".join(needs),
        "sort": opts.get("sort") or "best fit",
        "shown": int(opts.get("count") or 8),
    }


def listed(f: dict) -> list:
    """The results to show, in the order the search asked for (--sort) and as many as it asked (--count)."""
    req = f.get("request") or {}
    best = f.get("bestPick")
    items = list(f.get("results") or [])
    sort = str(req.get("sort") or "")
    if sort.startswith("cheapest"):
        items.sort(key=lambda r: (not isinstance(r.get("price"), (int, float)), r.get("price") or 0))
    elif sort.startswith("best rated"):
        items.sort(key=lambda r: (r.get("rating") is None, -(r.get("rating") or 0)))
    else:
        items.sort(key=lambda r: r.get("url") != best)
    shown = req.get("shown")
    return items[: shown if isinstance(shown, int) and 1 <= shown <= 20 else 8]


def find_text(f: dict) -> str:
    lines = [f"🔎 {f['request']['query']}", "", f.get("summary") or ""]
    best = f.get("bestPick")
    items = listed(f)
    for i, r in enumerate(items, 1):
        price = (
            f"{r['price']:,} {r.get('currency') or ''}".strip()
            if isinstance(r.get("price"), (int, float))
            else r.get("price_text")
        )
        meta = " · ".join(
            x
            for x in [
                r.get("seller"),
                r.get("location"),
                f"★{r['rating']}" + (f" ({r['reviews']})" if r.get("reviews") is not None else "")
                if r.get("rating") is not None
                else None,
                r.get("condition"),
            ]
            if x
        )
        mark = (
            f"{i}. ⭐ Best pick: " if r.get("url") == best and i > 1 else "⭐ Best pick: " if r.get("url") == best else f"{i}. "
        )
        lines += ["", f"{mark}{r['title']}" + (f" — {price}" if price else "")]
        if r.get("description"):
            lines.append(f"   {r['description']}")
        if meta:
            lines.append(f"   {meta}")
        if r.get("notes"):
            lines.append(f"   ⚠ {r['notes']}")
        lines.append(f"   {r['url']}")
    if f.get("bestPickWhy"):
        lines += ["", f"Why the best pick: {f['bestPickWhy']}"]
    if any(r.get("price") is not None for r in items):
        lines += ["", "Check on the seller's page before paying. I never buy or pay for you."]
    return "\n".join(lines)


# /find … --images: the results' pictures too (Telegram fetches each picture from its address itself)
FIND_ID = re.compile(r"^\d{14}-[0-9a-f]{4}$")
MAX_PICTURES = 10  # Telegram's most in one album


def find_pictures(f: dict) -> list[dict]:
    """The pictures of the listed results, in the same order and with the same numbers as find_text."""
    best = f.get("bestPick")
    out = []
    for i, r in enumerate(listed(f), 1):
        image = str(r.get("image") or "")
        if not image.startswith(("https://", "http://")) or len(out) >= MAX_PICTURES:
            continue
        price = (
            f"{r['price']:,} {r.get('currency') or ''}".strip()
            if isinstance(r.get("price"), (int, float))
            else r.get("price_text")
        )
        label = "⭐" if r.get("url") == best and i == 1 else f"{i}. ⭐" if r.get("url") == best else f"{i}."
        caption = f"{label} {r.get('title') or ''}" + (f" — {price}" if price else "") + (f"\n{r['url']}" if r.get("url") else "")
        out.append({"type": "photo", "media": image, "caption": caption[:1000]})
    return out


TRY_SAYS = {
    "read": "✓ Read for real",
    "tells": "💬 It would tell you",
    "asks": "❓ It would ask you",
    "would": "⏸ Not done in a try",
}


def try_text(tried: dict | None) -> str:
    """A bloc's try (walaa/ai/understand.py) in a few lines: what it read, and what it would do."""
    if not tried:
        return ""
    if tried.get("status") == "needs inputs":
        return f"🧪 Before I can try it, change: {', '.join(tried.get('placeholders') or [])} (they still show an example)."
    lines = ["🧪 The try (reading only: nothing was sent or changed):"]
    for s in (tried.get("steps") or [])[:12]:
        about = " ".join(str(s.get("about") or "").split())[:200]
        what = f"{s['what']}: " if s.get("did") == "read" else ""
        lines.append(f"{TRY_SAYS.get(s.get('did'), '•')}: {what}{about}")
    if tried.get("stopped"):
        lines.append(f"■ {tried['stopped']}")
    if tried.get("status") == "failed":
        lines.append(f"⚠ The try stopped: {tried.get('error') or ''}")
    elif tried.get("status") == "done":
        lines.append("The try went to the end.")
    return "\n".join(lines)


MOST_PARTS = 4  # a longer message is cut there: the dashboard has it all


def pieces(text: str, size: int = 4000) -> list[str]:
    """A message in parts Telegram takes (4096 at most), cut between lines when it can."""
    out = []
    while len(text) > size and len(out) < MOST_PARTS - 1:
        cut = text.rfind("\n", 0, size)
        cut = cut if cut > size // 2 else size
        out.append(text[:cut].rstrip())
        text = text[cut:].lstrip("\n")
    out.append(text[:size])
    return out


USE_WORD = re.compile(r"^(?:(?:use|run|tool)\s+)+", re.IGNORECASE)


def tool_text(name: str, result) -> str:
    """What a tool brought back, for a phone: a numbered list, a few lines, or the text."""
    title_keys = ("title", "name", "summary", "text", "answer", "tag_name", "full_name", "display_name")
    link_keys = ("url", "link", "html_url", "permalink_url")
    lines = [f"🧰 {name}"]
    if isinstance(result, list):
        if not result:
            return f"🧰 {name}: nothing came back."
        for i, item in enumerate(result[:15], 1):
            if isinstance(item, dict):
                head = next((str(item[k]) for k in title_keys if item.get(k)), "")
                meta = " · ".join(
                    str(item[k]) for k in ("channel", "price", "duration", "date", "source", "score", "rating") if item.get(k)
                )
                link = next((str(item[k]) for k in link_keys if item.get(k)), "")
                lines += [
                    "",
                    f"{i}. {head or ' '.join(f'{k}: {v}' for k, v in list(item.items())[:3])}" + (f" ({meta})" if meta else ""),
                ]
                if link:
                    lines.append(f"   {link}")
            else:
                lines.append(f"{i}. {item}")
        if len(result) > 15:
            lines.append(f"\n…and {len(result) - 15} more.")
    elif isinstance(result, dict):
        lines.append("")
        for k, v in list(result.items())[:25]:
            shown = " ".join(str(v).split()) if not isinstance(v, (dict, list)) else str(v)
            lines.append(f"{k}: {shown[:400]}")
    else:
        lines += ["", str(result)]
    return "\n".join(lines)


ASKS_HELP = re.compile(r"(?:^|\s)(?:--help|-h|-\?)(?=\s|$)", re.IGNORECASE)


VALUE_NAME = re.compile(r"^[A-Za-z_][\w-]{0,40}$")


def parse_values(parts):
    values, rest = {}, []
    for p in parts:
        k, eq, v = p.partition("=")
        if eq and VALUE_NAME.match(k.strip()):  # count=5, not "10 + 4 = ?"
            values[k.strip()] = v
        else:
            rest.append(p)
    return values, rest


# ------------------------------------------------------------------ the bot


class Bot:
    def __init__(self, token: str | None = None, api=None):
        self.api = api or (lambda method, **params: call(token, method, **params))
        self.offset = None
        self.stop_event = threading.Event()
        self.texts = {}  # message id -> free text waiting for "Find it" / "Teach me"
        self.proposals = {}  # short id -> what Ask Walaa proposed, waiting for "Do it"
        self.drafts = {}  # short id -> a bloc the AI wrote, waiting for "Save"
        self.planning = None  # /make waiting for your answers: {"request", "questions", "until"}
        state = read_json(STATE_FILE, None)
        self.sent = dict((state or {}).get("sent") or {})  # approval id -> message id
        self.lock = threading.Lock()

    # ---- plumbing

    def chat_id(self):
        return settings.load()["telegram"].get("chatId")

    def send(self, text, buttons=None, chat=None):
        """One message; a long one in parts, cut between lines (the buttons go with the last part)."""
        parts = pieces(say(text))
        message_id = None
        for n, part in enumerate(parts, 1):
            params = {"chat_id": chat or self.chat_id(), "text": part, "link_preview_options": {"is_disabled": True}}
            if buttons and n == len(parts):
                params["reply_markup"] = {"inline_keyboard": said(buttons)}
            message_id = self.api("sendMessage", **params).get("message_id")
        return message_id

    def options(self, name, rest):
        """A command's words and options (walaa/channels/tgflags.py), or None when it sent its help or a problem."""
        command = tgflags.COMMANDS[name]
        try:
            words, opts = tgflags.parse(rest, command)
        except tgflags.Problem as problem:
            self.send(str(problem))
            return None
        if opts.pop("help", False):
            self.send(tgflags.help_text(command))
            return None
        return words, opts

    def save_state(self):
        write_json(STATE_FILE, {"sent": self.sent})

    def background(self, fn, *args):
        def run():
            try:
                fn(*args)
            except Exception as err:  # tell the person instead of failing silently
                try:
                    self.send(f"Something went wrong: {err}")
                except TelegramError:
                    pass

        threading.Thread(target=run, daemon=True).start()

    # ---- incoming

    def handle(self, update: dict):
        if "callback_query" in update:
            return self.on_button(update["callback_query"])
        msg = update.get("message") or {}
        chat = msg.get("chat") or {}
        text = (msg.get("text") or "").strip()
        if chat.get("type") != "private" or not text:
            return
        tg = settings.load()["telegram"]
        if tg.get("chatId") is None:
            return self.try_pair(chat, msg, text, tg)
        if chat.get("id") != tg["chatId"]:
            return  # not the person who paired: ignore
        self.on_text(text, msg.get("message_id"))

    def try_pair(self, chat, msg, text, tg):
        code = text.removeprefix("/start").strip()
        if not code:
            self.send(
                "Hi! This Walaa isn't paired yet. On your computer open Walaa → Settings → Telegram, "
                "then tap the link there or send me the 6-digit code.",
                chat=chat["id"],
            )
            return
        expires = tg.get("pairExpires")
        live = bool(tg.get("pairCode") and expires and now() < datetime.fromisoformat(expires))
        if live and secrets.compare_digest(code.encode(), str(tg["pairCode"]).encode()):
            name = (msg.get("from") or {}).get("first_name") or chat.get("first_name") or "you"
            settings.update("telegram", chatId=chat["id"], chatName=name, pairCode=None, pairExpires=None, wrongCodes=0)
            self.send(f"Paired ✓ Hi {name}! I'll only listen to you.\n\n{HELP}", chat=chat["id"])
            return
        wrong = int(tg.get("wrongCodes") or 0) + 1
        if wrong >= MAX_WRONG_CODES:
            settings.update("telegram", pairCode=None, pairExpires=None, wrongCodes=0)
            self.send("Too many wrong codes. Make a new one in Walaa → Settings → Telegram.", chat=chat["id"])
        else:
            settings.update("telegram", wrongCodes=wrong)
            self.send("That code isn't right, or it has expired.", chat=chat["id"])

    def on_text(self, text, message_id):
        cmd, _, rest = text.partition(" ")
        cmd = cmd.lower().split("@")[0]
        handlers = {
            "/start": self.cmd_help,
            "/help": self.cmd_help,
            "/status": self.cmd_status,
            "/skills": self.cmd_skills,
            "/run": self.cmd_run,
            "/schedule": self.cmd_schedule,
            "/schedules": self.cmd_schedules,
            "/unschedule": self.cmd_unschedule,
            "/history": self.cmd_history,
            "/find": self.cmd_find,
            "/search": self.cmd_search,
            "/teach": self.cmd_teach,
            "/blocs": self.cmd_blocs,
            "/bloc": self.cmd_bloc,
            "/make": self.cmd_make,
            "/open": self.cmd_open,
            "/openwith": self.cmd_openwith,
            "/stop": self.cmd_stop,
            "/approvals": self.cmd_approvals,
            "/searches": self.cmd_searches,
            "/ask": self.cmd_ask,
            "/youtube": self.cmd_youtube,
            "/top": self.cmd_top,
            "/tools": self.cmd_tools,
            "/tool": self.cmd_tool,
            "/use": self.cmd_tool,
        }
        if cmd in handlers:
            command = tgflags.COMMANDS.get(cmd[1:])
            if command and ASKS_HELP.search(rest) and cmd not in ("/tool", "/use"):  # /status --help explains it
                # (/tool --help lists every tool, so /tool does it itself)
                return self.send(tgflags.help_text(command))
            return handlers[cmd](rest.strip())
        waiting = self.planning if self.planning and now() < self.planning["until"] else None
        if cmd == "/skip" and waiting:
            self.planning = None
            return self.write_plan(waiting["request"], [])
        if waiting and not text.startswith("/"):  # the answers to /make's questions, one per line
            self.planning = None
            lines = [x.strip(" -•") for x in text.splitlines() if x.strip()]
            if len(waiting["questions"]) == 1:
                lines = [" ".join(lines)]
            answers = [{"ask": q["ask"], "answer": a} for q, a in zip(waiting["questions"], lines)]
            return self.write_plan(waiting["request"], answers)
        if text.startswith("/"):
            return self.send(f"I don't know {cmd}.\n\n{HELP}")
        from walaa.tools import opener

        asked_top = top_request(text)
        if asked_top:  # “top kdrama 2026”, “best anime of 2025”: the ratings answer it, no AI needed
            return self.cmd_top(asked_top)
        url = opener.wants_open(text)
        if url:  # "open youtube lofi": said plainly, so just do it
            return self.cmd_open(url)
        if settings.ai_ready():
            return self.cmd_ask(text)
        self.texts[message_id] = text[:1000]
        for old in list(self.texts)[:-20]:
            del self.texts[old]
        self.send(
            "What should I do with this?",
            buttons=[
                [
                    {"text": "🔎 Find it", "callback_data": f"find:{message_id}"},
                    {"text": "📝 Teach me this task", "callback_data": f"teach:{message_id}"},
                ]
            ],
        )

    def on_button(self, cq: dict):
        chat_id = ((cq.get("message") or {}).get("chat") or {}).get("id")
        owner = self.chat_id()
        if owner is None or chat_id != owner or (cq.get("from") or {}).get("id") != owner:
            self.api("answerCallbackQuery", callback_query_id=cq["id"], text=say("Not allowed"))
            return
        kind, _, arg = (cq.get("data") or "").partition(":")
        note = None
        if kind == "ap":
            note = self.decide(arg, cq)
        elif kind == "run":
            self.cmd_run(arg)
        elif kind == "bloc":
            self.cmd_bloc(arg)
        elif kind == "rs":
            note = self.resume(arg)
        elif kind == "heal":
            note = self.keep_heals(arg)
        elif kind == "do":
            note = self.do_proposal(arg)
        elif kind == "mk":
            note = self.save_draft(arg)
        elif kind == "no":
            self.proposals.pop(arg, None)
            self.drafts.pop(arg, None)
            note = "OK, nothing done."
        elif kind == "pics":
            from walaa.find import finder

            f = read_json(finder.FINDS / f"{arg}.json", None) if FIND_ID.match(arg) else None
            if f is None:
                note = "That search is gone. Search again."
            else:
                self.background(self.send_pictures, f)
        elif kind in ("find", "teach"):
            try:
                text = self.texts.pop(arg) if arg in self.texts else self.texts.pop(int(arg))
            except (KeyError, ValueError):
                note = "That message is too old. Send it again."
            else:
                (self.cmd_find if kind == "find" else self.cmd_teach)(text)
        self.api("answerCallbackQuery", callback_query_id=cq["id"], **({"text": say(note)} if note else {}))

    def decide(self, arg, cq):
        approval_id, _, decision = arg.partition(":")
        try:
            a = approvals.decide(approval_id, decision, by="telegram")
        except approvals.NotPending:
            a = approvals.get(approval_id)
            self.close_message(approval_id, a)
            return "Already decided."
        except approvals.PasswordNeeded:
            return "This one needs your password: approve it in the Walaa app (Needs you)."
        except (KeyError, ValueError):
            return "That question no longer exists."
        self.close_message(approval_id, a)
        return {"approve": "Going ahead.", "skip": "Skipping that step.", "stop": "Stopping the run."}[decision]

    # ---- commands

    def cmd_help(self, rest=""):
        command = tgflags.COMMANDS.get(rest.strip().lstrip("/").lower().split("@")[0])
        self.send(tgflags.help_text(command) if command else HELP)

    def cmd_status(self, _rest=""):
        from walaa.skills import schedules
        from walaa.web import server

        lines = []
        active = schedules.ACTIVE["run"]
        lines.append(
            f"▶ Running now: {active['skill']} (started {ago(active['startedAt'])})" if active else "Nothing is running."
        )
        pending = approvals.list_all("pending")
        if pending:
            lines.append(f"⏸ {len(pending)} step(s) waiting for your OK (see the messages above).")
        upcoming = sorted((s for s in server.list_schedules()["schedules"] if s.get("nextRun")), key=lambda s: s["nextRun"])[:3]
        if upcoming:
            lines += ["", "Next:"] + [f"  {s['skill']} · {local_time(s['nextRun'])}" for s in upcoming]
        self.send("\n".join(lines))

    def cmd_skills(self, rest=""):
        from walaa.web import server

        skills = server.list_skills()
        if not skills:
            return self.send("No skills yet. Show me a task in Chrome on your computer, or plan one with /teach.")
        word = rest.strip().lower()
        if word:
            skills = [s for s in skills if word in f"{s['name']} {s['task']}".lower()]
            if not skills:
                return self.send(f"No skill has “{rest.strip()}”. See them all with /skills")
        lines = ["Your skills:"]
        buttons = []
        for s in skills[:20]:
            vars_ = ", ".join(s["variables"]) or "nothing changes"
            lines.append(f"• {s['task']} ({s['name']}) – {s['steps']} steps · {vars_}")
            if len(f"run:{s['name']}".encode()) <= 64:
                buttons.append([{"text": f"▶ {s['task'][:40]}", "callback_data": f"run:{s['name']}"}])
        if len(skills) > 20:
            lines.append(f"\n…and {len(skills) - 20} more. Show fewer: /skills <word>")
        lines.append("\nTo change values: /run <skill> name=value")
        self.send("\n".join(lines), buttons=buttons)

    def cmd_run(self, rest):
        from fastapi import HTTPException

        from walaa.web import server

        got = self.options("run", rest)
        if got is None:
            return None
        words, opts = got
        try:
            parts = shlex.split(words)
        except ValueError:
            return self.send("Check the quotes in that command.")
        values, names = parse_values(parts)
        if not names:
            return self.cmd_skills()
        try:
            started = server.begin_run(
                names[0], values, show=bool(opts.get("show")), wait_minutes=int(opts.get("wait") or 30), source="telegram"
            )
        except HTTPException as err:
            return self.send(f"Can't run that: {err.detail}")
        skill = server.load_skill(started["skill"])
        used = {k: values.get(k, v.get("default")) for k, v in skill["variables"].items()}
        lines = [f"▶ Running “{started['task']}”."]
        lines += [f"  {k}: {v}" for k, v in used.items()]
        lines.append("I'll message you when it's done, or if a step needs your OK.")
        self.send("\n".join(lines))

    def cmd_schedule(self, rest):
        from fastapi import HTTPException

        from walaa.web import server

        try:
            parts = shlex.split(rest)
        except ValueError:
            return self.send("Check the quotes in that command.")
        values, words = parse_values(parts)
        if len(words) != 3 or words[1].lower() not in DAYS or not TIME_RE.match(words[2]):
            return self.send("Like this: /schedule find-anime weekdays 09:00\nDays: weekdays, daily, or a day like monday.")
        name, day, at = words[0], DAYS[words[1].lower()], TIME_RE.match(words[2])
        cron = f"{int(at.group(2))} {int(at.group(1))} * * {day}"
        try:
            entry = server.create_schedule(server.NewSchedule(skill=name, cron=cron, values=values))
        except HTTPException as err:
            return self.send(f"Can't schedule that: {err.detail}")
        self.send(
            f"✓ Scheduled {entry['skill']} ({words[1]} at {words[2]}). Next run: {local_time(entry['nextRun'])}.\n"
            "Your computer and the Walaa server need to be on at that time."
        )

    def cmd_schedules(self, _rest=""):
        from walaa.web import server

        items = server.list_schedules()["schedules"]
        if not items:
            return self.send("No schedules. Add one with /schedule <skill> weekdays 09:00")
        lines = ["Your schedules:"] + [
            f"• {s['skill']} · {s['cron']} · next {local_time(s.get('nextRun'))} · id {s['id']}" for s in items
        ]
        lines.append("\nTo remove one: /unschedule <id>")
        self.send("\n".join(lines))

    def cmd_unschedule(self, rest):
        from fastapi import HTTPException

        from walaa.web import server

        try:
            entry = server.delete_schedule(rest.strip())
        except HTTPException as err:
            return self.send(f"Can't remove that: {err.detail}")
        self.send(f"✓ Removed the schedule for {entry['skill']}.")

    def cmd_history(self, rest=""):
        from walaa.web import server

        got = self.options("history", rest)
        if got is None:
            return None
        word, opts = got
        count = int(opts.get("count") or 8)
        runs = server.runs_summary(200 if word or opts.get("failed") else count)
        if word:
            runs = [r for r in runs if word.lower() in str(r.get("skill") or "").lower()]
        if opts.get("failed"):
            runs = [r for r in runs if r.get("status") in ("failed", "stopped")]
        runs = runs[:count]
        if not runs:
            return self.send("No runs yet.")
        lines = ["Last runs:"] + [
            f"{RESULT_WORDS.get(r['status'], r['status'])} · {r['skill']} · {ago(r['startedAt'])}" for r in runs
        ]
        self.send("\n".join(lines))

    def cmd_blocs(self, rest=""):
        from walaa.blocs import lang as bloc

        got = self.options("blocs", rest)
        if got is None:
            return None
        word, opts = got
        items = bloc.list_blocs()
        if not items:
            return self.send("No blocs yet. Write one in the dashboard: Blocs → New bloc.")
        if word:
            items = [b for b in items if word.lower() in f"{b['name']} {b['title']}".lower()]
        if opts.get("errors"):
            items = [b for b in items if not b["ok"]]
        if not items:
            return self.send("No bloc is like that. See them all with /blocs")
        lines, buttons = ["Your blocs:"], []
        for b in items[:20]:
            when = f" · {b['when']}" if b.get("when") else ""
            lines.append(f"• {b['title']} ({b['name']}){when}{'' if b['ok'] else ' · has an error'}")
            if b["ok"] and len(f"bloc:{b['name']}".encode()) <= 64:
                buttons.append([{"text": f"▶ {b['title'][:40]}", "callback_data": f"bloc:{b['name']}"}])
        if len(items) > 20:
            lines.append(f"\n…and {len(items) - 20} more. Show fewer: /blocs <word>")
        self.send("\n".join(lines), buttons=buttons)

    def cmd_bloc(self, rest):
        from walaa.blocs import lang as bloc

        got = self.options("bloc", rest)
        if got is None:
            return None
        words, opts = got
        try:
            parts = shlex.split(words)
        except ValueError:
            return self.send("Check the quotes in that command.")
        inputs, names = parse_values(parts)
        if not names:
            return self.cmd_blocs()
        name = names[0]
        text = bloc.load_text(name)
        if text is None:
            return self.send(f"There's no bloc called {name}. See /blocs")
        info = bloc.check(text)
        if opts.get("text"):
            return self.send(f"📜 {name}\n\n{text}")
        if not info["ok"]:
            e = info["errors"][0]
            return self.send(f"{name} has an error on line {e['line']}: {e['message']}")
        unknown = [k for k in inputs if k not in info["inputs"]]
        if unknown:
            return self.send(f"{name} has no input {', '.join(unknown)} (it has: {', '.join(info['inputs']) or 'none'})")
        if opts.get("check"):
            lines = [f"✓ {name} looks right."]
            if info.get("when"):
                lines.append(f"⏰ It runs on its own: {info['when']}")
            if info["inputs"]:
                lines.append(f"Inputs: {', '.join(info['inputs'])}")
            lines += [f"⚠ Line {w['line']}: {w['message']}" for w in info.get("warnings", [])[:10]]
            return self.send("\n".join(lines))
        if opts.get("try"):
            self.send(f"🧪 Trying bloc {name}, reading only…")
            return self.background(self._try_bloc, name, text, inputs)
        self.send(f"▶ Running bloc {info.get('name') or name}…")
        self.background(self._bloc, name, inputs)

    def _try_bloc(self, name, text, inputs):
        from walaa.ai import understand

        self.send(try_text(understand.try_bloc(text, inputs)) or f"I couldn't try {name}.")

    def _bloc(self, name, inputs):
        from walaa.blocs import lang as bloc

        record = bloc.execute(name, inputs, source="telegram")
        tail = "\n".join(line for line in record["lines"][-15:] if not line.startswith("💬"))  # messages were already sent
        words = {"done": "✓ Done", "failed": "✗ Failed", "stopped": "■ Stopped", "waiting": "⏸ Waited for you"}
        text = f"{words.get(record['status'], record['status'])}: bloc {name}"
        if record.get("result"):
            text += f"\n\n{record['result'][:1500]}"
        if record.get("error"):
            text += f"\n{record['error']}"
        elif tail:
            text += f"\n\n{tail[-1500:]}"
        self.send(text)

    def cmd_find(self, rest):
        got = self.options("find", rest)
        if got is None:
            return None
        query, opts = got
        if len(rest) < 2:
            return self.send("Tell me what you want, like:\n/find used iPhone 13 under 4000 MAD in Casablanca")
        if not settings.can_search():
            return self.send(
                "To search, connect Claude, ChatGPT or Gemini first: on your computer, Walaa → Settings → AI. "
                "(With a local model, turn on “Let the local model search the web” there.)"
            )
        if len(query) < 2:
            return self.send("Tell me what you want, like:\n/find desk lamp --images")
        self.send(f"🔎 Searching for “{query[:300]}”… this can take a minute.")
        self.background(self._find, query[:300], bool(opts.get("images")), opts)

    def send_pictures(self, f: dict) -> str | None:
        """The results' pictures as one album; if Telegram can't open one of them, one by one."""
        media = find_pictures(f)
        if not media:
            self.send("These results have no pictures.")
            return None
        return self.send_album(media)

    def send_album(self, media: list) -> None:
        if len(media) > 1:
            try:
                self.api("sendMediaGroup", chat_id=self.chat_id(), media=media)
                return None
            except TelegramError:
                pass  # one address Telegram can't open spoils the album: send the others alone
        sent = 0
        for m in media:
            try:
                self.api("sendPhoto", chat_id=self.chat_id(), photo=m["media"], caption=m["caption"])
                sent += 1
            except TelegramError:
                continue
        if sent < len(media):
            self.send(f"Telegram couldn't open {len(media) - sent} of the {len(media)} pictures (the site may block it).")
        return None

    def _find(self, query, pictures=False, opts=None):
        from walaa.ai.core import AIUnavailable
        from walaa.find import finder

        req = find_request(query, opts or {})
        try:
            found = finder.search(req)
        except AIUnavailable as err:
            return self.send(f"I couldn't search: {err}")
        saved = finder.save(req, found)
        if pictures:
            self.send(find_text(saved))
            return self.send_pictures(saved)
        has = bool(find_pictures(saved))
        self.send(find_text(saved), buttons=[[{"text": "📷 Pictures", "callback_data": f"pics:{saved['id']}"}]] if has else None)

    def cmd_teach(self, rest):
        if len(rest) < 3:
            return self.send("Describe the task, like:\n/teach every Monday I email clients with unpaid invoices")
        if settings.ai_ready():
            self.send("📝 Reading your task…")
            self.background(self._teach, rest)
        else:
            self._teach(rest)

    def _teach(self, description):
        from fastapi import HTTPException

        from walaa.ai.core import AIUnavailable, understand_task
        from walaa.web import server

        info = None
        if settings.ai_ready():
            try:
                info = understand_task(description)
            except AIUnavailable:
                info = None
        task = (info or {}).get("task") or " ".join(description.split()[:6])
        try:
            plan = server.set_teach(
                server.TeachPlan(
                    task=task[:80],
                    sites=(info or {}).get("sites") or [],
                    minutes=(info or {}).get("minutes"),
                    when=((info or {}).get("when") or "")[:80],
                    cron=(info or {}).get("cron"),
                )
            )
        except HTTPException as err:
            return self.send(f"I couldn't save that plan: {err.detail}")
        lines = [f"📝 Got it: {plan['task']}"]
        lines.append(
            f"I'll watch only: {', '.join(plan['sites'])}"
            if plan["sites"]
            else "Which sites? You'll add them in the Walaa popup."
        )
        if info and info.get("risky"):
            lines.append(f"I'll always ask you before: {info['risky']}")
        lines += [
            "",
            "On your computer: open Chrome, click the Walaa icon (the task is already filled in), "
            "press Start watching, do the task, then Done. Do it once more with different values, "
            "and I'll make the skill.",
        ]
        if info and info.get("question"):
            lines += ["", f"One question: {info['question']}"]
        self.send("\n".join(lines))

    def keep(self, store, value):
        key = secrets.token_hex(3)
        store[key] = value
        for old in list(store)[:-20]:
            del store[old]
        return key

    def cmd_open(self, rest):
        from walaa.tools import opener

        url = opener.resolve(rest)
        if not url:
            return self.send(
                "What should I open? Like:\n/open youtube lofi music\n/open maps pharmacy Rabat\n/open https://example.com\n"
                f"Sites I know: {', '.join(opener.SITES)}"
            )
        try:
            opener.open_url(url)
        except ValueError as err:
            return self.send(f"I can't open that: {err}")
        self.send(f"🌐 Opened on your computer:\n{url}")

    def cmd_openwith(self, rest):
        """/openwith: the choices; /openwith docx word: Word opens .docx files; /openwith docx default."""
        from walaa.tools import openwith

        parts = rest.split()
        if len(parts) >= 2:
            try:
                openwith.set_choice(parts[0], " ".join(parts[1:]))
            except openwith.ToolError as err:
                return self.send(f"I can't: {err}")
        state = openwith.status()
        chosen = "\n".join(f"  {ext} → {openwith.APPS[app][0]}" for ext, app in state["choices"].items())
        found = ", ".join(a["name"] for a in state["apps"] if a["found"])
        self.send(
            ("📂 Files open with:\n" + chosen if chosen else "📂 Every file opens in Windows' default app.")
            + f"\n\nApps on your computer: {found}"
            + "\n\nChange one: /openwith docx word, /openwith txt vscode, /openwith txt default"
        )

    def cmd_stop(self, _rest=""):
        from walaa.blocs import lang as bloc
        from walaa.skills import schedules

        stopped = []
        skill = schedules.stop_current()
        if skill:
            stopped.append(f"skill {skill}")
        for r in bloc.active():
            if bloc.stop_run(r["id"]):
                stopped.append(f"bloc {r['bloc']}")
        self.send("■ Stopping: " + ", ".join(stopped) if stopped else "Nothing is running.")

    def cmd_approvals(self, _rest=""):
        pending = approvals.list_all("pending")
        if not pending:
            return self.send("Nothing is waiting for your OK.")
        with self.lock:
            for a in pending:  # ask again, with fresh buttons
                old = self.sent.pop(a["id"], None)
                if old:
                    try:
                        self.api("deleteMessage", chat_id=self.chat_id(), message_id=old)
                    except TelegramError:
                        pass
            self.save_state()
        self.check_approvals()

    def cmd_searches(self, rest=""):
        from walaa.find import finder

        got = self.options("searches", rest)
        if got is None:
            return None
        _, opts = got
        everything = finder.list_finds()
        if opts.get("show"):
            n = int(opts["show"])
            if n > len(everything):
                return self.send(f"You have {len(everything)} searches. See them with /searches")
            f = read_json(finder.FINDS / f"{everything[n - 1]['id']}.json", None)
            if not f:
                return self.send("That search is gone. Search again.")
            has = bool(find_pictures(f))
            return self.send(
                find_text(f), buttons=[[{"text": "📷 Pictures", "callback_data": f"pics:{f['id']}"}]] if has else None
            )
        items = everything[: int(opts.get("count") or 8)]
        if not items:
            return self.send("No searches yet. Try /find used iPhone 13 in Rabat")
        self.send(
            "Your last searches:\n"
            + "\n".join(f"{i}. {f['query']} – {f['count']} results, {ago(f['at'])}" for i, f in enumerate(items, 1))
            + "\n\nSee one again: /searches --show 1. All of them: Walaa → Find, on the computer."
        )

    def cmd_make(self, rest):
        got = self.options("make", rest)
        if got is None:
            return None
        rest, opts = got
        if len(rest) < 8:
            return self.send(
                "Describe the job, like:\n/make every morning at 8 search PS5 offers in Rabat and tell me the cheapest"
            )
        if not settings.ai_ready():
            return self.send("Writing a bloc needs an AI: on your computer, Walaa → Settings → AI.")
        self.planning = None
        if opts.get("now"):
            return self.write_plan(rest[:3000], [])
        self.send("🛠 Reading what you want…")
        self.background(self._make, rest[:3000])

    def _make(self, description):
        """The understanding loop: ask what's missing first, then write and try it (walaa/ai/understand.py)."""
        from walaa.ai import understand
        from walaa.web import server

        u = understand.understand(description, server.list_skills())
        if not u["questions"]:
            return self._write_plan(description, [], u["goal"])
        self.planning = {"request": description, "questions": u["questions"], "until": now() + timedelta(minutes=30)}
        asks = [f"{i}. {q['ask']}" + (f" (e.g. {q['example']})" if q["example"] else "") for i, q in enumerate(u["questions"], 1)]
        self.send(
            f"I understood: {u['goal']}\n\nTo do it right, tell me:\n"
            + "\n".join(asks)
            + "\n\nAnswer in one message, one line per question. Or send /skip and I'll make them inputs you fill in later."
        )

    def write_plan(self, request, answers):
        self.send("🛠 Writing the steps, then trying them (reading only)…")
        self.background(self._write_plan, request, answers)

    def _write_plan(self, request, answers, goal=""):
        from walaa.ai import understand
        from walaa.web import server

        if goal:
            self.send(f"I understood: {goal}\n🛠 Writing the steps, then trying them (reading only)…")
        made = understand.plan(request, answers, server.list_skills())
        info = made["check"]
        if not info["ok"]:
            e = info["errors"][0]
            return self.send(
                f"I couldn't write a bloc that works (line {e['line']}: {e['message']}). Try describing it differently, "
                "or open Blocs on the computer."
            )
        key = self.keep(self.drafts, made["text"])
        when = f"\n⏰ It runs on its own: {info['when']}" if info.get("when") else ""
        tried = try_text(made.get("try"))
        self.send(
            f"📜 {info.get('name') or 'New bloc'}\n{made.get('note') or ''}{when}\n\n{tried}\n\n{made['text'][:2000]}"[:3900],
            buttons=[
                [
                    {"text": "💾 Save", "callback_data": f"mk:{key}:save"},
                    {"text": "💾 Save and run", "callback_data": f"mk:{key}:run"},
                ],
                [{"text": "✗ No", "callback_data": f"no:{key}"}],
            ],
        )

    def save_draft(self, arg):
        from walaa.blocs import lang as bloc
        from walaa.web import server

        key, _, how = arg.partition(":")
        text = self.drafts.pop(key, None)
        if text is None:
            return "That draft is too old. Ask again with /make."
        name = bloc.free_name(bloc.parse(text)["name"] or "new bloc")
        bloc.save_text(name, text)
        if server.STATE.get("scheduler"):
            server.STATE["scheduler"].sync()
        self.send(f"✓ Saved as bloc {name}." + (" Running it now…" if how == "run" else f" Run it with /bloc {name}"))
        if how == "run":
            self.background(self._bloc, name, {})
        return "Saved."

    def cmd_ask(self, rest):
        if len(rest) < 2:
            return self.send("Tell me what you want, in your own words.")
        if not settings.ai_ready():
            return self.send(
                "To understand plain messages I need an AI: on your computer, Walaa → Settings → AI. Meanwhile, see /help."
            )
        self.background(self._ask, rest[:1500])

    def _ask(self, wish):
        from walaa.ai import assistant
        from walaa.ai.core import AIUnavailable
        from walaa.blocs import lang as bloc
        from walaa.web import server

        try:
            p = assistant.understand(wish, server.list_skills(), bloc.list_blocs())
        except AIUnavailable as err:
            return self.send(f"I couldn't understand it right now: {err}")
        if p["action"] == "answer":
            return self.send(p.get("text") or p["say"])
        if p["action"] == "unclear":
            key = self.keep(self.texts, wish)
            buttons = [
                [
                    {
                        "text": "🛠 Write a bloc for it",
                        "callback_data": f"do:{self.keep(self.proposals, {'action': 'write_bloc', 'text': wish})}",
                    },
                    {"text": "🔎 Search it", "callback_data": f"find:{key}"},
                ]
            ]
            return self.send(p["say"], buttons=buttons)
        lines = [f"💡 {p['say']}"]
        if p.get("values"):
            lines += [f"  {k}: {v}" for k, v in p["values"].items()]
        if p["action"] == "open":
            lines.append(p["url"])
        key = self.keep(self.proposals, p)
        verb = {
            "run_skill": "▶ Run it",
            "run_bloc": "▶ Run it",
            "schedule_skill": "⏰ Turn it on",
            "write_bloc": "🛠 Write it",
            "find": "🔎 Search",
            "open": "🌐 Open it",
            "teach": "📝 Plan it",
        }.get(p["action"], "✓ Do it")
        self.send(
            "\n".join(lines),
            buttons=[[{"text": verb, "callback_data": f"do:{key}"}, {"text": "✗ No", "callback_data": f"no:{key}"}]],
        )

    def do_proposal(self, key):
        from fastapi import HTTPException

        from walaa.web import server

        p = self.proposals.pop(key, None)
        if p is None:
            return "That's too old. Send it again."
        action = p["action"]
        try:
            if action == "run_skill":
                self.cmd_run(" ".join([p["name"]] + [shlex.quote(f"{k}={v}") for k, v in (p.get("values") or {}).items()]))
            elif action == "run_bloc":
                self.send(f"▶ Running bloc {p.get('title') or p['name']}…")
                self.background(self._bloc, p["name"], p.get("values") or {})
            elif action == "schedule_skill":
                entry = server.create_schedule(server.NewSchedule(skill=p["name"], cron=p["cron"], values=p.get("values") or {}))
                self.send(
                    f"✓ {p.get('title') or p['name']} will run {p.get('when') or p['cron']}. Next: {local_time(entry['nextRun'])}."
                )
            elif action == "write_bloc":
                self.cmd_make(p.get("text") or p.get("wish") or "")
            elif action == "find" and wants_youtube(p.get("wish") or p.get("text") or ""):
                self.cmd_youtube(youtube_words(p.get("text") or p.get("wish") or ""))
            elif action == "find":
                self.cmd_find(" ".join(x for x in (p.get("text"), p.get("place")) if x))
            elif action == "open":
                self.cmd_open(p["url"])
            elif action == "save_top":
                from walaa.tools import registry as toolkit

                try:
                    toolkit.call(
                        "titles", "top", {"kind": p["kind"], "year": p["year"], "count": 10, "deep": "yes", "sheet": p["sheet"]}
                    )
                    self.send(
                        f"💾 Saved with reviews in the sheet “{p['sheet']}” (data/sheets/{p['sheet']}.csv, opens in Excel)."
                    )
                except toolkit.ToolError as err:
                    self.send(f"I couldn't save it: {err}")
            elif action == "teach":
                self.cmd_teach(p.get("text") or "")
            elif action == "use_tool":  # your tap on ✓ is the OK the action asked for
                self.background(self._tool, p["tool"], p["act"], p["values"], True)
        except HTTPException as err:
            self.send(f"I couldn't do it: {err.detail}")
        return "On it."

    # ---- outgoing

    def check_approvals(self):
        """Ask about new pending steps; tidy up messages for steps decided elsewhere."""
        if self.chat_id() is None:
            return
        from walaa.skills import schedules

        with self.lock:
            pending = {a["id"]: a for a in approvals.list_all("pending")}
            changed = False
            for approval_id, a in pending.items():
                if approval_id in self.sent:
                    continue
                if not schedules.asks_in_telegram(a.get("source") or ""):
                    continue  # its schedule asks only in Walaa (Needs you)
                self.sent[approval_id] = self.send(
                    approval_text(a),
                    buttons=[
                        [
                            {
                                "text": "✓ I did it" if a.get("showMe") else "✓ Approve",
                                "callback_data": f"ap:{approval_id}:approve",
                            }
                        ],
                        [
                            {"text": "Skip this step", "callback_data": f"ap:{approval_id}:skip"},
                            {"text": "■ Stop the run", "callback_data": f"ap:{approval_id}:stop"},
                        ],
                    ],
                )
                changed = True
            for approval_id in [x for x in self.sent if x not in pending]:
                self.close_message(approval_id, approvals.get(approval_id), locked=True)
                changed = True
            if changed:
                self.save_state()

    def close_message(self, approval_id, a, locked=False):
        message_id = self.sent.pop(approval_id, None)
        if not locked:
            self.save_state()
        if not message_id or not a:
            return
        outcome = {
            "approved": "✓ Approved",
            "skipped": "Skipped",
            "stopped": "■ Stopped",
            "expired": "Nobody answered in time",
        }.get(a.get("status"), a.get("status"))
        by = f" ({a['decidedBy']})" if a.get("decidedBy") else ""
        try:
            self.api(
                "editMessageText",
                chat_id=self.chat_id(),
                message_id=message_id,
                text=say(f"{approval_text(a)}\n\n→ {outcome}{by}")[:4000],
            )
        except TelegramError:
            pass  # too old to edit, or already edited

    def on_run_end(self, entry, source, status):
        """Tell you how runs went that you didn't start from the dashboard."""
        if self.chat_id() is None or source == "dashboard":
            return
        if status == "missed":
            due = (getattr(status, "data", None) or {}).get("due") or ""
            self.send(f"⏭ Skipped: {entry['skill']} was due {due.replace('T', ' ')} while the computer was off.")
            return
        from walaa.web import server

        run = next((r for r in server.runs_summary(20) if r.get("skill") == entry["skill"]), None)
        line = f"{RESULT_WORDS.get(status, status)}: {entry['skill']}"
        if source.startswith("schedule:"):
            line += " (scheduled)"
        if run and status != "done" and run.get("stoppedAt") and run["stoppedAt"].get("description"):
            line += f"\nStopped at step {run['stoppedAt']['n']}: {run['stoppedAt']['description']}"
        if run and run.get("error"):
            line += f"\n{run['error'][:300]}"
        for key, text in (getattr(status, "data", None) or {}).get("read", {}).items():
            line += f"\n📖 {key}: {str(text)[:300]}"
        buttons = []
        if run and status != "done" and run.get("stoppedAt") and run["stoppedAt"].get("n") and len(run["id"]) <= 60:
            buttons.append([{"text": f"↻ Go on from step {run['stoppedAt']['n']}", "callback_data": f"rs:{run['id']}"}])
        if run and run.get("heals"):  # walaa/skills/heal.py: nothing changes in the skill before your tap
            line += f"\n🩹 {len(run['heals'])} step(s) moved on the site, and I found them again."
            if len(f"heal:{entry['skill']}".encode()) <= 64:
                buttons.append([{"text": "🩹 Remember their new place", "callback_data": f"heal:{entry['skill']}"}])
        self.send(line, buttons=buttons or None)

    def keep_heals(self, skill_name):
        """The 🩹 button: keep the new place of every step that moved (the skill is backed up first)."""
        from walaa.skills import heal, schedules

        if schedules.RUN_LOCK.locked() and (schedules.ACTIVE.get("run") or {}).get("skill") == skill_name:
            return "It's running: tap again when it ends."
        kept = heal.keep_all(skill_name)
        if not kept:
            return "Nothing to keep: it was already done, or the skill changed."
        self.send(f"🩹 Kept the new place of {kept} step(s) in {skill_name}. The next run finds them at once.")
        return "Kept."

    def resume(self, run_id):
        from fastapi import HTTPException

        from walaa.web import server

        try:
            started = server.resume_run(run_id, show=False, source="telegram")
        except HTTPException as err:
            self.send(f"I can't go on with it: {err.detail}")
            return "Not started."
        self.send(f"↻ Going on with {started['skill']} from step {started['from']}: {started['description']}")
        return "Going on."

    def cmd_tools(self, rest=""):
        from walaa.tools import registry as toolkit

        got = self.options("tools", rest)
        if got is None:
            return None
        word, opts = got
        if "." in word.split(" ")[0]:  # "/tools youtube.search lofi": that is /tool
            return self.cmd_tool(word)
        tools = toolkit.describe()
        one = next((t for t in tools if t["name"] == word.lower().strip()), None)
        if one:  # /tools youtube: what each action does and the values it takes
            lines = [f"{'✓' if one['ready'] else '○'} {one['title']} ({one['name']}): {one['about']}"]
            if not one["ready"]:
                lines.append(f"→ {one['why']}")
            for a in one["actions"]:
                lines += ["", f"• {one['name']}.{a['name']}: {a['about']}"]
                lines += [
                    f"   {k}{' (needed)' if k in a.get('required', []) else ''}: {v}" for k, v in (a.get("params") or {}).items()
                ]
            return self.send("\n".join(lines))
        if word:
            tools = [t for t in tools if word.lower() in f"{t['name']} {t['title']} {t['about']}".lower()]
        if opts.get("ready"):
            tools = [t for t in tools if t["ready"]]
        if not tools:
            return self.send(f"No tool has “{word}”. See them all with /tools")
        short = tgflags.short_map()
        lines = []
        for t in (t for t in tools if t["ready"]):  # one short line a tool: how to use it
            names = [s for a in t["actions"] for s in short.get(f"{t['name']}.{a['name']}", [])]
            lines.append(f'✓ {t["title"]}: /tool use {"-" + names[0] if names else t["name"]} "…"')
        lines += tgflags.not_ready(tools)
        self.send(
            "🧰 Your tools, ready to use:\n\n"
            + "\n".join(lines).lstrip("\n")
            + "\n\nWhat one does and takes: /tools youtube · every short name: /tool help"
        )

    def cmd_tool(self, rest):
        """/tool use -yt "lofi music" (or /use -yt …): one action of a tool, now. Plain words go in its first
        needed value; name=value sets any value. A risky action shows its question with buttons."""
        from walaa.tools import registry as toolkit

        rest = USE_WORD.sub("", rest.strip())  # "/tool use -yt …", "/tool -yt …" and "/use -yt …" are the same
        name, _, tail = rest.partition(" ")
        if not name:
            return self.send(tgflags.help_text(tgflags.COMMANDS["tool"]))
        if name.lower() in ("help", "-h", "--help", "?", "all"):
            return self.send("\n".join(tgflags.tool_guide()))
        name = name.lstrip("-—–")  # -yt, --yt, and the — a phone may make of --
        if name.lower() == "alias":
            return self.alias(tail)
        if name.lower() == "do":  # /tool do "write buy milk in notepad": in your words, as /ask
            return self.cmd_ask(tail.strip().strip('"“”'))
        preset = {}
        short = tgflags.resolve(name)
        if short:  # -yt: yours, Walaa's, or one a tool or plugin brought
            name, preset = short
        elif "." not in name:
            t = toolkit.TOOLS.get(name.lower())
            if t and tail.strip() and t.actions:  # /tool use youtube "lofi": its first action
                name = f"{t.name}.{next(iter(t.actions))}"
            elif t:  # /tool use youtube: what it can do
                return self.cmd_tools(name)
            else:
                return self.send(f"I don't know “-{name}”. See every tool and its short names with /tool help")
        tool, act = name.lower().split(".", 1)
        try:
            a = toolkit.get(tool, act)
        except toolkit.ToolError as err:
            return self.send(f"I can't: {err}. See /tools")
        try:
            parts = shlex.split(tail)
        except ValueError:
            parts = tail.split()
        values, loose = parse_values(parts)
        values = {**preset, **values}  # what you wrote wins over the short name's values
        if loose:
            free = [p for p in list(a.required) + list(a.params) if p not in values]
            if not free:
                return self.send(f"{name} takes: {', '.join(f'{p}=…' for p in a.params)}")
            values[free[0]] = " ".join(loose)
        missing = [p for p in a.required if values.get(p) in (None, "")]
        if missing:
            return self.send(f"{name} needs {', '.join(missing)}. Like: /tool use {name} " + " ".join(f"{p}=…" for p in missing))
        risky = a.needs_ok(values) if a.needs_ok else a.risky
        if risky:
            asked = a.question(values) if a.question else f"{toolkit.TOOLS[tool].title}: {a.about}. Go ahead?"
            key = self.keep(self.proposals, {"action": "use_tool", "tool": tool, "act": act, "values": values})
            return self.send(
                f"⏸ {asked}",
                buttons=[[{"text": "✓ Do it", "callback_data": f"do:{key}"}, {"text": "✗ No", "callback_data": f"no:{key}"}]],
            )
        self.background(self._tool, tool, act, values)

    def alias(self, rest):
        """/tool alias: your short names · /tool alias pr = sheet.read sheet=prices · /tool alias pr off."""
        from walaa.tools import registry as toolkit

        rest = rest.strip()
        if not rest:
            return self.send("\n".join(tgflags.tool_guide()))
        m = re.match(r"^-*([^\s=]+)\s*(?:=\s*|\s+)?(.*)$", rest)
        name, what = m.group(1).lower(), m.group(2).strip()
        if what.lower() in ("off", "remove", "delete", "forget"):
            if name not in tgflags.mine():
                return self.send(f"You have no short name “{name}”. See them with /tool help")
            tgflags.save_mine(name, None)
            return self.send(f"✓ Forgot the short name {name}.")
        if not toolkit.ALIAS_RE.match(name) or name in tgflags.RESERVED or name in toolkit.TOOLS:
            return self.send("A short name is 1 to 20 small letters, digits, - or _, and not a tool's own name.")
        target, _, tail = what.partition(" ")
        if "." not in target:
            return self.send("Like this: /tool alias pr = sheet.read sheet=prices")
        tool, act = target.lower().split(".", 1)
        try:
            a = toolkit.get(tool, act, even_off=True)
        except toolkit.ToolError as err:
            return self.send(f"I can't: {err}. See /tools")
        try:
            preset, loose = parse_values(shlex.split(tail))
        except ValueError:
            return self.send("Check the quotes in that command.")
        wrong = [k for k in preset if k not in a.params] + loose
        if wrong:
            return self.send(f"{target} takes: {', '.join(f'{p}=…' for p in a.params)}")
        if len(tgflags.mine()) >= tgflags.MOST_MINE and name not in tgflags.mine():
            return self.send("You have 100 short names: forget one first (/tool alias <name> off).")
        tgflags.save_mine(name, f"{tool}.{act}", preset)
        self.send(
            f"✓ /tool use -{name} now does {tool}.{act}"
            + (" " + " ".join(f"{k}={v}" for k, v in preset.items()) if preset else "")
            + "."
        )

    def _tool(self, tool, act, values, approved=False):
        from walaa.tools import registry as toolkit

        try:
            result = toolkit.call(tool, act, values, approve=(lambda *a, **k: True) if approved else None)
        except toolkit.ToolError as err:
            return self.send(f"I couldn't: {err}")
        self.send(tool_text(f"{tool}.{act}", result))
        if isinstance(result, dict) and result.get("picture"):  # a tool that gives a picture back: it comes too
            self.send_file_picture(result["picture"], str(result.get("summary") or "")[:1000])

    def send_file_picture(self, path: str, caption: str = "") -> bool:
        """A picture of your folders (only those: files.resolve checks), as a photo. False when it can't."""
        from walaa.tools import pictures
        from walaa.tools.registry import ToolError

        try:
            p = pictures.picture({"path": path})
            data = p.read_bytes()
        except (ToolError, OSError, ValueError):
            return False
        try:
            self.api("sendPhoto", chat_id=self.chat_id(), caption=say(caption)[:1000], _files={"photo": (p.name, data)})
            return True
        except TelegramError:
            return False

    def cmd_top(self, rest):
        got = self.options("top", rest)
        if got is None:
            return None
        rest, opts = got
        words = rest.split()
        kind = next((w for w in words if not w.isdigit()), "")
        year = next((w for w in words if w.isdigit() and len(w) == 4), "")
        if not kind:
            return self.send("Which kind and year? Like: /top kdrama 2026 · /top anime 2025 · /top movie 2024")
        if opts.get("save"):
            from walaa.tools import sheets

            try:
                taken = sheets.sheet_path(opts["save"]).exists()
            except (ValueError, sheets.ToolError) as err:
                return self.send(f"I can't use that sheet name: {err}")
            if taken:  # never write over a sheet you have
                return self.send(f"You already have a sheet called “{opts['save']}”: choose another name.")
        self.send(f"🏆 Looking for the top {kind} {year}…")
        self.background(self._top, kind, year, opts)

    def _top(self, kind, year, opts=None):
        from walaa.tools import registry as toolkit

        opts = opts or {}
        values = {"kind": kind, "year": year, "count": int(opts.get("count") or 10)}
        if opts.get("deep"):
            values["deep"] = "yes"
        if opts.get("save"):
            values["sheet"] = opts["save"]
        if opts.get("votes") is not None:
            values["min_votes"] = opts["votes"]
        try:
            top = toolkit.call("titles", "top", values)
        except toolkit.ToolError as err:
            return self.send(f"I couldn't: {err}")
        if opts.get("save") and top:
            self.send(f"💾 Saved in the sheet “{opts['save']}” (data/sheets/{opts['save']}.csv, opens in Excel).")
        if not top:
            return self.send("Nothing rated enough for that year yet.")
        lines = [
            f"{t['rank']}. {t['title']} ({t['year']}) ★{t['score']} · {t['votes']:,} votes"
            + (f"\n   {t['genres']}" if t["genres"] else "")
            + (f"\n   💬 {t['review']}" if t.get("review") else "")
            + f"\n   {t['url']}"
            for t in top
        ]
        k, y = top[0]["source"], top[0]["year"]
        name = f"top {kind} {y}"[:60]
        save = self.keep(self.proposals, {"action": "save_top", "kind": kind, "year": y, "sheet": name})
        daily = self.keep(
            self.proposals,
            {
                "action": "write_bloc",
                "text": f"every day at 9, get the top 10 {kind} of {y} with the titles tool, with deep = yes, "
                f'save the table in the sheet "{name}", and tell me which titles are new in the top 10 since yesterday',
            },
        )
        self.send(
            f"🏆 Top {kind} {y} (ratings from {k}):\n\n" + "\n\n".join(lines),
            buttons=[
                [
                    {"text": "💾 Save as a table", "callback_data": f"do:{save}"},
                    {"text": "⏰ Every day", "callback_data": f"do:{daily}"},
                ]
            ],
        )

    def cmd_youtube(self, rest):
        got = self.options("youtube", rest)
        if got is None:
            return None
        rest, opts = got
        words = " ".join(rest.split())
        if len(words) < 2:
            return self.send("What should I look for? Like: /youtube top 10 anime 2026")
        self.send(f"▶ Looking on YouTube for “{words[:100]}”…")
        self.background(self._youtube, words[:200], opts)

    def _youtube(self, words, opts=None):
        from walaa.tools import registry as toolkit

        opts = opts or {}
        values = {"query": words, "count": int(opts.get("count") or 10)}
        if opts.get("order") or opts.get("new"):
            values["order"] = opts.get("order") or "date"
        try:
            videos = toolkit.call("youtube", "search", values)
        except toolkit.ToolError as err:
            return self.send(f"I couldn't: {err}")
        if not videos:
            return self.send("YouTube found nothing for that. Try other words.")
        lines = [
            f"{v['rank']}. {v['title']}"
            + (f" — {v['channel']}" if v["channel"] else "")
            + (f" ({v['duration']})" if v["duration"] else "")
            + f"\n{v['url']}"
            for v in videos
        ]
        key = self.keep(
            self.proposals,
            {
                "action": "write_bloc",
                "text": f"every morning at 9, search YouTube for {words} and tell me the top 10 videos, and say which ones are new since yesterday",
            },
        )
        self.send("\n\n".join(lines), buttons=[[{"text": "⏰ Every morning, tell me what's new", "callback_data": f"do:{key}"}]])

    def cmd_search(self, rest):
        from walaa.tools.web import search_ready

        got = self.options("search", rest)
        if got is None:
            return None
        words, opts = got
        if len(words) < 2:
            return self.send("What should I search for? Like:\n/search Morocco football --news --time day")
        ready, why = search_ready()
        if not ready:
            return self.send(f"I can't search yet: {why}.")
        if opts.get("answer") and not settings.ai_ready():
            return self.send(
                "An answer needs an AI: on your computer, Walaa → Settings → AI. Without --answer I list the results."
            )
        self.background(self._search, words[:300], opts)

    def _search(self, words, opts):
        from walaa.tools import registry as toolkit

        query = words + (f" site:{opts['site']}" if opts.get("site") else "")
        common = {k: opts[k] for k in ("time", "lang") if opts.get(k)}
        try:
            if opts.get("answer"):
                got = toolkit.call("web", "answer", {"query": query, **common})
                sources = [f"[{s['n']}] {s['title']}\n{s['url']}" for s in got.get("sources") or []]
                return self.send(f"💡 {got.get('answer') or ''}".strip() + ("\n\n" + "\n".join(sources) if sources else ""))
            tab = next((k for k in ("images", "news", "videos") if opts.get(k)), "all")
            rows = toolkit.call("web", "search", {"query": query, "tab": tab, "page": int(opts.get("page") or 1), **common})
        except toolkit.ToolError as err:
            return self.send(f"I couldn't: {err}")
        rows = rows[: int(opts.get("count") or 8)]
        if not rows:
            return self.send("Nothing found. Try other words, or fewer options.")
        if tab == "images":
            media = [
                {"type": "photo", "media": pic, "caption": f"{r['rank']}. {r['title']}\n{r['url']}"[:1000]}
                for r in rows
                if (pic := str(r.get("image") or r.get("thumb") or "")).startswith(("https://", "http://"))
            ][:MAX_PICTURES]
            if media:
                return self.send_album(media)
        lines = [f"🔎 {words}" + (f" · {tab}" if tab != "all" else "")]
        for r in rows:
            meta = " · ".join(str(r[k]) for k in ("source", "date", "duration") if r.get(k))
            lines += ["", f"{r['rank']}. {r['title']}" + (f" ({meta})" if meta else "")]
            if r.get("snippet"):
                lines.append(f"   {' '.join(str(r['snippet']).split())[:220]}")
            lines.append(f"   {r['url']}")
        self.send("\n".join(lines))

    # ---- loops

    def poll_updates(self):
        backoff = 2
        while not self.stop_event.is_set():
            try:
                params = {"timeout": 25, "allowed_updates": ["message", "callback_query"]}
                if self.offset is not None:
                    params["offset"] = self.offset
                updates = self.api("getUpdates", **params)
                backoff = 2
                BOT["problem"] = None
            except TelegramError as err:
                text = str(err)
                if "webhook is active" in text:
                    # Messages go to another service; say so in Settings once, then check now and then.
                    if settings.load()["telegram"].get("webhook") in (None, "another service"):
                        try:
                            host = webhook_host(self.api("getWebhookInfo"))
                        except TelegramError:
                            host = None
                        settings.update("telegram", webhook=host or "another service")
                    BOT["problem"] = "webhook"
                    self.stop_event.wait(30)
                    continue
                BOT["problem"] = "other-copy" if "terminated by other getUpdates" in text else text
                print(f"[telegram] {text}", flush=True)
                self.stop_event.wait(backoff)
                backoff = min(backoff * 2, 60)
                continue
            if self.stop_event.is_set():
                break  # leave them unconfirmed for the next bot
            for u in updates:
                self.offset = u["update_id"] + 1
                try:
                    self.handle(u)
                except Exception as err:
                    print(f"[telegram] couldn't handle a message: {err}", flush=True)

    def poll_approvals(self):
        while not self.stop_event.wait(2):
            try:
                self.check_approvals()
            except Exception as err:
                print(f"[telegram] {err}", flush=True)
                self.stop_event.wait(10)


BOT = {"bot": None, "problem": None}


def start():
    token = vault.get(VAULT_KEY)
    if not token or BOT["bot"]:
        return
    from walaa.skills import schedules

    if not settings.load()["telegram"].get("botName"):  # a token from .env: learn the bot's name once
        try:
            settings.update("telegram", botName=call(token, "getMe").get("username"))
        except TelegramError as err:
            print(f"[telegram] the token in .env didn't work: {err}", flush=True)
            return

    bot = Bot(token)
    BOT["bot"] = bot
    schedules.LISTENERS.append(bot.on_run_end)
    threading.Thread(target=bot.poll_updates, daemon=True, name="telegram-updates").start()
    threading.Thread(target=bot.poll_approvals, daemon=True, name="telegram-approvals").start()
    print(f"[telegram] listening as @{settings.load()['telegram'].get('botName')}", flush=True)


def stop():
    bot = BOT["bot"]
    if not bot:
        return
    from walaa.skills import schedules

    bot.stop_event.set()
    if bot.on_run_end in schedules.LISTENERS:
        schedules.LISTENERS.remove(bot.on_run_end)
    BOT["bot"] = None
    BOT["problem"] = None


def restart():
    stop()
    start()
