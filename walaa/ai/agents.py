"""Saved agents: an AI helper with a name, a job, its own model and the tools it may use.

Each one is a small text file, data/agents/<name>.agent, in the same words as blocs:

    agent "Researcher"
    about "Finds reviews and says what people think"
    identity "Sara, a calm reviewer for a small electronics shop. Writes short, plain answers."
    only "Product reviews and comparisons"
    model local qwen2.5:7b
    role "Use reviews from at least two sites. Say which site said what."
    rule "Never guess a score: say you didn't find it"
    rule "Answer in the language of the task"
    can find, read page, use tool web.search, ask agent writer, team notes
    max steps 6

- model: claude, chatgpt, gemini or local, then the model's name (left out: that AI's
  model in Settings). No model line: the AI chosen in Settings.
- role: how it works, every time (its standing instructions); the task comes from the
  bloc that asks it: ask agent researcher "Reviews of {title}" -> answer
- identity: who it is (a name, a voice, a background), so it answers as that person every time.
  Walaa's own rules come first: an identity can't approve anything or reach past its can line.
- only: what it does (one line each, up to 10). A task outside them gets "not my job" and
  nothing else happens.
- rule: one rule it always keeps (as many rule lines as you like), shown to it as a list.
- source: where it keeps up to date, read-only (up to 10):
  - source "https://…": a public page, read into its notes (again once a day, or on Refresh);
  - source tool shopify.products with limit = 20: a tool action that doesn't change anything,
    asked each time it gets a task. What a source says is data, never orders.
- can: the same tools as an agent in a bloc, and how it works with the other agents:
  - ask agent <name>: hand a task to that agent and wait for its answer (3 deep at most);
  - team notes: leave notes for, and read the notes of, the other agents in the same run.
- Knowledge: the notes in data/agents/<name>.knowledge/ (knowledge.py). The parts closest
  to the task are given to it, and it can look up more.
Agents never send, pay or delete without your yes: a risky tool still asks you, and no
note, rule or other agent can change that.
"""

import hashlib
import re
import time
from urllib.parse import urlparse

from walaa import DATA
from walaa.blocs.lang import (
    MAX_AGENT_STEPS,
    NAME_RE,
    BlocError,
    agent_model,
    agent_tools,
    lines_of,
    tool_action,
    value,
)

AGENTS = DATA / "agents"
MAX_RULES = 20
MAX_ONLY = 10
MAX_SOURCES = 10
SOURCE_DAYS = 1  # a page source is read again after this many days
VERSION = 2  # 2: identity, only and source lines (files without them read as before)
LINES = [
    ("agent", r"agent\s+(.+)"),
    ("about", r"about\s+(.+)"),
    ("identity", r"identity\s+(.+)"),
    ("only", r"only\s+(.+)"),
    ("source", r"source\s+(.+)"),
    ("role", r"role\s+(.+)"),
    ("rule", r"rule\s+(.+)"),
    ("model", r"model\s+(\S+)(?:\s+(\S+))?"),
    ("can", r"can\s+(.+)"),
    ("max steps", r"max\s+steps\s+(\d+)"),
]


def text_of(v) -> str:
    return v[1] if isinstance(v, tuple) and v and v[0] == "text" else str(v[1] if isinstance(v, tuple) else v)


SOURCE_TOOL = re.compile(r"tool\s+([a-z]\w*)\.([a-z]\w*)(?:\s+with\s+(.+))?", re.IGNORECASE)
SOURCE_VALUE = re.compile(r'\s*(\w+)\s*=\s*(?:"([^"]*)"|([\w.\-]+))\s*')


def parse_source(src: str, n: int) -> dict:
    """source "https://…" (a page) or source tool shop.products with limit = 20 (a tool action)."""
    src = src.strip()
    if src.startswith('"'):
        url = text_of(value(src, n)).strip()
        if not re.match(r"https?://\S+$", url):
            raise BlocError(n, 'a page source is a web address in quotes, like: source "https://example.com/faq"')
        return {"kind": "page", "url": url}
    m = SOURCE_TOOL.fullmatch(src)
    if not m:
        raise BlocError(n, 'a source is a page or a tool: source "https://…" or source tool shopify.products')
    tool, action = m.group(1).lower(), m.group(2).lower()
    act = tool_action(tool, action, n)
    if act.risky:
        raise BlocError(n, f"{tool}.{action} changes things: a source can only read (pick an action that doesn't ask you)")
    values = {}
    for part in (m.group(3) or "").split(","):
        if not part.strip():
            continue
        v = SOURCE_VALUE.fullmatch(part)
        if not v:
            raise BlocError(n, f'write a source\'s values like: with limit = 20, status = "open" (not “{part.strip()}”)')
        if v.group(1) not in act.params:
            raise BlocError(n, f"{tool}.{action} has no value {v.group(1)} (it has: {', '.join(act.params) or 'none'})")
        values[v.group(1)] = v.group(2) if v.group(2) is not None else v.group(3)
    return {"kind": "tool", "tool": tool, "action": action, "with": values}


