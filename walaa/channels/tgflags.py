"""Options for the Telegram commands, and the help of each one.

/find used iPhone 13 --max 4000 --in Casablanca --sort cheapest --images
/find --help        what /find can do, its options and examples (also: /help find)

An option is --name, --name value or --name=value (a value with spaces in "quotes"). Words that
aren't options stay the command's words, in their order. Only the options a command knows are taken:
an unknown one is reported, never guessed.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass, field

from walaa import DATA
from walaa.core.store import read_json, write_json

TOKEN = re.compile(r'"[^"]*"|“[^”]*”|\S+')
OPTION = re.compile(r"^(?:--([A-Za-z][\w-]*)|-([A-Za-z?]))(?:=(.*))?$")
HELP_NAMES = ("help", "h", "?")


@dataclass
class Opt:
    name: str
    about: str
    kind: str = "yes"  # yes (no value), text, number, choice
    example: str = ""  # the value shown in the help: --max 4000
    also: tuple = ()  # other names: --budget is --max
    choices: dict = field(default_factory=dict)  # word written -> value meant
    least: float = 1
    most: float = 1_000_000
    many: bool = False  # may be given more than once (the values are kept in a list)


@dataclass
class Command:
    name: str
    usage: str
    about: str
    options: list = field(default_factory=list)
    examples: list = field(default_factory=list)
    extra: list | Callable[[], list] = field(default_factory=list)  # more lines at the end of its help (or made then)

    def find(self, written: str) -> Opt | None:
        w = written.lower()
        return next((o for o in self.options if w == o.name or w in o.also), None)


class Problem(ValueError):
    pass


def unquote(token: str) -> str:
    if len(token) >= 2 and (token[0], token[-1]) in (('"', '"'), ("“", "”")):
        return token[1:-1]
    return token


def number_of(text: str) -> float | None:
    t = text.strip().lower().replace(",", "").replace(" ", "")
    scale = 1
    if t.endswith("k"):
        t, scale = t[:-1], 1000
    try:
        n = float(t) * scale
    except ValueError:
        return None
    return int(n) if n == int(n) else n


def parse(rest: str, command: Command) -> tuple[str, dict]:
    """The command's own words, and its options: {"max": 4000, "images": True}. --help gives {"help": True}.
    Raises Problem (with a message to send) for an unknown option or a wrong value."""
    tokens = TOKEN.findall(rest or "")
    words, values = [], {}
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        m = OPTION.match(tok)
        if not m:
            words.append(tok)
            i += 1
            continue
        written = m.group(1) or m.group(2)
        given = m.group(3)
        if written.lower() in HELP_NAMES:
            values["help"] = True
            i += 1
            continue
        opt = command.find(written)
        if opt is None:
            raise Problem(f"I don't know --{written} for /{command.name}: add --help to see its options")
        i += 1
        if opt.kind == "yes":
            if given is not None and given.lower() in ("no", "false", "0", "off"):
                values[opt.name] = False
            else:
                values[opt.name] = True
            continue
        if given is None:
            if i >= len(tokens) or OPTION.match(tokens[i]):
                raise Problem(f"--{opt.name} needs a value, like: {sample(opt)}")
            given = tokens[i]
            i += 1
        value = unquote(given).strip()
        if opt.kind == "number":
            n = number_of(value)
            if n is None or not opt.least <= n <= opt.most:
                raise Problem(f"--{opt.name} takes a number from {int(opt.least)} to {int(opt.most)}, like: {sample(opt)}")
            value = n
        elif opt.kind == "choice":
            meant = opt.choices.get(value.lower())
            if meant is None:
                raise Problem(f"--{opt.name} is one of: {', '.join(dict.fromkeys(opt.choices))}")
            value = meant
        elif not value:
            raise Problem(f"--{opt.name} needs a value, like: {sample(opt)}")
        if opt.many:
            values.setdefault(opt.name, []).append(value)
        else:
            values[opt.name] = value
    return " ".join(words), values  # as written: /run and /bloc read name="two words" themselves


def sample(o: Opt) -> str:
    return f"--{o.name}" + (f" {o.example}" if o.kind != "yes" and o.example else "")


def help_text(command: Command) -> str:
    lines = [f"/{command.name} {command.usage}".rstrip(), command.about]
    if command.options:
        lines += ["", "Options:"]
        for o in command.options:
            lines.append(f"  {sample(o)} – {o.about}")
    if command.examples:
        lines += ["", "Examples:"] + [f"  {e}" for e in command.examples]
    extra = command.extra() if callable(command.extra) else command.extra
    if extra:
        lines += [""] + extra
    return "\n".join(lines)


def about_lines() -> list[str]:
    """Every line of every help that is words, not a command (each has an Arabic translation)."""
    out = []
    for c in COMMANDS.values():
        out.append(c.about)
        out += [f"  {sample(o)} – {o.about}" for o in c.options]
    return out


# /tool's short names: /tool use -yt "lofi" is /tool use youtube.search "lofi". A name with values (news)
# also sets them; values you write win. Only tools that are there work (a store tool once added).
SHORT = {
    "yt": ("youtube.search", {}),
    "video": ("youtube.video", {}),
    "s": ("web.search", {}),
    "news": ("web.search", {"tab": "news"}),
    "pics": ("web.search", {"tab": "images"}),
    "ask": ("web.answer", {}),
    "read": ("web.read", {}),
    "wiki": ("wikipedia.summary", {}),
    "map": ("maps.find", {}),
    "gh": ("github.search", {}),
    "top": ("titles.top", {}),
    "note": ("notes.write", {}),
    "notes": ("notes.read", {}),
    "todo": ("lists.add", {}),
    "list": ("lists.read", {}),
    "sheets": ("sheet.list", {}),
}


MINE = DATA / "tool-aliases.json"  # the short names you made: /tool alias pr = sheet.read sheet=prices
RESERVED = {"alias", "use", "run", "tool", "do", "help", "all"}
MOST_MINE = 100


def mine() -> dict:
    got = read_json(MINE, {}) or {}
    return {k: (v[0], dict(v[1])) for k, v in got.items() if isinstance(v, list) and len(v) == 2 and isinstance(v[1], dict)}


def save_mine(name: str, target: str | None, preset: dict | None = None) -> None:
    """Keep (or with target None, forget) one of your short names."""
    have = mine()
    if target is None:
        have.pop(name, None)
    else:
        have[name] = (target, dict(preset or {}))
    write_json(MINE, {k: [v[0], v[1]] for k, v in have.items()})


def from_tools() -> dict:
    """The short names that tools, connectors and plugins give their actions in their files."""
    from walaa.tools import registry

    return {k: (v, {}) for k, v in registry.aliases().items()}


def resolve(name: str):
    """(tool.action, values) for a short name, or None. Yours first, then Walaa's, then the tools' own."""
    n = (name or "").lower()
    for table in (mine(), SHORT, from_tools()):
        if n in table:
            return table[n]
    return None


def _pairs(table: dict) -> list[str]:
    return [f"{k} = {v[0]}" + (" " + " ".join(f"{a}={b}" for a, b in v[1].items()) if v[1] else "") for k, v in table.items()]


def short_map() -> dict:
    """tool.action -> its short names (yours first, then Walaa's, then the tools' own)."""
    short: dict = {}
    for table in (mine(), SHORT, from_tools()):
        for k, (target, _) in table.items():
            if k not in short.get(target, []):
                short.setdefault(target, []).append(k)
    return short


def not_ready(tools: list) -> list[str]:
    off = [t["title"] for t in tools if not t["ready"]]
    return ["", "○ To set up on your computer (Tools): " + ", ".join(off)] if off else []


def tool_guide() -> list[str]:
    """/tool help: the tools ready now (new ones too) and the short names of their actions."""
    from walaa.tools import registry

    short, tools = short_map(), registry.describe()
    lines = ["Short names of each ready tool:", ""]
    for t in tools:
        if t["ready"]:
            acts = [a["name"] + "".join(f" -{s}" for s in short.get(f"{t['name']}.{a['name']}", [])) for a in t["actions"]]
            lines.append(f"✓ {t['name']}: {', '.join(acts)}")
    lines += not_ready(tools)
    if mine():
        lines += ["", "Yours: " + ", ".join(_pairs(mine()))]
    lines += [
        "",
        'Use one: /tool use -yt "lofi music"',
        "What a tool takes: /tools youtube",
        "Make your own: /tool alias pr = sheet.read sheet=prices · forget it: /tool alias pr off",
    ]
    return lines


TIME = {"day": "day", "today": "day", "24h": "day", "week": "week", "month": "month", "year": "year"}

COMMANDS = {
    c.name: c
    for c in [
        Command(
            "find",
            "<what you want>",
            "Search the web for offers: prices, sellers and a best pick (uses the AI of Settings).",
            [
                Opt("max", "your budget: offers above it are marked", "number", "4000", ("budget", "under")),
                Opt("in", "where: a city or an area", "text", "Rabat", ("near", "location", "city")),
                Opt("need", "what matters to you (more than one is fine)", "text", '"warranty"', ("must",), many=True),
                Opt("used", "used or second hand only"),
                Opt("new", "new only"),
                Opt("site", "prefer this site", "text", "avito.ma", ("from",)),
                Opt(
                    "sort",
                    "best (the default), cheapest, rating or closest",
                    "choice",
                    "cheapest",
                    choices={
                        "best": "best fit",
                        "cheapest": "cheapest first",
                        "cheap": "cheapest first",
                        "price": "cheapest first",
                        "rating": "best rated first",
                        "rated": "best rated first",
                        "closest": "closest to me first",
                        "near": "closest to me first",
                    },
                ),
                Opt("count", "how many to list (8 if left out)", "number", "12", ("n", "top"), most=20),
                Opt("images", "also send their pictures", also=("i", "image", "pics", "pic", "photos", "photo")),
            ],
            [
                "/find used iPhone 13 --max 4000 --in Casablanca --sort cheapest",
                '/find desk lamp --need "warm light" --need "USB" --images',
                "/find PS5 --new --site jumia.ma --count 5",
            ],
        ),
        Command(
            "search",
            "<words>",
            "A quick web search, no AI: titles, links and a line of each (needs a search engine in Settings).",
            [
                Opt("news", "news only"),
                Opt("images", "pictures: sent as an album", also=("i", "pics", "photos")),
                Opt("videos", "videos only"),
                Opt("time", "only recent ones: day, week, month or year", "choice", "week", ("recent",), choices=TIME),
                Opt("site", "only this site", "text", "hespress.com"),
                Opt("lang", "a language code: en, ar, fr…", "text", "ar", ("language",)),
                Opt("page", "which page of results (1 to 10)", "number", "2", most=10),
                Opt("count", "how many to list (8 if left out)", "number", "15", ("n",), most=20),
                Opt("answer", "a short answer with its sources, written by the AI", also=("a", "ai")),
            ],
            [
                "/search Morocco football --news --time day",
                "/search PS5 price --site avito.ma --count 15",
                "/search what is the VAT rate in Morocco --answer",
                "/search red sneakers --images",
            ],
        ),
        Command(
            "youtube",
            "<what>",
            "The top videos on YouTube, as a list.",
            [
                Opt("count", "how many (1 to 30, 10 if left out)", "number", "5", ("n",), most=30),
                Opt(
                    "order",
                    "relevance, date, views or rating (date, views and rating need a YouTube key)",
                    "choice",
                    "views",
                    ("sort",),
                    choices={
                        "relevance": "relevance",
                        "date": "date",
                        "newest": "date",
                        "views": "viewCount",
                        "popular": "viewCount",
                        "rating": "rating",
                    },
                ),
                Opt("new", "the newest first (like --order date)", also=("latest",)),
            ],
            ["/youtube lofi music --count 5", "/youtube iPhone 17 review --new"],
        ),
        Command(
            "top",
            "<kind> [year]",
            "The best titles of a year by rating: anime, kdrama, cdrama, jdrama, series, movie.",
            [
                Opt("count", "how many (1 to 50, 10 if left out)", "number", "20", ("n",), most=50),
                Opt("deep", "also read reviews and say what people think (slower, uses the AI)"),
                Opt("save", "save the table as a sheet with this name", "text", '"top anime"', ("sheet",)),
                Opt("votes", "the fewest votes that count fully", "number", "5000", ("min-votes",), least=0),
            ],
            ["/top kdrama 2026", "/top anime 2025 --count 20 --deep", '/top movie 2024 --save "movies 2024"'],
        ),
        Command(
            "history",
            "[skill]",
            "The last runs of your skills.",
            [
                Opt("count", "how many (8 if left out)", "number", "20", ("n",), most=50),
                Opt("failed", "only the ones that failed or stopped", also=("errors",)),
            ],
            ["/history --failed", "/history price-watch --count 20"],
        ),
        Command(
            "searches",
            "",
            "Your last searches made with /find.",
            [
                Opt("count", "how many (8 if left out)", "number", "15", ("n",), most=30),
                Opt("show", "send that search's results again (1 is the last one)", "number", "1", ("open",), most=30),
            ],
            ["/searches", "/searches --show 1"],
        ),
        Command(
            "run",
            "<skill> [name=value …]",
            "Run a skill now. Risky steps still wait for your OK.",
            [
                Opt("show", "show the browser on the computer while it runs", also=("visible",)),
                Opt("wait", "how many minutes a step may wait for your OK (30 if left out)", "number", "60", most=240),
            ],
            ['/run price-watch product="PS5 slim"', "/run find-anime search=naruto --show"],
        ),
        Command(
            "bloc",
            "<name> [name=value …]",
            "Run one of your blocs. Steps that send, post, pay or delete still wait for your OK.",
            [
                Opt("check", "only check it, don't run it"),
                Opt("try", "try it reading only: nothing is sent or changed", also=("dry",)),
                Opt("text", "show its text", also=("show", "code")),
            ],
            ["/bloc shop-demo", "/bloc price-watch product=PS5 --try", "/bloc price-watch --text"],
        ),
        Command(
            "make",
            "<describe a job>",
            "I ask what I need, write a bloc and try it reading only; you Save it with one tap.",
            [Opt("now", "don't ask me questions: write it at once", also=("no-questions", "quick"))],
            ["/make every morning at 8 search PS5 offers in Rabat and tell me the cheapest --now"],
        ),
        Command(
            "skills",
            "[word]",
            "Your skills, with Run buttons. A word shows only the skills that have it.",
            [],
            ["/skills", "/skills invoice"],
        ),
        Command(
            "blocs",
            "[word]",
            "Your blocs, with Run buttons. A word shows only the blocs that have it.",
            [Opt("errors", "only the blocs that have an error", also=("broken",))],
            ["/blocs", "/blocs price", "/blocs --errors"],
        ),
        Command(
            "tool",
            'use -<short name> "words" [name=value …]',
            "Use a tool now. What sends, posts, pays or deletes waits for your tap.",
            [],
            [
                '/tool use -yt "lofi music"',
                '/tool use calc "10 + 4"',
                '/tool use notepad "buy milk"',
                '/tool do "write my shopping list in Notepad"',
                "/tool help",
            ],
            ["Every tool and its short names: /tool help"],
        ),
        Command(
            "tools",
            "[tool]",
            "The tools Walaa can use. A tool's name shows what it does and the values it takes.",
            [Opt("ready", "only the tools that are ready")],
            ["/tools --ready", "/tools youtube"],
        ),
        Command(
            "schedule",
            "<skill> <weekdays|daily|monday…> <09:00> [name=value …]",
            "Run a skill on a schedule (the computer and Walaa must be on then).",
            [],
            ["/schedule price-watch weekdays 09:00", "/schedule backup friday 18:30"],
        ),
        Command("schedules", "", "Your schedules, with their ids.", [], ["/schedules"]),
        Command("unschedule", "<id>", "Remove a schedule (its id is in /schedules).", [], ["/unschedule 3f2a1b"]),
        Command("status", "", "What's running and what needs you.", [], ["/status"]),
        Command("stop", "", "Stop the skill or blocs running now.", [], ["/stop"]),
        Command("approvals", "", "Ask again about the steps waiting for your OK.", [], ["/approvals"]),
        Command(
            "open",
            "<site> [what]",
            "Open a site on your computer.",
            [],
            ["/open youtube lofi", "/open maps café Rabat", "/open https://example.com"],
        ),
        Command(
            "openwith",
            "[kind] [app]",
            "Which app opens each kind of file.",
            [],
            ["/openwith", "/openwith docx word", "/openwith txt default"],
        ),
        Command(
            "teach",
            "<describe a task>",
            "Plan a new task to show me in Chrome on your computer.",
            [],
            ["/teach every Monday I email clients with unpaid invoices"],
        ),
        Command(
            "ask",
            "<anything>",
            "Say it in your own words: I propose one thing and wait for your tap.",
            [],
            ["/ask run my price watch"],
        ),
    ]
}
COMMANDS["use"] = COMMANDS["tool"]  # /use -yt … is the same as /tool use -yt …
