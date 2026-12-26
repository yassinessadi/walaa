"""Who may use Walaa: accounts, roles, sign-in sessions, access tokens, and the activity log.

With no accounts, Walaa works as it always did: on this computer only (localhost), no sign-in.
Once the owner account exists, every request needs a signed-in person or an access token,
except, if the owner allows it, requests that come from this computer itself (127.0.0.1).

Roles:
    viewer   looks only (reads)
    member   builds, runs and approves: skills, blocs, agents, lists, finds…
    owner    also people and their roles, keys, settings, tools' keys, the trash and the server

Nothing secret is kept as it is: passwords as scrypt hashes, sessions and tokens as SHA-256 of
a random value that only the browser (or the program) holds. Files live in data/auth/."""

import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from datetime import UTC, datetime, timedelta

from walaa import DATA
from walaa.core.store import read_json, write_json

AUTH = DATA / "auth"
ROLES = ("viewer", "member", "owner")
USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,31}$")
MIN_PASSWORD = 10
SESSION_DAYS = 30
TOKEN_PREFIX = "wla_"
SCRYPT = {"n": 2**15, "r": 8, "p": 1}  # about 32 MB and a tenth of a second per check
MAX_FAILS = 5  # wrong passwords for one name from one address, in FAIL_WINDOW
FAIL_WINDOW = 15 * 60
LOCK = threading.RLock()
FAILS: dict[tuple[str, str], list[float]] = {}


