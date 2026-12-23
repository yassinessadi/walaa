"""Your Google account: set up once, every tool uses it, each asks only for the permission it needs."""

import base64
import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from tests.test_gsheets import CLIENT, Reply, connect, google  # noqa: F401 (fixture)
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import connections
from walaa.tools import connectors
from walaa.tools import registry as toolkit

CAL = "https://www.googleapis.com/auth/calendar.readonly"
REDIRECT = "http://localhost:4317/oauth/google/callback"


def id_token(email: str) -> str:
    body = base64.urlsafe_b64encode(json.dumps({"email": email}).encode()).decode().rstrip("=")
    return f"e30.{body}.sig"


def gives(google, scopes, email="sara@example.com"):
    """Google's next token answer: these permissions (all of them, as include_granted_scopes does)."""
    real = google.post

    def post(url, data=None, **kw):
        r = real(url, data=data, **kw)
        if data and data.get("grant_type") == "authorization_code" and r.status_code == 200:
            r.data.update(scope=" ".join(["openid", "email", *scopes]), id_token=id_token(email))
        return r

    return post


def test_each_tool_asks_only_for_what_it_needs(google, monkeypatch):
    connect()  # Sheets only
    assert toolkit.TOOLS["gsheets"].status() == (True, "")
    assert toolkit.TOOLS["gmail"].status() == (False, "Google hasn't allowed sending email yet: press Allow in Tools → Accounts")
    # Allow for Gmail asks for gmail.send only, on top of what Google gave before
    asked = connections.wanted("google", tool="gmail")
    assert asked == [connections.GMAIL_SEND]
    url = connections.start("google", REDIRECT, asked, "/app/tools?open=gmail")
    q = parse_qs(urlparse(url).query)
    assert q["scope"] == [f"openid email {connections.GMAIL_SEND}"] and q["include_granted_scopes"] == ["true"]
    monkeypatch.setattr(httpx, "post", gives(google, [connections.SHEETS, connections.GMAIL_SEND]))
    assert connections.finish(q["state"][0], "good-code") == "/app/tools?open=gmail"
    assert toolkit.TOOLS["gmail"].status() == (True, "") and toolkit.TOOLS["gsheets"].status() == (True, "")
    status = connections.status("google", REDIRECT)
    assert status["email"] == "sara@example.com" and status["connected"]
    by_scope = {p["scope"]: p for p in status["permissions"]}
    assert [t["name"] for t in by_scope[connections.SHEETS]["tools"]] == ["gsheets"]
    assert [t["name"] for t in by_scope[connections.GMAIL_SEND]["tools"]] == ["gmail"]
    assert by_scope[connections.SHEETS]["api"].endswith("sheets.googleapis.com")
    gmail = next(t for t in toolkit.describe() if t["name"] == "gmail")["account"]
    assert gmail["account"] == "google" and gmail["needs"][0]["granted"]
    connections.disconnect("google")  # one place: every tool loses it
    assert not toolkit.TOOLS["gsheets"].status()[0] and not toolkit.TOOLS["gmail"].status()[0]
    assert connections.status("google", REDIRECT)["email"] == ""


def test_only_permissions_a_tool_here_needs(google):
    connections.save_client("google", CLIENT, "GOCSPX-secret")
    with pytest.raises(connections.AccountError, match="no tool here needs"):
        connections.wanted("google", ["https://www.googleapis.com/auth/gmail.readonly"])
    with pytest.raises(connections.AccountError, match="doesn't use your Google account"):
        connections.wanted("google", tool="youtube")
    with pytest.raises(connections.AccountError, match="no account called"):
        connections.wanted("dropbox")
    assert connections.wanted("google") == [connections.SHEETS, connections.GMAIL_SEND]  # the setup's ticks


