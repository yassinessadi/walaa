"""Accounts: the owner, roles, sign-in, tokens, the activity log, and what each role may do."""

import pytest
from fastapi.testclient import TestClient

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import accounts
from walaa.web import server

PASSWORD = "a long passphrase 7"


def here():
    """A browser on this computer (127.0.0.1 → localhost)."""
    return TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))


def elsewhere(host="localhost:4317"):
    """Someone on the network or the internet."""
    return TestClient(server.app, base_url=f"http://{host}", client=("203.0.113.9", 50000))


def owner_and_member():
    accounts.setup_owner("sara", PASSWORD, "Sara")
    member = accounts.add_user("ali", PASSWORD + "x", "member")
    viewer = accounts.add_user("nora", PASSWORD + "y", "viewer")
    return member, viewer


def signed_in(client, name, password):
    r = client.post("/auth/sign-in", json={"username": name, "password": password})
    assert r.status_code == 200, r.text
    return client


# ------------------------------------------------------------------ the module


def test_passwords_are_only_kept_as_hashes():
    accounts.setup_owner("sara", PASSWORD, "Sara")
    raw = (accounts.AUTH / "users.json").read_text(encoding="utf-8")
    assert PASSWORD not in raw and "scrypt$" in raw
    assert accounts.password_ok(PASSWORD, accounts.load()["users"][0]["password"])
    assert not accounts.password_ok("wrong one!!", accounts.load()["users"][0]["password"])


def test_rules_for_names_passwords_and_owners():
    with pytest.raises(accounts.AuthError, match="at least 10"):
        accounts.setup_owner("sara", "short")
    with pytest.raises(accounts.AuthError, match="can't contain the name"):
        accounts.setup_owner("sara", "sara-is-my-password")
    with pytest.raises(accounts.AuthError, match="user name"):
        accounts.setup_owner("Sara Smith", PASSWORD)
    accounts.setup_owner("sara", PASSWORD)
    with pytest.raises(accounts.AuthError, match="already has an owner"):
        accounts.setup_owner("other", PASSWORD)
    with pytest.raises(accounts.AuthError, match="taken"):
        accounts.add_user("sara", PASSWORD + "!")
    owner = accounts.list_users()[0]
    with pytest.raises(accounts.AuthError, match="at least one owner"):
        accounts.change_user(owner["id"], owner, role="member")
    with pytest.raises(accounts.AuthError, match="only owner"):
        accounts.remove_user(owner["id"], owner)


def test_sign_in_sessions_and_too_many_tries():
    accounts.setup_owner("sara", PASSWORD)
    value, user = accounts.sign_in("Sara", PASSWORD, "1.2.3.4")
    assert user["role"] == "owner" and accounts.from_session(value)["username"] == "sara"
    assert value not in (accounts.AUTH / "users.json").read_text(encoding="utf-8")  # only its hash is kept
    accounts.sign_out(value)
    assert accounts.from_session(value) is None
    for _ in range(accounts.MAX_FAILS):
        with pytest.raises(accounts.AuthError, match="Wrong name or password"):
            accounts.sign_in("sara", "not the password", "6.6.6.6")
    with pytest.raises(accounts.AuthError, match="Too many"):
        accounts.sign_in("sara", PASSWORD, "6.6.6.6")
    assert accounts.sign_in("sara", PASSWORD, "1.2.3.4")[1]  # another address still can
    with pytest.raises(accounts.AuthError, match="Wrong name"):
        accounts.sign_in("nobody", PASSWORD, "1.2.3.4")


def test_a_new_password_or_turning_off_ends_sessions():
    member, _ = owner_and_member()
    value, _ = accounts.sign_in("ali", PASSWORD + "x")
    owner = accounts.list_users()[0]
    accounts.change_user(member["id"], owner, password="a brand new one 9")
    assert accounts.from_session(value) is None
    value, _ = accounts.sign_in("ali", "a brand new one 9")
    accounts.change_user(member["id"], owner, disabled=True)
    assert accounts.from_session(value) is None
    with pytest.raises(accounts.AuthError):
        accounts.sign_in("ali", "a brand new one 9")


