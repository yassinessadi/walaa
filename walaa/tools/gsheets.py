"""Google Sheets through Google's official API: add a run's rows to your sheet, read one, make one.

It uses your Google account (Tools → Accounts, walaa/core/connections.py), with the Sheets
permission only. Walaa never sees your Google password.

Values are written as RAW, so a cell that starts with = stays text and can never run as a formula."""

import re
from urllib.parse import quote

import httpx

from walaa.core import connections
from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, number, register

# The Google account itself lives in walaa/core/connections.py; these names stay for older code.
ACCOUNT = connections.GOOGLE
CLIENT_ID, CLIENT_SECRET, REFRESH = ACCOUNT.client_id, ACCOUNT.client_secret, ACCOUNT.refresh
SCOPE = connections.SHEETS
GMAIL_SCOPE = connections.GMAIL_SEND
SCOPES = (SCOPE, GMAIL_SCOPE)
CALLBACK = ACCOUNT.callback
SHEET_ID = re.compile(r"[A-Za-z0-9_-]{20,100}")
TIMEOUT = httpx.Timeout(20.0, connect=10.0)
MAX_ROWS = 5000

_token = connections._tokens["google"]
_pending = connections._pending


def configured() -> bool:
    return connections.configured("google")


def connected() -> bool:
    return connections.connected("google")


def granted() -> set:
    return connections.granted("google")


def ready() -> tuple[bool, str]:
    return connections.has("google", (SCOPE,))


def access_token() -> str:
    try:
        return connections.access_token("google", (SCOPE,))
    except connections.AccountError as e:
        raise ToolError(str(e)) from None


# --- the API ---


def _api(method: str, url: str, **kw) -> dict:
    try:
        r = httpx.request(method, url, headers={"Authorization": f"Bearer {access_token()}"}, timeout=TIMEOUT, **kw)
    except httpx.HTTPError as e:
        raise ToolError(f"Google Sheets didn't answer: {type(e).__name__}") from e
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code == 401:
        connections.forget_token("google")
    if r.status_code >= 300:
        why = (data.get("error") or {}).get("message") if isinstance(data.get("error"), dict) else ""
        if r.status_code == 404:
            why = "no such spreadsheet (or it isn't shared with the Google account you connected)"
        raise ToolError(f"Google Sheets said no ({r.status_code}){': ' + why if why else ''}")
    return data


def sheet_id(value) -> str:
    text = str(value or "").strip()
    m = re.search(r"/spreadsheets/d/([A-Za-z0-9_-]+)", text)
    sid = m.group(1) if m else text
    if not SHEET_ID.fullmatch(sid):
        raise ToolError("give the Google Sheet's link (https://docs.google.com/spreadsheets/d/…) or its id")
    return sid


def link(sid: str) -> str:
    return f"https://docs.google.com/spreadsheets/d/{sid}/edit"


def _tab(values: dict) -> str:
    tab = str(values.get("tab") or "").strip()
    return "'" + tab.replace("'", "''") + "'!" if tab else ""


def cell(v):
    if v is None:
        return ""
    if isinstance(v, bool | int | float):
        return v
    if isinstance(v, dict | list):
        import json

        return json.dumps(v, ensure_ascii=False)
    return str(v)


def rows_of(values: dict) -> list[dict]:
    rows = values.get("rows")
    if rows is None:
        extra = {k: v for k, v in values.items() if k not in ("spreadsheet", "tab", "rows")}
        if not extra:
            raise ToolError("there's nothing to add: give it rows (like rows = offers) or columns (title = …)")
        return [extra]
    from walaa.blocs import outputs

    rows = outputs.rows_of(rows)
    if len(rows) > MAX_ROWS:
        raise ToolError(f"that's {len(rows)} rows; at most {MAX_ROWS} at a time")
    return rows


def append(values: dict) -> dict:
    sid = sheet_id(values.get("spreadsheet"))
    rows = rows_of(values)
    tab = _tab(values)
    first = _api("GET", f"{address('google.sheets')}/{sid}/values/{quote(tab + '1:1', safe='')}").get("values") or [[]]
    header = [str(h) for h in first[0]]
    new = [k for r in rows for k in r if k not in header]
    new = list(dict.fromkeys(new))
    if new:  # columns it hasn't seen go on the right of the first row
        header += new
        _api(
            "PUT",
            f"{address('google.sheets')}/{sid}/values/{quote(tab + 'A1', safe='')}",
            params={"valueInputOption": "RAW"},
            json={"values": [header]},
        )
    table = [[cell(r.get(h)) for h in header] for r in rows]
    done = _api(
        "POST",
        f"{address('google.sheets')}/{sid}/values/{quote(tab + 'A1', safe='')}:append",
        params={"valueInputOption": "RAW", "insertDataOption": "INSERT_ROWS"},
        json={"values": table},
    )
    title = (
        _api("GET", f"{address('google.sheets')}/{sid}", params={"fields": "properties.title"})
        .get("properties", {})
        .get("title", "")
    )
    return {
        "url": link(sid),
        "title": title,
        "rows": len(rows),
        "range": (done.get("updates") or {}).get("updatedRange", ""),
    }


def read(values: dict) -> dict:
    sid = sheet_id(values.get("spreadsheet"))
    limit = number(values.get("limit"), 200, 1, MAX_ROWS)
    got = (
        _api("GET", f"{address('google.sheets')}/{sid}/values/{quote(_tab(values) + 'A1:ZZ' + str(limit + 1), safe='')}").get(
            "values"
        )
        or []
    )
    if not got:
        return {"url": link(sid), "rows": []}
    header = [str(h) or f"column {i + 1}" for i, h in enumerate(got[0])]
    rows = [{h: (r[i] if i < len(r) else "") for i, h in enumerate(header)} for r in got[1:]]
    return {"url": link(sid), "columns": header, "rows": rows}


def create(values: dict) -> dict:
    title = str(values.get("title") or "").strip()
    if not title:
        raise ToolError("give the new sheet a title")
    made = _api("POST", address("google.sheets"), json={"properties": {"title": title[:200]}})
    sid = made.get("spreadsheetId", "")
    out = {"url": made.get("spreadsheetUrl") or link(sid), "title": title, "spreadsheet": sid, "rows": 0}
    if values.get("rows") is not None:
        out["rows"] = append({"spreadsheet": sid, "rows": values["rows"]})["rows"]
    return out


register(
    Tool(
        "gsheets",
        "Google Sheets",
        "Add rows to your Google Sheet, read one or make a new one, through Google's official API (you connect once).",
        ready,
        account=("google", (SCOPE,)),
    )
    .add(
        Action(
            "append",
            "add rows (or one row of columns) to the end of a Google Sheet",
            {
                "spreadsheet": "the sheet's link or id",
                "rows": "the rows to add (a value, like offers)",
                "tab": "which tab (optional: the first one)",
            },
            append,
            required=("spreadsheet",),
            any_values="columns",
        )
    )
    .add(
        Action(
            "read",
            "read the rows of a Google Sheet (its first row names the columns)",
            {"spreadsheet": "the sheet's link or id", "tab": "which tab (optional)", "limit": "at most this many rows (200)"},
            read,
            required=("spreadsheet",),
        )
    )
    .add(
        Action(
            "create",
            "make a new Google Sheet (and put rows in it)",
            {"title": "its title", "rows": "rows to put in it (optional)"},
            create,
            required=("title",),
        )
    )
)
