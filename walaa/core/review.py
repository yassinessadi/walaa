"""Review: Walaa shows you what it found or wrote, you change it, and only then it goes on.

A bloc's `review "Best anime of 2026" with top -> picked` waits in Needs you (and Telegram)
with the value laid out for a person:

    table   a list of rows (dicts): untick rows, change cells, add a row
    list    a list of words or lines: remove, change, add
    fields  a dict of values (a form about to be sent): change each value
    text    any text (a note, a message): change it

Approve gives the bloc what you left (picked); Skip gives it an empty value of the same kind;
Stop ends the bloc. Approving from Telegram keeps the value as it was.

What comes back from the page is checked against what was shown: the same kind, the same
columns or fields, plain text values, and size limits. A cell you didn't change keeps its
original value (a number stays a number)."""

import json

MAX_ROWS = 300
MAX_CELL = 2000
MAX_TEXT = 100_000
MAX_COLUMNS = 30
ROW_ID = "_row"  # which original row an edited row is (the page keeps it; it never reaches the bloc)


class ReviewError(Exception):
    """What came back can't be used; the message is for a person."""


def scalar(v) -> bool:
    return v is None or isinstance(v, (str, int, float, bool))


def kind_of(value) -> str:
    if isinstance(value, list) and value and all(isinstance(r, dict) for r in value):
        return "table"
    if isinstance(value, list):
        return "list"
    if isinstance(value, dict):
        return "fields"
    return "text"


def cell(v):
    """A value as it may be shown: plain values stay, anything else becomes text."""
    if scalar(v):
        return v[:MAX_CELL] if isinstance(v, str) else v
    return json.dumps(v, ensure_ascii=False, default=str)[:MAX_CELL]


def prepare(title: str, value) -> dict:
    """What the page shows: {"title", "kind", "columns"?, "data"}; rows carry their number."""
    kind = kind_of(value)
    out = {"title": str(title or "Check this")[:200], "kind": kind}
    if kind == "table":
        rows = value[:MAX_ROWS]
        columns = []
        for r in rows:
            for k in r:
                if k not in columns and k != ROW_ID and len(columns) < MAX_COLUMNS:
                    columns.append(str(k))
        out["columns"] = columns
        out["data"] = [{ROW_ID: i, **{c: cell(r.get(c)) for c in columns if c in r}} for i, r in enumerate(rows)]
        out["more"] = max(0, len(value) - MAX_ROWS)
    elif kind == "list":
        out["data"] = [cell(v) for v in value[:MAX_ROWS]]
        out["more"] = max(0, len(value) - MAX_ROWS)
    elif kind == "fields":
        out["data"] = {str(k): cell(v) for k, v in list(value.items())[:MAX_COLUMNS]}
    else:
        text = value if isinstance(value, str) else ("" if value is None else cell(value))
        out["data"] = str(text)[:MAX_TEXT]
    return out


def text_of(v, field: str) -> str:
    if v is None:
        return ""
    if not scalar(v):
        raise ReviewError(f"{field}: only plain text here")
    s = str(v)
    if len(s) > MAX_CELL:
        raise ReviewError(f"{field}: at most {MAX_CELL} characters")
    return s


def same(edited: str, original) -> bool:
    return edited == ("" if original is None else str(original))


def clean(original, edited):
    """The value the bloc gets, from the original value and what came back from the page."""
    kind = kind_of(original)
    if kind == "table":
        if not isinstance(edited, list):
            raise ReviewError("The rows came back in the wrong shape")
        if len(edited) > MAX_ROWS:
            raise ReviewError(f"At most {MAX_ROWS} rows")
        columns = prepare("", original)["columns"]
        out = []
        for row in edited:
            if not isinstance(row, dict):
                raise ReviewError("A row came back in the wrong shape")
            i = row.get(ROW_ID)
            base = original[i] if isinstance(i, int) and not isinstance(i, bool) and 0 <= i < len(original) else {}
            new = dict(base)  # values the page didn't show stay as they were
            for k, v in row.items():
                if k == ROW_ID:
                    continue
                if k not in columns:
                    raise ReviewError(f"There's no column called {k}")
                s = text_of(v, k)
                new[k] = base[k] if k in base and same(s, base[k]) else s
            out.append(new)
        return out
    if kind == "list":
        if not isinstance(edited, list):
            raise ReviewError("The list came back in the wrong shape")
        if len(edited) > MAX_ROWS:
            raise ReviewError(f"At most {MAX_ROWS} items")
        left = list(original)
        out = []
        for v in edited:
            s = text_of(v, "an item")
            match = next((o for o in left if same(s, o)), None)  # unchanged: keep the original (a number stays one)
            if match is not None:
                left.remove(match)
                out.append(match)
            else:
                out.append(s)
        return out
    if kind == "fields":
        if not isinstance(edited, dict):
            raise ReviewError("The values came back in the wrong shape")
        unknown = [k for k in edited if k not in original]
        if unknown:
            raise ReviewError(f"There's no value called {unknown[0]}")
        out = dict(original)
        for k, v in edited.items():
            s = text_of(v, k)
            if not same(s, original[k]):
                out[k] = s
        return out
    if not isinstance(edited, str):
        raise ReviewError("The text came back in the wrong shape")
    if len(edited) > MAX_TEXT:
        raise ReviewError(f"At most {MAX_TEXT:,} characters")
    return edited


def empty(original):
    """What Skip gives: nothing of the same kind."""
    kind = kind_of(original)
    return [] if kind in ("table", "list") else {} if kind == "fields" else ""


def summary(review: dict) -> str:
    """One line for Telegram and the list of things waiting."""
    data = review.get("data")
    if review.get("kind") in ("table", "list"):
        n = len(data or []) + review.get("more", 0)
        return f"{review['title']} ({n} {'row' if review['kind'] == 'table' else 'item'}{'s' if n != 1 else ''})"
    if review.get("kind") == "fields":
        return f"{review['title']} ({len(data or {})} values)"
    return f"{review['title']} ({len(data or '')} characters)"
