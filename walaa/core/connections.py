"""Your accounts (Google, and any you add): connect once, and every tool that needs it uses the same one.

You make your own OAuth client once in the service's console, paste its id and secret, and
connect on the service's own page: Walaa never sees your password and keeps only what the
service gives back (a refresh token, or a token), encrypted in the vault. Each tool says which
permission (scope) it needs, and Walaa asks for it only when you press Allow for it, so you never
give more than the tools you use need. Your own connectors can use an account too (auth
"account" in their file). Disconnect forgets it for every tool at once (and revokes it where
the service allows that).

Google is built in. Any other service that signs in with OAuth 2 (GitHub, Microsoft, Spotify,
Dropbox… or your company's) is a small file you add in Tools → Accounts, kept in
data/accounts/<name>.json, which a person can read:

    {
      "version": 1, "name": "github", "title": "GitHub",
      "signin": "https://github.com/login/oauth/authorize",
      "token": "https://github.com/login/oauth/access_token",
      "revoke": "",                      the address that revokes a token (RFC 7009), if any
      "console": "https://github.com/settings/developers",   where you make the OAuth client
      "base": [],                        permissions always asked (like openid email)
      "params": {},                      more values for the sign-in page (like access_type)
      "pkce": true,                      PKCE (S256), for services that want it
      "clientAuth": "post",              how the client id and secret go to the token address:
                                         "post" (in the form) or "basic" (HTTP Basic)
      "permissions": [{"scope": "repo", "title": "Your repositories"}]
    }

Ready ones to start from are in walaa/accounts/. Netflix and many others have no public API at
all: there is nothing to sign in to."""

import base64
import hashlib
import json
import re
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import urlencode, urlsplit

import httpx

from walaa import DATA, ROOT
from walaa.core.addresses import url as address

TIMEOUT = httpx.Timeout(20.0, connect=10.0)
PENDING_S = 600
ACCOUNTS = DATA / "accounts"
PRESETS = ROOT / "walaa" / "accounts"
SPEC_VERSION = 1
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,29}$")
ANY_SCOPE = re.compile(r"[\w.:/\-+@=]{1,200}")
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")


class AccountError(Exception):
    """Something the person can fix: said plainly."""


@dataclass
class Permission:
    scope: str
    title: str  # what it lets Walaa do, for the Accounts tab
    short: str  # "sending email": for "Google hasn't allowed sending email yet"
    api: str = ""  # the API to turn on in the provider's console (sheets.googleapis.com)


@dataclass
class Provider:
    name: str
    title: str
    console: str  # where you make the OAuth client
    valid: re.Pattern  # what a permission of this provider looks like
    signin: str  # its addresses: names in walaa/addresses.json (built in), or the addresses themselves
    token: str
    revoke: str = ""
    client_suffix: str = ""  # a client id ends with this ("" = anything)
    api_page: str = ""  # where you turn an API on: {api}
    base: tuple = ()  # always asked
    known: dict = field(default_factory=dict)  # scope -> Permission
    params: dict = field(default_factory=dict)  # more values for the sign-in page
    merges: bool = False  # the provider adds new permissions to the ones it gave (Google); else ask for all again
    pkce: bool = False
    client_auth: str = "post"
    builtin: bool = False
    prefix: str = ""  # vault names: google_client_id, account:github:client_id
    spec: dict | None = None  # an added account's file

    @property
    def client_id(self) -> str:
        return f"{self.prefix}client_id"

    @property
    def client_secret(self) -> str:
        return f"{self.prefix}client_secret"

    @property
    def refresh(self) -> str:
        return f"{self.prefix}refresh_token"

    @property
    def access(self) -> str:
        return f"{self.prefix}access_token"  # for services that give no refresh token (GitHub)

    @property
    def callback(self) -> str:
        return f"/oauth/{self.name}/callback"

    def url(self, which: str) -> str:
        where = getattr(self, which)
        return address(where) if self.builtin and where else where


