"""Tools Walaa can use: YouTube, the web, the browser, spreadsheets… one list for blocs,
the small agent, Telegram and the dashboard.

A tool has actions. Each action says what it needs (its values) and whether it is
risky (sends, pays, deletes, publishes…): a risky action only runs after an explicit
yes from you, asked through the `approve` function the caller passes in.

Anyone can add a tool without code: a connector to a web API (walaa/tools/connectors.py,
made in the app's Tools page). To add a tool in Python (Excel, Google Sheets…): make a module in walaa/tools/ that builds a Tool
with its actions and calls register(), and add it to BUILT_IN below. It then shows up
everywhere by itself: Settings, the bloc reference the AI writes from, the agent,
Telegram /tools and Claude Desktop."""

import re
from collections.abc import Callable
from dataclasses import dataclass, field


class ToolError(Exception):
    """A tool couldn't do it; the message is for a person. `code` says what kind of problem it is
    (see CODES), for programs such as Claude: "" lets error_code() work it out from the message."""

    def __init__(self, message="", code: str = ""):
        super().__init__(message)
        self.code = code


# What went wrong, for programs (Claude Desktop): each with what to do next.
CODES = {
    "missing_value": "Give the value it names (list_tools shows each action's values).",
    "invalid_value": "Use only the values the action takes (list_tools shows them).",
    "unknown_tool": "list_tools shows the tools there are.",
    "unknown_action": "list_tools shows what each tool can do.",
    "needs_key": "The person adds the key in Tools (Walaa dashboard); it never goes through Claude.",
    "not_ready": "The person sets it up in Tools (Walaa dashboard).",
    "not_allowed": "The person allows it in Tools (for folders: Tools → Files; files.folders lists the allowed ones).",
    "not_found": "Check the name: the list of what there is is in the Walaa dashboard.",
    "needs_approval": "This step needs the person's OK: only a bloc's “ask me”, the dashboard or Telegram can ask for it.",
    "switched_off": "The person switches it on in Tools.",
    "upstream_error": "The site or service didn't answer well: try again later or with other values.",
    "timeout": "It took too long: try again, maybe with fewer results.",
    "internal": "Something went wrong inside Walaa: the details are in its server log.",
}
_GUESS = [
    ("needs_key", r"\bkey\b.*(paste|add|set|settings|tools)|needs its .*key|didn't accept the key"),
    ("not_allowed", r"isn't one of your folders|not allowed|allow (it|the|them)|isn't an app walaa knows|never "),
    (
        "not_found",
        r"there's no (list|note|sheet|skill|bloc|file|folder|such)|^no (skill|bloc|list|note) called|not found|doesn't exist|isn't there",
    ),
    ("missing_value", r"\bneeds \w+( and \w+)*$|say (what|which)|is missing|give (it|the)|which keys\?"),
    ("timeout", r"timed? ?out|took too long"),
]


def error_code(err: Exception) -> str:
    """The code of an error: the one it carries, or a careful guess from its words."""
    code = getattr(err, "code", "")
    if code:
        return code
    if not isinstance(err, ToolError):
        name = type(err).__name__.lower()
        return "timeout" if "timeout" in name else "upstream_error" if "http" in name or "connect" in name else "internal"
    text = str(err).lower()
    return next((c for c, pattern in _GUESS if re.search(pattern, text)), "upstream_error")


@dataclass
class Action:
    name: str
    about: str
    params: dict  # value name -> what it is ("" = optional, any text)
    run: Callable[[dict], object]
    required: tuple = ()
    risky: bool = False  # sends, pays, deletes, publishes…: needs your yes every time
    any_values: str = ""  # when other values are welcome too, what they become ("columns")
    # The address it would use for these values, worked out without calling anything (shown as you type).
    preview: Callable[[dict], str | None] | None = None
    live: bool = False  # only reads and is quick: the Tools page may run it as you type
    # When asking depends on the values (an SSH command on the server's allow-list doesn't ask).
    needs_ok: Callable[[dict], bool] | None = None
    question: Callable[[dict], str] | None = None  # what to ask, in place of the action's "about"
    owner_only: bool = False  # only an owner may answer (SSH commands)
    kind: str = ""  # read, create, update, delete or send ("" = worked out from the name, see kind_of)
    options: dict = field(default_factory=dict)  # value -> the words it takes (a connector's, from its file)
    # When it answers a search on the Search page (a connector's "search", walaa/find/toolanswers.py).
    search: dict | None = None
    # Its answer cut to the useful fields, for Claude (use_tool without raw); blocs get it all.
    short: Callable[[object], object] | None = None
    alias: str = ""  # a short name for Telegram's /tool (yt for youtube.search), from its file