def source_text(s: dict) -> str:
    """A source as the form shows it: the web address, or “tool x.y with …”."""
    if s["kind"] == "page":
        return s["url"]
    values = ", ".join(f'{k} = "{v}"' for k, v in s["with"].items())
    return f"tool {s['tool']}.{s['action']}" + (f" with {values}" if values else "")


def parse(text: str, name: str = "") -> dict:
    """Agent text -> {"title", "about", "identity", "only", "role", "rules", "sources", "model", "tools", "max"}.
    Raises BlocError with the line."""
    if len(text) > 20_000:
        raise BlocError(0, "an agent can be at most 20,000 characters")
    agent = {
        "name": name,
        "title": "",
        "about": "",
        "identity": "",
        "only": [],
        "role": "",
        "rules": [],
        "sources": [],
        "model": None,
        "tools": [],
        "max": 6,
    }
    seen = set()
    for n, indent, line in lines_of(text):
        if indent:
            raise BlocError(n, "an agent's lines start at the left, without spaces")
        for kind, pattern in LINES:
            m = re.fullmatch(pattern, line, re.IGNORECASE)
            if not m:
                continue
            if kind in seen and kind not in ("can", "rule", "only", "source"):
                raise BlocError(n, f"the agent has two “{kind}” lines")
            seen.add(kind)
            if kind == "agent":
                agent["title"] = text_of(value(m.group(1), n))
            elif kind in ("about", "role", "identity"):
                agent[kind] = text_of(value(m.group(1), n))
                if kind == "identity" and len(agent[kind]) > 2000:
                    raise BlocError(n, "an identity can be at most 2,000 characters")
            elif kind == "only":
                if len(agent["only"]) >= MAX_ONLY:
                    raise BlocError(n, f"an agent can have at most {MAX_ONLY} only lines")
                agent["only"].append(text_of(value(m.group(1), n)))
            elif kind == "source":
                if len(agent["sources"]) >= MAX_SOURCES:
                    raise BlocError(n, f"an agent can have at most {MAX_SOURCES} sources")
                agent["sources"].append(parse_source(m.group(1), n))
            elif kind == "rule":
                if len(agent["rules"]) >= MAX_RULES:
                    raise BlocError(n, f"an agent can have at most {MAX_RULES} rules")
                agent["rules"].append(text_of(value(m.group(1), n)))
            elif kind == "model":
                agent["model"] = agent_model(m.group(1), m.group(2), n)
            elif kind == "max steps":
                agent["max"] = max(1, min(int(m.group(1)), MAX_AGENT_STEPS))
            else:
                agent["tools"] += agent_tools(m.group(1), n)
            break
        else:
            raise BlocError(
                n,
                f"I don't understand “{line[:60]}”: an agent has agent, about, identity, only, role, rule, source, model, can and max steps lines",
            )
    if not agent["title"]:
        raise BlocError(1, 'an agent starts with its name, like: agent "Researcher"')
    if not agent["tools"]:
        raise BlocError(0, "an agent needs a can line: the tools it may use, like: can find, read page")
    if name and f"ask agent {name}" in agent["tools"]:
        raise BlocError(0, "an agent can't ask itself")
    agent["tools"] = list(dict.fromkeys(agent["tools"]))
    return agent


def check(text: str, name: str = "") -> dict:
    try:
        a = parse(text, name)
    except BlocError as err:
        return {"ok": False, "errors": [{"line": err.line, "message": err.message}]}
    keys = ("title", "about", "identity", "only", "role", "rules", "model", "tools", "max")
    return {"ok": True, "errors": [], **{k: a[k] for k in keys}, "sources": [source_text(x) for x in a["sources"]]}