SHEETS = "https://www.googleapis.com/auth/spreadsheets"
GMAIL_SEND = "https://www.googleapis.com/auth/gmail.send"  # send only: it can't read your mail

GOOGLE = Provider(
    name="google",
    title="Google",
    client_suffix=".apps.googleusercontent.com",
    console="https://console.cloud.google.com/apis/credentials",
    api_page="https://console.cloud.google.com/apis/library/{api}",
    base=("openid", "email"),
    valid=re.compile(r"https://www\.googleapis\.com/auth/[a-z0-9_.\-]{2,80}"),
    signin="google.signin",
    token="google.token",
    revoke="google.revoke",
    params={"access_type": "offline", "prompt": "consent", "include_granted_scopes": "true"},
    merges=True,
    builtin=True,
    prefix="google_",
    known={
        p.scope: p
        for p in (
            Permission(SHEETS, "Read and add to your Google Sheets", "Google Sheets", "sheets.googleapis.com"),
            Permission(
                GMAIL_SEND, "Send email from your Gmail (every email asks you first)", "sending email", "gmail.googleapis.com"
            ),
        )
    },
)
PROVIDERS: dict[str, Provider] = {GOOGLE.name: GOOGLE}

_tokens: dict[str, dict] = {"google": {"value": "", "until": 0.0}}
_pending: dict[str, dict] = {}  # state -> {until, redirect, provider, asked, back, verifier}


# --- the accounts you add ---


def _address(value, what: str, required=True, page=False) -> str:
    value = str(value or "").strip()
    if not value and not required:
        return ""
    parts = urlsplit(value)
    if parts.scheme == "http" and parts.hostname in LOCAL_HOSTS:
        pass  # a service on this computer
    elif parts.scheme != "https" or not parts.hostname:
        raise AccountError(f"{what}: it must start with https:// (or http://localhost for one on this computer)")
    if parts.username or parts.password or (parts.fragment and not page):  # a page you open may have a #
        raise AccountError(f"{what}: just the address, without a password or #")
    return value


def check_spec(spec) -> dict:
    """An account file, cleaned, or AccountError saying what is wrong (one thing at a time)."""
    if not isinstance(spec, dict):
        raise AccountError('An account is a JSON object: { "name": …, "signin": …, "token": … }')
    version = spec.get("version", 1)
    if not isinstance(version, int) or version > SPEC_VERSION:
        raise AccountError(f"This account was made for a newer Walaa (file version {version}): update Walaa first")
    name = str(spec.get("name") or "").strip()
    if not NAME_RE.match(name):
        raise AccountError("Name: 2 to 30 small letters, digits or _, starting with a letter (like github)")
    if name in (GOOGLE.name, "presets"):
        raise AccountError(f"{name} is taken: choose another name")
    if any(k in spec for k in ("clientSecret", "client_secret", "secret", "password")):
        raise AccountError("Don't put the client secret in the file: paste it in Tools → Accounts, where it is kept encrypted")
    perms = []
    for i, p in enumerate(spec.get("permissions") or [], 1):
        scope = str(p.get("scope") or "").strip() if isinstance(p, dict) else ""
        if not ANY_SCOPE.fullmatch(scope):
            raise AccountError(f"Permission {i}: its scope is a word like repo or https://…/auth/x")
        perms.append({"scope": scope, "title": str(p.get("title") or scope).strip()[:120]})
    if len(perms) > 50:
        raise AccountError("Permissions: at most 50")
    base = [str(x).strip() for x in spec.get("base") or [] if str(x).strip()]
    if not all(ANY_SCOPE.fullmatch(x) for x in base) or len(base) > 10:
        raise AccountError("Always asked: at most 10 scopes, words like openid or offline_access")
    params = spec.get("params") or {}
    if not isinstance(params, dict) or len(params) > 10:
        raise AccountError("More values: at most 10, name and value")
    clean_params = {}
    for k, v in params.items():
        if not re.fullmatch(r"[A-Za-z_][\w\-]{0,40}", str(k)) or k in ("client_id", "redirect_uri", "state", "scope"):
            raise AccountError(f"More values: “{k}” can't be set here")
        clean_params[str(k)] = str(v)[:200]
    if spec.get("clientAuth", "post") not in ("post", "basic"):
        raise AccountError("How the client signs in: post or basic")
    return {
        "version": SPEC_VERSION,
        "name": name,
        "title": str(spec.get("title") or name).strip()[:60],
        "signin": _address(spec.get("signin"), "Sign-in address"),
        "token": _address(spec.get("token"), "Token address"),
        "revoke": _address(spec.get("revoke"), "Revoke address", required=False),
        "console": _address(spec.get("console"), "Where to make the client", required=False, page=True),
        "base": base,
        "params": clean_params,
        "pkce": bool(spec.get("pkce")),
        "clientAuth": spec.get("clientAuth", "post"),
        "permissions": perms,
        "help": str(spec.get("help") or "").strip()[:500],
        **(
            {"icon": icon}
            if (icon := str(spec.get("icon") or "").strip().lower()) and re.fullmatch(r"[a-z0-9]{1,40}", icon)
            else {}
        ),
        **({"from": str(spec["from"])[:40]} if spec.get("from") else {}),
    }


