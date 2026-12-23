"""Your accounts (Google for now): connect once, and every tool that needs it uses the same one.

You make your own OAuth client once (Google Cloud → Credentials), paste its id and secret, and
connect on Google's own page: Walaa never sees your password and keeps only the refresh token
Google gives it, encrypted in the vault. Each tool says which permission (scope) it needs, and
Walaa asks Google for that one only when you press Allow for it ("incremental" sign-in), so you
never give more than the tools you use need. Your own connectors can use the account too
(auth "account" in their file). Disconnect revokes it at Google for every tool at once.

To add another account (Microsoft, Slack…), add a Provider to PROVIDERS with its addresses in
walaa/addresses.json."""

import base64
import json
import re
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import urlencode

import httpx

from walaa.core.addresses import url as address

TIMEOUT = httpx.Timeout(20.0, connect=10.0)
PENDING_S = 600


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
    client_suffix: str  # a client id ends with this
    console: str  # where you make the OAuth client
    api_page: str  # where you turn an API on: {api}
    base: tuple  # always asked: who you are, to show "connected as"
    valid: re.Pattern  # what a permission of this provider looks like
    signin: str  # its addresses, by their names in walaa/addresses.json (changed in Tools → Addresses)
    token: str
    revoke: str
    known: dict = field(default_factory=dict)  # scope -> Permission

    @property
    def client_id(self) -> str:
        return f"{self.name}_client_id"

    @property
    def client_secret(self) -> str:
        return f"{self.name}_client_secret"

    @property
    def refresh(self) -> str:
        return f"{self.name}_refresh_token"

    @property
    def callback(self) -> str:
        return f"/oauth/{self.name}/callback"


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

_tokens: dict[str, dict] = {name: {"value": "", "until": 0.0} for name in PROVIDERS}
_pending: dict[str, dict] = {}  # state -> {until, redirect, provider, asked, back}


def provider(name: str) -> Provider:
    p = PROVIDERS.get(name or "")
    if p is None:
        raise AccountError(f"no account called “{name}”: there is {', '.join(PROVIDERS)}")
    return p


def _get(key: str) -> str:
    from walaa.core import vault

    return (vault.get(key) or "").strip()


def _section(p: Provider) -> dict:
    from walaa.core import settings

    return settings.load().get(p.name) or {}


def configured(name: str) -> bool:
    p = provider(name)
    return bool(_get(p.client_id) and _get(p.client_secret))


def connected(name: str) -> bool:
    return configured(name) and bool(_get(provider(name).refresh))


def granted(name: str) -> set:
    """What the provider allowed. Google before 0.3.7 saved nothing: that was Sheets only."""
    if not connected(name):
        return set()
    scopes = _section(provider(name)).get("scopes")
    return {SHEETS} if scopes is None and name == "google" else set(scopes or ())


def permission(p: Provider, scope: str) -> Permission:
    if scope in p.known:
        return p.known[scope]
    word = scope.rsplit("/", 1)[-1].replace(".", " ").replace("_", " ")
    return Permission(scope, f"{p.title} {word}", word, "")


def has(name: str, scopes) -> tuple[bool, str]:
    """Whether the account can do this, and what to press if not."""
    p = provider(name)
    if not configured(name):
        return False, f"set up your {p.title} account in Tools → Accounts"
    if not _get(p.refresh):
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
    if not client_id.endswith(p.client_suffix):
        raise AccountError(f"that isn't a {p.title} OAuth client id (it ends with {p.client_suffix})")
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
    for t in TOOLS.values():
        if t.account and t.account[0] == name:
            for s in t.account[1]:
                out.setdefault(s, []).append({"name": t.name, "title": t.title})
    return out


