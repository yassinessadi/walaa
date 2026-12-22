"""Word and Excel documents: make them, read them, open them — with or without Office installed.

Documents are made and read in Python (python-docx, openpyxl), so this works on any computer and
on a server too; "open" shows one in Word or Excel (or whatever opens .docx/.xlsx on this PC).
Like the files tool, it only works in the folders you allowed (Tools → Files) and never replaces
a document: a new one gets a free name (report (2).docx).

Text for Word can be simple Markdown: "# Title", "## Part", "- a point", "1. a step", blank lines
between paragraphs, and **bold**. Rows (a list of tables rows, like a Find result) become a table.
In Excel, a value that starts with = stays text: it never runs as a formula."""

import re
from pathlib import Path

from walaa.tools.files import free, info, ready, resolve, shown
from walaa.tools.registry import Action, Tool, ToolError, number, register

MAX_ROWS = 50_000
MAX_TEXT = 500_000


def _rows(v) -> list[dict]:
    from walaa.blocs import outputs

    rows = outputs.rows_of(v)
    if len(rows) > MAX_ROWS:
        raise ToolError(f"that's {len(rows)} rows; at most {MAX_ROWS}")
    return rows


def _target(values: dict, ext: str) -> Path:
    p = resolve(values.get("path"), must_exist=False)
    if p.is_dir() or not p.suffix:
        title = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(values.get("title") or "document")).strip()[:80] or "document"
        p = p / f"{title}{ext}"
    if p.suffix.lower() != ext:
        raise ToolError(f"the file name ends with {ext}")
    p = free(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def _text(v) -> str:
    if isinstance(v, str):
        return v
    from walaa.blocs.lang import to_text

    return to_text(v)


# --- Word ---


def _runs(par, text: str):
    for i, part in enumerate(re.split(r"\*\*(.+?)\*\*", text)):
        if part:
            par.add_run(part).bold = i % 2 == 1


def word(values: dict) -> dict:
    from docx import Document

    p = _target(values, ".docx")
    doc = Document()
    if values.get("title"):
        doc.add_heading(str(values["title"])[:200], level=0)
    text = _text(values.get("text") or "")
    if len(text) > MAX_TEXT:
        raise ToolError("that's too much text for one document")
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n")):
        for line in block.split("\n"):
            line = line.rstrip()
            if not line.strip():
                continue
            if m := re.match(r"^(#{1,3})\s+(.*)", line):
                doc.add_heading(m.group(2), level=len(m.group(1)))
            elif m := re.match(r"^\s*[-*•]\s+(.*)", line):
                _runs(doc.add_paragraph(style="List Bullet"), m.group(1))
            elif m := re.match(r"^\s*\d+[.)]\s+(.*)", line):
                _runs(doc.add_paragraph(style="List Number"), m.group(1))
            else:
                _runs(doc.add_paragraph(), line)
    if values.get("rows") is not None:
        rows = _rows(values["rows"])
        cols = list(dict.fromkeys(k for r in rows for k in r))[:30]
        if cols:
            table = doc.add_table(rows=1, cols=len(cols))
            table.style = "Table Grid"
            for c, name in zip(table.rows[0].cells, cols, strict=True):
                c.text = str(name)
                for run in c.paragraphs[0].runs:
                    run.bold = True
            for r in rows[:2000]:
                for c, name in zip(table.add_row().cells, cols, strict=True):
                    c.text = "" if r.get(name) is None else str(r.get(name))
    doc.save(str(p))
    return {**info(p), "made": "word"}


def read_word(p: Path) -> dict:
    from docx import Document

    doc = Document(str(p))
    lines = []
    for par in doc.paragraphs:
        style = (par.style.name or "").lower() if par.style is not None else ""
        if not par.text.strip():
            continue
        if style.startswith("heading") or style == "title":
            level = re.sub(r"\D", "", style) or "1"
            lines.append("#" * min(int(level), 3) + " " + par.text)
        elif "list" in style:
            lines.append("- " + par.text)
        else:
            lines.append(par.text)
    tables = []
    for t in doc.tables:
        cells = [[c.text for c in row.cells] for row in t.rows]
        if cells:
            head = [h or f"column {i + 1}" for i, h in enumerate(cells[0])]
            tables.append([dict(zip(head, row, strict=False)) for row in cells[1:]])
    return {**info(p), "text": "\n\n".join(lines)[:MAX_TEXT], "tables": tables}


# --- Excel ---


def excel(values: dict) -> dict:
    from openpyxl import Workbook
    from openpyxl.styles import Font

    p = _target(values, ".xlsx")
    rows = _rows(values.get("rows") if values.get("rows") is not None else [])
    cols = list(dict.fromkeys(k for r in rows for k in r))
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\[\]:*?/\\]", "_", str(values.get("sheet") or "Sheet1"))[:31]
    ws.append(cols)
    for c in ws[1]:
        c.font = Font(bold=True)
    for r in rows:
        ws.append([_cell(r.get(c)) for c in cols])
    for row in ws.iter_rows(min_row=2):
        for c in row:
            if isinstance(c.value, str) and c.value.startswith("="):
                c.data_type = "s"  # text, never a formula
    for i, c in enumerate(cols, 1):
        width = max([len(str(c))] + [len(str(r.get(c) or "")) for r in rows[:200]])
        ws.column_dimensions[ws.cell(1, i).column_letter].width = min(60, max(8, width + 2))
    ws.freeze_panes = "A2"
    wb.save(str(p))
    return {**info(p), "made": "excel", "rows": len(rows)}


