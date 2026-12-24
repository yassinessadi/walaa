"""SSH: Walaa's own key, trusting a server's fingerprint once, the allow-list, owner-only asking."""

import subprocess

import pytest
from fastapi.testclient import TestClient

from tests.test_accounts import PASSWORD, here, signed_in
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import accounts, approvals
from walaa.tools import registry as toolkit
from walaa.tools import ssh
from walaa.web import server

pytestmark = pytest.mark.skipif(not ssh.program("ssh-keygen"), reason="the OpenSSH client isn't installed")


@pytest.fixture
def host_key(tmp_path):
    """A server's host key, as ssh-keyscan would print it."""
    path = tmp_path / "host_key"
    subprocess.run([ssh.program("ssh-keygen"), "-q", "-t", "ed25519", "-N", "", "-f", str(path)], check=True)
    kind, key = path.with_suffix(".pub").read_text().split()[:2]
    return f"srv.example.com {kind} {key}"


@pytest.fixture
def calls(monkeypatch, host_key):
    """Every ssh call Walaa makes, answered without a network."""
    made = []
    real = ssh.run_program

    def fake(args, timeout, stdin=None):
        if "ssh-keygen" in args[0]:
            return real(args, timeout, stdin)
        made.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="up 3 days\n", stderr="")

    monkeypatch.setattr(ssh, "run_program", fake)
    monkeypatch.setattr(ssh, "scan", lambda host, port: [host_key])
    return made


def ready_server(allow=()):
    ssh.set_enabled(True)
    ssh.make_key()
    s = ssh.add_server("web-1", "srv.example.com", 2222, "deploy")
    ssh.trust("web-1", s["offered"][0])
    if allow:
        ssh.set_allow("web-1", list(allow))


def test_walaa_makes_its_own_key_once():
    pub = ssh.make_key()
    assert pub.startswith("ssh-ed25519 ") and pub.endswith(" walaa")
    assert ssh.make_key() == pub  # the same key next time
    assert ssh.key_file().is_file()


def test_a_server_is_used_only_after_its_fingerprint_is_confirmed(calls):
    ssh.set_enabled(True)
    ssh.make_key()
    s = ssh.add_server("web-1", "srv.example.com", 2222, "deploy")
    assert s["trusted"] is None and s["offered"][0].startswith("ED25519 SHA256:")
    assert "pendingKeys" not in s  # the dashboard sees fingerprints, not raw keys
    with pytest.raises(toolkit.ToolError, match="fingerprint isn't confirmed"):
        ssh.execute("web-1", "uptime")
    with pytest.raises(toolkit.ToolError, match="isn't one this server showed"):
        ssh.trust("web-1", "ED25519 SHA256:not-it")
    ssh.trust("web-1", s["offered"][0])
    known = (ssh.SSH / "known_hosts").read_text()
    assert known.startswith("[srv.example.com]:2222 ssh-ed25519 ")
    r = ssh.execute("web-1", "uptime")
    assert r == {"exit": 0, "output": "up 3 days", "took": r["took"]}
    args = calls[-1]
    for must in ("BatchMode=yes", "PasswordAuthentication=no", "StrictHostKeyChecking=yes", "IdentitiesOnly=yes"):
        assert must in args
    assert args[args.index("-F") + 1] == "none"  # no ~/.ssh/config
    assert args[-3:] == ["--", "srv.example.com", "uptime"]  # the address can't be read as an option
    assert args[args.index("-l") + 1] == "deploy" and args[args.index("-p") + 1] == "2222"
    assert accounts.activity(5)[0] | {"at": ""} == {
        "at": "",
        "event": "ssh command",
        "by": None,
        "target": "web-1",
        "what": "uptime",
        "exit": 0,
    }
    ssh.remove_server("web-1")
    assert "srv.example.com" not in (ssh.SSH / "known_hosts").read_text()


def test_names_addresses_and_users_are_checked(calls):
    for name, host, user in (
        ("Web 1", "srv.example.com", "root"),
        ("web-1", "-oProxyCommand=calc", "root"),
        ("web-1", "srv.example.com", "root; rm"),
    ):
        with pytest.raises(toolkit.ToolError):
            ssh.add_server(name, host, 22, user)


def test_ssh_is_off_until_the_owner_turns_it_on(calls):
    ready_server()
    ssh.set_enabled(False)
    assert ssh.status()[0] is False
    with pytest.raises(toolkit.ToolError, match="turned off"):
        ssh.execute("web-1", "uptime")


def test_the_allow_list():
    server = {"allow": ["uptime", "df -h", "systemctl status *"]}
    assert ssh.allowed(server, "uptime") and ssh.allowed(server, "df   -h")
    assert ssh.allowed(server, "systemctl status nginx")
    assert not ssh.allowed(server, "uptime; rm -rf /")
    assert not ssh.allowed(server, "systemctl status nginx; reboot")
    assert not ssh.allowed(server, "systemctl status $(reboot)")
    assert not ssh.allowed(server, "systemctl restart nginx")
    assert not ssh.allowed(server, "df -h\nreboot")
    # a "*" rule with a second line: it was joined into one line, passed, and the shell ran both
    for sep in ("\n", "\r\n", "\r", "\t", "\x0b", "\x0c", "\u2028", "\x00"):
        assert not ssh.allowed(server, f"systemctl status nginx{sep}reboot"), repr(sep)
    assert ssh.allowed(server, "  systemctl status nginx  ")  # spaces around are fine
    with pytest.raises(toolkit.ToolError, match="shell signs"):
        ssh.set_allow("web-1", ["ls | sh"])


