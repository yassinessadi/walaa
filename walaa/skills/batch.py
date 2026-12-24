"""“Repeat for each row”: a skill you showed once, done for every row of a table.

You give a table (an Excel or CSV file, one of Walaa's own sheets, or a Google Sheet) and say
which column fills which of the skill's values; the rest keep the skill's own value. Walaa
then runs the skill once per row, one after another, each run in History as usual. Steps
that send, pay or delete still ask you, on every row: nothing is approved for all rows at once.

A row that fails or waits for you doesn't stop the others; pressing Stop (here, or on a
question) ends the batch there. The batch file (data/batches/<id>.json) keeps each row's
result and what the run read, for the report you can download, and for running again only
the rows that didn't finish."""

import base64
import csv
import io
import json
import re
import secrets
from datetime import UTC, datetime

from walaa import DATA

BATCHES = DATA / "batches"
MAX_ROWS = 500
MAX_FOUND = 3  # results kept per row (the report has a column for each)
MAX_FILE = 5 * 1024 * 1024


class BatchError(Exception):
    pass


# ------------------------------------------------------------------ tables


def _clean_rows(columns: list, rows: list) -> dict:
    columns = [str(c).strip() or f"column {i + 1}" for i, c in enumerate(columns)]
    seen = {}
    for i, c in enumerate(columns):  # two columns with the same name: keep both
        if c in seen:
            columns[i] = f"{c} ({i + 1})"
        seen[c] = True
    out = []
    for r in rows:
        values = [("" if v is None else str(v).strip()) for v in (r if isinstance(r, list) else [r.get(c, "") for c in columns])]
        if any(values):
            out.append({c: (values[i] if i < len(values) else "") for i, c in enumerate(columns)})
    if not columns or not out:
        raise BatchError("That table has no rows under its first line (the column names).")
    if len(out) > MAX_ROWS:
        raise BatchError(f"That table has {len(out)} rows; at most {MAX_ROWS} at a time. Split it, then run each part.")
    return {"columns": columns, "rows": out}


