"""Google Sheets: connecting with OAuth (state checked, only spreadsheets), adding rows as RAW text."""

import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from tests.test_outputs import BLOC
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.core import connections, vault
from walaa.core.addresses import url as address
from walaa.tools import gsheets, sheets
from walaa.tools import registry as toolkit

CLIENT = "123-abc.apps.googleusercontent.com"
SID = "1AbCdEfGhIjKlMnOpQrStUvWxYz012345"
LINK = f"https://docs.google.com/spreadsheets/d/{SID}/edit#gid=0"


class Reply:
    def __init__(self, code, data):
        self.status_code, self.data = code, data

    def json(self):
        return self.data


class FakeGoogle:
    """Google's token endpoint and a one-sheet Sheets API, in memory."""

    def __init__(self):
        self.rows, self.calls, self.forms = [], [], []

    def post(self, url, data=None, **kw):
        self.forms.append((url, data))
        if url == address("google.revoke"):
            return Reply(200, {})
        if data.get("code") == "bad":
            return Reply(400, {"error": "invalid_grant", "error_description": "Bad Request"})
        out = {"access_token": "at-1", "expires_in": 3599, "scope": gsheets.SCOPE}
        if data["grant_type"] == "authorization_code":
            out["refresh_token"] = "rt-secret-123456"
        return Reply(200, out)

    def request(self, method, url, params=None, json=None, headers=None, **kw):
        self.calls.append((method, url, params, json))
        assert headers["Authorization"] == "Bearer at-1"
        if SID not in url and method == "POST" and url == address("google.sheets"):
            return Reply(200, {"spreadsheetId": SID, "spreadsheetUrl": LINK})
        if SID not in url:
            return Reply(404, {"error": {"message": "Requested entity was not found."}})
        if method == "GET" and url.endswith(SID):
            return Reply(200, {"properties": {"title": "Deals"}})
        if method == "GET" and "1%3A1" in url:
            return Reply(200, {"values": self.rows[:1]} if self.rows else {})
        if method == "GET":
            return Reply(200, {"values": self.rows})
        if method == "PUT":  # the first row
            self.rows[:1] = json["values"]
            return Reply(200, {})
        self.rows += json["values"]
        return Reply(200, {"updates": {"updatedRange": f"Sheet1!A2:B{len(self.rows)}"}})


@pytest.fixture
def google(monkeypatch):
    g = FakeGoogle()
    monkeypatch.setattr(httpx, "post", g.post)
    monkeypatch.setattr(httpx, "request", g.request)
    gsheets._token.update(value="", until=0.0)
    gsheets._pending.clear()
    return g


def connect(redirect="http://localhost:4317/oauth/google/callback", scopes=(gsheets.SCOPE,)):
    connections.save_client("google", CLIENT, "GOCSPX-secret")
    url = connections.start("google", redirect, list(scopes), "/app/tools/accounts?")
    q = parse_qs(urlparse(url).query)
    connections.finish(q["state"][0], "good-code")
    return q


def test_connecting_asks_google_for_spreadsheets_only(google):
    assert gsheets.ready() == (False, "set up your Google account in Tools → Accounts")
    with pytest.raises(connections.AccountError, match="isn't a Google OAuth client id"):
        connections.save_client("google", "abc", "GOCSPX-secret")
    q = connect()
    assert q["scope"] == [f"openid email {gsheets.SCOPE}"] and q["access_type"] == ["offline"] and q["client_id"] == [CLIENT]
    assert q["include_granted_scopes"] == ["true"]
    assert vault.get(gsheets.REFRESH) == "rt-secret-123456" and gsheets.ready() == (True, "")
    with pytest.raises(connections.AccountError, match="old or wasn't started here"):
        connections.finish(q["state"][0], "good-code")  # a state works once
    with pytest.raises(connections.AccountError, match="old or wasn't started here"):
        connections.finish("made-up", "good-code")
    url = connections.start("google", "http://localhost:4317/oauth/google/callback", [gsheets.SCOPE], "/")
    with pytest.raises(connections.AccountError, match="Google said no: Bad Request"):
        connections.finish(parse_qs(urlparse(url).query)["state"][0], "bad")
    connections.disconnect("google")
    assert vault.get(gsheets.REFRESH) is None and google.forms[-1] == (address("google.revoke"), {"token": "rt-secret-123456"})