def test_commands_ask_the_owner_unless_allowed(calls):
    ready_server(allow=["uptime"])
    asked = []

    def approve(question, owner_only=False):
        asked.append((question, owner_only))
        return False

    assert toolkit.call("ssh", "run", {"server": "web-1", "command": "uptime"}, approve=approve).startswith("exit 0")
    assert asked == []  # on the allow-list: no question
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("ssh", "run", {"server": "web-1", "command": "reboot"}, approve=approve)
    assert asked == [("Run this on the server web-1?\nreboot", True)]
    assert toolkit.call("ssh", "servers", {})[0]["server"] == "web-1"


def test_only_the_owner_manages_servers_and_answers_ssh_questions(env, calls):
    accounts.setup_owner("sara", PASSWORD, "Sara")
    accounts.add_user("ali", PASSWORD + "x", "member")
    owner = signed_in(here(), "sara", PASSWORD)
    member = signed_in(here(), "ali", PASSWORD + "x")
    assert member.get("/ssh").status_code == 403
    assert owner.put("/ssh/settings", json={"enabled": True}).json()["enabled"] is True
    assert owner.post("/ssh/key").json()["publicKey"].startswith("ssh-ed25519 ")
    added = owner.post("/ssh/servers", json={"name": "web-1", "host": "srv.example.com", "port": 2222, "user": "deploy"})
    assert added.status_code == 200
    r = owner.post("/ssh/servers/web-1/trust", json={"fingerprint": added.json()["offered"][0]})
    assert r.json()["trusted"]
    assert owner.put("/ssh/servers/web-1/allow", json={"commands": ["uptime", "a && b"]}).status_code == 400
    assert owner.post("/ssh/servers/web-1/run", json={"command": "uptime"}).json()["exit"] == 0
    assert accounts.activity(1)[0]["by"] == "sara"
    # A bloc asks to run a command: a member can't answer, the owner can.
    question = approvals.create("bloc: fix", 1, 0, "Run this on the server web-1?\nreboot", owner_only=True)
    r = member.post(f"/approvals/{question['id']}", json={"decision": "approve"})
    assert r.status_code == 403 and "owner" in r.json()["detail"]
    r = owner.post(f"/approvals/{question['id']}", json={"decision": "approve", "password": PASSWORD})
    assert r.json()["decidedBy"] == "sara"


def test_approving_a_server_command_needs_the_owner_password_again(env):
    accounts.setup_owner("sara", PASSWORD, "Sara")
    owner = signed_in(here(), "sara", PASSWORD)
    q = approvals.create("bloc: fix", 1, 0, "Run this on the server web-1?\nreboot", owner_only=True)
    assert q["stepUp"] is True
    say = lambda body: owner.post(f"/approvals/{q['id']}", json=body)  # noqa: E731
    r = say({"decision": "approve"})
    assert r.status_code == 400 and "password" in r.json()["detail"]
    assert say({"decision": "approve", "password": "not it at all"}).status_code == 401
    assert approvals.get(q["id"])["status"] == "pending"
    assert "password check failed" in [e["event"] for e in accounts.activity(3)]
    # Telegram and the command line can't approve it (no password there); saying no needs none.
    with pytest.raises(approvals.PasswordNeeded):
        approvals.decide(q["id"], "approve", by="telegram")
    assert say({"decision": "skip"}).json()["status"] == "skipped"
    # Wrong passwords count toward the sign-in limit.
    q2 = approvals.create("bloc: fix", 1, 0, "Run this?", owner_only=True)
    for _ in range(4):
        owner.post(f"/approvals/{q2['id']}", json={"decision": "approve", "password": "nope nope nope"})
    r = owner.post(f"/approvals/{q2['id']}", json={"decision": "approve", "password": PASSWORD})
    assert r.status_code == 429


def test_this_computer_without_sign_in_says_whose_password(env):
    accounts.setup_owner("sara", PASSWORD, "Sara")
    accounts.add_user("ali", PASSWORD + "x", "member")
    accounts.set_local_open(True)
    c = here()  # no sign-in: this computer may come in
    q = approvals.create("bloc: fix", 1, 0, "Run this?", owner_only=True)
    say = lambda body: c.post(f"/approvals/{q['id']}", json=body)  # noqa: E731
    assert say({"decision": "approve", "password": PASSWORD}).status_code == 401  # whose?
    assert say({"decision": "approve", "username": "ali", "password": PASSWORD + "x"}).status_code == 403
    r = say({"decision": "approve", "username": "sara", "password": PASSWORD})
    assert r.status_code == 200 and r.json()["decidedBy"] == "sara"


def test_without_accounts_this_computer_is_the_owner(env, calls):
    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    assert c.get("/ssh").json() == {"enabled": False, "available": True, "publicKey": None, "servers": []}
    question = approvals.create("bloc: fix", 1, 0, "Run this?", owner_only=True)
    assert "stepUp" not in question  # no accounts, no passwords: this computer answers
    assert c.post(f"/approvals/{question['id']}", json={"decision": "approve"}).status_code == 200