def _cell(v):
    if v is None or isinstance(v, bool | int | float):
        return v
    if isinstance(v, dict | list):
        import json

        return json.dumps(v, ensure_ascii=False)
    return str(v)


def read_excel(p: Path, sheet: str | None, limit: int) -> dict:
    from openpyxl import load_workbook

    wb = load_workbook(str(p), read_only=True, data_only=True)
    try:
        ws = wb[sheet] if sheet else wb.worksheets[0]
    except KeyError:
        raise ToolError(f"there's no sheet called “{sheet}” (it has: {', '.join(wb.sheetnames)})") from None
    got = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i > limit:
            break
        got.append(list(row))
    wb.close()
    if not got:
        return {**info(p), "sheets": wb.sheetnames, "columns": [], "rows": []}
    head = [str(h) if h is not None else f"column {i + 1}" for i, h in enumerate(got[0])]
    rows = [dict(zip(head, r, strict=False)) for r in got[1:] if any(v is not None for v in r)]
    return {**info(p), "sheets": wb.sheetnames, "columns": head, "rows": rows}


def read(values: dict) -> dict:
    p = resolve(values.get("path"))
    ext = p.suffix.lower()
    if ext == ".docx":
        return read_word(p)
    if ext in (".xlsx", ".xlsm"):
        return read_excel(p, values.get("sheet") or None, number(values.get("limit"), 1000, 1, MAX_ROWS))
    raise ToolError(f"I read Word (.docx) and Excel (.xlsx) documents; {shown(p)} isn't one")


def open_doc(values: dict) -> dict:
    from walaa.tools import files

    return files.open_file(values)


PATH = "where: a folder (docs/reports) or folder/name.docx"

register(
    Tool(
        "docs",
        "Word & Excel",
        "Make and read Word and Excel documents in your folders (Office not needed); open them in Word or Excel.",
        ready,
    )
    .add(
        Action(
            "word",
            "make a Word document from text (# headings, - points, **bold**) and rows (a table)",
            {"path": PATH, "title": "its title (optional)", "text": "what it says", "rows": "a table (optional)"},
            word,
            required=("path",),
        )
    )
    .add(
        Action(
            "excel",
            "make an Excel workbook from rows (the first row names the columns)",
            {"path": "where: a folder or folder/name.xlsx", "rows": "the rows (a value, like offers)", "sheet": "", "title": ""},
            excel,
            required=("path", "rows"),
        )
    )
    .add(
        Action(
            "read",
            "read a Word document (its text and tables) or an Excel sheet (its rows)",
            {"path": "the document, like docs/report.docx", "sheet": "which sheet (Excel)", "limit": "rows (1000)"},
            read,
            required=("path",),
        )
    )
    .add(
        Action(
            "open",
            "open a document on this computer (in the app you chose for it, or Word / Excel)",
            {"path": "the document", "app": "word, excel, vscode… (optional)"},
            open_doc,
            required=("path",),
        )
    )
)
