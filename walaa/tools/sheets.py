"""Spreadsheets: your own tables on this computer, as CSV files that open in Excel (Arabic included)."""

import csv
import io
import re
from pathlib import Path

from walaa import DATA
from walaa.tools.registry import Action, Tool, ToolError, register

SHEETS = DATA / "sheets"
SHEET_NAME = re.compile(r"^[\w\- ]{1,60}$")
MAX_ROWS = 50_000


def sheets_root() -> Path:
    return SHEETS


def sheet_path(name) -> Path:
    name = " ".join(str(name or "").split())
    if not SHEET_NAME.match(name):
        raise ToolError("a sheet name is letters, digits, spaces, - and _ (at most 60)")
    return sheets_root() / f"{name}.csv"


def sheet_rows(path: Path) -> list:
    if not path.is_file():
        return []
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def cell(v) -> str:
    """One cell's text. A leading = + - @ is made plain text, so Excel never runs it as a formula."""
    if isinstance(v, (list, dict)):
        v = ", ".join(map(str, v.values() if isinstance(v, dict) else v))
    text = " ".join(str("" if v is None else v).split())[:5000]
    return "'" + text if text[:1] in ("=", "+", "-", "@") else text


def write_rows(path: Path, rows: list) -> None:
    """Write the rows (dicts) with every column any of them has, first seen first."""
    columns = []
    for r in rows:
        columns += [k for k in r if k not in columns]
    path.parent.mkdir(parents=True, exist_ok=True)
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=columns, restval="")
    w.writeheader()
    w.writerows(rows)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(buf.getvalue(), encoding="utf-8-sig", newline="")  # with a BOM, Excel shows Arabic right
    tmp.replace(path)


def sheet_add_row(values: dict) -> dict:
    path = sheet_path(values.get("sheet"))
    row = {k: cell(v) for k, v in values.items() if k != "sheet"}
    if not row:
        raise ToolError("say what goes in the row, like: title = v.title, link = v.url")
    rows = sheet_rows(path)
    if len(rows) >= MAX_ROWS:
        raise ToolError(f"{path.stem} is full ({MAX_ROWS} rows)")
    rows.append(row)
    write_rows(path, rows)
    return {"sheet": path.stem, "rows": len(rows), "file": str(path)}


def save_table(sheet, rows) -> dict:
    """Replace a sheet with a whole table: a list of rows (like what titles.top or youtube.search give)."""
    path = sheet_path(sheet)
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        raise ToolError("rows must be a list of rows, like the result of titles.top or youtube.search")
    if len(rows) > MAX_ROWS:
        raise ToolError(f"at most {MAX_ROWS} rows")
    clean = [{str(k): cell(v) for k, v in r.items()} for r in rows]
    write_rows(path, clean)
    return {"sheet": path.stem, "rows": len(clean), "file": str(path)}


def sheet_save(values: dict) -> dict:
    return save_table(values.get("sheet"), values.get("rows"))


def sheet_read(values: dict) -> list:
    path = sheet_path(values.get("sheet"))
    if not path.is_file():  # like lists and notes: a wrong name is an error, not an empty sheet
        raise ToolError(f"There's no sheet called {path.stem} (sheet.list shows yours)", code="not_found")
    return sheet_rows(path)


def sheet_list(_values: dict) -> list:
    root = sheets_root()
    return sorted(p.stem for p in root.glob("*.csv")) if root.is_dir() else []


register(
    Tool(
        "sheet",
        "Spreadsheets",
        "Your own tables on this computer (data/sheets/*.csv): they open in Excel, Arabic included.",
        lambda: (True, ""),
    )
    .add(
        Action(
            "add_row",
            "add a row to a sheet (made the first time); every other value becomes a column",
            {"sheet": "the sheet's name"},
            sheet_add_row,
            ("sheet",),
            any_values="columns",
        )
    )
    .add(
        Action(
            "save",
            "save a whole table in a sheet, replacing what it had (the result of titles.top, youtube.search…)",
            {"sheet": "the sheet's name", "rows": "the list of rows"},
            sheet_save,
            ("sheet", "rows"),
        )
    )
    .add(Action("read", "the rows of a sheet", {"sheet": "the sheet's name"}, sheet_read, ("sheet",)))
    .add(Action("list", "the names of your sheets", {}, sheet_list))
)