def _provider_of(spec: dict) -> Provider:
    return Provider(
        name=spec["name"],
        title=spec["title"],
        console=spec["console"],
        valid=ANY_SCOPE,
        signin=spec["signin"],
        token=spec["token"],
        revoke=spec["revoke"],
        base=tuple(spec["base"]),
        params=spec["params"],
        pkce=spec["pkce"],
        client_auth=spec["clientAuth"],
        prefix=f"account:{spec['name']}:",
        known={p["scope"]: Permission(p["scope"], p["title"], p["title"].lower()) for p in spec["permissions"]},
        spec=spec,
    )


def reload() -> list:
    """Read data/accounts/*.json again. Returns the files that are broken, with what is wrong."""
    broken = []
    for name in [n for n, p in PROVIDERS.items() if not p.builtin]:
        PROVIDERS.pop(name)
    if ACCOUNTS.is_dir():
        for f in sorted(ACCOUNTS.glob("*.json")):
            try:
                spec = check_spec(json.loads(f.read_text(encoding="utf-8")))
                if spec["name"] != f.stem:
                    raise AccountError(f"the file is {f.name} but its name says “{spec['name']}”")
                PROVIDERS[spec["name"]] = _provider_of(spec)
            except (ValueError, AccountError) as err:
                broken.append({"name": f.stem, "error": str(err)})
    return broken


def save_spec(spec: dict) -> dict:
    from walaa.core.store import write_json

    clean = check_spec(spec)
    ACCOUNTS.mkdir(parents=True, exist_ok=True)
    write_json(ACCOUNTS / f"{clean['name']}.json", clean)
    reload()
    return clean


def delete_spec(name: str):
    p = provider(name)
    if p.builtin:
        raise AccountError(f"{p.title} is built in: it can be disconnected, not deleted")
    forget_client(name)
    (ACCOUNTS / f"{name}.json").unlink(missing_ok=True)
    from walaa.core import settings

    mine = dict(settings.load()["accounts"])
    mine.pop(name, None)
    _save_all_states(mine)
    reload()


def presets() -> list:
    """Ready accounts to start from (walaa/accounts/*.json): you add your own client id and secret."""
    out = []
    for f in sorted(PRESETS.glob("*.json")):
        spec = check_spec(json.loads(f.read_text(encoding="utf-8")))
        spec["added"] = spec["name"] in PROVIDERS
        out.append(spec)
    return out


# --- state: what each account allowed, who you are ---


def _state(p: Provider) -> dict:
    from walaa.core import settings

    data = settings.load()
    return (data.get("google") or {}) if p.builtin else (data["accounts"].get(p.name) or {})


def _save_state(p: Provider, **values):
    from walaa.core import settings

    if p.builtin:
        settings.update("google", **values)
        return
    mine = dict(settings.load()["accounts"])
    mine[p.name] = {**(mine.get(p.name) or {}), **values}
    _save_all_states(mine)