def test_a_connector_uses_your_google_account(google, monkeypatch):
    connectors.install("google_calendar")
    connectors.reload()
    cal = toolkit.TOOLS["google_calendar"]
    assert cal.account == ("google", (CAL,)) and cal.key is None
    assert json.loads((connectors.CONNECTORS / "google_calendar.json").read_text(encoding="utf-8"))["version"] == 3
    connect()
    assert cal.status() == (False, "Google hasn't allowed calendar readonly yet: press Allow in Tools → Accounts")
    assert CAL in connections.users("google") and connections.wanted("google", [CAL]) == [CAL]
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("google_calendar", "calendars", {})
    monkeypatch.setattr(httpx, "post", gives(google, [connections.SHEETS, CAL]))
    q = parse_qs(urlparse(connections.start("google", REDIRECT, [CAL], "/")).query)
    connections.finish(q["state"][0], "good-code")
    seen = {}

    class Stream:
        status_code, headers = 200, {"content-type": "application/json"}

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def iter_bytes(self):
            yield b'{"items": []}'

    def stream(self, method, url, params=None, json=None, headers=None):
        seen.update(url=url, auth=headers["Authorization"], params=params)
        return Stream()

    monkeypatch.setattr(httpx.Client, "stream", stream)
    out = toolkit.call("google_calendar", "events", {"calendar": "primary", "timeMin": "2026-12-24T00:00:00Z"})
    assert out == {"items": []} and seen["auth"] == "Bearer at-1"
    assert seen["url"].endswith("/calendars/primary/events") and seen["params"]["orderBy"] == "startTime"
    assert "at-1" not in (connectors.CONNECTORS / "google_calendar.json").read_text(encoding="utf-8")


def test_checking_an_account_connector():
    base = {"name": "cal", "base": "https://www.googleapis.com/calendar/v3", "actions": [{"name": "x", "path": "/x"}]}
    for auth, why in [
        ({"type": "account", "account": "dropbox", "scopes": [CAL]}, "no account called"),
        ({"type": "account", "account": "google"}, "which Google permissions"),
        ({"type": "account", "account": "google", "scopes": ["https://evil.example/x"]}, "isn't a Google permission"),
    ]:
        with pytest.raises(connectors.ConnectorError, match=why):
            connectors.check({**base, "auth": auth})
    ok = connectors.check({**base, "auth": {"type": "account", "scopes": [CAL, CAL]}})
    assert ok["auth"] == {"type": "account", "account": "google", "scopes": [CAL]} and ok["version"] == 3
    google_api = {
        "openapi": "3.0.0",
        "info": {"title": "Calendar"},
        "servers": [{"url": "https://www.googleapis.com/calendar/v3"}],
        "components": {
            "securitySchemes": {
                "g": {
                    "type": "oauth2",
                    "flows": {
                        "authorizationCode": {
                            "authorizationUrl": "https://accounts.google.com/o/oauth2/auth",
                            "scopes": {CAL: "read", "https://www.googleapis.com/auth/calendar": "all"},
                        }
                    },
                }
            }
        },
        "paths": {"/users/me/calendarList": {"get": {"operationId": "calendars"}}},
    }
    spec = connectors.from_openapi(google_api)["spec"]
    assert spec["auth"]["type"] == "account" and spec["auth"]["scopes"][0] == CAL and spec["version"] == 3


def test_the_accounts_page(env, google, monkeypatch):
    c = env["client"]
    monkeypatch.setattr(httpx, "post", gives(google, [connections.GMAIL_SEND]))
    [g] = c.get("/accounts").json()
    assert g["name"] == "google" and not g["configured"] and g["redirect"] == REDIRECT
    assert c.put("/accounts/google/client", json={"clientId": CLIENT, "clientSecret": "GOCSPX-secret"}).json()["configured"]
    go = c.get("/oauth/google/start?for=gmail", follow_redirects=False)
    q = parse_qs(urlparse(go.headers["location"]).query)
    assert go.status_code == 303 and q["scope"] == [f"openid email {connections.GMAIL_SEND}"]
    assert c.get("/oauth/google/start?scope=https://evil.example/x", follow_redirects=False).status_code == 400
    back = c.get(f"/oauth/google/callback?state={q['state'][0]}&code=good-code", follow_redirects=False)
    assert back.headers["location"] == "/app/tools?open=gmail&account=connected"
    assert c.get("/accounts/dropbox").status_code == 404
    assert not c.post("/accounts/google/disconnect").json()["connected"]
    assert not c.delete("/accounts/google/client").json()["configured"]
