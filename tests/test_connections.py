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


# --- accounts you add (any OAuth 2 service) ---

HUB = {
    "name": "hub",
    "title": "Hub",
    "signin": "https://hub.example/login/oauth/authorize",
    "token": "https://hub.example/login/oauth/access_token",
    "console": "https://hub.example/settings/developers",
    "pkce": True,
    "permissions": [{"scope": "repo", "title": "Your repositories"}, {"scope": "read:user", "title": "Your profile"}],
}
HUB_REDIRECT = "http://localhost:4317/oauth/hub/callback"


class FakeHub:
    """A service that gives one token and no refresh token (like GitHub), scopes split by commas."""

    def __init__(self, refresh=False):
        self.forms, self.refresh = [], refresh

    def post(self, url, data=None, headers=None, auth=None, **kw):
        self.forms.append({"url": url, "data": dict(data or {}), "auth": auth, "headers": headers})
        if data.get("code") == "bad":
            return Reply(200, {"error": "bad_verification_code", "error_description": "The code is wrong."})
        out = {"access_token": "hub-at", "token_type": "bearer", "scope": "repo,read:user"}
        if self.refresh:
            out.update(refresh_token="hub-rt-123456", expires_in=3600)
        return Reply(200, out)


@pytest.fixture
def hub(monkeypatch):
    h = FakeHub()
    monkeypatch.setattr(httpx, "post", h.post)
    connections._pending.clear()
    connections._tokens.pop("hub", None)
    return h


def test_checking_an_account_file():
    ok = connections.check_spec({**HUB, "base": ["openid"], "params": {"audience": "api"}})
    assert ok["version"] == 1 and ok["clientAuth"] == "post" and ok["revoke"] == "" and ok["params"] == {"audience": "api"}
    for bad, why in [
        ([], "JSON object"),
        ({**HUB, "name": "Hub!"}, "Name"),
        ({**HUB, "name": "google"}, "is taken"),
        ({**HUB, "name": "presets"}, "is taken"),
        ({**HUB, "version": 9}, "newer Walaa"),
        ({**HUB, "signin": "http://hub.example/login"}, "Sign-in address"),
        ({**HUB, "token": "https://me:pw@hub.example/t"}, "without a password"),
        ({**HUB, "clientSecret": "s3cret"}, "Don't put the client secret"),
        ({**HUB, "permissions": [{"scope": "a b"}]}, "Permission 1"),
        ({**HUB, "params": {"redirect_uri": "https://evil.example"}}, "can't be set here"),
        ({**HUB, "clientAuth": "jwt"}, "post or basic"),
    ]:
        with pytest.raises(connections.AccountError, match=why):
            connections.check_spec(bad)
    assert connections.check_spec({**HUB, "token": "http://localhost:8080/token"})["token"].startswith("http://localhost")


def test_ready_accounts_to_start_from():
    names = [p["name"] for p in connections.presets()]
    assert {"github", "microsoft", "spotify", "dropbox"} <= set(names)
    github = next(p for p in connections.presets() if p["name"] == "github")
    assert not github["added"] and github["permissions"]
    connections.save_spec(github)
    assert next(p for p in connections.presets() if p["name"] == "github")["added"]
    assert "github" in connections.PROVIDERS


def test_an_account_you_add(hub):
    connections.save_spec(HUB)
    assert (connections.ACCOUNTS / "hub.json").is_file()
    assert connections.has("hub", ["repo"]) == (False, "set up your Hub account in Tools → Accounts")
    connections.save_client("hub", "Iv1.short", "hub-secret-123")
    from walaa.core import vault

    assert vault.get("account:hub:client_secret") == "hub-secret-123"
    assert vault.env_name("account:hub:client_secret") == "ACCOUNT_HUB_CLIENT_SECRET"
    assert connections.wanted("hub") == []  # no ticks: added accounts ask only for what you choose
    url = connections.start("hub", HUB_REDIRECT, ["repo"], "/app/tools/accounts?")
    assert url.startswith("https://hub.example/login/oauth/authorize?")
    q = parse_qs(urlparse(url).query)
    assert q["scope"] == ["repo"] and q["code_challenge_method"] == ["S256"] and "access_type" not in q
    with pytest.raises(connections.AccountError, match="said no: The code is wrong"):
        state = parse_qs(urlparse(connections.start("hub", HUB_REDIRECT, ["repo"], "/")).query)["state"][0]
        connections.finish(state, "bad")
    assert connections.finish(q["state"][0], "good") == "/app/tools/accounts?"
    sent = hub.forms[-1]
    assert sent["data"]["code_verifier"] and sent["data"]["client_secret"] == "hub-secret-123"
    assert sent["headers"]["Accept"] == "application/json"
    assert connections.granted("hub") == {"repo", "read:user"}
    assert vault.get("account:hub:access_token") == "hub-at" and not vault.get("account:hub:refresh_token")
    connections.forget_token("hub")
    assert connections.access_token("hub", ["repo"]) == "hub-at"  # kept, no refresh needed
    # asking for more later asks again for everything it gave too (it doesn't merge like Google)
    q2 = parse_qs(urlparse(connections.start("hub", HUB_REDIRECT, ["read:user"], "/")).query)
    assert q2["scope"] == ["read:user repo"]
    status = connections.status("hub", HUB_REDIRECT)
    assert not status["builtin"] and status["spec"]["name"] == "hub" and status["connected"]
    connections.delete_spec("hub")
    assert "hub" not in connections.PROVIDERS and not (connections.ACCOUNTS / "hub.json").exists()
    assert not vault.get("account:hub:client_id") and not vault.get("account:hub:access_token")
    with pytest.raises(connections.AccountError, match="built in"):
        connections.delete_spec("google")