def _save_all_states(mine: dict):
    from walaa.core import settings

    data = settings.load()
    data["accounts"] = mine
    settings.save(data)


def provider(name: str) -> Provider:
    p = PROVIDERS.get(name or "")
    if p is None:
        raise AccountError(f"no account called “{name}”: add it in Tools → Accounts")
    return p


def _get(key: str) -> str:
    from walaa.core import vault

    return (vault.get(key) or "").strip()


def _cache(name: str) -> dict:
    return _tokens.setdefault(name, {"value": "", "until": 0.0})


def configured(name: str) -> bool:
    p = provider(name)
    return bool(_get(p.client_id) and _get(p.client_secret))


def connected(name: str) -> bool:
    p = provider(name)
    return configured(name) and bool(_get(p.refresh) or _get(p.access))


def granted(name: str) -> set:
    """What the provider allowed. Google before 0.3.7 saved nothing: that was Sheets only."""
    if not connected(name):
        return set()
    p = provider(name)
    scopes = _state(p).get("scopes")
    return {SHEETS} if scopes is None and p.builtin else set(scopes or ())


def permission(p: Provider, scope: str) -> Permission:
    if scope in p.known:
        return p.known[scope]
    word = scope.rsplit("/", 1)[-1].replace(".", " ").replace("_", " ")
    return Permission(scope, f"{p.title} {word}", word, "")


def has(name: str, scopes) -> tuple[bool, str]:
    """Whether the account can do this, and what to press if not."""
    try:
        p = provider(name)
    except AccountError as err:
        return False, str(err)
    if not configured(name):
        return False, f"set up your {p.title} account in Tools → Accounts"
    if not connected(name):
        return False, f"connect your {p.title} account in Tools → Accounts"
    missing = [s for s in scopes if s not in granted(name)]
    if missing:
        what = ", ".join(permission(p, s).short for s in missing)
        return False, f"{p.title} hasn't allowed {what} yet: press Allow in Tools → Accounts"
    return True, ""


def save_client(name: str, client_id: str, client_secret: str):
    from walaa.core import vault

    p = provider(name)
    client_id, client_secret = client_id.strip(), client_secret.strip()
    if p.client_suffix and not client_id.endswith(p.client_suffix):
        raise AccountError(f"that isn't a {p.title} OAuth client id (it ends with {p.client_suffix})")
    if len(client_id) < 4:
        raise AccountError("paste the client id")
    if len(client_secret) < 10:
        raise AccountError("paste the client secret too")
    vault.put(p.client_id, client_id)
    vault.put(p.client_secret, client_secret)


def forget_client(name: str):
    from walaa.core import vault

    p = provider(name)
    disconnect(name)
    vault.delete(p.client_id)
    vault.delete(p.client_secret)


# --- who uses what ---


def users(name: str) -> dict:
    """scope -> the tools that need it (built-in tools and your connectors)."""
    from walaa.tools.registry import TOOLS

    out: dict[str, list] = {}
    for t in list(TOOLS.values()):  # a copy: installing a plugin changes it meanwhile
        if t.account and t.account[0] == name:
            for s in t.account[1]:
                out.setdefault(s, []).append({"name": t.name, "title": t.title})
    return out


def need_of(tool) -> dict | None:
    """For a tool's page: which account it uses, what it needs, and what is still missing."""
    if not tool.account:
        return None
    name, scopes = tool.account
    if name not in PROVIDERS:
        return {"account": name, "title": name, "configured": False, "connected": False, "missing": True, "needs": []}
    p = provider(name)
    have = granted(name)
    return {
        "account": name,
        "title": p.title,
        "configured": configured(name),
        "connected": connected(name),
        "needs": [{"scope": s, "title": permission(p, s).title, "granted": s in have} for s in scopes],
    }