def need_of(tool) -> dict | None:
    """For a tool's page: which account it uses, what it needs, and what is still missing."""
    if not tool.account:
        return None
    name, scopes = tool.account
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
    scopes = list(dict.fromkeys([*p.known, *used, *sorted(s for s in have if p.valid.fullmatch(s))]))
    return {
        "name": p.name,
        "title": p.title,
        "configured": configured(name),
        "connected": connected(name),
        "email": (_section(p).get("email") or "") if connected(name) else "",
        "clientHint": _get(p.client_id)[:12] + "…" if _get(p.client_id) else "",
        "clientSuffix": p.client_suffix,
        "fromEnv": info.get("from") not in (None, "vault"),
        "redirect": redirect,
        "console": p.console,
        "permissions": [
            {
                "scope": s,
                "title": permission(p, s).title,
                "granted": s in have,
                "api": p.api_page.format(api=permission(p, s).api) if permission(p, s).api else "",
                "tools": used.get(s, []),
            }
            for s in scopes
        ],
    }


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
    return list(dict.fromkeys(out)) or list(p.known)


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
    _pending[state] = {"until": now + PENDING_S, "redirect": redirect, "provider": name, "asked": list(scopes), "back": back}
    query = {
        "client_id": _get(p.client_id),
        "redirect_uri": redirect,
        "response_type": "code",
        "scope": " ".join([*p.base, *scopes]),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",  # keep what it gave before: one account for every tool
        "state": state,
    }
    return f"{address(p.signin)}?{urlencode(query)}"


def _email_of(id_token: str) -> str:
    """Who signed in, from the id token Google's token endpoint gave us (over TLS, so not checked again)."""
    try:
        part = id_token.split(".")[1]
        data = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return str(data.get("email") or "")[:200]
    except (IndexError, ValueError):
        return ""


def finish(state: str, code: str) -> str:
    """The provider sent you back: swap the code for a refresh token. Returns where to go back to."""
    from walaa.core import settings, vault

    item = _pending.pop(state or "", None)
    if not item or item["until"] < time.time():
        raise AccountError("that sign-in link is old or wasn't started here: press Connect again")
    p = provider(item["provider"])
    data = _post_token(
        p,
        {
            "code": code,
            "client_id": _get(p.client_id),
            "client_secret": _get(p.client_secret),
            "redirect_uri": item["redirect"],
            "grant_type": "authorization_code",
        },
    )
    given = str(data.get("scope") or " ".join(item["asked"])).split()
    allowed = sorted(s for s in given if p.valid.fullmatch(s))
    if item["asked"] and not set(item["asked"]) & set(allowed):
        raise AccountError(f"{p.title} didn't allow what you asked: connect again and tick the boxes")
    if not data.get("refresh_token"):
        raise AccountError(f"{p.title} gave no refresh token: remove Walaa at myaccount.google.com/permissions and connect again")
    vault.put(p.refresh, data["refresh_token"])
    settings.update(p.name, scopes=allowed, email=_email_of(str(data.get("id_token") or "")))
    _tokens[p.name].update(value=data.get("access_token") or "", until=time.time() + int(data.get("expires_in") or 0) - 60)
    return item["back"]


def back_of(state: str) -> str:
    """Where a sign-in that went wrong goes back to (the state is left for finish)."""
    return (_pending.get(state or "") or {}).get("back") or ""


def disconnect(name: str):
    from walaa.core import settings, vault

    p = provider(name)
    refresh = _get(p.refresh)
    if refresh:
        try:
            httpx.post(address(p.revoke), data={"token": refresh}, timeout=TIMEOUT)
        except httpx.HTTPError:
            pass  # forgotten here either way
    vault.delete(p.refresh)
    settings.update(p.name, scopes=None, email="")
    _tokens[p.name].update(value="", until=0.0)


def _post_token(p: Provider, form: dict) -> dict:
    try:
        r = httpx.post(address(p.token), data=form, timeout=TIMEOUT)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise AccountError(f"{p.title} didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        why = data.get("error_description") or data.get("error") or r.status_code
        raise AccountError(f"{p.title} said no: {why}")
    return data


def access_token(name: str, scopes=()) -> str:
    """A short-lived token for the API calls, after checking the account allowed what they need."""
    ok, why = has(name, scopes)
    if not ok:
        raise AccountError(why)
    p, cache = provider(name), _tokens[name]
    if cache["value"] and cache["until"] > time.time():
        return cache["value"]
    data = _post_token(
        p,
        {
            "client_id": _get(p.client_id),
            "client_secret": _get(p.client_secret),
            "refresh_token": _get(p.refresh),
            "grant_type": "refresh_token",
        },
    )
    cache.update(value=data["access_token"], until=time.time() + int(data.get("expires_in") or 3600) - 60)
    return cache["value"]


def forget_token(name: str):
    """The API said 401: get a fresh token next time."""
    _tokens[provider(name).name].update(value="", until=0.0)
