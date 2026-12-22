"""Post to a Telegram channel or a Discord channel: always with your yes, never on its own.

Telegram channel: uses your Walaa Telegram bot (its token is already in the vault); add the bot
to your channel as an admin that may post. Discord: paste a channel webhook address (Server
Settings → Integrations → Webhooks). Only official APIs; nothing here reads or logs in to an account.

Safety: every post shows you its full text and waits for your yes; a Discord webhook may only go
to discord.com; Discord posts can never ping @everyone, @here, roles or people."""

import re

import httpx

from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, register

TELEGRAM_KEY = "telegram_token"  # the same key the Telegram bot uses
DISCORD_KEY = "discord_webhook"
DISCORD_HOOK = re.compile(
    r"https://(?:discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)/api/webhooks/\d+/[\w-]+"
)
CHANNEL = re.compile(r"@[A-Za-z][A-Za-z0-9_]{3,31}|-100\d{5,20}")
TIMEOUT = httpx.Timeout(20.0, connect=10.0)


def _secret(name: str) -> str:
    from walaa.core import vault

    return vault.get(name) or ""


def _text(values: dict, limit: int) -> str:
    text = str(values.get("text") or "").strip()
    if not text:
        raise ToolError("there's nothing to post: give it some text")
    if len(text) > limit:
        raise ToolError(f"that's {len(text)} characters; a post may have at most {limit}")
    return text


def _https(url: str, what: str) -> str:
    url = str(url or "").strip()
    if url and not url.startswith("https://"):
        raise ToolError(f"the {what} must be an https:// address")
    return url


def _shown(text: str) -> str:
    return text if len(text) <= 600 else text[:600] + "…"


# --- Telegram channel ---


def channel_ready() -> tuple[bool, str]:
    if not _secret(TELEGRAM_KEY):
        return False, "set up the Telegram bot first (Settings → Telegram), then add it to your channel as an admin"
    return True, ""


def channel_of(values: dict) -> str:
    channel = str(values.get("channel") or "").strip()
    if not CHANNEL.fullmatch(channel):
        raise ToolError("the channel is its @name (like @my_news) or its -100… id")
    return channel


def channel_question(values: dict) -> str:
    photo = f"\nWith the picture: {values.get('photo')}" if values.get("photo") else ""
    return f"Post this to the Telegram channel {values.get('channel')}?{photo}\n\n{_shown(str(values.get('text') or ''))}"


def channel_post(values: dict) -> dict:
    channel = channel_of(values)
    photo = _https(values.get("photo"), "picture")
    text = _text(values, 1024 if photo else 4096)
    token = _secret(TELEGRAM_KEY)
    if photo:
        method, body = "sendPhoto", {"chat_id": channel, "photo": photo, "caption": text}
    else:
        method, body = "sendMessage", {"chat_id": channel, "text": text}
    try:
        r = httpx.post(f"{address('telegram.api')}/bot{token}/{method}", json=body, timeout=TIMEOUT)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise ToolError(f"Telegram didn't answer: {type(e).__name__}") from e
    if not data.get("ok"):
        why = str(data.get("description") or f"error {r.status_code}")
        if "not enough rights" in why or "chat not found" in why:
            why += " (is the bot an admin of that channel, allowed to post?)"
        raise ToolError(f"Telegram said no: {why}")
    msg = data.get("result") or {}
    out = {"posted": True, "channel": channel, "id": msg.get("message_id")}
    if channel.startswith("@") and msg.get("message_id"):
        out["link"] = f"https://t.me/{channel[1:]}/{msg['message_id']}"
    return out


# --- Discord ---


def discord_ready() -> tuple[bool, str]:
    hook = _secret(DISCORD_KEY)
    if not hook:
        return False, "paste a Discord channel webhook address here (Server Settings → Integrations → Webhooks)"
    if not DISCORD_HOOK.fullmatch(hook.strip()):
        return False, "that webhook isn't a discord.com webhook address: paste it again"
    return True, ""


def discord_question(values: dict) -> str:
    name = f" as “{values.get('name')}”" if values.get("name") else ""
    return f"Post this to your Discord channel{name}?\n\n{_shown(str(values.get('text') or ''))}"


def discord_post(values: dict) -> dict:
    hook = _secret(DISCORD_KEY).strip()
    if not DISCORD_HOOK.fullmatch(hook):
        raise ToolError("the Discord webhook must be a discord.com webhook address")
    text = _text(values, 2000)
    body = {"content": text, "allowed_mentions": {"parse": []}}  # never pings anyone
    name = str(values.get("name") or "").strip()
    if name:
        if len(name) > 80 or "discord" in name.lower():
            raise ToolError("the name may have at most 80 characters and can't contain “discord”")
        body["username"] = name
    try:
        r = httpx.post(hook, params={"wait": "true"}, json=body, timeout=TIMEOUT, follow_redirects=False)
    except httpx.HTTPError as e:
        raise ToolError(f"Discord didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        try:
            why = r.json().get("message") or ""
        except ValueError:
            why = ""
        raise ToolError(f"Discord said no ({r.status_code}){': ' + why if why else ''}")
    try:
        msg = r.json()
    except ValueError:
        msg = {}
    return {"posted": True, "id": msg.get("id"), "channel": msg.get("channel_id")}


register(
    Tool(
        "channel",
        "Telegram channel",
        "Post to your Telegram channel through your Walaa bot (an admin of the channel). Every post waits for your yes.",
        channel_ready,
    ).add(
        Action(
            "post",
            "post text (or a picture with a caption) to your Telegram channel",
            {
                "channel": "its @name or -100… id",
                "text": "what to post (up to 4096 characters, 1024 with a picture)",
                "photo": "an https:// picture address (optional)",
            },
            channel_post,
            required=("channel", "text"),
            risky=True,
            question=channel_question,
        )
    )
)

register(
    Tool(
        "discord",
        "Discord",
        "Post to a Discord channel through its webhook. Never pings @everyone or anyone; every post waits for your yes.",
        discord_ready,
        key={
            "name": DISCORD_KEY,
            "label": "Discord channel webhook address",
            "help": "https://support.discord.com/hc/en-us/articles/228383668",
        },
    ).add(
        Action(
            "post",
            "post a message to your Discord channel",
            {"text": "what to post (up to 2000 characters)", "name": "the name it posts as (optional)"},
            discord_post,
            required=("text",),
            risky=True,
            question=discord_question,
        )
    )
)