def test_append_read_and_create(google):
    connect()
    out = toolkit.call("gsheets", "append", {"spreadsheet": LINK, "rows": [{"title": "PS5", "price": 300}]})
    assert out == {
        "url": f"https://docs.google.com/spreadsheets/d/{SID}/edit",
        "title": "Deals",
        "rows": 1,
        "range": "Sheet1!A2:B2",
    }
    toolkit.call("gsheets", "append", {"spreadsheet": SID, "title": "=IMPORTXML(1)", "shop": "مرحبا"})  # one row of columns
    assert google.rows == [["title", "price", "shop"], ["PS5", 300], ["=IMPORTXML(1)", "", "مرحبا"]]
    assert all(p.get("valueInputOption") == "RAW" for m, _, p, _ in google.calls if m in ("PUT", "POST") and p)
    got = toolkit.call("gsheets", "read", {"spreadsheet": SID})
    assert got["columns"] == ["title", "price", "shop"] and got["rows"][0] == {"title": "PS5", "price": 300, "shop": ""}
    made = toolkit.call("gsheets", "create", {"title": "New", "rows": [{"a": 1}]})
    assert made["url"] == LINK and made["rows"] == 1
    with pytest.raises(toolkit.ToolError, match="link"):
        toolkit.call("gsheets", "append", {"spreadsheet": "not a sheet", "rows": [1]})
    with pytest.raises(toolkit.ToolError, match="isn't shared"):
        toolkit.call("gsheets", "read", {"spreadsheet": "Z" * 30})
    assert sum(1 for url, f in google.forms if f.get("grant_type") == "refresh_token") == 0  # the token was kept


def test_connect_and_export_from_the_app(env, google, monkeypatch, tmp_path):
    monkeypatch.setattr(sheets, "SHEETS", tmp_path / "sheets")
    c = env["client"]
    assert c.get("/google").json()["redirect"] == "http://localhost:4317/oauth/google/callback"
    assert c.get("/oauth/google/start", follow_redirects=False).status_code == 400  # no client yet
    assert c.put("/google/client", json={"clientId": CLIENT, "clientSecret": "GOCSPX-secret"}).json()["configured"]
    go = c.get("/oauth/google/start", follow_redirects=False)
    assert go.status_code == 303 and go.headers["location"].startswith(address("google.signin"))
    state = parse_qs(urlparse(go.headers["location"]).query)["state"][0]
    no = c.get("/oauth/google/callback?error=access_denied", follow_redirects=False)
    assert "access_denied" in no.headers["location"]
    back = c.get(f"/oauth/google/callback?state={state}&code=good-code", follow_redirects=False)
    assert back.headers["location"] == "/app/tools/accounts?account=connected"
    status = c.get("/google").json()
    assert status["connected"] and "rt-secret" not in json.dumps(status) and "GOCSPX" not in json.dumps(status)
    c.put("/blocs/deals", json={"text": BLOC})
    run_id = bloc.execute("deals")["id"]
    out = c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "gsheet", "target": LINK}).json()
    assert out["kind"] == "gsheet" and out["label"] == "Google Sheet Deals" and out["link"].endswith(f"{SID}/edit")
    assert len(google.rows) == 3
    assert not c.post("/google/disconnect").json()["connected"]
    assert not c.delete("/google/client").json()["configured"]


def test_gmail_sends_only_with_a_yes(google, monkeypatch, tmp_path):
    import base64
    from email import message_from_bytes, policy

    from walaa.tools import files

    sent = []
    real_post = google.post

    def post(url, data=None, json=None, **kw):
        if url.startswith("https://gmail.googleapis.com"):
            sent.append(json)
            return Reply(200, {"id": "m1"})
        return real_post(url, data=data, **kw)

    monkeypatch.setattr(httpx, "post", post)
    connect()
    with pytest.raises(toolkit.ToolError, match="hasn't allowed sending email"):  # Google gave Sheets only
        toolkit.call("gmail", "send", {"to": "sara@example.com", "subject": "Hi"}, lambda q, owner_only=False: True)
    from walaa.core import settings

    settings.update("google", scopes=list(gsheets.SCOPES))
    (tmp_path / "Docs").mkdir()
    (tmp_path / "Docs" / "report.docx").write_bytes(b"DOCX")
    files.add_folder("docs", str(tmp_path / "Docs"))
    values = {"to": "Sara <sara@example.com>", "subject": "Report", "text": "مرحبا Sara", "attach": "docs/report.docx"}
    asked = []
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("gmail", "send", values, lambda q, owner_only=False: asked.append(q) or False)
    assert not sent and "sara@example.com" in asked[0] and "docs/report.docx" in asked[0] and "مرحبا" in asked[0]
    out = toolkit.call("gmail", "send", values, lambda q, owner_only=False: True)
    assert out == {"sent": True, "id": "m1", "to": "sara@example.com", "subject": "Report"}
    msg = message_from_bytes(base64.urlsafe_b64decode(sent[0]["raw"]), policy=policy.default)
    assert msg["To"] == "sara@example.com" and [p.get_filename() for p in msg.iter_attachments()] == ["report.docx"]
    for bad, why in [({"to": "not-an-email"}, "isn't an email"), ({"attach": "docs/../x"}, "outside")]:
        with pytest.raises(toolkit.ToolError, match=why):
            toolkit.call("gmail", "send", {**values, **bad}, lambda q, owner_only=False: True)