@dataclass
class Tool:
    name: str
    title: str
    about: str
    status: Callable[[], tuple[bool, str]]  # (ready?, what to do if not)
    actions: dict = field(default_factory=dict)
    key: dict | None = None  # {"name", "label", "help"}: a key you paste in Settings → Tools, kept in the vault
    # What a value may be, to pick from a list in the editor (the apps you allowed, a window's buttons…):
    # choices(param, values) -> {"choices": [{"value", "label"?, "risky"?}], "hint"?, "open"?}. Only reads.
    choices: Callable[[str, dict], dict] | None = None
    choice_params: tuple = ()
    # A tool that works only in part without its key (Top titles: anime yes, dramas no): what works
    # and what doesn't yet, {"why", "works", "needsKey"}; None when it all works.
    partly: Callable[[], dict | None] | None = None
    # The account it uses and the permissions it needs: ("google", (scope, …)), walaa/core/connections.py
    account: tuple | None = None
    icon: str = ""  # its logo: a slug in walaa/icons/brands.json (github); walaa/core/icons.py

    def add(self, action: Action):
        self.actions[action.name] = action
        return self


TOOLS: dict[str, Tool] = {}

# What an action does, so you can switch each one on or off in Tools (Gmail: read on, send off).
KINDS = ("read", "create", "update", "delete", "send")
# An action's kind from the first word of its name, when it doesn't say.
NAME_KINDS = {
    "read": "search video read list top servers find windows describe detect similar web projects posts summary now days open get status",
    "create": "add save write append create copy download word excel segment new make",
    "update": "mark move type click keys run deploy set edit rename update",
    "delete": "delete remove trash clear",
    "send": "send post photo publish email reply",
}
_BY_WORD = {w: k for k, words in NAME_KINDS.items() for w in words.split()}


def kind_of(a: Action) -> str:
    if a.kind in KINDS:
        return a.kind
    guess = _BY_WORD.get(a.name.split("_")[0])
    return guess or ("send" if a.risky else "read")


def off() -> set:
    """The actions you switched off in Tools ("gmail.send"): nothing can use them until you switch them on."""
    from walaa.core import settings

    return set(settings.load()["actions"].get("off") or [])


def set_on(tool: str, action: str, on: bool) -> dict:
    a = get(tool, action, even_off=True)
    from walaa.core import settings

    name = f"{tool}.{a.name}"
    now = (off() - {name}) if on else (off() | {name})
    settings.update("actions", off=sorted(now))
    return {"tool": tool, "action": a.name, "on": name not in now}


def register(tool: Tool) -> Tool:
    TOOLS[tool.name] = tool
    return tool


ALIAS_RE = re.compile(r"^[a-z][a-z0-9_-]{0,19}$")


def aliases() -> dict:
    """The short names tools give their actions: {"wiki": "wikipedia.summary"} (switched off ones left out)."""
    gone = off()
    out = {}
    for t in list(TOOLS.values()):  # a copy: installing a plugin changes it meanwhile
        for a in t.actions.values():
            if a.alias and f"{t.name}.{a.name}" not in gone:
                out.setdefault(a.alias, f"{t.name}.{a.name}")
    return out


def get(tool: str, action: str, even_off: bool = False) -> Action:
    t = TOOLS.get(tool)
    if t is None:
        raise ToolError(f"there's no tool called {tool} (there are: {', '.join(TOOLS)})", "unknown_tool")
    a = t.actions.get(action)
    if a is None:
        raise ToolError(f"{tool} can't {action} (it can: {', '.join(t.actions)})", "unknown_action")
    if not even_off and f"{tool}.{action}" in off():
        raise ToolError(f"{tool}.{action} is switched off in Tools → {t.title}: switch it on there to use it", "switched_off")
    return a


def call(tool: str, action: str, values: dict, approve: Callable[[str], bool] | None = None, fake=None):
    """Run one action with checked values. A risky action needs approve(question) to say yes.
    With `fake` (a test run, walaa/ai/evals.py) every check and question is the same, but fake(values)
    answers in place of the action: nothing is sent, read or changed, ready or not."""
    a = get(tool, action)
    ready, why = TOOLS[tool].status()
    if not ready and fake is None:
        code = "needs_key" if re.search(r"\bkey\b", why, re.IGNORECASE) else "not_ready"
        raise ToolError(f"{TOOLS[tool].title} isn't ready: {why}", code)
    values = {str(k): v for k, v in (values or {}).items()}
    missing = [p for p in a.required if values.get(p) in (None, "")]
    if missing:
        raise ToolError(f"{tool}.{action} needs {', '.join(missing)}", "missing_value")
    unknown = [k for k in values if k not in a.params]
    if unknown and not a.any_values:
        raise ToolError(
            f"{tool}.{action} has no value called {', '.join(unknown)} (it takes: {', '.join(a.params)})", "invalid_value"
        )
    risky = a.needs_ok(values) if a.needs_ok else a.risky
    if risky:
        asked = a.question(values) if a.question else f"{TOOLS[tool].title}: {a.about}. Go ahead?"
        ok = approve and (approve(asked, owner_only=True) if a.owner_only else approve(asked))
        if not ok:
            raise ToolError(f"{tool}.{action} needs your OK, and it wasn't given", "needs_approval")
    return fake(values) if fake is not None else a.run(values)


