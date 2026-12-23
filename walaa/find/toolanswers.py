"""Answers from your tools on the Search page: "weather Rabat", "wiki Casablanca", "holidays MA".

A tool action can say how it answers a search (a connector's "search" in its file, see
walaa/tools/connectors.py): the words that call it, the value the rest of your search goes
into, and what its card shows. Only tools you installed or turned on answer, and only:
- actions that read (never one that is risky, sends, changes or deletes),
- actions that aren't switched off in Tools,
- when your search has one of their words: nothing is asked for any other search.

The words of that search go to that tool's own service (Open-Meteo, Wikipedia…), as when a
bloc uses it. Each card says which tool it comes from."""

import re
from concurrent.futures import ThreadPoolExecutor, wait

from walaa.tools import registry
from walaa.tools.registry import ToolError

MAX_ANSWERS = 3
WAIT = 10.0  # seconds for every card; a slower tool is left out
FILLER = {"in", "at", "for", "of", "on", "about", "à", "a", "en", "de", "du", "des", "pour", "في", "عن", "ب"}
PLACEHOLDER = re.compile(r"\{([A-Za-z0-9_.\-]{1,80})\}")


def hints() -> list[dict]:
    """Every action that may answer a search now: {tool, action, title, icon, words, hint}."""
    out = []
    stopped = registry.off()
    for t in list(registry.TOOLS.values()):
        for a in t.actions.values():
            if not a.search or a.risky or registry.kind_of(a) != "read" or f"{t.name}.{a.name}" in stopped:
                continue
            try:
                ready = t.status()[0]
            except Exception:  # noqa: BLE001 - a tool that can't say is left out
                ready = False
            if ready:
                out.append(
                    {
                        "tool": t.name,
                        "action": a.name,
                        "title": t.title,
                        "icon": _icon(t),
                        "words": a.search["words"],
                        "example": a.search.get("example") or f"{a.search['words'][0]} …",
                    }
                )
    return out


def _icon(t) -> dict | None:
    """Its logo, or the picture you chose for it in Tools (never fetched from the internet)."""
    try:
        return registry.icon_of(t)
    except Exception:  # noqa: BLE001 - no logo: the app draws one
        return None


def match(q: str, words: list[str]) -> str | None:
    """The rest of the search when it has one of the words ("weather in Rabat" -> "Rabat"), else None."""
    text = " ".join(str(q or "").split())
    low = text.lower()
    for w in sorted(words, key=len, reverse=True):
        m = re.search(rf"(?<!\w){re.escape(w)}(?!\w)", low)
        if not m:
            continue
        rest = (text[: m.start()] + " " + text[m.end() :]).split()
        while rest and rest[0].lower() in FILLER:
            rest.pop(0)
        while rest and rest[-1].lower() in FILLER:
            rest.pop()
        return " ".join(rest).strip(" ?!.,:;")
    return None


def pick(data, path: str):
    """A part of an answer by its path: results.0.name, current.temperature_2m ("" = all of it)."""
    for part in [p for p in path.split(".") if p]:
        if isinstance(data, dict):
            data = data.get(part)
        elif isinstance(data, list) and part.isdigit() and int(part) < len(data):
            data = data[int(part)]
        else:
            return None
    return data


def fill(template: str, names: dict, data) -> str | None:
    """A line with its {parts} filled in; None when one of them is missing (that line isn't shown)."""
    missing = False

    def one(m):
        nonlocal missing
        key = m.group(1)
        v = names[key] if key in names else pick(data, key)
        if v is None or v == "" or isinstance(v, dict | list):
            missing = True
            return ""
        if isinstance(v, float):
            v = f"{v:.1f}".rstrip("0").rstrip(".")
        return str(v)

    out = PLACEHOLDER.sub(one, template)
    return None if missing else " ".join(out.split())[:1200]


def _link(u: str | None, pictures: bool = False) -> str | None:
    u = str(u or "")
    return u if u.startswith("https://") or (not pictures and u.startswith("http://")) else None


def card(found: dict, hint: dict, names: dict, data) -> dict | None:
    show = hint["show"]
    out = {
        "tool": found["tool"],
        "action": found["action"],
        "from": found["title"],
        "icon": found["icon"],
        "title": fill(show.get("title", ""), names, data) if show.get("title") else None,
        "text": fill(show.get("text", ""), names, data) if show.get("text") else None,
        "image": _link(fill(show["image"], names, data), pictures=True) if show.get("image") else None,
        "url": _link(fill(show["url"], names, data)) if show.get("url") else None,
        "facts": [],
        "list": [],
    }
    for label, line in (show.get("facts") or {}).items():
        v = fill(line, names, data)
        if v:
            out["facts"].append({"label": label, "value": v})
    listed = show.get("list")
    if listed:
        items = pick(data, listed["from"])
        if isinstance(items, list):
            for item in items:
                line = fill(listed["item"], names, item) if isinstance(item, dict) else None
                if line:
                    out["list"].append(line)
                if len(out["list"]) >= listed["max"]:
                    break
    if not (out["title"] or out["text"] or out["facts"] or out["list"]):
        return None  # nothing found: no card
    return {k: v for k, v in out.items() if v not in (None, "", [])}


def _only_reads(use: str):
    """The action "first" uses, when it reads: never one that is risky or switched off."""
    tool, _, action = use.partition(".")
    a = registry.get(tool, action)
    if a.risky or registry.kind_of(a) != "read":
        raise ToolError(f"{use} doesn't only read, so it can't help a search")
    return tool, action


def run(found: dict, rest: str, call=None) -> dict | None:
    """One tool's card for this search, or None."""
    call = call or registry.call
    a = registry.get(found["tool"], found["action"])
    hint = a.search
    names: dict = {"q": rest}
    values: dict = {}
    first = hint.get("first")
    if first:
        tool, action = _only_reads(first["use"])
        given = {k: fill(v, names, None) for k, v in first["with"].items()}
        if any(v is None for v in given.values()):
            return None
        got = call(tool, action, given)
        for k, path in first["take"].items():
            v = pick(got, path.strip("{}"))
            if v is None:
                return None  # e.g. no such place
            names[k] = v
        values.update({k: v for k, v in names.items() if k in a.params and k != "q"})
    if hint.get("value"):
        values[hint["value"]] = rest
    tries = [values]
    if hint.get("titlecase") and hint.get("value") and rest.title() != rest:
        tries.append({**values, hint["value"]: rest.title()})
    for v in tries:
        try:
            data = call(found["tool"], found["action"], v)
        except ToolError:
            continue
        made = card(found, hint, names, data)  # {q} and what "first" took; the rest comes from the answer
        if made:
            return made
    return None


def answers(q: str, call=None) -> dict:
    """The cards of the tools this search calls (at most 3, each in its own time), and which tools can answer."""
    can = hints()
    todo = []
    for h in can:
        rest = match(q, h["words"])
        if rest:  # a word with nothing after it ("weather") asks nothing
            todo.append((h, rest))
    todo = todo[:MAX_ANSWERS]
    cards: list[dict] = []
    if todo:
        pool = ThreadPoolExecutor(max_workers=len(todo))
        jobs = [pool.submit(run, h, rest, call) for h, rest in todo]
        wait(jobs, timeout=WAIT)
        pool.shutdown(wait=False, cancel_futures=True)
        for job in jobs:
            if job.done() and not job.cancelled() and job.exception() is None and job.result():
                cards.append(job.result())
    return {"answers": cards, "tools": [{k: h[k] for k in ("tool", "title", "icon", "words", "example")} for h in can]}