class AuthError(Exception):
    """Something a person did wrong; the message is for them. `status` is the HTTP answer."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


# ------------------------------------------------------------------ files


def users_file():
    return AUTH / "users.json"


def load() -> dict:
    data = read_json(users_file(), None)
    if not isinstance(data, dict):
        data = {"version": 1, "users": [], "sessions": [], "tokens": [], "settings": {"localOpen": False}}
    for k, v in (("users", []), ("sessions", []), ("tokens", []), ("settings", {"localOpen": False})):
        data.setdefault(k, v)
    return data


def save(data: dict):
    AUTH.mkdir(parents=True, exist_ok=True)
    write_json(users_file(), data)


def has_accounts() -> bool:
    return any(u for u in load()["users"] if not u.get("disabled"))


def local_open() -> bool:
    """The owner allowed requests from this computer itself without signing in."""
    return bool(load()["settings"].get("localOpen"))


def set_local_open(on: bool):
    with LOCK:
        data = load()
        data["settings"]["localOpen"] = bool(on)
        save(data)


# ------------------------------------------------------------------ passwords


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(password.encode(), salt=salt, maxmem=128 * 1024 * 1024, dklen=32, **SCRYPT)
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${salt.hex()}${key.hex()}"


def password_ok(password: str, stored: str) -> bool:
    try:
        kind, n, r, p, salt, key = stored.split("$")
        if kind != "scrypt":
            return False
        got = hashlib.scrypt(
            password.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), maxmem=128 * 1024 * 1024, dklen=32
        )
        return hmac.compare_digest(got, bytes.fromhex(key))
    except (ValueError, TypeError):
        return False


DUMMY = None  # a hash to check against when the name is unknown, so both take the same time


def check_password_rules(password: str, username: str = ""):
    if len(password or "") < MIN_PASSWORD:
        raise AuthError(f"A password needs at least {MIN_PASSWORD} characters")
    if len(password) > 200:
        raise AuthError("A password can have at most 200 characters")
    if username and username.lower() in password.lower():
        raise AuthError("The password can't contain the name")


# ------------------------------------------------------------------ people


def public(user: dict) -> dict:
    return {k: user.get(k) for k in ("id", "username", "name", "role", "createdAt", "lastSignIn", "disabled")}


def find(data: dict, user_id: str) -> dict:
    user = next((u for u in data["users"] if u["id"] == user_id), None)
    if user is None:
        raise AuthError("There's no such person", 404)
    return user


def by_name(data: dict, username: str) -> dict | None:
    username = (username or "").strip().lower()
    return next((u for u in data["users"] if u["username"] == username), None)


def owners(data: dict) -> list:
    return [u for u in data["users"] if u["role"] == "owner" and not u.get("disabled")]


def add_user(username: str, password: str, role: str = "member", name: str = "", by: dict | None = None) -> dict:
    username = (username or "").strip().lower()
    if not USERNAME_RE.match(username):
        raise AuthError("A user name has 2 to 32 small letters, digits, dots, dashes or underscores, like sara or ali.k")
    if role not in ROLES:
        raise AuthError(f"The role is one of: {', '.join(ROLES)}")
    check_password_rules(password, username)
    with LOCK:
        data = load()
        if by_name(data, username):
            raise AuthError(f"{username} is taken", 409)
        user = {
            "id": secrets.token_hex(6),
            "username": username,
            "name": (name or username).strip()[:60],
            "role": role,
            "password": hash_password(password),
            "createdAt": now(),
            "lastSignIn": None,
            "disabled": False,
        }
        data["users"].append(user)
        save(data)
    log("user added", user=by, target=username, role=role)
    return public(user)


def setup_owner(username: str, password: str, name: str = "") -> dict:
    """The first account: the owner. Only while there is none."""
    with LOCK:
        if owners(load()):
            raise AuthError("Walaa already has an owner: sign in instead", 409)
        return add_user(username, password, "owner", name)


def change_user(user_id: str, by: dict, name=None, role=None, disabled=None, password=None) -> dict:
    with LOCK:
        data = load()
        user = find(data, user_id)
        if role is not None:
            if role not in ROLES:
                raise AuthError(f"The role is one of: {', '.join(ROLES)}")
            if user["role"] == "owner" and role != "owner" and len(owners(data)) <= 1:
                raise AuthError("Walaa needs at least one owner: make someone else owner first")
            user["role"] = role
        if disabled is not None:
            if disabled and user["role"] == "owner" and len(owners(data)) <= 1:
                raise AuthError("You can't turn off the only owner")
            user["disabled"] = bool(disabled)
            if disabled:
                end_sessions(data, user["id"])
        if name is not None:
            user["name"] = str(name).strip()[:60] or user["username"]
        if password is not None:
            check_password_rules(password, user["username"])
            user["password"] = hash_password(password)
            end_sessions(data, user["id"])
        save(data)
    log("user changed", user=by, target=user["username"], role=user["role"], disabled=user["disabled"])
    return public(user)


def remove_user(user_id: str, by: dict):
    with LOCK:
        data = load()
        user = find(data, user_id)
        if user["role"] == "owner" and len(owners(data)) <= 1:
            raise AuthError("You can't remove the only owner")
        data["users"].remove(user)
        end_sessions(data, user["id"])
        data["tokens"] = [t for t in data["tokens"] if t["user"] != user["id"]]
        save(data)
    log("user removed", user=by, target=user["username"])


def list_users() -> list:
    return [public(u) for u in load()["users"]]


# ------------------------------------------------------------------ signing in


def too_many(username: str, address: str) -> bool:
    key = (username, address)
    cutoff = time.time() - FAIL_WINDOW
    FAILS[key] = [t for t in FAILS.get(key, []) if t > cutoff]
    return len(FAILS[key]) >= MAX_FAILS


def confirm_password(username: str, password: str, address: str = "") -> dict:
    """Type your password again before something big (approving a command on a server).
    Wrong tries count toward the same limit as signing in."""
    username = (username or "").strip().lower()
    if too_many(username, address):
        raise AuthError("Too many wrong tries: wait 15 minutes", 429)
    user = by_name(load(), username)
    if not user or user.get("disabled") or not password_ok(password or "", user["password"]):
        FAILS.setdefault((username, address), []).append(time.time())
        log("password check failed", user=None, target=username, address=address)
        raise AuthError("That password isn't right", 401)
    return public(user)


def sign_in(username: str, password: str, address: str = "", agent: str = "") -> tuple[str, dict]:
    """Check the password; returns (the session value for the cookie, the person)."""
    global DUMMY
    username = (username or "").strip().lower()
    if too_many(username, address):
        log("sign-in refused", user=None, target=username, address=address, why="too many tries")
        raise AuthError("Too many wrong tries: wait 15 minutes, or ask the owner to set a new password", 429)
    data = load()
    user = by_name(data, username)
    if DUMMY is None:
        DUMMY = hash_password(secrets.token_hex(8))
    ok = password_ok(password or "", user["password"] if user else DUMMY)
    if not user or not ok or user.get("disabled"):
        FAILS.setdefault((username, address), []).append(time.time())
        log("sign-in failed", user=None, target=username, address=address)
        raise AuthError("Wrong name or password", 401)
    FAILS.pop((username, address), None)
    value = secrets.token_urlsafe(32)
    with LOCK:
        data = load()
        user = find(data, user["id"])
        user["lastSignIn"] = now()
        data["sessions"] = [s for s in data["sessions"] if s["expires"] > now()][-500:]
        data["sessions"].append(
            {
                "hash": digest(value),
                "user": user["id"],
                "created": now(),
                "expires": (datetime.now(UTC) + timedelta(days=SESSION_DAYS)).isoformat(timespec="seconds"),
                "agent": (agent or "")[:120],
                "address": address[:60],
            }
        )
        save(data)
    log("signed in", user=user, address=address)
    return value, public(user)


def end_sessions(data: dict, user_id: str):
    data["sessions"] = [s for s in data["sessions"] if s["user"] != user_id]


def sign_out(value: str):
    with LOCK:
        data = load()
        h = digest(value or "")
        found = next((s for s in data["sessions"] if hmac.compare_digest(s["hash"], h)), None)
        if found:
            data["sessions"].remove(found)
            save(data)


def from_session(value: str) -> dict | None:
    if not value:
        return None
    data = load()
    h = digest(value)
    s = next((s for s in data["sessions"] if hmac.compare_digest(s["hash"], h)), None)
    if not s or s["expires"] < now():
        return None
    user = next((u for u in data["users"] if u["id"] == s["user"] and not u.get("disabled")), None)
    return public(user) if user else None


def change_own_password(user_id: str, old: str, new: str):
    data = load()
    user = find(data, user_id)
    if not password_ok(old or "", user["password"]):
        raise AuthError("The current password is wrong", 403)
    check_password_rules(new, user["username"])
    with LOCK:
        data = load()
        user = find(data, user_id)
        user["password"] = hash_password(new)
        end_sessions(data, user_id)
        save(data)
    log("password changed", user=public(user))


# ------------------------------------------------------------------ access tokens


def make_token(user: dict, label: str, role: str | None = None, days: int | None = None) -> tuple[str, dict]:
    """A token for a program (the extension, a script, Claude Desktop). Its role is at most its
    person's. Returns (the token, shown only now; what is kept about it)."""
    role = role or user["role"]
    if role not in ROLES or ROLES.index(role) > ROLES.index(user["role"]):
        raise AuthError(f"A token can have your role ({user['role']}) or less")
    label = " ".join(str(label or "").split())[:60]
    if not label:
        raise AuthError("Give the token a name, like “Chrome extension”")
    value = TOKEN_PREFIX + secrets.token_urlsafe(32)
    kept = {
        "id": secrets.token_hex(5),
        "hash": digest(value),
        "user": user["id"],
        "label": label,
        "role": role,
        "created": now(),
        "expires": (datetime.now(UTC) + timedelta(days=days)).isoformat(timespec="seconds") if days else None,
        "lastUsed": None,
        "hint": value[-4:],
    }
    with LOCK:
        data = load()
        data["tokens"].append(kept)
        save(data)
    log("token made", user=user, target=label, role=role)
    return value, {k: v for k, v in kept.items() if k != "hash"}