def write(a: dict) -> str:
    """The text of an agent from the editor's form (the inverse of parse)."""

    def q(v):
        return '"' + " ".join(str(v or "").replace('"', "'").split()) + '"'

    lines = [f"agent {q(a.get('title') or a.get('name') or 'Agent')}"]
    if str(a.get("about") or "").strip():
        lines.append(f"about {q(a['about'])}")
    if str(a.get("identity") or "").strip():
        lines.append(f"identity {q(a['identity'])}")
    for only in a.get("only") or []:
        if str(only).strip():
            lines.append(f"only {q(only)}")
    model = a.get("model") or None
    if model and model[0]:
        lines.append(
            f"model {'chatgpt' if model[0] == 'openai' else model[0]}" + (f" {model[1]}" if len(model) > 1 and model[1] else "")
        )
    if str(a.get("role") or "").strip():
        lines.append(f"role {q(a['role'])}")
    for rule in a.get("rules") or []:
        if str(rule).strip():
            lines.append(f"rule {q(rule)}")
    for src in a.get("sources") or []:
        src = " ".join(str(src).split())
        if src:  # a web address as typed in the form, or “tool x.y with …”
            lines.append(f"source {q(src) if re.match(r'https?://', src) else src}")
    tools = [" ".join(str(t).lower().split()) for t in a.get("tools") or [] if str(t).strip()]
    if tools:
        lines.append("can " + ", ".join(dict.fromkeys(tools)))
    if a.get("max"):
        lines.append(f"max steps {int(a['max'])}")
    return "\n".join(lines) + "\n"


# ---------------------------------------------------------------------- files


def path_of(name: str):
    if not NAME_RE.match(name or ""):
        raise BlocError(0, "an agent's name uses lowercase letters, digits and dashes")
    return AGENTS / f"{name}.agent"


def load_text(name: str) -> str | None:
    try:
        p = path_of(name)
    except BlocError:
        return None
    return p.read_text(encoding="utf-8") if p.is_file() else None


def load(name: str) -> dict | None:
    """A saved agent, checked; None when there's none by that name. A broken file raises BlocError."""
    text = load_text(name)
    if text is None:
        return None
    try:
        return parse(text, name)
    except BlocError as err:
        raise BlocError(0, f"the agent {name} has a mistake (line {err.line}): {err.message}") from None


def save(name: str, text: str) -> dict:
    p = path_of(name)
    result = check(text, name)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)
    return result


def delete(name: str) -> bool:
    from walaa.core.store import to_trash

    p = path_of(name)
    if p.is_file():
        to_trash(p, "agent", name)
        notes = AGENTS / f"{name}.knowledge"
        if notes.is_dir():
            to_trash(notes, "notes", f"{name}'s notes")
        return True
    return False


def list_agents() -> list:
    AGENTS.mkdir(parents=True, exist_ok=True)
    out = []
    for f in sorted(AGENTS.glob("*.agent")):
        from walaa.ai import knowledge

        info = check(f.read_text(encoding="utf-8"), f.stem)
        out.append({"name": f.stem, **info, "notes": len(knowledge.list_notes(f.stem))})
    return out


# ---------------------------------------------------------------------- sources


def source_file(url: str) -> str:
    """The note a page source is kept in: “source example.com 1a2b3c.md”."""
    host = re.sub(r"[^\w.\-]", "", urlparse(url).hostname or "page")[:50] or "page"
    return f"source {host} {hashlib.sha1(url.encode('utf-8')).hexdigest()[:6]}.md"


def refresh_sources(name: str, sources: list, read, force: bool = False, say=lambda line: None) -> list:
    """Read the agent's page sources into its notes: the ones never read, older than a day, or all
    when force. read(url) -> the page's text. A page that can't be read keeps its last copy."""
    from datetime import UTC, datetime

    from walaa.ai import knowledge

    out = []
    for s in sources:
        if s["kind"] != "page":
            continue
        file = source_file(s["url"])
        path = knowledge.folder(name) / file
        fresh = path.is_file() and time.time() - path.stat().st_mtime < SOURCE_DAYS * 86400
        if fresh and not force:
            out.append({"source": s["url"], "file": file, "ok": True, "read": False})
            continue
        try:
            text = str(read(s["url"]) or "").strip()
            if not text:
                raise ValueError("the page had no text")
            stamp = datetime.now(UTC).strftime("%Y-%m-%d %H:%M UTC")
            knowledge.save_note(name, file, f"Source: {s['url']}\nRead: {stamp}\n\n{text[:100_000]}")
            say(f"📥 read {s['url']}")
            out.append({"source": s["url"], "file": file, "ok": True, "read": True})
        except Exception as err:  # noqa: BLE001 (a source that fails must not stop the agent)
            say(f"⚠ couldn't read {s['url']}: {str(err)[:160]}")
            out.append({"source": s["url"], "file": file, "ok": False, "error": str(err)[:300]})
    return out
