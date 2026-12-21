"""Saved agents: an AI helper with a name, a job, its own model and the tools it may use.

Each one is a small text file, data/agents/<name>.agent, in the same words as blocs:

    agent "Researcher"
    about "Finds reviews and says what people think"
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
- rule: one rule it always keeps (as many rule lines as you like), shown to it as a list.
- can: the same tools as an agent in a bloc, and how it works with the other agents:
  - ask agent <name>: hand a task to that agent and wait for its answer (3 deep at most);
  - team notes: leave notes for, and read the notes of, the other agents in the same run.
- Knowledge: the notes in data/agents/<name>.knowledge/ (knowledge.py). The parts closest
  to the task are given to it, and it can look up more.
Agents never send, pay or delete without your yes: a risky tool still asks you, and no
note, rule or other agent can change that.
"""

import re

from walaa import DATA
from walaa.blocs.lang import (
    MAX_AGENT_STEPS,
    NAME_RE,
    BlocError,
    agent_model,
    agent_tools,
    lines_of,
    value,
)

AGENTS = DATA / "agents"
MAX_RULES = 20
VERSION = 1
LINES = [
    ("agent", r"agent\s+(.+)"),
    ("about", r"about\s+(.+)"),
    ("role", r"role\s+(.+)"),
    ("rule", r"rule\s+(.+)"),
    ("model", r"model\s+(\S+)(?:\s+(\S+))?"),
    ("can", r"can\s+(.+)"),
    ("max steps", r"max\s+steps\s+(\d+)"),
]


def text_of(v) -> str:
    return v[1] if isinstance(v, tuple) and v and v[0] == "text" else str(v[1] if isinstance(v, tuple) else v)


def parse(text: str, name: str = "") -> dict:
    """Agent text -> {"title", "about", "role", "model", "tools", "max"}. Raises BlocError with the line."""
    if len(text) > 20_000:
        raise BlocError(0, "an agent can be at most 20,000 characters")
    agent = {"name": name, "title": "", "about": "", "role": "", "rules": [], "model": None, "tools": [], "max": 6}
    seen = set()
    for n, indent, line in lines_of(text):
        if indent:
            raise BlocError(n, "an agent's lines start at the left, without spaces")
        for kind, pattern in LINES:
            m = re.fullmatch(pattern, line, re.IGNORECASE)
            if not m:
                continue
            if kind in seen and kind not in ("can", "rule"):
                raise BlocError(n, f"the agent has two “{kind}” lines")
            seen.add(kind)
            if kind == "agent":
                agent["title"] = text_of(value(m.group(1), n))
            elif kind in ("about", "role"):
                agent[kind] = text_of(value(m.group(1), n))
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
                n, f"I don't understand “{line[:60]}”: an agent has agent, about, role, rule, model, can and max steps lines"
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
    return {"ok": True, "errors": [], **{k: a[k] for k in ("title", "about", "role", "rules", "model", "tools", "max")}}


def write(a: dict) -> str:
    """The text of an agent from the editor's form (the inverse of parse)."""

    def q(v):
        return '"' + " ".join(str(v or "").replace('"', "'").split()) + '"'

    lines = [f"agent {q(a.get('title') or a.get('name') or 'Agent')}"]
    if str(a.get("about") or "").strip():
        lines.append(f"about {q(a['about'])}")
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