def test_tokens_act_for_their_person_with_at_most_their_role():
    member, _ = owner_and_member()
    ali = accounts.list_users()[1]
    with pytest.raises(accounts.AuthError, match="your role"):
        accounts.make_token(ali, "too much", "owner")
    value, kept = accounts.make_token(ali, "Chrome extension", "viewer", days=30)
    assert value.startswith("wla_") and kept["hint"] == value[-4:] and "hash" not in kept
    assert value not in (accounts.AUTH / "users.json").read_text(encoding="utf-8")
    who = accounts.from_token(value)
    assert who["username"] == "ali" and who["role"] == "viewer" and who["token"] == "Chrome extension"
    assert accounts.tokens_of(ali)[0]["lastUsed"]
    accounts.revoke_token(kept["id"], ali)
    assert accounts.from_token(value) is None
    assert accounts.from_token("not-a-token") is None


def test_what_each_role_may_do():
    assert accounts.allowed("owner", "DELETE", "/users/x") is None
    assert accounts.allowed("member", "POST", "/blocs/x/run") is None
    assert accounts.allowed("member", "POST", "/approvals/abc") is None
    assert accounts.allowed("member", "PUT", "/settings/ai") == "Only the owner can do this"
    assert accounts.allowed("member", "PUT", "/tools/youtube/key")
    assert accounts.allowed("member", "POST", "/connectors/check") is None
    assert accounts.allowed("member", "PUT", "/connectors/news")
    assert accounts.allowed("member", "POST", "/trash/abc/restore") is None
    assert accounts.allowed("member", "POST", "/trash/empty")
    assert accounts.allowed("member", "GET", "/users")
    assert accounts.allowed("viewer", "GET", "/skills") is None
    assert "viewer" in accounts.allowed("viewer", "POST", "/blocs/x/run")
    assert accounts.allowed("viewer", "POST", "/auth/password") is None


def test_the_machine_token_is_a_member_and_kept_in_a_file():
    accounts.setup_owner("sara", PASSWORD)
    value = accounts.machine_token()
    assert (accounts.AUTH / "machine.token").read_text(encoding="utf-8") == value
    assert accounts.from_token(value)["role"] == "member"
    assert accounts.machine_token() == value  # the same one next time
    assert len([t for t in accounts.load()["tokens"] if t["label"].startswith("This computer")]) == 1


# ------------------------------------------------------------------ the server


def test_without_accounts_this_computer_works_as_before(env):
    c = env["client"]
    assert c.get("/skills").status_code == 200
    me = c.get("/auth/me").json()
    assert me["accounts"] is False and me["signInNeeded"] is False and me["canSetup"] is True


