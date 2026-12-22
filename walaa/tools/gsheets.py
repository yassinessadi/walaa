"""Google Sheets through Google's official API: add a run's rows to your sheet, read one, make one.

You connect once: make an OAuth client in Google Cloud (a "Web application", with the redirect
address the Tools page shows), paste its id and secret, press Connect Google and say yes on
Google's own page. Walaa never sees your Google password; it keeps only the refresh token Google
gives it, in the vault, and asks for nothing but spreadsheets. Disconnect revokes it at Google.

Values are written as RAW, so a cell that starts with = stays text and can never run as a formula."""

import re
import secrets
import time
from urllib.parse import quote, urlencode

import httpx

from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, number, register

CLIENT_ID = "google_client_id"
CLIENT_SECRET = "google_client_secret"
REFRESH = "google_refresh_token"
SCOPE = "https://www.googleapis.com/auth/spreadsheets"
GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send"  # send only: it can't read your mail
SCOPES = (SCOPE, GMAIL_SCOPE)
CALLBACK = "/oauth/google/callback"
SHEET_ID = re.compile(r"[A-Za-z0-9_-]{20,100}")
TIMEOUT = httpx.Timeout(20.0, connect=10.0)
MAX_ROWS = 5000

_token = {"value": "", "until": 0.0}
_pending: dict[str, tuple[float, str]] = {}  # state -> (until, redirect address)


def _get(name: str) -> str:
    from walaa.core import vault

    return (vault.get(name) or "").strip()


def configured() -> bool:
    return bool(_get(CLIENT_ID) and _get(CLIENT_SECRET))


def connected() -> bool:
    return configured() and bool(_get(REFRESH))


def ready() -> tuple[bool, str]:
    if not configured():
        return False, "paste your Google OAuth client id and secret in Tools → Google Sheets"
    if not _get(REFRESH):
        return False, "press Connect Google in Tools → Google Sheets"
    if SCOPE not in granted():
        return False, "Google didn't allow Sheets: press Connect Google again and tick it"
    return True, ""


def granted() -> set:
    """What Google allowed: Sheets, and Gmail sending if you connected since it was added."""
    from walaa.core import settings

    if not connected():
        return set()
    scopes = settings.load()["google"].get("scopes")
    return {SCOPE} if scopes is None else set(scopes)


def status(redirect: str) -> dict:
    from walaa.core import vault

    info = vault.info(CLIENT_ID) or {}
    have = granted()
    return {
        "configured": configured(),
        "connected": connected(),
        "sheets": SCOPE in have,
        "gmail": GMAIL_SCOPE in have,
        "clientHint": _get(CLIENT_ID)[:12] + "…" if _get(CLIENT_ID) else "",
        "fromEnv": info.get("from") not in (None, "vault"),
        "redirect": redirect,
    }


def save_client(client_id: str, client_secret: str):
    from walaa.core import vault

    client_id, client_secret = client_id.strip(), client_secret.strip()
    if not client_id.endswith(".apps.googleusercontent.com"):
        raise ToolError("that isn't a Google OAuth client id (it ends with .apps.googleusercontent.com)")
    if len(client_secret) < 10:
        raise ToolError("paste the client secret too")
    vault.put(CLIENT_ID, client_id)
    vault.put(CLIENT_SECRET, client_secret)


# --- connecting (OAuth) ---


def start(redirect: str) -> str:
    """Google's sign-in page for this client; it comes back to redirect with a code."""
    if not configured():
        raise ToolError("paste your Google OAuth client id and secret first")
    now = time.time()
    for s, (until, _) in list(_pending.items()):
        if until < now:
            _pending.pop(s, None)
    state = secrets.token_urlsafe(24)
    _pending[state] = (now + 600, redirect)
    query = {
        "client_id": _get(CLIENT_ID),
        "redirect_uri": redirect,
        "response_type": "code",
        "scope": " ".join(SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "false",
        "state": state,
    }
    return f"{address('google.signin')}?{urlencode(query)}"


def finish(state: str, code: str):
    """Google sent you back: swap the code for a refresh token and keep it in the vault."""
    from walaa.core import vault

    until, redirect = _pending.pop(state or "", (0.0, ""))
    if until < time.time():
        raise ToolError("that sign-in link is old or wasn't started here: press Connect Google again")
    data = _post_token(
        {
            "code": code,
            "client_id": _get(CLIENT_ID),
            "client_secret": _get(CLIENT_SECRET),
            "redirect_uri": redirect,
            "grant_type": "authorization_code",
        }
    )
    from walaa.core import settings

    allowed = set(str(data.get("scope") or " ".join(SCOPES)).split()) & set(SCOPES)
    if not allowed:
        raise ToolError("Google gave neither Sheets nor Gmail: connect again and tick the boxes")
    if not data.get("refresh_token"):
        raise ToolError("Google gave no refresh token: remove Walaa at myaccount.google.com/permissions and connect again")
    vault.put(REFRESH, data["refresh_token"])
    settings.update("google", scopes=sorted(allowed))
    _token.update(value=data.get("access_token") or "", until=time.time() + int(data.get("expires_in") or 0) - 60)


def disconnect():
    from walaa.core import vault

    refresh = _get(REFRESH)
    if refresh:
        try:
            httpx.post(address("google.revoke"), data={"token": refresh}, timeout=TIMEOUT)
        except httpx.HTTPError:
            pass  # forgotten here either way
    vault.delete(REFRESH)
    from walaa.core import settings

    settings.update("google", scopes=None)
    _token.update(value="", until=0.0)


def _post_token(form: dict) -> dict:
    try:
        r = httpx.post(address("google.token"), data=form, timeout=TIMEOUT)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise ToolError(f"Google didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        why = data.get("error_description") or data.get("error") or r.status_code
        raise ToolError(f"Google said no: {why}")
    return data


def access_token() -> str:
    if _token["value"] and _token["until"] > time.time():
        return _token["value"]
    data = _post_token(
        {
            "client_id": _get(CLIENT_ID),
            "client_secret": _get(CLIENT_SECRET),
            "refresh_token": _get(REFRESH),
            "grant_type": "refresh_token",
        }
    )
    _token.update(value=data["access_token"], until=time.time() + int(data.get("expires_in") or 3600) - 60)
    return _token["value"]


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
        _token.update(value="", until=0.0)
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
