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

from collections.abc import Callable
from dataclasses import dataclass, field


class ToolError(Exception):
    """A tool couldn't do it; the message is for a person."""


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


@dataclass
class Tool:
    name: str
    title: str
    about: str
    status: Callable[[], tuple[bool, str]]  # (ready?, what to do if not)
    actions: dict = field(default_factory=dict)
    key: dict | None = None  # {"name", "label", "help"}: a key you paste in Settings → Tools, kept in the vault

    def add(self, action: Action):
        self.actions[action.name] = action
        return self


TOOLS: dict[str, Tool] = {}


def register(tool: Tool) -> Tool:
    TOOLS[tool.name] = tool
    return tool


def get(tool: str, action: str) -> Action:
    t = TOOLS.get(tool)
    if t is None:
        raise ToolError(f"there's no tool called {tool} (there are: {', '.join(TOOLS)})")
    a = t.actions.get(action)
    if a is None:
        raise ToolError(f"{tool} can't {action} (it can: {', '.join(t.actions)})")
    return a


def call(tool: str, action: str, values: dict, approve: Callable[[str], bool] | None = None):
    """Run one action with checked values. A risky action needs approve(question) to say yes."""
    a = get(tool, action)
    ready, why = TOOLS[tool].status()
    if not ready:
        raise ToolError(f"{TOOLS[tool].title} isn't ready: {why}")
    values = {str(k): v for k, v in (values or {}).items()}
    missing = [p for p in a.required if values.get(p) in (None, "")]
    if missing:
        raise ToolError(f"{tool}.{action} needs {', '.join(missing)}")
    unknown = [k for k in values if k not in a.params]
    if unknown and not a.any_values:
        raise ToolError(f"{tool}.{action} has no value called {', '.join(unknown)} (it takes: {', '.join(a.params)})")
    risky = a.needs_ok(values) if a.needs_ok else a.risky
    if risky:
        asked = a.question(values) if a.question else f"{TOOLS[tool].title}: {a.about}. Go ahead?"
        ok = approve and (approve(asked, owner_only=True) if a.owner_only else approve(asked))
        if not ok:
            raise ToolError(f"{tool}.{action} needs your OK, and it wasn't given")
    return a.run(values)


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
    for t in TOOLS.values():
        ready, why = t.status()
        out.append(
            {
                "name": t.name,
                "title": t.title,
                "about": t.about,
                "ready": ready,
                "why": "" if ready else why,
                "key": key_status(t.key),
                "kind": "connector" if t.name in mine() else "built-in",
                "actions": [
                    {
                        "name": a.name,
                        "about": a.about,
                        "params": a.params,
                        "required": list(a.required),
                        "risky": a.risky,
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
    from walaa.tools import connectors  # your own tools from web APIs (data/connectors/)

    connectors.reload()