def test_setup_on_this_computer_then_everything_needs_sign_in(env):
    c = here()
    r = c.post("/auth/setup", json={"username": "sara", "password": PASSWORD, "name": "Sara"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "owner"
    assert "httponly" in r.headers["set-cookie"].lower() and "samesite=strict" in r.headers["set-cookie"].lower()
    assert c.get("/skills").status_code == 200  # the cookie signs this browser in
    assert c.get("/auth/me").json()["user"]["username"] == "sara"
    other = here()
    assert other.get("/skills").status_code == 401
    assert other.get("/skills").json()["signIn"] is True
    assert other.get("/health").status_code == 200 and other.get("/auth/me").status_code == 200
    assert other.get("/app/").status_code in (200, 404)  # the app itself loads (it shows the sign-in)
    assert c.post("/auth/setup", json={"username": "x2", "password": PASSWORD}).status_code == 409
    assert (accounts.AUTH / "machine.token").is_file()


def test_from_elsewhere_setup_needs_the_code(env):
    c = elsewhere()
    assert c.get("/auth/me").json()["setupNeedsCode"] is True
    assert c.post("/auth/setup", json={"username": "sara", "password": PASSWORD}).status_code == 403
    code = accounts.setup_code()
    r = c.post("/auth/setup", json={"username": "sara", "password": PASSWORD, "code": code.lower()})
    assert r.status_code == 200
    assert not (accounts.AUTH / "setup.code").exists()  # used once


def test_on_a_server_nothing_works_before_the_owner(env, monkeypatch):
    monkeypatch.setenv("WALAA_PUBLIC_HOSTS", "walaa.example.com")
    c = elsewhere("walaa.example.com")
    r = c.get("/skills")
    assert r.status_code == 401 and r.json()["setup"] is True
    assert c.get("/auth/me").json()["signInNeeded"] is True
    assert elsewhere("evil.example.com").get("/health").status_code == 403  # names it isn't given
    assert here().get("/skills").status_code == 200  # the server's own console still can


def test_roles_through_the_server(env):
    owner_and_member()
    viewer = signed_in(here(), "nora", PASSWORD + "y")
    assert viewer.get("/skills").status_code == 200
    r = viewer.post("/lists", json={"title": "Mine", "statuses": []})
    assert r.status_code == 403 and "viewer" in r.json()["detail"]
    member = signed_in(here(), "ali", PASSWORD + "x")
    assert member.post("/lists", json={"title": "Mine", "statuses": []}).status_code == 200
    assert member.get("/users").status_code == 403
    assert member.put("/settings/ai", json={}).status_code == 403
    owner = signed_in(here(), "sara", PASSWORD)
    assert [u["username"] for u in owner.get("/users").json()] == ["sara", "ali", "nora"]
    assert all("password" not in u for u in owner.get("/users").json())


def test_users_and_tokens_through_the_server(env):
    owner = here()
    owner.post("/auth/setup", json={"username": "sara", "password": PASSWORD})
    r = owner.post("/users", json={"username": "ali", "password": PASSWORD + "x", "role": "member", "name": "Ali"})
    assert r.status_code == 200
    ali_id = r.json()["id"]
    assert owner.patch(f"/users/{ali_id}", json={"role": "viewer"}).json()["role"] == "viewer"
    assert owner.delete(f"/users/{owner.get('/auth/me').json()['user']['id']}").status_code == 400
    t = owner.post("/auth/tokens", json={"label": "Script", "role": "member"}).json()
    assert t["token"].startswith("wla_")
    program = elsewhere()
    assert program.get("/skills", headers={"Authorization": f"Bearer {t['token']}"}).status_code == 200
    assert program.get("/users", headers={"Authorization": f"Bearer {t['token']}"}).status_code == 403  # a member token
    assert all("token" not in x and "hash" not in x for x in owner.get("/auth/tokens").json())
    assert owner.delete(f"/auth/tokens/{t['id']}").status_code == 200
    assert program.get("/skills", headers={"Authorization": f"Bearer {t['token']}"}).status_code == 401
    assert owner.delete(f"/users/{ali_id}").status_code == 200


def test_local_open_lets_only_this_computer_in(env):
    owner = here()
    owner.post("/auth/setup", json={"username": "sara", "password": PASSWORD})
    assert owner.put("/auth/settings", json={"localOpen": True}).json()["localOpen"] is True
    assert here().get("/skills").status_code == 200
    assert here().get("/auth/me").json()["user"]["username"] == "this-computer"
    assert elsewhere().get("/skills").status_code == 401  # Docker, the network: still sign in


def test_approvals_are_signed_with_the_person_and_the_log_says_who(env):
    from walaa.core import approvals

    owner = here()
    owner.post("/auth/setup", json={"username": "sara", "password": PASSWORD})
    a = approvals.create("skill", 1, 1, "Send it", timeout_s=60)
    assert owner.post(f"/approvals/{a['id']}", json={"decision": "approve"}).status_code == 200
    assert approvals.get(a["id"])["decidedBy"] == "sara"
    log = owner.get("/auth/activity").json()
    assert any(e.get("what") == f"POST /approvals/{a['id']}" and e["by"] == "sara" for e in log)
    assert any(e["event"] == "signed in" for e in log)


def test_password_change_and_sign_out(env):
    c = here()
    c.post("/auth/setup", json={"username": "sara", "password": PASSWORD})
    assert c.post("/auth/password", json={"old": "nope nope nope", "new": "another long one 1"}).status_code == 403
    assert c.post("/auth/password", json={"old": PASSWORD, "new": "another long one 1"}).status_code == 200
    assert c.get("/skills").status_code == 401  # signed out everywhere
    signed_in(c, "sara", "another long one 1")
    assert c.post("/auth/sign-out").status_code == 200
    assert c.get("/skills").status_code == 401


# ------------------------------------------------------------------ behind a proxy (Dokploy)


def behind_proxy(forwarded: str):
    """A visitor through Traefik: the request comes from the proxy, with its X-Forwarded-For."""
    return TestClient(
        server.app,
        base_url="https://walaa.example.com",
        client=("10.0.1.7", 50000),
        headers={"X-Forwarded-For": forwarded, "X-Forwarded-Proto": "https"},
    )


def test_behind_a_proxy_the_visitor_address_is_the_last_forwarded_one(env, monkeypatch):
    monkeypatch.setenv("WALAA_PUBLIC_HOSTS", "walaa.example.com")
    accounts.setup_owner("sara", PASSWORD, "Sara")
    # A visitor who adds a fake address first still gets their own (the one Traefik added last).
    c = behind_proxy("127.0.0.1, 198.51.100.4")
    assert c.post("/auth/sign-in", json={"username": "sara", "password": "nope-nope-1"}).status_code == 401
    assert accounts.activity(5)[0]["address"] == "10.0.1.7"  # not trusted unless asked
    monkeypatch.setenv("WALAA_TRUST_PROXY", "1")
    assert c.post("/auth/sign-in", json={"username": "sara", "password": "nope-nope-1"}).status_code == 401
    assert accounts.activity(5)[0]["address"] == "198.51.100.4"
    r = c.post("/auth/sign-in", json={"username": "sara", "password": PASSWORD})
    assert r.status_code == 200 and "secure" in r.headers["set-cookie"].lower()  # https at the proxy
    assert c.get("/skills").status_code == 200
    # A forwarded 127.0.0.1 never counts as this computer, even with "no sign-in here" on.
    accounts.set_local_open(True)
    assert behind_proxy("127.0.0.1").get("/skills").status_code == 401


def test_wrong_setup_codes_are_limited(env):
    c = elsewhere()
    code = accounts.setup_code()
    assert len(code.replace("-", "")) == 16
    for _ in range(5):
        assert c.post("/auth/setup", json={"username": "sara", "password": PASSWORD, "code": "0000"}).status_code == 403
    r = c.post("/auth/setup", json={"username": "sara", "password": PASSWORD, "code": code})
    assert r.status_code == 429  # even the right code waits now
    assert here().post("/auth/setup", json={"username": "sara", "password": PASSWORD}).status_code == 200


def test_an_unknown_host_says_how_to_allow_it(env, capsys):
    r = elsewhere("walaa.example.com").get("/health")
    assert r.status_code == 403 and "WALAA_PUBLIC_HOSTS=walaa.example.com" in r.json()["detail"]
    server.STATE.pop("setupShown", None)
    elsewhere().get("/auth/me")  # Docker on this computer: the browser comes through Docker's network
    assert accounts.setup_code() in capsys.readouterr().out


def test_the_extension_reads_why_it_was_refused_not_a_cors_error(env):
    owner_and_member()
    ali = accounts.list_users()[1]
    viewer, _ = accounts.make_token(ali, "Chrome extension", "viewer")
    member, _ = accounts.make_token(ali, "Chrome extension 2", "member")
    ext = {"Origin": "chrome-extension://" + "a" * 32}
    hello = {"version": "0.12.0", "granted": []}
    r = here().post("/extension/hello", json=hello, headers=ext)  # no token: sign in first
    assert r.status_code == 401 and r.headers["access-control-allow-origin"] == ext["Origin"]
    r = here().post("/extension/hello", json=hello, headers={**ext, "Authorization": f"Bearer {viewer}"})
    assert r.status_code == 403 and r.headers["access-control-allow-origin"] == ext["Origin"]
    assert "member role" in r.json()["detail"]
    r = here().post("/extension/hello", json=hello, headers={**ext, "Authorization": f"Bearer {member}"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == ext["Origin"]
    r = here().post(
        "/extension/hello", json=hello, headers={"Origin": "https://evil.example", "Authorization": f"Bearer {member}"}
    )
    assert r.status_code == 403 and "access-control-allow-origin" not in r.headers  # other sites still get nothing
