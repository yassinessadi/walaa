"""Your lists and notes: what Walaa keeps for you after you checked it.

Lists are data/lists/<name>.json: a title and items. An item is a few values (title, link,
year, score…) with a status you set ("to do", "doing", "done"; for a watch list: to watch,
watching, watched) and when it was added. Walaa adds to a list from a bloc or an agent
(`use tool lists.add with list = "my-anime", items = picked`), usually after a `review`, and
never adds the same title twice.

Notes are data/notes/<name>.md: plain text Walaa writes or adds to (`use tool notes.write`)
and you can open anywhere.

Both stay on this computer. Deleting moves them to the trash."""

import re
import secrets
from datetime import UTC, datetime
from pathlib import Path

from walaa import DATA
from walaa.core.store import read_json, write_json

LISTS = DATA / "lists"
NOTES = DATA / "notes"
VERSION = 1
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,49}$")
STATUSES = ("to do", "doing", "done")
MAX_ITEMS = 5000
MAX_VALUE = 2000
MAX_NOTE = 1_000_000
KEYS = ("title", "name", "text", "url", "link")  # what makes two items the same


class ListError(Exception):
    """Something wrong with a list or a note; the message is for a person."""


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def slug(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (text or "").lower()).strip("-")[:50].strip("-")
    if s:
        return s
    # a title with no Latin letters (Arabic): a short name that stays the same for the same title
    import hashlib

    text = (text or "").strip()
    return "list-" + hashlib.sha1(text.encode("utf-8")).hexdigest()[:6] if text else "list"


def check_name(name: str) -> str:
    name = (name or "").strip().lower()
    if not NAME_RE.match(name):
        raise ListError("A list's name uses lowercase letters, digits and dashes, like my-anime")
    return name


def path_of(name: str) -> Path:
    return LISTS / f"{check_name(name)}.json"


# ---------------------------------------------------------------------- lists


def all_lists() -> list[dict]:
    if not LISTS.is_dir():
        return []
    out = []
    for f in sorted(LISTS.glob("*.json")):
        data = read_json(f, None)
        if isinstance(data, dict):
            items = data.get("items") or []
            out.append(
                {
                    "name": f.stem,
                    "title": data.get("title") or f.stem,
                    "about": data.get("about", ""),
                    "count": len(items),
                    "statuses": data.get("statuses") or list(STATUSES),
                    "changedAt": data.get("changedAt"),
                }
            )
    return out


def load(name: str) -> dict | None:
    data = read_json(path_of(name), None)
    return data if isinstance(data, dict) else None


def make(name: str, title: str = "", about: str = "", statuses: list[str] | None = None) -> dict:
    """A new, empty list (or the one already there)."""
    found = load(name)
    if found:
        return found
    statuses = [str(s).strip().lower()[:30] for s in (statuses or STATUSES) if str(s).strip()][:8] or list(STATUSES)
    data = {
        "version": VERSION,
        "name": check_name(name),
        "title": (title or name).strip()[:80],
        "about": (about or "").strip()[:300],
        "statuses": statuses,
        "items": [],
        "changedAt": now(),
    }
    save(data)
    return data


def save(data: dict):
    data["changedAt"] = now()
    write_json(path_of(data["name"]), data)


def key_of(item: dict) -> str:
    for k in KEYS:
        if item.get(k):
            return " ".join(str(item[k]).lower().split())
    return ""


def item_of(values: dict, status: str) -> dict:
    item = {}
    for k, v in values.items():
        k = str(k).strip()[:40]
        if not k or k.startswith("_") or k in ("id", "status", "added"):
            continue
        if isinstance(v, (dict, list)):
            continue  # a list keeps plain values only
        item[k] = v if isinstance(v, (int, float, bool)) or v is None else str(v)[:MAX_VALUE]
    if not item:
        raise ListError("An item needs at least one value, like a title")
    return {"id": secrets.token_hex(4), **item, "status": status, "added": now()}