def status(name: str, redirect: str) -> dict:
    from walaa.core import vault

    p = provider(name)
    info = vault.info(p.client_id) or {}
    have, used = granted(name), users(name)
    scopes = list(dict.fromkeys([*p.known, *used, *sorted(s for s in have if p.valid.fullmatch(s) and s not in p.base)]))
    return {
        "name": p.name,
        "title": p.title,
        "builtin": p.builtin,
        "configured": configured(name),
        "connected": connected(name),
        "email": (_state(p).get("email") or "") if connected(name) else "",
        "clientHint": _get(p.client_id)[:12] + "…" if _get(p.client_id) else "",
        "clientSuffix": p.client_suffix,
        "fromEnv": info.get("from") not in (None, "vault"),
        "redirect": redirect,
        "console": p.console,
        "help": (p.spec or {}).get("help", ""),
        "icon": icon_of(p),
        "spec": p.spec,
        "permissions": [
            {
                "scope": s,
                "title": permission(p, s).title,
                "granted": s in have,
                "api": p.api_page.format(api=permission(p, s).api) if p.api_page and permission(p, s).api else "",
                "tools": used.get(s, []),
            }
            for s in scopes
        ],
    }


def icon_of(p: Provider) -> dict | None:
    from walaa.core import icons

    return icons.of(f"account:{p.name}", "google" if p.builtin else (p.spec or {}).get("icon") or p.name)


# --- connecting (OAuth) ---


def wanted(name: str, scopes=(), tool: str = "") -> list:
    """The permissions to ask for: the ones named (known ones, or ones a tool here needs), and a tool's."""
    from walaa.tools.registry import TOOLS

    p = provider(name)
    ok = set(p.known) | set(users(name))
    out = []
    for s in scopes:
        if s not in ok:
            raise AccountError(f"no tool here needs “{s}”")
        out.append(s)
    if tool:
        t = TOOLS.get(tool)
        if t is None or not t.account or t.account[0] != name:
            raise AccountError(f"{tool} doesn't use your {p.title} account")
        out += list(t.account[1])
    return list(dict.fromkeys(out)) or (list(p.known) if p.builtin else [])


def start(name: str, redirect: str, scopes, back: str) -> str:
    """The provider's sign-in page, asking for these permissions on top of the ones it already gave."""
    p = provider(name)
    if not configured(name):
        raise AccountError(f"paste your {p.title} OAuth client id and secret first")
    now = time.time()
    for s, item in list(_pending.items()):
        if item["until"] < now:
            _pending.pop(s, None)
    state = secrets.token_urlsafe(24)
    # Google adds new permissions to the ones it gave; the others give exactly what is asked, so ask for all
    asking = list(scopes) if p.merges else list(dict.fromkeys([*sorted(granted(name) - set(p.base)), *scopes]))
    every = [*p.base, *asking]
    item = {"until": now + PENDING_S, "redirect": redirect, "provider": name, "asked": list(scopes), "back": back}
    query = {
        "client_id": _get(p.client_id),
        "redirect_uri": redirect,
        "response_type": "code",
        **({"scope": " ".join(every)} if every else {}),
        **p.params,
        "state": state,
    }
    if p.pkce:
        item["verifier"] = secrets.token_urlsafe(48)
        digest = hashlib.sha256(item["verifier"].encode("ascii")).digest()
        query.update(code_challenge=base64.urlsafe_b64encode(digest).decode("ascii").rstrip("="), code_challenge_method="S256")
    _pending[state] = item
    return f"{p.url('signin')}?{urlencode(query)}"


def _email_of(id_token: str) -> str:
    """Who signed in, from the id token the token address gave us (over TLS, so not checked again)."""
    try:
        part = id_token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return str(data.get("email") or data.get("preferred_username") or "")[:200]
    except (IndexError, ValueError):
        return ""