def table_from_csv(text: str) -> dict:
    text = text.lstrip("\ufeff")
    try:
        dialect = csv.Sniffer().sniff(text[:4000], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    lines = list(csv.reader(io.StringIO(text), dialect))
    if not lines:
        raise BatchError("That file is empty.")
    return _clean_rows(lines[0], lines[1:])


def table_from_xlsx(data: bytes) -> dict:
    from openpyxl import load_workbook

    try:
        book = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise BatchError("I couldn't open that Excel file.")
    sheet = book.worksheets[0]
    lines = [list(r) for r in sheet.iter_rows(values_only=True, max_row=MAX_ROWS + 2)]
    book.close()
    if not lines:
        raise BatchError("That workbook's first sheet is empty.")
    return _clean_rows(lines[0], lines[1:])


def table_from_file(name: str, content_b64: str) -> dict:
    try:
        data = base64.b64decode(content_b64, validate=False)
    except ValueError:
        raise BatchError("That file didn't arrive whole: try again.")
    if len(data) > MAX_FILE:
        raise BatchError("That file is too big (at most 5 MB).")
    if name.lower().endswith((".xlsx", ".xlsm")):
        return table_from_xlsx(data)
    if name.lower().endswith((".csv", ".txt", ".tsv")):
        for enc in ("utf-8-sig", "cp1256", "cp1252"):  # Excel's CSV on an Arabic or French Windows
            try:
                return table_from_csv(data.decode(enc))
            except UnicodeDecodeError:
                continue
        raise BatchError("I couldn't read that file's letters: save it as CSV UTF-8 in Excel.")
    raise BatchError("Give an Excel (.xlsx) or CSV file.")


def table_from_sheet(name: str) -> dict:
    from walaa.tools import sheets

    try:
        path = sheets.sheet_path(name)
    except Exception as err:
        raise BatchError(str(err))
    rows = sheets.sheet_rows(path)
    if not rows:
        raise BatchError(f"Walaa has no sheet called “{name}” with rows in it.")
    return _clean_rows(list(rows[0].keys()), rows)


def table_from_google(link: str) -> dict:
    from walaa.tools import gsheets

    ok, why = gsheets.ready()
    if not ok:
        raise BatchError(why)
    got = gsheets.read({"spreadsheet": link, "limit": MAX_ROWS + 1})
    if not got.get("rows"):
        raise BatchError("That Google Sheet has no rows under its first line.")
    return _clean_rows(got["columns"], got["rows"])


def _norm(s: str) -> str:
    return re.sub(r"[\W_]+", "", str(s or "").lower())


def suggest(skill: dict, columns: list) -> dict:
    """Which column fills which value, by their names (None: keep the skill's own)."""
    out = {}
    for key, spec in skill["variables"].items():
        names = {_norm(key), _norm(spec.get("label") or "")} - {""}
        out[key] = next((c for c in columns if _norm(c) in names), None)
        if out[key] is None:  # "Customer name" for "customer"
            out[key] = next((c for c in columns if any(n and (n in _norm(c) or _norm(c) in n) for n in names)), None)
    return out


# ------------------------------------------------------------------ batches


def path_of(batch_id: str):
    if not re.fullmatch(r"[0-9a-f]{8}", batch_id or ""):
        raise KeyError(batch_id)
    return BATCHES / f"{batch_id}.json"


def get(batch_id: str) -> dict:
    p = path_of(batch_id)
    if not p.is_file():
        raise KeyError(batch_id)
    return json.loads(p.read_text(encoding="utf-8"))


def save(batch: dict):
    BATCHES.mkdir(parents=True, exist_ok=True)
    path_of(batch["id"]).write_text(json.dumps(batch, indent=1, ensure_ascii=False), encoding="utf-8")


def create(skill: dict, rows: list, mapping: dict, in_chrome=False, show=True, wait_minutes=30, columns=None) -> dict:
    """A batch waiting to start: each row's values for the skill, from the mapping."""
    known = skill["variables"]
    mapping = {k: v for k, v in (mapping or {}).items() if v}
    unknown = [k for k in mapping if k not in known]
    if unknown:
        raise BatchError(f"Not values of this skill: {', '.join(unknown)}")
    if not mapping:
        raise BatchError("Choose at least one column for one of the skill's values.")
    if not rows:
        raise BatchError("There are no rows.")
    if len(rows) > MAX_ROWS:
        raise BatchError(f"At most {MAX_ROWS} rows at a time.")
    missing = sorted({c for c in mapping.values() if not any(c in r for r in rows)})
    if missing:
        raise BatchError(f"No column called {', '.join(missing)} in the table.")
    batch = {
        "id": secrets.token_hex(4),
        "skill": skill["name"],
        "task": skill.get("task"),
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "status": "waiting",
        "mapping": mapping,
        "columns": list(columns or (rows[0].keys() if rows else [])),
        "options": {"inChrome": bool(in_chrome), "show": bool(show), "waitMinutes": int(wait_minutes)},
        "rows": [
            {
                "n": i,
                "cells": {k: str(v)[:500] for k, v in r.items()},
                "values": {var: str(r.get(col, ""))[:500] for var, col in mapping.items()},
                "status": "waiting",
            }
            for i, r in enumerate(rows, 1)
        ],
    }
    save(batch)
    return batch


def list_for(skill: str, limit: int = 10) -> list:
    if not BATCHES.is_dir():
        return []
    out = []
    for p in BATCHES.glob("*.json"):
        try:
            b = json.loads(p.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if b.get("skill") == skill:
            out.append(summary(b))
    return sorted(out, key=lambda b: b["createdAt"], reverse=True)[:limit]


def summary(b: dict) -> dict:
    counts = {}
    for r in b["rows"]:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {k: b[k] for k in ("id", "skill", "task", "createdAt", "status")} | {"rows": len(b["rows"]), "counts": counts}


def stop(batch_id: str) -> dict:
    b = get(batch_id)
    if b["status"] in ("waiting", "running"):
        b["stopAsked"] = True
        save(b)
    return b


def run(batch_id: str, run_entry=None, log=print) -> dict:
    """Run the batch's waiting rows, one at a time. Returns the batch."""
    from walaa.skills import schedules

    run_entry = run_entry or schedules.run_entry
    b = get(batch_id)
    b["status"], b["startedAt"] = "running", datetime.now(UTC).isoformat(timespec="seconds")
    save(b)
    opts = b["options"]
    for row in b["rows"]:
        if row["status"] != "waiting":
            continue
        if get(batch_id).get("stopAsked"):
            break
        row["status"] = "running"
        b["current"] = row["n"]
        save(b)
        log(f"▶ Row {row['n']} of {len(b['rows'])}: {', '.join(f'{k} = {v}' for k, v in row['values'].items())}")
        entry = {
            "id": secrets.token_hex(3),
            "skill": b["skill"],
            "values": row["values"],
            "headless": not opts.get("show", True),
            "waitMinutes": opts.get("waitMinutes", 30),
            "source": "dashboard",  # the batch tells you at the end, not every row
            "batch": b["id"],
        }
        if opts.get("inChrome"):
            entry["inChrome"] = True
        try:
            status = run_entry(entry)
        except Exception as err:
            status = "failed"
            row["error"] = str(err)[:300]
        row["status"] = str(status)
        row["run"] = entry.get("logId")
        data = getattr(status, "data", None) or {}
        if data.get("read"):
            row["read"] = {k: str(v)[:500] for k, v in data["read"].items()}
        if data.get("url"):  # where the run ended, and the first things it found there
            row["page"] = {"title": str(data.get("title") or "")[:200], "url": str(data["url"])[:500]}
            row["found"] = [
                {"text": str(f.get("text") or "")[:200], "url": str(f.get("url") or "")[:500]} for f in data.get("found") or []
            ][:MAX_FOUND]
        if str(status) == "stopped" or get(batch_id).get("stopAsked"):
            b["stopAsked"] = True  # Stop pressed (here, or on one of its questions): the batch ends here
        save(b)
        if b.get("stopAsked"):
            break
    b.pop("current", None)
    left = [r for r in b["rows"] if r["status"] in ("waiting", "running")]
    for r in left:
        r["status"] = "waiting"
    b["status"] = "stopped" if left or b.get("stopAsked") else "done"
    b["endedAt"] = datetime.now(UTC).isoformat(timespec="seconds")
    save(b)
    done = sum(1 for r in b["rows"] if r["status"] == "done")
    log(f"{'✓' if b['status'] == 'done' else '◌'} {done} of {len(b['rows'])} rows done.")
    return b


def again(batch_id: str) -> dict:
    """A new batch with the rows that didn't finish."""
    b = get(batch_id)
    from walaa.skills.runner import load_skill

    rows = [r["cells"] for r in b["rows"] if r["status"] != "done"]
    if not rows:
        raise BatchError("Every row is done.")
    o = b["options"]
    return create(
        load_skill(b["skill"]),
        rows,
        b["mapping"],
        o.get("inChrome"),
        o.get("show", True),
        o.get("waitMinutes", 30),
        b.get("columns"),
    )


def report_csv(batch_id: str) -> str:
    """The table, with each row's result and what the run read, for Excel (UTF-8, Arabic included)."""
    b = get(batch_id)
    reads = list(dict.fromkeys(k for r in b["rows"] for k in (r.get("read") or {})))
    out = io.StringIO()
    w = csv.writer(out)
    columns = b.get("columns") or (list(b["rows"][0]["cells"]) if b["rows"] else [])
    found = max((len(r.get("found") or []) for r in b["rows"]), default=0)
    pages = any(r.get("page") for r in b["rows"])
    head = [*columns, "result", *reads]
    if pages:
        head += ["ended on", "address"]
    for k in range(1, found + 1):
        head += [f"found {k}", f"found {k} link"]
    w.writerow(head)
    for r in b["rows"]:
        line = [*(r["cells"].get(c, "") for c in columns), r["status"], *((r.get("read") or {}).get(k, "") for k in reads)]
        if pages:
            line += [(r.get("page") or {}).get("title", ""), (r.get("page") or {}).get("url", "")]
        got = r.get("found") or []
        for k in range(found):
            line += [got[k]["text"], got[k]["url"]] if k < len(got) else ["", ""]
        w.writerow(line)
    return "\ufeff" + out.getvalue()
