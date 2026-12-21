"""Your lists and notes as tools: blocs and agents keep what you checked (walaa/core/lists.py)."""

from walaa.core import lists
from walaa.tools.registry import Action, Tool, ToolError, register


def guard(fn):
    def run(values: dict):
        try:
            return fn(values)
        except lists.ListError as err:
            raise ToolError(str(err)) from None

    return run


def list_name(values: dict) -> str:
    raw = str(values.get("list") or "").strip()
    return raw if lists.NAME_RE.match(raw) else lists.slug(raw)


def title_of(values: dict) -> str:
    """A new list's title: "my-anime" reads as "My anime"; any other title stays as written."""
    raw = str(values.get("list") or "").strip()
    return raw.replace("-", " ").capitalize() if lists.NAME_RE.match(raw) else raw


def add(values: dict):
    name = list_name(values)
    statuses = [s.strip() for s in str(values.get("statuses") or "").split(",") if s.strip()]
    if statuses and not lists.load(name):
        lists.make(name, title_of(values), statuses=statuses)
    items = values.get("items")
    if items in (None, ""):
        items = {k: v for k, v in values.items() if k not in ("list", "items", "status", "statuses")}
    r = lists.add(name, items, str(values.get("status") or ""), title=title_of(values))
    return {"added": r["added"], "skipped": r["skipped"], "count": r["count"]}


def read(values: dict):
    return lists.items(list_name(values), str(values.get("status") or ""))


def mark(values: dict):
    return lists.change(list_name(values), str(values.get("item") or ""), {"status": values.get("status")})


def note_write(values: dict):
    return lists.write_note(
        lists.slug(str(values.get("note") or "")), str(values.get("text") or ""), str(values.get("mode") or "add")
    )


def note_read(values: dict):
    return lists.read_note(lists.slug(str(values.get("note") or "")))


register(
    Tool("lists", "My lists", "Lists Walaa keeps for you: things to watch, buy, read, call…", lambda: (True, ""))
    .add(
        Action(
            "add",
            "add items to a list (made if new); the same title is never added twice",
            {
                "list": "the list's name, e.g. my-anime",
                "items": "a list of rows or titles (e.g. what you kept in a review); or give title = … and other values",
                "status": "the status to give them (the list's first one if left out)",
                "statuses": "only for a new list: its statuses, e.g. to watch, watching, watched",
            },
            guard(add),
            ("list",),
            any_values="the item's values (title, url, year…)",
        )
    )
    .add(
        Action(
            "read",
            "the items of a list, all or with one status",
            {"list": "the list's name", "status": "only these, e.g. to watch"},
            guard(read),
            ("list",),
            live=True,
        )
    )
    .add(
        Action(
            "mark",
            "change an item's status (e.g. watching, done)",
            {"list": "the list's name", "item": "the item's title (or id)", "status": "its new status"},
            guard(mark),
            ("list", "item", "status"),
        )
    )
)

register(
    Tool("notes", "My notes", "Notes Walaa writes for you and keeps on this computer.", lambda: (True, ""))
    .add(
        Action(
            "write",
            "write a note, or add to it (with the date)",
            {"note": "the note's name, e.g. ideas", "text": "what to write", "mode": "add (the default) or replace"},
            guard(note_write),
            ("note", "text"),
        )
    )
    .add(
        Action(
            "read",
            "what a note says",
            {"note": "the note's name"},
            guard(note_read),
            ("note",),
            live=True,
        )
    )
)