def finish(state: str, code: str) -> str:
    """The provider sent you back: swap the code for a token. Returns where to go back to."""
    from walaa.core import vault

    item = _pending.pop(state or "", None)
    if not item or item["until"] < time.time():
        raise AccountError("that sign-in link is old or wasn't started here: press Connect again")
    p = provider(item["provider"])
    form = {"code": code, "redirect_uri": item["redirect"], "grant_type": "authorization_code"}
    if item.get("verifier"):
        form["code_verifier"] = item["verifier"]
    data = _post_token(p, form)
    given = re.split(r"[\s,]+", str(data.get("scope") or " ".join([*p.base, *item["asked"]])).strip())
    allowed = sorted(s for s in given if s and p.valid.fullmatch(s))
    if item["asked"] and not set(item["asked"]) & set(allowed):
        raise AccountError(f"{p.title} didn't allow what you asked: connect again and tick the boxes")
    if data.get("refresh_token"):
        vault.put(p.refresh, data["refresh_token"])
        vault.delete(p.access)
    elif p.builtin:
        raise AccountError(f"{p.title} gave no refresh token: remove Walaa at myaccount.google.com/permissions and connect again")
    elif data.get("access_token"):  # GitHub and others: one token, often without an end
        vault.put(p.access, data["access_token"])
        vault.delete(p.refresh)
    else:
        raise AccountError(f"{p.title} gave no token")
    expires = int(data.get("expires_in") or 0)
    _save_state(
        p,
        scopes=allowed,
        email=_email_of(str(data.get("id_token") or "")),
        until=time.time() + expires - 60 if expires and not data.get("refresh_token") else 0,
    )
    _cache(p.name).update(value=data.get("access_token") or "", until=time.time() + expires - 60 if expires else 0.0)
    return item["back"]


def back_of(state: str) -> str:
    """Where a sign-in that went wrong goes back to (the state is left for finish)."""
    return (_pending.get(state or "") or {}).get("back") or ""


def disconnect(name: str):
    from walaa.core import vault

    p = provider(name)
    token = _get(p.refresh) or _get(p.access)
    if token and p.revoke:
        try:
            httpx.post(p.url("revoke"), data={"token": token}, timeout=TIMEOUT)
        except httpx.HTTPError:
            pass  # forgotten here either way
    vault.delete(p.refresh)
    vault.delete(p.access)
    _save_state(p, scopes=None, email="", until=0)
    _cache(p.name).update(value="", until=0.0)


def _post_token(p: Provider, form: dict) -> dict:
    form = dict(form)
    auth = None
    if p.client_auth == "basic":
        auth = (_get(p.client_id), _get(p.client_secret))
    else:
        form.update(client_id=_get(p.client_id), client_secret=_get(p.client_secret))
    try:
        r = httpx.post(p.url("token"), data=form, headers={"Accept": "application/json"}, auth=auth, timeout=TIMEOUT)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise AccountError(f"{p.title} didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300 or data.get("error"):
        why = data.get("error_description") or data.get("error") or r.status_code
        raise AccountError(f"{p.title} said no: {why}")
    return data


def access_token(name: str, scopes=()) -> str:
    """A token for the API calls, after checking the account allowed what they need."""
    ok, why = has(name, scopes)
    if not ok:
        raise AccountError(why)
    p, cache = provider(name), _cache(name)
    if cache["value"] and (not cache["until"] or cache["until"] > time.time()):
        return cache["value"]
    if not _get(p.refresh):  # a token without a refresh token: good until it ends
        until = float(_state(p).get("until") or 0)
        if until and until < time.time():
            raise AccountError(f"your {p.title} sign-in ended: press Connect again in Tools → Accounts")
        cache.update(value=_get(p.access), until=until)
        return cache["value"]
    data = _post_token(p, {"refresh_token": _get(p.refresh), "grant_type": "refresh_token"})
    if data.get("refresh_token"):  # some services give a new one each time
        from walaa.core import vault

        vault.put(p.refresh, data["refresh_token"])
    cache.update(value=data["access_token"], until=time.time() + int(data.get("expires_in") or 3600) - 60)
    return cache["value"]


def forget_token(name: str):
    """The API said 401: get a fresh token next time."""
    _cache(name).update(value="", until=0.0)


reload()