def tokens_of(user: dict, everyone: bool = False) -> list:
    data = load()
    names = {u["id"]: u["username"] for u in data["users"]}
    return [
        {**{k: v for k, v in t.items() if k != "hash"}, "username": names.get(t["user"], "?")}
        for t in data["tokens"]
        if everyone or t["user"] == user["id"]
    ]


def revoke_token(token_id: str, by: dict):
    with LOCK:
        data = load()
        t = next((t for t in data["tokens"] if t["id"] == token_id), None)
        if t is None or (t["user"] != by["id"] and by["role"] != "owner"):
            raise AuthError("There's no such token", 404)
        data["tokens"].remove(t)
        save(data)
    log("token revoked", user=by, target=t["label"])


def from_token(value: str) -> dict | None:
    """The person a token acts for, with the token's role."""
    if not (value or "").startswith(TOKEN_PREFIX):
        return None
    h = digest(value)
    data = load()
    t = next((t for t in data["tokens"] if hmac.compare_digest(t["hash"], h)), None)
    if not t or (t["expires"] and t["expires"] < now()):
        return None
    user = next((u for u in data["users"] if u["id"] == t["user"] and not u.get("disabled")), None)
    if not user:
        return None
    if not t["lastUsed"] or t["lastUsed"][:13] != now()[:13]:  # written at most once an hour
        with LOCK:
            data = load()
            for x in data["tokens"]:
                if x["id"] == t["id"]:
                    x["lastUsed"] = now()
            save(data)
    role = t["role"] if ROLES.index(t["role"]) <= ROLES.index(user["role"]) else user["role"]
    return {**public(user), "role": role, "token": t["label"]}


