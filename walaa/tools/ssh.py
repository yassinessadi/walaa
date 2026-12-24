"""SSH: run commands on your own servers, with the OpenSSH client already on the computer.

Off until the owner turns it on (People & access is owner-only; so is everything here).

- Keys only, never passwords: Walaa makes its own key pair (data/ssh/walaa_ed25519); you add
  its public key to the server's ~/.ssh/authorized_keys once. Password and keyboard sign-in
  are turned off for every connection.
- The server's fingerprint is read the first time and the owner confirms it.
  Walaa keeps it in data/ssh/known_hosts and refuses the server if it ever changes.
- Every command asks the owner first ("Needs you"), unless it is on that server's
  allow-list. Only an owner may answer. Every command is written to the activity log.
- No ~/.ssh/config is read (-F none), so nothing outside Walaa changes where it connects.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import threading
from datetime import UTC, datetime

from walaa import DATA
from walaa.tools.registry import Action, Tool, ToolError, register

SSH = DATA / "ssh"
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,39}$")
HOST_RE = re.compile(r"^(?!-)[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:]{2,39}\]?$")
USER_RE = re.compile(r"^[a-z_][a-z0-9_.-]{0,31}$")
SHELL_SIGNS = re.compile(r"[;&|`$<>(){}\\\n\r*?!~'\"#]")
MAX_OUTPUT = 20_000
LOCK = threading.Lock()


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


# ------------------------------------------------------------------ the OpenSSH client


def program(name: str) -> str | None:
    """ssh, ssh-keygen or ssh-keyscan: Windows' own OpenSSH first, then the PATH."""
    if sys.platform == "win32":
        own = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "OpenSSH", f"{name}.exe")
        if os.path.isfile(own):
            return own
    return shutil.which(name)


def run_program(args: list, timeout: float, stdin: str | None = None) -> subprocess.CompletedProcess:
    flags = 0x08000000 if sys.platform == "win32" else 0  # CREATE_NO_WINDOW
    return subprocess.run(
        args,
        input=stdin,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        creationflags=flags,
    )


# ------------------------------------------------------------------ settings and servers