def add(name: str, items, status: str = "", title: str = "") -> dict:
    """Add one item (a dict) or many (a list of dicts or of texts); the same title is never added twice.
    The list is made if it isn't there. Returns {"added", "skipped", "count"}."""
    data = load(name) or make(name, title or name.replace("-", " ").capitalize())
    status = (status or data["statuses"][0]).strip().lower()
    if status not in data["statuses"]:
        raise ListError(f"{data['title']} has these statuses: {', '.join(data['statuses'])}")
    if isinstance(items, dict) or not isinstance(items, list):
        items = [items]
    seen = {key_of(i) for i in data["items"]}
    added, skipped = [], 0
    for raw in items:
        if isinstance(raw, str):
            raw = {"title": raw}
        if not isinstance(raw, dict):
            raw = {"title": str(raw)}
        item = item_of(raw, status)
        k = key_of(item)
        if k and k in seen:
            skipped += 1
            continue
        if len(data["items"]) >= MAX_ITEMS:
            raise ListError(f"A list can have at most {MAX_ITEMS} items")
        seen.add(k)
        data["items"].append(item)
        added.append(item)
    save(data)
    return {"added": len(added), "skipped": skipped, "count": len(data["items"]), "items": added}


def find_item(data: dict, item: str) -> dict:
    """An item by its id or its title."""
    want = " ".join(str(item or "").lower().split())
    for i in data["items"]:
        if i["id"] == item or (want and key_of(i) == want):
            return i
    raise ListError(f"{data['title']} has no item “{item}”")


def change(name: str, item: str, values: dict) -> dict:
    data = load(name)
    if not data:
        raise ListError(f"There's no list called {name}")
    found = find_item(data, item)
    for k, v in values.items():
        if k == "status":
            v = str(v).strip().lower()
            if v not in data["statuses"]:
                raise ListError(f"{data['title']} has these statuses: {', '.join(data['statuses'])}")
            found["status"] = v
        elif k not in ("id", "added") and not str(k).startswith("_") and not isinstance(v, (dict, list)):
            if v in (None, ""):
                found.pop(k, None)
            else:
                found[str(k)[:40]] = v if isinstance(v, (int, float, bool)) else str(v)[:MAX_VALUE]
    save(data)
    return found


def remove(name: str, item: str) -> bool:
    data = load(name)
    if not data:
        return False
    found = find_item(data, item)
    data["items"].remove(found)
    save(data)
    return True


def items(name: str, status: str = "") -> list[dict]:
    data = load(name)
    if not data:
        raise ListError(f"There's no list called {name} (Lists & notes shows yours)")
    status = (status or "").strip().lower()
    return [i for i in data["items"] if not status or i["status"] == status]


def delete(name: str) -> bool:
    from walaa.core.store import to_trash

    p = path_of(name)
    if not p.is_file():
        return False
    to_trash(p, "list", name)
    return True


# ---------------------------------------------------------------------- notes


def note_path(name: str) -> Path:
    return NOTES / f"{check_name(name)}.md"


def all_notes() -> list[dict]:
    if not NOTES.is_dir():
        return []
    out = []
    for f in sorted(NOTES.glob("*.md"), key=lambda f: -f.stat().st_mtime):
        text = f.read_text(encoding="utf-8", errors="replace")
        out.append(
            {
                "name": f.stem,
                "chars": len(text),
                "start": " ".join(text.split())[:160],
                "changedAt": datetime.fromtimestamp(f.stat().st_mtime, UTC).isoformat(timespec="seconds"),
            }
        )
    return out


def read_note(name: str) -> str:
    p = note_path(name)
    if not p.is_file():
        raise ListError(f"There's no note called {name}")
    return p.read_text(encoding="utf-8", errors="replace")


def write_note(name: str, text: str, mode: str = "add") -> dict:
    """Write a note: add to its end (with the date), or replace it."""
    p = note_path(name)
    text = str(text or "").replace("\r\n", "\n").strip()
    if not text:
        raise ListError("The note is empty")
    if mode not in ("add", "replace"):
        raise ListError("mode is add or replace")
    old = p.read_text(encoding="utf-8") if p.is_file() and mode == "add" else ""
    new = (
        (old.rstrip() + "\n\n" if old.strip() else "")
        + (f"## {now()[:16].replace('T', ' ')}\n\n" if mode == "add" else "")
        + text
        + "\n"
    )
    if len(new) > MAX_NOTE:
        raise ListError(f"A note can be at most {MAX_NOTE:,} characters")
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(new, encoding="utf-8")
    tmp.replace(p)
    return {"name": p.stem, "chars": len(new)}


def delete_note(name: str) -> bool:
    from walaa.core.store import to_trash

    p = note_path(name)
    if not p.is_file():
        return False
    to_trash(p, "note", name)
    return True