def machine_token() -> str:
    """A token for programs on this computer (Claude Desktop's bridge), kept in a file only this
    computer's account reads. Made for the first owner, as a member (it can't approve or manage)."""
    path = AUTH / "machine.token"
    if path.is_file():
        value = path.read_text(encoding="utf-8").strip()
        if from_token(value):
            return value
    data = load()
    first = owners(data)
    if not first:
        return ""
    with LOCK:
        data = load()
        data["tokens"] = [t for t in data["tokens"] if t["label"] != "This computer (Claude Desktop)"]
        save(data)
    value, _ = make_token(public(first[0]), "This computer (Claude Desktop)", "member")
    AUTH.mkdir(parents=True, exist_ok=True)
    path.write_text(value, encoding="utf-8")
    return value


# ------------------------------------------------------------------ setup code


def setup_code() -> str:
    """A one-time code to create the owner from another computer (printed in the server's console)."""
    path = AUTH / "setup.code"
    if path.is_file():
        return path.read_text(encoding="utf-8").strip()
    code = "-".join(secrets.token_hex(2).upper() for _ in range(4))  # 64 bits
    AUTH.mkdir(parents=True, exist_ok=True)
    path.write_text(code, encoding="utf-8")
    return code


def setup_code_ok(code: str, address: str = "") -> bool:
    """Is this the setup code? Five wrong codes from one address wait 15 minutes."""
    if too_many("\0setup", address):
        raise AuthError("Too many wrong setup codes: wait 15 minutes", 429)
    path = AUTH / "setup.code"
    ok = path.is_file() and hmac.compare_digest(path.read_text(encoding="utf-8").strip(), (code or "").strip().upper())
    if not ok:
        FAILS.setdefault(("\0setup", address), []).append(time.time())
        log("setup code wrong", user=None, address=address)
    return ok


def forget_setup_code():
    (AUTH / "setup.code").unlink(missing_ok=True)


# ------------------------------------------------------------------ who may do what