def load() -> dict:
    try:
        data = json.loads((SSH / "servers.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    data.setdefault("version", 1)
    data.setdefault("enabled", False)
    data.setdefault("servers", [])
    return data


def save(data: dict):
    SSH.mkdir(parents=True, exist_ok=True)
    tmp = SSH / "servers.json.tmp"
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(SSH / "servers.json")


def enabled() -> bool:
    return bool(load()["enabled"])


def set_enabled(on: bool):
    with LOCK:
        data = load()
        data["enabled"] = bool(on)
        save(data)


def find(data: dict, name: str) -> dict:
    for s in data["servers"]:
        if s["name"] == name:
            return s
    raise ToolError(f"there's no server called {name} (there are: {', '.join(s['name'] for s in data['servers']) or 'none yet'})")


def public(server: dict) -> dict:
    return {k: v for k, v in server.items() if k != "pendingKeys"}


def servers() -> list:
    return [public(s) for s in load()["servers"]]


# ------------------------------------------------------------------ Walaa's own key


def key_file():
    return SSH / "walaa_ed25519"


def public_key() -> str | None:
    pub = SSH / "walaa_ed25519.pub"
    return pub.read_text(encoding="utf-8").strip() if pub.is_file() else None


def make_key() -> str:
    """Walaa's key pair (made once). Only the public half ever leaves this folder."""
    if public_key():
        return public_key()
    keygen = program("ssh-keygen")
    if not keygen:
        raise ToolError("the OpenSSH client isn't installed (on Windows: Settings → System → Optional features → OpenSSH Client)")
    SSH.mkdir(parents=True, exist_ok=True)
    r = run_program([keygen, "-q", "-t", "ed25519", "-N", "", "-C", "walaa", "-f", str(key_file())], timeout=30)
    if r.returncode != 0 or not public_key():
        raise ToolError(f"couldn't make the key: {(r.stderr or r.stdout).strip()[:300]}")
    if sys.platform != "win32":
        os.chmod(key_file(), 0o600)
    return public_key()


# ------------------------------------------------------------------ adding and trusting a server


def target(server: dict) -> str:
    """How known_hosts names the server: host, or [host]:port when the port isn't 22."""
    host = server["host"].strip("[]")
    return host if server["port"] == 22 else f"[{host}]:{server['port']}"


def fingerprints(lines: list[str]) -> list[str]:
    keygen = program("ssh-keygen")
    out = []
    for line in lines:
        r = run_program([keygen, "-l", "-f", "-"], timeout=10, stdin=line + "\n")
        if r.returncode == 0 and r.stdout.strip():
            # "256 SHA256:abc… host (ED25519)" → "ED25519 SHA256:abc…"
            parts = r.stdout.split()
            out.append(f"{parts[-1].strip('()')} {parts[1]}")
    return out


def scan(host: str, port: int) -> list[str]:
    """The server's host key, read by a first connection that can't sign in (no key, no password
    offered) into a scratch known_hosts. The ssh client itself does it, not ssh-keyscan:
    Windows' ssh-keyscan offers a key exchange it can't do and fails on new servers."""
    ssh = program("ssh")
    if not ssh:
        raise ToolError("the OpenSSH client isn't installed")
    SSH.mkdir(parents=True, exist_ok=True)
    scratch = SSH / f"scan-{os.getpid()}-{threading.get_ident()}.tmp"
    scratch.unlink(missing_ok=True)
    try:
        run_program(
            [
                ssh,
                "-F",
                "none",
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=accept-new",
                "-o",
                f"UserKnownHostsFile={scratch}",
                "-o",
                "GlobalKnownHostsFile=NUL" if sys.platform == "win32" else "GlobalKnownHostsFile=/dev/null",
                "-o",
                "PubkeyAuthentication=no",
                "-o",
                "PasswordAuthentication=no",
                "-o",
                "KbdInteractiveAuthentication=no",
                "-o",
                "ConnectTimeout=8",
                "-p",
                str(port),
                "-l",
                "walaa-reads-the-host-key",
                "--",
                host.strip("[]"),
                "true",
            ],
            timeout=25,
        )
        lines = scratch.read_text(encoding="utf-8").splitlines() if scratch.is_file() else []
    except subprocess.TimeoutExpired:
        lines = []
    finally:
        scratch.unlink(missing_ok=True)
    lines = [ln for ln in lines if ln.strip() and not ln.startswith("#")]
    if not lines:
        raise ToolError(f"couldn't reach {host}:{port} (is SSH running there, and is the port open?)")
    return lines


def add_server(name: str, host: str, port: int = 22, user: str = "root") -> dict:
    """Add a server and read its fingerprints; it can't be used until the owner trusts one."""
    name, host, user = (name or "").strip().lower(), (host or "").strip(), (user or "").strip()
    if not NAME_RE.match(name):
        raise ToolError("the name: small letters, digits and -, like web-1")
    if not HOST_RE.match(host):
        raise ToolError("the address: a name like server.example.com or an IP address")
    if not USER_RE.match(user):
        raise ToolError("the user: like root, ubuntu or deploy")
    if not 1 <= int(port) <= 65535:
        raise ToolError("the port: 1 to 65535 (SSH is usually 22)")
    lines = scan(host, int(port))
    with LOCK:
        data = load()
        if any(s["name"] == name for s in data["servers"]):
            raise ToolError(f"{name} is already there")
        server = {
            "name": name,
            "host": host,
            "port": int(port),
            "user": user,
            "trusted": None,
            "offered": fingerprints(lines),
            "pendingKeys": lines,
            "allow": [],
            "addedAt": now(),
            "lastUsed": None,
        }
        data["servers"].append(server)
        save(data)
    return public(server)


def trust(name: str, fingerprint: str) -> dict:
    """The owner checked this fingerprint on the server: keep that key, and only that key."""
    with LOCK:
        data = load()
        server = find(data, name)
        pending = server.get("pendingKeys") or []
        keep = [line for line, fp in zip(pending, fingerprints(pending), strict=False) if fp == fingerprint.strip()]
        if not keep:
            raise ToolError("that fingerprint isn't one this server showed: add the server again to read them anew")
        forget_host(server)
        SSH.mkdir(parents=True, exist_ok=True)
        with (SSH / "known_hosts").open("a", encoding="utf-8") as f:
            for line in keep:
                f.write(f"{target(server)} {line.split(None, 1)[1]}\n")
        server.update(trusted=fingerprint.strip(), pendingKeys=[], offered=[])
        save(data)
        return public(server)


def forget_host(server: dict):
    path = SSH / "known_hosts"
    if path.is_file():
        name = target(server)
        lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.split(" ", 1)[0] != name]
        path.write_text("".join(ln + "\n" for ln in lines), encoding="utf-8")


def remove_server(name: str):
    with LOCK:
        data = load()
        server = find(data, name)
        forget_host(server)
        data["servers"].remove(server)
        save(data)


def set_allow(name: str, commands: list[str]) -> dict:
    """Commands this server runs without asking. "uptime" allows exactly that; "systemctl status *"
    allows it with plain words after it (no ; | & $ quotes or other shell signs)."""
    clean = []
    for c in commands:
        c = " ".join((c or "").split())
        if not c:
            continue
        head = c[:-2] if c.endswith(" *") else c
        if SHELL_SIGNS.search(head):
            raise ToolError(f"“{c}”: an allowed command can't have shell signs like ; | & $ or quotes")
        clean.append(c)
    with LOCK:
        data = load()
        server = find(data, name)
        server["allow"] = sorted(set(clean))[:100]
        save(data)
        return public(server)


def allowed(server: dict, command: str) -> bool:
    """Does this command run without asking on this server?"""
    # Check the text that is sent: a line break, tab or other control sign makes a second command
    # (the remote shell runs each line), so it always asks. Joining the lines first hid "reboot".
    if not command or re.search(r"[^\S ]|[\x00-\x1f\x7f\u2028\u2029\x85]", command.strip()):
        return False
    command = " ".join(command.split())
    for rule in server.get("allow") or []:
        if rule == command:
            return True
        if rule.endswith(" *"):
            head = rule[:-2]
            rest = command[len(head) :]
            if command.startswith(head + " ") and not SHELL_SIGNS.search(rest):
                return True
    return False


# ------------------------------------------------------------------ running a command


def ssh_args(server: dict, command: str) -> list:
    if not public_key():
        raise ToolError("Walaa has no SSH key yet: make it on the Servers page, then add it to the server")
    ssh = program("ssh")
    if not ssh:
        raise ToolError("the OpenSSH client isn't installed")
    return [
        ssh,
        "-F",
        "none",
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "PasswordAuthentication=no",
        "-o",
        "KbdInteractiveAuthentication=no",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        f"UserKnownHostsFile={SSH / 'known_hosts'}",
        "-o",
        "GlobalKnownHostsFile=NUL" if sys.platform == "win32" else "GlobalKnownHostsFile=/dev/null",
        "-o",
        "IdentitiesOnly=yes",
        # Close every door a command doesn't need: no forwarding of your agent, X11 or ports,
        # no command run on this side, no hop through another host, and the server can't
        # add keys of its own to Walaa's known_hosts.
        "-o",
        "ForwardAgent=no",
        "-o",
        "ForwardX11=no",
        "-o",
        "ClearAllForwardings=yes",
        "-o",
        "PermitLocalCommand=no",
        "-o",
        "ProxyJump=none",
        "-o",
        "UpdateHostKeys=no",
        "-o",
        "ConnectTimeout=10",
        "-o",
        "ServerAliveInterval=15",
        "-i",
        str(key_file()),
        "-p",
        str(server["port"]),
        "-l",
        server["user"],
        "--",
        server["host"].strip("[]"),
        command,
    ]


def execute(name: str, command: str, timeout: float = 60, by: dict | None = None) -> dict:
    """Run one command (the asking happened before). {"exit", "output", "took"}."""
    from walaa.core import accounts

    if not enabled():
        raise ToolError("SSH is turned off: the owner turns it on in Servers")
    data = load()
    server = find(data, name)
    if not server.get("trusted"):
        raise ToolError(f"{name}'s fingerprint isn't confirmed yet: confirm it on the Servers page")
    command = (command or "").strip()
    if not command:
        raise ToolError("which command?")
    timeout = max(1.0, min(float(timeout or 60), 600.0))
    started = datetime.now(UTC)
    try:
        r = run_program(ssh_args(server, command), timeout=timeout + 15)
        code, out = r.returncode, (r.stdout or "") + (("\n" + r.stderr) if r.stderr.strip() else "")
    except subprocess.TimeoutExpired:
        code, out = -1, f"stopped after {int(timeout)} s"
    took = int((datetime.now(UTC) - started).total_seconds() * 1000)
    if code == 255 and "Permission denied" in out:
        out += "\n(Add Walaa's public key to this server's ~/.ssh/authorized_keys: see the Servers page.)"
    if code == 255 and "Host key verification failed" in out:
        out += "\n(The server's fingerprint changed. Walaa refuses it: if you rebuilt the server, remove it and add it again.)"
    with LOCK:
        data = load()
        find(data, name)["lastUsed"] = now()
        save(data)
    accounts.log("ssh command", user=by, target=name, what=command[:500], exit=code)
    if len(out) > MAX_OUTPUT:
        out = out[:MAX_OUTPUT] + f"\n… ({len(out) - MAX_OUTPUT} more characters cut)"
    return {"exit": code, "output": out.strip(), "took": took}


def test(name: str, by: dict | None = None) -> dict:
    """Can Walaa sign in? Runs `true`, which changes nothing."""
    return execute(name, "true", timeout=20, by=by)


# ------------------------------------------------------------------ the tool (blocs, agents)


def status() -> tuple[bool, str]:
    if not enabled():
        return False, "the owner turns SSH on in Servers (People & access → Servers)"
    if not program("ssh"):
        return False, "the OpenSSH client isn't installed"
    if not any(s.get("trusted") for s in load()["servers"]):
        return False, "add a server and confirm its fingerprint on the Servers page"
    return True, ""


def run_action(values: dict) -> str:
    r = execute(values["server"], values["command"], float(values.get("timeout") or 60))
    return f"exit {r['exit']}\n{r['output']}".strip()


def needs_ok(values: dict) -> bool:
    try:
        return not allowed(find(load(), values.get("server", "")), values.get("command", ""))
    except ToolError:
        return True


def question(values: dict) -> str:
    return f"Run this on the server {values.get('server')}?\n{values.get('command')}"


register(
    Tool(
        "ssh",
        "SSH (your servers)",
        "Run commands on servers the owner added. Each command asks the owner first, unless it is on that server's allow-list.",
        status,
    )
    .add(
        Action(
            "servers",
            "list the servers Walaa may reach",
            {},
            lambda v: [
                {"server": s["name"], "user": s["user"], "host": s["host"], "allowed": s["allow"]}
                for s in servers()
                if s.get("trusted")
            ],
            live=True,
        )
    )
    .add(
        Action(
            "run",
            "run a command on a server",
            {"server": "the server's name", "command": "the shell command", "timeout": "seconds (60)"},
            run_action,
            required=("server", "command"),
            risky=True,
            needs_ok=needs_ok,
            question=question,
            owner_only=True,
        )
    )
)
