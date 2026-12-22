"""What a run made and where it went, and taking a run's values out of Walaa.

- where(): a step that wrote somewhere (a sheet, a note, a list, a file, a page, Telegram…)
  becomes an output: {kind, label, link}. The run keeps them, so the editor and the bar at
  the top show, while it runs, where each thing went, with a link to open it.
- data_of(): the values a run ended with, kept (capped) in its log so you can export them later.
- rows_of() / to_csv(): any value as a table: a Find result's offers, a list of rows, one row,
  or one cell. CSV opens in Excel (Arabic included); a cell starting with = + - @ is made
  plain text so Excel never runs it.
"""

import csv
import io
import json

from walaa.core import lists

MAX_VALUE = 200_000  # characters of one value kept in a run's log
MAX_DATA = 1_000_000  # characters of all of them


def output(kind: str, label: str, link: str = "", detail: str = "") -> dict:
    return {"kind": kind, "label": label, "link": link, "detail": detail}


def where(tool: str, action: str, values: dict, result) -> dict | None:
    """The output of a tool step that wrote somewhere; None for one that only read."""
    res = result if isinstance(result, dict) else {}
    if tool == "sheet" and action in ("add_row", "save"):
        name = res.get("sheet") or values.get("sheet")
        return output("sheet", f"Sheet “{name}”", f"/sheets/{name}/download", f"{res.get('rows', '?')} rows")
    if tool == "notes" and action == "write":
        name = lists.slug(str(values.get("note") or ""))
        return output("note", f"Note “{name}”", f"/app/notes/{name}")
    if tool == "lists" and action in ("add", "mark"):
        raw = str(values.get("list") or "")
        name = raw if lists.NAME_RE.match(raw) else lists.slug(raw)
        added = f"{res.get('added')} added" if action == "add" and "added" in res else ""
        return output("list", f"List “{name}”", f"/app/lists/{name}", added)
    if tool == "channel" and action == "post":
        return output("telegram", "Your Telegram channel", "", str(values.get("text") or "")[:80])
    if tool == "discord" and action == "post":
        return output("discord", "Your Discord channel", "", str(values.get("text") or "")[:80])
    if tool == "webhook" and action == "send":
        return output("webhook", f"Web address “{values.get('hook') or 'default'}”", "", str(res.get("host") or ""))
    if tool == "gmail" and action == "send":
        return output("email", f"Email to {res.get('to') or values.get('to')}", "", str(res.get("subject") or ""))
    if tool == "files" and action in ("write", "copy", "move", "download"):
        return output("file", f"File {res.get('path') or ''}".strip(), "", str(res.get("full") or ""))
    if tool == "docs" and action in ("word", "excel"):
        return output(
            "file", f"{'Word' if action == 'word' else 'Excel'} {res.get('path') or ''}".strip(), "", str(res.get("full") or "")
        )
    if tool == "gsheets" and action in ("append", "create"):
        return output(
            "gsheet", f"Google Sheet {res.get('title') or ''}".strip(), str(res.get("url") or ""), str(res.get("rows") or "")
        )
    return None


def made(kind: str, m: dict) -> dict:
    """A page, extension or file the AI made for the run."""
    if kind == "page":
        return output("page", "A web page", m.get("where") or "")
    if kind == "file":
        path = str(m.get("path") or "")
        folder, _, file = path.replace("\\", "/").rpartition("/")
        return output("file", f"File {file}", f"/made/{folder.rpartition('/')[2]}/{file}" if file else "")
    return output("extension", "A Chrome extension", "", str(m.get("where") or ""))


# ---------------------------------------------------------------------- values


def plain(v):
    """A value as JSON can keep it: a skill's result keeps its text and what it read."""
    if isinstance(v, str) and isinstance(getattr(v, "data", None), dict):
        return {"text": str(v), **{str(k): plain(x) for k, x in v.data.items()}}
    if isinstance(v, dict):
        return {str(k): plain(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [plain(x) for x in v]
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    return str(v)


def data_of(values: dict) -> dict:
    """The values a run ended with, for exporting later: each at most 200,000 characters, all 1,000,000."""
    out, used = {}, 0
    for name, v in values.items():
        if not isinstance(name, str) or name.startswith("_") or callable(v):
            continue
        p = plain(v)
        size = len(json.dumps(p, ensure_ascii=False))
        if size > MAX_VALUE or used + size > MAX_DATA:
            continue  # too big to keep: its shape still shows in the editor
        out[name], used = p, used + size
    return out


def rows_of(v) -> list[dict]:
    """Any value as rows: a Find result's offers, a list (of rows or of plain things), one row, one cell."""
    if isinstance(v, dict) and isinstance(v.get("results"), list):
        v = v["results"]
    if isinstance(v, list):
        return [x if isinstance(x, dict) else {"value": x} for x in v]
    if isinstance(v, dict):
        return [v]
    return [{"value": v}]


def cell(v) -> str:
    from walaa.tools.sheets import cell as sheet_cell

    return sheet_cell(v)


def to_csv(rows: list[dict]) -> str:
    """Rows as CSV with every column any row has (first seen first), with a BOM for Excel."""
    columns = []
    for r in rows:
        columns += [str(k) for k in r if str(k) not in columns]
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=columns or ["value"], restval="")
    w.writeheader()
    for r in rows:
        w.writerow({str(k): cell(x) for k, x in r.items()})
    return "\ufeff" + buf.getvalue()


def to_text(v) -> str:
    """A value as readable text (a note, a message)."""
    from walaa.blocs.lang import to_text as text_of

    return text_of(v)


def titles_of(v) -> list:
    """A value as list items: rows keep their values (a title is needed), plain things become titles."""
    out = []
    for r in rows_of(v):
        if "title" in r or "name" in r:
            out.append({**r, "title": str(r.get("title") or r.get("name"))})
        elif list(r) == ["value"]:
            out.append(str(r["value"]))
        else:
            out.append({**r, "title": " · ".join(str(x) for x in list(r.values())[:2])})
    return out