OWNER_ONLY = (  # (method or "*", path regex): what only an owner may do
    ("*", r"/users(/.*)?"),
    ("*", r"/ssh(/.*)?"),  # servers, Walaa's key, running commands
    ("*", r"/auth/activity"),
    ("*", r"/auth/settings"),
    ("PUT|POST|DELETE|PATCH", r"/settings(/.*)?"),
    ("PUT|DELETE", r"/tools/[^/]+/key"),
    ("PUT", r"/tools/[^/]+/[^/]+/on"),
    ("PUT|DELETE", r"/addresses/[^/]+"),  # where the built-in tools send your keys
    # where data may go and what Walaa may touch: web addresses, Google, your folders and desktop apps
    ("PUT|POST|DELETE", r"/webhooks/[^/]+(/test)?"),
    ("PUT|POST|DELETE", r"/google(/.*)?"),
    ("PUT|POST|DELETE", r"/accounts/[^/]+(/.*)?"),  # your Google… account, used by every tool that needs it
    ("PUT|DELETE", r"/icons/[^/]+(/.*)?"),  # a picture anyone using Walaa sees
    ("POST|PUT|DELETE", r"/plugins(/(?!preview$).*)?"),  # they add tools, blocs and skills for everyone
    ("*", r"/oauth/[^/]+/(start|callback)"),
    ("PUT|POST|DELETE", r"/files/(folders|open-with)(/.*)?"),
    ("*", r"/files/picture"),  # your pictures, shown as thumbnails while you review
    ("PUT|POST|DELETE", r"/desktop/apps"),
    ("PUT", r"/extension/policy"),  # what the extension may do in the browser
    ("POST", r"/extension/unpair"),  # which Chrome runs skills
    ("*", r"/desktop/teach(/.*)?"),  # watching the desktop (and what you type there, live) is the owner's
    ("PUT|POST|DELETE", r"/pictures/engines(/.*)?"),  # installs packages and downloads models
    ("POST|PUT|PATCH|DELETE", r"/connectors/(?!check$)[^/]+(/[^/]+)?"),  # they hold keys
    ("POST", r"/trash/empty"),
    ("DELETE", r"/trash/[^/]+"),  # for good; putting back is for members too
)
EVERYONE = (  # what anyone may reach, signed in or not
    ("GET|HEAD", r"/health"),
    ("*", r"/auth/(me|sign-in|setup)"),
    ("GET|HEAD", r"/app(/.*)?"),
    ("GET|HEAD", r"/"),
    ("GET|HEAD", r"/(editor|classic)(/.*)?"),  # old addresses: they only send you to /app
    ("GET|HEAD", r"/favicon\.(svg|ico)"),
)


def matches(rules, method: str, path: str) -> bool:
    return any(re.fullmatch(p, path) and (m == "*" or re.fullmatch(m, method)) for m, p in rules)


def allowed(role: str, method: str, path: str) -> str | None:
    """None if this role may do it; otherwise what to tell the person."""
    if role == "owner":
        return None
    if matches(OWNER_ONLY, method, path):
        return "Only the owner can do this"
    if role == "viewer" and method not in ("GET", "HEAD", "OPTIONS") and path not in ("/auth/sign-out", "/auth/password"):
        return "You can look but not change anything (viewer): ask the owner for the member role"
    return None


# ------------------------------------------------------------------ the activity log


def log_file():
    return AUTH / "activity.jsonl"


def log(event: str, user: dict | None, **more):
    """Who did what, one line each (data/auth/activity.jsonl, the last 5 MB or so)."""
    line = {"at": now(), "event": event, "by": (user or {}).get("username")} | {
        k: v for k, v in more.items() if v not in (None, "")
    }
    try:
        AUTH.mkdir(parents=True, exist_ok=True)
        f = log_file()
        if f.is_file() and f.stat().st_size > 5_000_000:
            f.replace(f.with_suffix(".old.jsonl"))
        with f.open("a", encoding="utf-8") as out:
            out.write(json.dumps(line, ensure_ascii=False) + "\n")
    except OSError:
        pass


def activity(limit: int = 200, who: str = "") -> list:
    f = log_file()
    if not f.is_file():
        return []
    lines = f.read_text(encoding="utf-8", errors="replace").splitlines()[-5000:]
    out = []
    for raw in reversed(lines):
        try:
            item = json.loads(raw)
        except ValueError:
            continue
        if who and item.get("by") != who and item.get("target") != who:
            continue
        out.append(item)
        if len(out) >= limit:
            break
    return out