def _list_of(t: Tool, a: Action, param: str):
    """Where a value's list comes from: the tool's own, walaa/tools/choices.py, or the connector's file."""
    from walaa.tools import choices as catalogue

    if t.choices and param in t.choice_params:
        return lambda values: t.choices(param, values)
    found = catalogue.find(t.name, a.name, param)
    if found is None and a.options.get(param):
        found = list(a.options[param])
    return found


def choice_params(t: Tool, a: Action) -> list:
    return [p for p in a.params if _list_of(t, a, p) is not None]


def choices(tool: str, action: str, param: str, values: dict) -> dict:
    """What a value may be, to pick from a list: never runs the action, never changes anything."""
    a = get(tool, action, even_off=True)
    found = _list_of(TOOLS[tool], a, param)
    if found is None:
        return {"choices": []}
    if isinstance(found, list):
        return {"choices": [{"value": str(v)} for v in found]}
    values = {str(k): v for k, v in (values or {}).items() if v not in (None, "")}
    try:
        got = found(values) or {}
    except Exception as err:  # noqa: BLE001 - a list that can't be made is only a hint
        return {"choices": [], "hint": str(err) if isinstance(err, ToolError) else "couldn't make this list"}
    return {"choices": list(got.get("choices") or [])[:300], **{k: got[k] for k in ("hint", "open") if got.get(k)}}


def preview(tool: str, action: str, values: dict) -> dict:
    """What an action would do with these values, without doing it: {"url", "live", "missing"}."""
    a = get(tool, action)
    values = {str(k): v for k, v in (values or {}).items() if v not in (None, "")}
    url = None
    if a.preview:
        try:
            url = a.preview(values)
        except (ToolError, ValueError, KeyError):
            url = None
    return {"url": url, "live": a.live and not a.risky, "missing": [p for p in a.required if p not in values]}


def describe() -> list:
    """For the dashboard, Telegram and the AI: every tool, whether it's ready, and its actions."""
    out = []
    stopped = off()
    for t in list(TOOLS.values()):  # a copy: installing a plugin changes it meanwhile
        ready, why = t.status()
        out.append(
            {
                "name": t.name,
                "title": t.title,
                "about": t.about,
                "ready": ready,
                "why": "" if ready else why,
                "partly": (t.partly() if t.partly and ready else None),
                "key": key_status(t.key),
                "account": account_of(t),
                "icon": icon_of(t),
                "kind": "connector" if t.name in mine() else "plugin" if t.name in plugin_tools() else "built-in",
                "actions": [
                    {
                        "name": a.name,
                        "about": a.about,
                        "params": a.params,
                        "required": list(a.required),
                        "risky": a.risky,
                        "kind": kind_of(a),
                        "choices": choice_params(t, a),
                        "on": f"{t.name}.{a.name}" not in stopped,
                        "anyValues": a.any_values,
                        "live": a.live and not a.risky,
                        "preview": a.preview is not None,
                        "example": example(t.name, a),
                    }
                    for a in t.actions.values()
                ],
            }
        )
    return out


def icon_of(t: Tool) -> dict | None:
    from walaa.core import icons

    return icons.of(t.name, t.icon)


def account_of(t: Tool) -> dict | None:
    from walaa.core import connections

    return connections.need_of(t)


def plugin_tools() -> set:
    from walaa.core import plugins

    return plugins.PLUGIN_TOOLS


def mine() -> set:
    from walaa.tools import connectors

    return connectors.MINE


def key_status(key: dict | None) -> dict | None:
    """What the dashboard may know about a tool's key: whether it is set, and its last 4 characters."""
    if not key:
        return None
    from walaa.core import vault

    info = vault.info(key["name"])
    return {
        "label": key["label"],
        "help": key.get("help", ""),
        "required": not key.get("optional"),  # without it the tool isn't ready (else: only some of it)
        "set": bool(info),
        "hint": (info or {}).get("hint", ""),
        "env": vault.env_name(key["name"]),  # the .env name that can hold it instead
        "fromEnv": bool(info) and info.get("from") != "vault",
    }


def key_of(tool: str) -> dict:
    t = TOOLS.get(tool)
    if t is None or not t.key:
        raise ToolError(f"{tool} has no key to set")
    return t.key


def example(tool: str, a: Action) -> str:
    """How to write it in a bloc."""
    args = ", ".join(f'{p} = "…"' for p in (a.required or tuple(a.params)[:1]))
    return f"use tool {tool}.{a.name}" + (f" with {args}" if args else "") + " -> result"


def number(v, default: int, low: int, high: int) -> int:
    try:
        n = int(float(str(v).strip()))
    except (TypeError, ValueError):
        return default
    return max(low, min(high, n))


# The tools that come with Walaa. Each module registers its tools when imported.
BUILT_IN = (
    "youtube",
    "web",
    "sheets",
    "titles",
    "keep",
    "ssh",
    "social",
    "webhooks",
    "gsheets",
    "files",
    "docs",
    "desktop",
    "gmail",
    "images",
    "pictures",
)


def load_built_in():
    import importlib

    for name in BUILT_IN:
        importlib.import_module(f"walaa.tools.{name}")
    from walaa.core import plugins  # your own tools from web APIs (data/connectors/) and plugins (data/plugins/)

    plugins.reload()