def test_basic_client_auth_and_a_refresh_token(hub):
    hub.refresh = True
    connections.save_spec({**HUB, "clientAuth": "basic", "pkce": False})
    connections.save_client("hub", "abc-123", "hub-secret-123")
    q = parse_qs(urlparse(connections.start("hub", HUB_REDIRECT, ["repo"], "/")).query)
    assert "code_challenge" not in q
    connections.finish(q["state"][0], "good")
    sent = hub.forms[-1]
    assert sent["auth"] == ("abc-123", "hub-secret-123") and "client_secret" not in sent["data"]
    from walaa.core import vault

    assert vault.get("account:hub:refresh_token") == "hub-rt-123456" and not vault.get("account:hub:access_token")
    connections.forget_token("hub")
    assert connections.access_token("hub", ["repo"]) == "hub-at"
    assert hub.forms[-1]["data"]["grant_type"] == "refresh_token"


def test_a_token_that_ended(hub, monkeypatch):
    connections.save_spec(HUB)
    connections.save_client("hub", "abc-123", "hub-secret-123")
    real = hub.post

    def ending(url, data=None, **kw):
        r = real(url, data=data, **kw)
        r.data["expires_in"] = 30
        return r

    monkeypatch.setattr(httpx, "post", ending)
    q = parse_qs(urlparse(connections.start("hub", HUB_REDIRECT, ["repo"], "/")).query)
    connections.finish(q["state"][0], "good")
    connections.forget_token("hub")
    with pytest.raises(connections.AccountError, match="sign-in ended"):
        connections.access_token("hub", ["repo"])


def test_a_connector_uses_an_account_you_add(hub, monkeypatch):
    base = {"name": "hubapi", "base": "https://api.hub.example", "actions": [{"name": "me", "path": "/user"}]}
    with pytest.raises(connectors.ConnectorError, match="no account called"):
        connectors.check({**base, "auth": {"type": "account", "account": "hub"}})
    connections.save_spec(HUB)
    ok = connectors.check({**base, "auth": {"type": "account", "account": "hub"}})  # no permission needed
    assert ok["auth"] == {"type": "account", "account": "hub", "scopes": []} and ok["version"] == 3
    connectors.save(ok)
    connectors.reload()
    tool = toolkit.TOOLS["hubapi"]
    assert tool.account == ("hub", ()) and tool.status() == (False, "set up your Hub account in Tools → Accounts")
    need = next(t for t in toolkit.describe() if t["name"] == "hubapi")["account"]
    assert need["title"] == "Hub" and need["needs"] == []


def test_adding_accounts_on_the_page(env, hub):
    c = env["client"]
    presets = c.get("/accounts/presets").json()
    github = next(p for p in presets if p["name"] == "github")
    assert c.put("/accounts/hub", json={**github, "name": "github"}).status_code == 400  # names must match
    added = c.put("/accounts/github", json=github).json()
    assert added["name"] == "github" and not added["builtin"] and not added["configured"]
    assert c.put("/accounts/bad", json={**HUB, "name": "bad", "signin": "ftp://x"}).status_code == 400
    assert [a["name"] for a in c.get("/accounts").json()] == ["google", "github"]
    assert c.put("/accounts/github/client", json={"clientId": "Iv1.abcdef", "clientSecret": "gh-secret-123"}).json()["configured"]
    go = c.get("/oauth/github/start?scope=repo", follow_redirects=False)
    assert go.status_code == 303 and go.headers["location"].startswith("https://github.com/login/oauth/authorize?")
    assert c.delete("/accounts/google").status_code == 400
    assert c.delete("/accounts/github").json() == {"deleted": "github"}
    assert c.get("/accounts/github").status_code == 404
