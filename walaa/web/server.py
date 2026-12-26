"""Walaa local server.

- Receives recordings from the Chrome extension and saves them on this computer.
- Serves the dashboard at http://localhost:4317 and the API it uses.
- Runs scheduled skills (APScheduler).

It listens on 127.0.0.1 only. Actions (anything but reading) are accepted only
from the dashboard itself, the Walaa extension, or local programs, so a web page
you visit can't start a run or approve a step behind your back.

With accounts (walaa/core/accounts.py) every request also needs a signed-in person or an
access token, and their role decides what they may do. On a server, WALAA_PUBLIC_HOSTS
lists the names Walaa answers to besides localhost (then accounts are required)."""

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from walaa import DATA, RECORDINGS, ROOT, RUNS, SKILLS, __version__, engines
from walaa.core.store import read_json
from walaa.skills import testrun

MAX_BODY = 20 * 1024 * 1024
SETTINGS = {"scheduler": True}
STATE = {"scheduler": None}
LOCAL_HOSTS = {"localhost", "127.0.0.1"}
SESSION_COOKIE = "walaa_session"
LOOPBACK = {"127.0.0.1", "::1"}
# Read-like actions the pages send all the time, and account actions that write their own
# readable line ("signed in", "token made"…): not written to the activity log as raw actions.
QUIET = re.compile(
    r"/(blocs/(check|code|graph)|agents/check|connectors/check|tools/[^/]+/[^/]+/preview|agents/[^/]+/notes/search|watch"
    r"|auth/(sign-in|setup|password|tokens(/.*)?|settings)|users(/.*)?|ssh/servers/[^/]+/(run|test))"
)


def public_hosts() -> set:
    """Names Walaa answers to besides localhost, when it runs on a server: WALAA_PUBLIC_HOSTS=walaa.example.com"""
    return {h.strip().lower() for h in os.environ.get("WALAA_PUBLIC_HOSTS", "").split(",") if h.strip()}


def scheduler_wanted() -> bool:
    """`python -m walaa server --no-scheduler`, or WALAA_SCHEDULER=0 when uvicorn starts the app itself."""
    return SETTINGS["scheduler"] and os.environ.get("WALAA_SCHEDULER", "1").strip().lower() not in ("0", "no", "off", "false")


@asynccontextmanager
async def lifespan(_app):
    from walaa import DATA
    from walaa.core.lock import DataLock

    lock = DataLock(DATA / "server.lock").acquire()  # one server per data folder (see core/lock.py)
    try:
        _starting()
        yield
    finally:
        _stopping()
        lock.release()


def _starting():
    from walaa.channels import telegram
    from walaa.core import accounts

    if accounts.has_accounts():
        accounts.machine_token()  # for Claude Desktop's bridge on this computer
    elif public_hosts():
        announce_setup_code()

    if scheduler_wanted():
        from walaa.skills.schedules import Scheduler

        STATE["scheduler"] = Scheduler(log=lambda line: print(line, flush=True))
        STATE["scheduler"].start()
    telegram.start()  # only if you connected a bot in Settings


def _stopping():
    from walaa.channels import telegram

    telegram.stop()
    if STATE["scheduler"]:
        STATE["scheduler"].shutdown()
        STATE["scheduler"] = None


app = FastAPI(title="Walaa", version=__version__, lifespan=lifespan)


def host_of(value: str) -> str:
    value = (value or "").strip().lower()
    if value.startswith("["):  # [::1]:4317
        return value[1:].split("]")[0]
    return value.rsplit(":", 1)[0] if value.count(":") == 1 else value


def trusted_origin(origin: str) -> bool:
    if re.fullmatch(r"chrome-extension://[a-p]{32}", origin):
        return True
    m = re.fullmatch(r"http://([^/]+)", origin)
    if m and host_of(m.group(1)) in LOCAL_HOSTS:
        return True
    m = re.fullmatch(r"https?://([^/]+)", origin)
    return bool(m) and host_of(m.group(1)) in public_hosts()


def address_of(request: Request) -> str:
    """The visitor's address, for sign-in limits and the activity log. Behind a proxy that you
    set WALAA_TRUST_PROXY=1 for (Traefik in Dokploy, Caddy, nginx), the last X-Forwarded-For
    entry: the one the proxy itself added, which a visitor can't fake. Never used to decide
    whether a request comes from this computer."""
    client = request.client.host if request.client else ""
    if os.environ.get("WALAA_TRUST_PROXY") == "1" and client not in LOOPBACK:
        forwarded = [a.strip() for a in request.headers.get("x-forwarded-for", "").split(",") if a.strip()]
        if forwarded:
            return forwarded[-1][:64]
    return client


def from_here(request: Request) -> bool:
    """Sent by this computer itself: from 127.0.0.1 to localhost (not through Docker or a network)."""
    client = request.client.host if request.client else ""
    return client in LOOPBACK and host_of(request.headers.get("host", "")) in LOCAL_HOSTS


THIS_COMPUTER = {"id": "local", "username": "this-computer", "name": "This computer", "role": "owner"}


def who(request: Request) -> dict | None:
    """The person (or program, by its token) behind a request."""
    from walaa.core import accounts

    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        return accounts.from_token(header[7:].strip())
    return accounts.from_session(request.cookies.get(SESSION_COOKIE, ""))


def translate(detail):
    """An error for a person, in the language of Settings (walaa/core/i18n.py); English when unknown."""
    from walaa.core import i18n

    try:
        return i18n.translate(detail) if isinstance(detail, str) else detail
    except Exception:  # noqa: BLE001 - a message is never lost to its translation
        return detail


@app.exception_handler(StarletteHTTPException)
async def say_it_in_your_language(request: Request, exc: StarletteHTTPException):
    """Every error the server gives (HTTPException's detail), translated; the rest stays as it was."""
    from fastapi.exception_handlers import http_exception_handler

    said = StarletteHTTPException(exc.status_code, translate(exc.detail), getattr(exc, "headers", None))
    return await http_exception_handler(request, said)


@app.middleware("http")
async def guard(request: Request, call_next):
    from walaa.core import accounts

    # A web page can't point a name it owns at 127.0.0.1 and talk to us (DNS rebinding)...
    host = host_of(request.headers.get("host", ""))
    if host not in LOCAL_HOSTS | public_hosts():
        detail = "Walaa only answers on localhost."
        if not public_hosts():
            detail += f" To reach it at {host[:100]}, set WALAA_PUBLIC_HOSTS={host[:100]} (and create the owner account)."
        return JSONResponse({"detail": translate(detail)}, status_code=403)
    # ...and a page on another site can't make your browser send us actions.
    origin = request.headers.get("origin")
    method, path = request.method, request.url.path
    if method not in ("GET", "HEAD", "OPTIONS") and origin and not trusted_origin(origin):
        return JSONResponse({"detail": translate("Actions are only accepted from the Walaa dashboard.")}, status_code=403)
    if method == "OPTIONS":
        return await call_next(request)
    user = who(request)
    request.state.user = user
    if not accounts.matches(accounts.EVERYONE, method, path):
        if not accounts.has_accounts():
            # As before accounts: this computer only. On a server, nothing until the owner exists.
            if public_hosts() and not from_here(request):
                return JSONResponse({"detail": translate("Create the owner account first"), "setup": True}, status_code=401)
        else:
            if user is None and accounts.local_open() and from_here(request):
                user = request.state.user = THIS_COMPUTER
            if user is None:
                return JSONResponse({"detail": translate("Sign in first"), "signIn": True}, status_code=401)
            refused = accounts.allowed(user["role"], method, path)
            if refused:
                if user["role"] == "viewer" and user.get("token") and re.fullmatch(r"chrome-extension://[a-p]{32}", origin or ""):
                    refused = (
                        "This access token only lets the extension look (viewer). Make one with the member role "
                        "(Settings → Your access tokens) and paste it in the extension's popup."
                    )
                return JSONResponse({"detail": translate(refused)}, status_code=403)
    response = await call_next(request)
    if method not in ("GET", "HEAD") and not QUIET.fullmatch(path) and (user or accounts.has_accounts()):
        accounts.log(
            "did",
            user=user,
            what=f"{method} {path}"[:200],
            status=response.status_code,
            via=(user or {}).get("token"),
        )
    return response


# Only the extension needs cross-origin access; the dashboard is same-origin. Added after the
# guard so it wraps it: the guard's "sign in first" or "no" reaches the extension readable,
# instead of a CORS error that hides why.
app.add_middleware(CORSMiddleware, allow_origin_regex=r"^chrome-extension://[a-p]{32}$", allow_methods=["*"], allow_headers=["*"])


def who_did(request: Request) -> str:
    """How a decision is signed: the person's name, or "dashboard" before accounts."""
    user = getattr(request.state, "user", None)
    return user["username"] if user else "dashboard"


# ------------------------------------------------------------------ accounts


class SignIn(BaseModel):
    username: str = Field(max_length=40)
    password: str = Field(max_length=200)


class Setup(SignIn):
    name: str = Field("", max_length=60)
    code: str = Field("", max_length=40)  # the setup code from the server's console, when not on this computer


class NewUser(SignIn):
    name: str = Field("", max_length=60)
    role: str = Field("member", pattern="^(viewer|member|owner)$")


class UserChange(BaseModel):
    name: str | None = Field(None, max_length=60)
    role: str | None = Field(None, pattern="^(viewer|member|owner)$")
    disabled: bool | None = None
    password: str | None = Field(None, max_length=200)


class PasswordChange(BaseModel):
    old: str = Field(max_length=200)
    new: str = Field(max_length=200)


class NewToken(BaseModel):
    label: str = Field(max_length=60)
    role: str | None = Field(None, pattern="^(viewer|member|owner)$")
    days: int | None = Field(None, ge=1, le=3650)


class AuthSettings(BaseModel):
    localOpen: bool


def auth_call(fn, *args, **kw):
    from walaa.core import accounts

    try:
        return fn(*args, **kw)
    except accounts.AuthError as err:
        raise HTTPException(err.status, str(err))


def secure(request: Request) -> bool:
    return request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "") == "https"


def set_session(response: JSONResponse, request: Request, value: str):
    from walaa.core import accounts

    response.set_cookie(
        SESSION_COOKIE,
        value,
        max_age=accounts.SESSION_DAYS * 86400,
        httponly=True,
        samesite="strict",
        secure=secure(request),
        path="/",
    )


def me(request: Request) -> dict:
    user = getattr(request.state, "user", None)
    if user is None:
        raise HTTPException(401, "Sign in first")
    return user


def announce_setup_code():
    """Print the setup code in the console (docker compose logs, Dokploy's Logs), once per start."""
    from walaa.core import accounts

    if STATE.get("setupShown"):
        return
    STATE["setupShown"] = True
    where = f"Open it at https://{sorted(public_hosts())[0]} and create" if public_hosts() else "Create"
    print(f"Walaa has no owner yet. {where} the owner account with this setup code: {accounts.setup_code()}", flush=True)


@app.get("/auth/me")
def auth_me(request: Request):
    """Who is signed in, and what this Walaa asks for: the app shows sign-in or setup from this."""
    from walaa.core import accounts

    user = getattr(request.state, "user", None)
    has = accounts.has_accounts()
    here = from_here(request)
    if user is None and has and accounts.local_open() and here:
        user = THIS_COMPUTER
    needed = has or (bool(public_hosts()) and not here)
    if not has and not here:
        announce_setup_code()  # e.g. Docker on your computer: the browser comes in through Docker's network
    return {
        "user": user,
        "accounts": has,
        "signInNeeded": needed and user is None,
        "canSetup": not has,
        "setupNeedsCode": not has and not here,
        "localOpen": accounts.local_open(),
        "fromHere": here,
        "server": bool(public_hosts()),
    }


@app.post("/auth/setup")
def auth_setup(body: Setup, request: Request):
    """The first account, the owner. On this computer no code is needed; from elsewhere, the
    code the server printed in its console."""
    from walaa.core import accounts

    if not from_here(request) and not auth_call(accounts.setup_code_ok, body.code, address_of(request)):
        raise HTTPException(403, "Type the setup code shown in the server's console (or its logs)")
    user = auth_call(accounts.setup_owner, body.username, body.password, body.name)
    accounts.forget_setup_code()
    accounts.machine_token()
    value, user = auth_call(accounts.sign_in, body.username, body.password, address_of(request))
    response = JSONResponse({"user": user})
    set_session(response, request, value)
    return response


@app.post("/auth/sign-in")
def auth_sign_in(body: SignIn, request: Request):
    from walaa.core import accounts

    address = address_of(request)
    value, user = auth_call(accounts.sign_in, body.username, body.password, address, request.headers.get("user-agent", ""))
    response = JSONResponse({"user": user})
    set_session(response, request, value)
    return response


@app.post("/auth/sign-out")
def auth_sign_out(request: Request):
    from walaa.core import accounts

    accounts.sign_out(request.cookies.get(SESSION_COOKIE, ""))
    response = JSONResponse({"signedOut": True})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@app.post("/auth/password")
def auth_password(body: PasswordChange, request: Request):
    """Your own password; every browser you are signed in on is signed out."""
    from walaa.core import accounts

    user = me(request)
    if user["id"] == "local":
        raise HTTPException(400, "Sign in with your account to change its password")
    auth_call(accounts.change_own_password, user["id"], body.old, body.new)
    response = JSONResponse({"changed": True})
    response.delete_cookie(SESSION_COOKIE, path="/")
    return response


@app.get("/auth/tokens")
def auth_tokens(request: Request, everyone: bool = False):
    """Your access tokens (the owner can see everyone's). The token itself is never shown again."""
    from walaa.core import accounts

    user = me(request)
    return accounts.tokens_of(user, everyone and user["role"] == "owner")


@app.post("/auth/tokens")
def auth_new_token(body: NewToken, request: Request):
    """A token for a program: send it as `Authorization: Bearer wla_…`. Shown only in this answer."""
    from walaa.core import accounts

    user = me(request)
    if user["id"] == "local" or user.get("token"):
        raise HTTPException(400, "Sign in with your account (not a token) to make a token")
    value, kept = auth_call(accounts.make_token, user, body.label, body.role, body.days)
    return {"token": value, **kept}


@app.delete("/auth/tokens/{token_id}")
def auth_revoke_token(token_id: str, request: Request):
    from walaa.core import accounts

    auth_call(accounts.revoke_token, token_id, me(request))
    return {"revoked": token_id}


@app.get("/auth/activity")
def auth_activity(limit: int = 200, who: str = ""):
    """Who did what (owner only): sign-ins, changes to people and tokens, and every action."""
    from walaa.core import accounts

    return accounts.activity(max(1, min(limit, 1000)), who.strip().lower())


@app.put("/auth/settings")
def auth_settings(body: AuthSettings):
    """localOpen: requests from this computer itself (127.0.0.1) need no sign-in."""
    from walaa.core import accounts

    accounts.set_local_open(body.localOpen)
    accounts.log("settings changed", user=None, localOpen=body.localOpen)
    return {"localOpen": accounts.local_open()}


@app.get("/users")
def users_list():
    from walaa.core import accounts

    return accounts.list_users()


@app.post("/users")
def users_add(body: NewUser, request: Request):
    from walaa.core import accounts

    if not accounts.has_accounts():
        raise HTTPException(400, "Create the owner account first")
    return auth_call(accounts.add_user, body.username, body.password, body.role, body.name, request.state.user)


@app.patch("/users/{user_id}")
def users_change(user_id: str, body: UserChange, request: Request):
    from walaa.core import accounts

    return auth_call(accounts.change_user, user_id, me(request), **body.model_dump(exclude_none=True))


@app.delete("/users/{user_id}")
def users_remove(user_id: str, request: Request):
    from walaa.core import accounts

    user = me(request)
    if user["id"] == user_id:
        raise HTTPException(400, "You can't remove yourself: ask another owner")
    auth_call(accounts.remove_user, user_id, user)
    return {"removed": user_id}


# --------------------------------------------------------------- servers (SSH), owner only


class SshSettings(BaseModel):
    enabled: bool


class SshServer(BaseModel):
    name: str
    host: str
    port: int = 22
    user: str = "root"


class SshTrust(BaseModel):
    fingerprint: str


class SshAllow(BaseModel):
    commands: list[str]


class SshCommand(BaseModel):
    command: str
    timeout: float = 60


def ssh_call(fn, *args, **kw):
    from walaa.tools.registry import ToolError

    try:
        return fn(*args, **kw)
    except ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/ssh")
def ssh_state():
    """SSH: on or off, whether OpenSSH is here, Walaa's public key, and the servers."""
    from walaa.tools import ssh

    return {
        "enabled": ssh.enabled(),
        "available": bool(ssh.program("ssh")),
        "publicKey": ssh.public_key(),
        "servers": ssh.servers(),
    }


@app.put("/ssh/settings")
def ssh_settings(body: SshSettings, request: Request):
    from walaa.core import accounts
    from walaa.tools import ssh

    ssh.set_enabled(body.enabled)
    accounts.log("ssh turned " + ("on" if body.enabled else "off"), user=getattr(request.state, "user", None))
    return ssh_state()


@app.post("/ssh/key")
def ssh_key():
    from walaa.tools import ssh

    return {"publicKey": ssh_call(ssh.make_key)}


@app.post("/ssh/servers")
def ssh_add(body: SshServer):
    from walaa.tools import ssh

    return ssh_call(ssh.add_server, body.name, body.host, body.port, body.user)


@app.post("/ssh/servers/{name}/trust")
def ssh_trust(name: str, body: SshTrust):
    from walaa.tools import ssh

    return ssh_call(ssh.trust, name, body.fingerprint)


@app.put("/ssh/servers/{name}/allow")
def ssh_allow(name: str, body: SshAllow):
    from walaa.tools import ssh

    return ssh_call(ssh.set_allow, name, body.commands)


@app.post("/ssh/servers/{name}/test")
def ssh_test(name: str, request: Request):
    from walaa.tools import ssh

    return ssh_call(ssh.test, name, by=getattr(request.state, "user", None))


@app.post("/ssh/servers/{name}/run")
def ssh_run(name: str, body: SshCommand, request: Request):
    """The owner types a command on the Servers page: that is their yes."""
    from walaa.tools import ssh

    return ssh_call(ssh.execute, name, body.command, body.timeout, by=getattr(request.state, "user", None))


@app.delete("/ssh/servers/{name}")
def ssh_remove(name: str):
    from walaa.tools import ssh

    ssh_call(ssh.remove_server, name)
    return {"removed": name}


def safe_id(value) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "-", str(value or int(time.time() * 1000)))[:80]


def iso_ms(ms) -> str | None:
    try:
        return datetime.fromtimestamp(ms / 1000, UTC).isoformat(timespec="milliseconds")
    except (TypeError, ValueError, OSError):
        return None


# ------------------------------------------------------------------- pages


APP = ROOT / "frontend" / "dist"  # the React app (frontend/), built by Vite (npm run build)
APP_MISSING = """<!doctype html><meta charset="utf-8"><title>Walaa</title>
<body style="font-family:system-ui;max-width:40rem;margin:4rem auto;line-height:1.6">
<h1>The Walaa app isn't built yet</h1><p>It needs Node.js once. In the Walaa folder:</p>
<pre>cd frontend
npm install
npm run build</pre><p>Then reload this page. (<code>setup.bat</code> and the Docker image build it for you.)</p></body>"""


@app.get("/")
@app.get("/classic")  # the old dashboard's address: its pages are all in the app now
def home():
    """The app (it says how to build it when it isn't built yet)."""
    from fastapi.responses import RedirectResponse

    return RedirectResponse("/app/", status_code=307)


@app.get("/app")
@app.get("/app/{path:path}")
def web_app(request: Request, path: str = ""):
    """The app's files, and its index.html for every page of its own (/app/editor, /app/waiting...)."""
    from fastapi.responses import HTMLResponse

    index = APP / "index.html"
    if not index.is_file():
        return HTMLResponse(APP_MISSING)
    file = (APP / path).resolve()
    if path and file.is_file() and file.is_relative_to(APP.resolve()):
        if path.startswith("assets/"):  # names change with each build: kept by the browser, sent compressed
            return _asset(file, "gzip" in request.headers.get("accept-encoding", ""))
        return FileResponse(file)
    return FileResponse(index, media_type="text/html", headers={"Cache-Control": "no-cache"})


ASSETS_GZ: dict[tuple[str, int], bytes] = {}  # compressed once per file and build
GZ_TYPES = {".js", ".css", ".svg", ".json", ".map", ".txt", ".html"}
IMMUTABLE = {"Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff"}


def _asset(file: Path, gzip_ok: bool):
    import gzip
    import mimetypes

    from fastapi.responses import Response

    if not gzip_ok or file.suffix.lower() not in GZ_TYPES:
        return FileResponse(file, headers=IMMUTABLE)
    key = (str(file), file.stat().st_mtime_ns)
    body = ASSETS_GZ.get(key)
    if body is None:
        if len(ASSETS_GZ) > 400:
            ASSETS_GZ.clear()
        body = ASSETS_GZ[key] = gzip.compress(file.read_bytes(), compresslevel=6)
    kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
    if file.suffix.lower() == ".js":
        kind = "text/javascript"
    return Response(body, media_type=kind, headers={**IMMUTABLE, "Content-Encoding": "gzip", "Vary": "Accept-Encoding"})


@app.get("/health")
def health():
    from walaa.core import i18n, settings

    p = settings.provider()
    return {
        "ok": True,
        "name": "walaa",
        "aiReady": settings.ai_ready(p),
        "canSearch": settings.can_search(p),
        "provider": p,
        "providerLabel": settings.PROVIDERS[p]["label"],
        "language": i18n.language(),
        "country": settings.load()["ui"].get("country") or "",
    }


class CountryIn(BaseModel):
    country: str = Field("", pattern="^([a-zA-Z]{2})?$")


@app.put("/settings/country")
def set_country(body: CountryIn):
    """Your country, for searches that take one when you give none (Maps); "" = worldwide."""
    from walaa.core import settings

    settings.update("ui", country=body.country.lower())
    return {"country": body.country.lower()}


class LanguageIn(BaseModel):
    language: str = Field(..., pattern="^(en|ar)$")


@app.put("/settings/language")
def set_language(body: LanguageIn):
    """The language of the app, the server's messages and Telegram (owner only, like every setting)."""
    from walaa.channels import telegram
    from walaa.core import i18n, settings

    settings.update("ui", language=body.language)
    threading.Thread(target=telegram.set_commands, daemon=True).start()  # the bot's menu in the new language
    return {"language": i18n.language()}


@app.get("/search/web")
def search_web(q: str = "", kind: str = "web", tab: str = "", page: int = 1, time: str = "", lang: str = ""):
    """Walaa search on your search engine (Settings → AI: SearXNG, Brave…), for the app's Search page
    and the extension's new tab. tab: all, images, news or videos (kind web|images still works);
    page 1-10; time day|week|month|year; lang like en, ar or fr. Only http(s) links come back."""
    from walaa.find import searchengine
    from walaa.tools.registry import ToolError

    tab = tab or ("images" if kind == "images" else "all")
    try:
        got = searchengine.search(q, tab, page, time, lang)
    except ToolError as e:
        msg = str(e)
        raise HTTPException(400 if msg.startswith(("type ", "the ")) else 503, msg) from None
    return {**got, "kind": "images" if got["tab"] == "images" else "web"}


@app.get("/search/suggest")
def search_suggest(q: str = ""):
    """Suggestions while you type (none when the engine gives none)."""
    from walaa.find import searchengine

    return searchengine.suggest(q)


@app.get("/search/tools")
def search_tools(q: str = Query("", max_length=300)):
    """Cards from your tools for this search ("weather Rabat"), and which tools can answer one."""
    from walaa.find import toolanswers

    return toolanswers.answers(q)


class SearchAnswerIn(BaseModel):
    q: str = Field(..., max_length=300)
    results: list[dict] = Field(default_factory=list, max_length=20)
    read: bool = True  # also open the first pages, in a fresh hidden browser


@app.post("/search/answer")
def search_answer(body: SearchAnswerIn):
    """Asked for: the AI chosen in Settings answers from the results, with numbered sources."""
    from walaa.find import searchengine
    from walaa.tools.registry import ToolError

    try:
        return searchengine.answer(body.q, body.results, body.read)
    except ToolError as e:
        raise HTTPException(400, str(e)) from None


@app.get("/demo")
def demo():
    """A practice page to try Walaa on: http://localhost:4317/demo"""
    return FileResponse(ROOT / "examples" / "demo-form.html", media_type="text/html")


# -------------------------------------------------------------- the Chrome extension (a store item)


def from_extension(request: Request) -> bool:
    return bool(re.fullmatch(r"chrome-extension://[a-p]{32}", request.headers.get("origin", "")))


def extension_refuses(ability: str, hosts: list) -> str | None:
    """Walaa's own check of what the extension sends: the ability is on and the sites allowed."""
    from walaa.core import extension

    return extension.check(ability, hosts)


@app.get("/extension")
def extension_state():
    """The store card: the version here and in Chrome, connected or not, and what it may do."""
    from walaa.core import extension

    return extension.status()


@app.get("/extension/policy")
def extension_policy():
    """What the extension asks before it records or reads: Walaa's yes, and where."""
    from walaa.core import extension

    return extension.policy()


class ExtensionPolicy(BaseModel):
    teach: bool | None = None
    read: bool | None = None
    sites: list[str] | None = Field(None, max_length=200)


@app.put("/extension/policy")
def set_extension_policy(body: ExtensionPolicy):
    from walaa.core import extension

    try:
        extension.set_policy(body.teach, body.read, body.sites)
    except extension.ExtensionError as err:
        raise HTTPException(400, str(err)) from None
    return extension.status()


class ExtensionHello(BaseModel):
    version: str = Field("", max_length=20)
    id: str = Field("", max_length=32)
    granted: list[str] = Field(default_factory=list, max_length=500)


@app.post("/extension/hello")
def extension_hello(body: ExtensionHello, request: Request):
    """The extension says it is there (each time Chrome starts it, and from its popup)."""
    from walaa.core import extension
    from walaa.skills import chrome

    extension.hello(body.version, body.granted, body.id)
    out = {**extension.policy(), "drive": False}
    # Runs in Chrome go to one paired Chrome only: the first extension that says hello (with its
    # own id, from its own origin), until you unpair it. It gets the key it checks in each command.
    if body.id and request.headers.get("origin") == f"chrome-extension://{body.id}":
        pair = chrome.pair(body.id)
        if pair:
            out.update(drive=chrome.waiting(), driveKey=pair["key"])  # drive: a run waits for this Chrome
    return out


@app.get("/chrome/next")
@app.post("/chrome/next")
def chrome_next(request: Request, wait: int = 25000):
    """The extension asks for the next step of a run in your Chrome (it waits up to 25 s). POST:
    Chrome sends the extension's Origin, which says it is the paired one, only with a POST."""
    from walaa.skills import chrome

    if not chrome.is_paired(request.headers.get("origin", "")):
        raise HTTPException(403, "Only the paired Walaa extension does runs in Chrome")
    return {"command": chrome.take(max(0, min(wait, 30000)) / 1000), "key": chrome.paired()["key"]}


@app.post("/chrome/done/{command_id}")
async def chrome_done(command_id: str, request: Request):
    """What the extension did with a step."""
    from walaa.skills import chrome

    if not chrome.is_paired(request.headers.get("origin", "")):
        raise HTTPException(403, "Only the paired Walaa extension does runs in Chrome")
    body = await request.body()
    if len(body) > 300_000:
        raise HTTPException(413, "Too large")
    try:
        result = json.loads(body)
    except json.JSONDecodeError:
        raise HTTPException(400, "Not valid JSON")
    if not isinstance(result, dict) or not chrome.answer(command_id, result):
        raise HTTPException(404, "Nobody is waiting for that")
    return {"ok": True}


@app.post("/extension/unpair")
def extension_unpair():
    """Forget the paired Chrome: the next extension that says hello is paired instead."""
    from walaa.skills import chrome

    return {"unpaired": chrome.unpair()}


@app.get("/extension/download")
def extension_download():
    """The extension as a .zip: unzip it, then Chrome → Extensions → Load unpacked."""
    from fastapi.responses import Response

    from walaa.core import extension

    try:
        name, data = extension.package()
    except extension.ExtensionError as err:
        raise HTTPException(404, str(err)) from None
    return Response(data, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# -------------------------------------------------------------- recordings


@app.post("/recordings")
async def save_recording(request: Request):
    body = await request.body()
    if len(body) > MAX_BODY:
        raise HTTPException(413, "Recording too large")
    try:
        recording = json.loads(body)
    except json.JSONDecodeError:
        raise HTTPException(400, "Not valid JSON")
    if not isinstance(recording, dict) or not isinstance(recording.get("steps"), list):
        raise HTTPException(400, "No steps in recording")
    if from_extension(request):
        hosts = [str(s.get("host") or "") for s in recording["steps"] if isinstance(s, dict)]
        refused = extension_refuses("teach", hosts + [str(h) for h in recording.get("allowedHosts") or []])
        if refused:
            raise HTTPException(403, refused)

    from walaa.skills.build import keep_private

    keep_private(recording["steps"])
    RECORDINGS.mkdir(parents=True, exist_ok=True)
    path = RECORDINGS / f"{safe_id(recording.get('id'))}.json"
    path.write_text(json.dumps(recording, indent=2, ensure_ascii=False), encoding="utf-8")
    rel = f"data/recordings/{path.name}"
    print(f'✓ Saved "{recording.get("task")}" · {len(recording["steps"])} steps → {rel}', flush=True)
    return {"file": rel, "steps": len(recording["steps"])}


@app.get("/recordings")
def list_recordings():
    out = []
    for f in RECORDINGS.glob("*.json"):
        r = read_json(f)
        if not isinstance(r, dict):
            continue
        steps = r.get("steps") or []
        acts = [s.get("action") for s in steps]
        out.append(
            {
                "id": f.stem,
                "task": r.get("task") or "Untitled task",
                "steps": len(steps),
                "typed": acts.count("fill") + acts.count("select"),
                "clicks": acts.count("click") + acts.count("press"),
                "hosts": r.get("allowedHosts", []),
                "recordedAt": iso_ms(r.get("startedAt"))
                or datetime.fromtimestamp(f.stat().st_mtime, UTC).isoformat(timespec="seconds"),
            }
        )
    return sorted(out, key=lambda r: r["recordedAt"], reverse=True)


@app.delete("/recordings/{rec_id}")
def delete_recording(rec_id: str):
    from walaa.core.store import to_trash

    path = RECORDINGS / f"{safe_id(rec_id)}.json"
    if not path.is_file():
        raise HTTPException(404, "No such recording")
    to_trash(path, "recording", rec_id)
    return {"deleted": rec_id}


# ------------------------------------------------------------------ skills


def load_skill(name: str) -> dict:
    from walaa.skills.build import migrate

    skill = read_json(SKILLS / safe_id(name) / "skill.json")
    if not isinstance(skill, dict) and SKILLS.is_dir():
        # its folder may have another name than the one in its file (the list shows the file's)
        skill = next(
            (s for f in SKILLS.glob("*/skill.json") if isinstance(s := read_json(f), dict) and s.get("name") == name), None
        )
    if not isinstance(skill, dict):
        raise HTTPException(404, f'No skill called "{name}"')
    why = skill_damage(skill)
    if why:
        raise HTTPException(422, f'The skill "{name}" is damaged: {why}')
    return migrate(skill)


def skill_damage(skill) -> str:
    """Why a skill.json can't be used ("" when it can): what the app needs to show and run it."""
    if not isinstance(skill, dict):
        return "its skill.json isn't readable JSON"
    if not isinstance(skill.get("name"), str) or not skill["name"]:
        return "it has no name"
    if not isinstance(skill.get("steps"), list):
        return "it has no list of steps"
    if not isinstance(skill.get("variables", {}), dict):
        return "its variables aren't a table of names"
    if any(not isinstance(st, dict) for st in skill["steps"]):
        return "one of its steps isn't readable"
    return ""


def damaged_skills() -> list:
    """Skills whose file is broken: listed with the reason, never shown as if they worked."""
    out = []
    for f in sorted(SKILLS.glob("*/skill.json")) if SKILLS.is_dir() else []:
        why = skill_damage(read_json(f))
        if why:
            out.append({"folder": f.parent.name, "damaged": why})
    return out


@app.get("/skills")
def list_skills():
    from walaa.core.history import stats
    from walaa.skills.build import migrate

    out = []
    for f in SKILLS.glob("*/skill.json"):
        s = read_json(f)
        if skill_damage(s):
            continue  # listed by GET /skills/damaged, with the reason
        s = migrate(s)
        out.append(
            {
                "name": s["name"],
                "task": s.get("task") or s["name"],
                "createdAt": s.get("createdAt"),
                "learnedFrom": s.get("learnedFrom"),
                "hosts": s.get("allowedHosts", []),
                "steps": len(s["steps"]),
                "variables": s["variables"],
                "asks": sum(1 for x in s["steps"] if x.get("needsApproval")),
                "ai": bool(s.get("ai")),
                "warnings": s.get("warnings", []),
                "minutesSaved": s.get("minutesSaved"),
                "engine": engines.engine_of(s),
                "needsAccount": engines.needs_account(s),
                "tested": testrun.passed(s),  # a test passed and you said it was right: it may be scheduled
                "record": stats(RUNS, "skill", s["name"]),  # how its runs went, for the skills list
            }
        )
    return sorted(out, key=lambda s: s.get("createdAt") or "", reverse=True)


@app.get("/skills/damaged")
def list_damaged_skills():
    return damaged_skills()


@app.get("/skills/{name}")
def get_skill(name: str):
    return load_skill(name)


@app.delete("/skills/{name}")
def delete_skill(name: str):
    """Delete a skill (to the trash) and its schedules. Its run history is kept."""
    from walaa.skills import schedules

    skill = load_skill(name)
    removed = []
    for entry in schedules.load():
        if entry["skill"] == skill["name"]:
            schedules.remove(entry["id"])
            removed.append(entry["id"])
    from walaa.core.store import to_trash

    to_trash(SKILLS / safe_id(skill["name"]), "skill", skill.get("task") or skill["name"])  # its schedules are not brought back
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {"deleted": skill["name"], "schedulesRemoved": removed}


class NewSkill(BaseModel):
    recordings: list[str] = Field(min_length=1, max_length=2)
    name: str | None = None
    ai: bool = True
    minutesSaved: float | None = Field(None, gt=0, le=600)


@app.post("/skills")
def create_skill(body: NewSkill):
    from walaa.skills.build import make_skill

    files = []
    for rec_id in body.recordings:
        path = RECORDINGS / f"{safe_id(rec_id)}.json"
        if not path.is_file():
            raise HTTPException(404, f'No recording "{rec_id}"')
        files.append(path)
    try:
        folder = make_skill(files, body.name or None, use_ai=body.ai, minutes_saved=body.minutesSaved)
    except (KeyError, ValueError, TypeError) as err:
        raise HTTPException(400, f"Couldn't make a skill from that: {err}")
    return load_skill(folder.name)


# -------------------------------------------------------------------- runs


RUN_SOURCES = ("dashboard", "telegram", "claude-desktop")


class NewRun(BaseModel):
    skill: str
    values: dict[str, str] = {}
    show: bool = True
    wait_minutes: int = Field(30, ge=1, le=24 * 60)
    source: str = Field("dashboard", pattern="^(dashboard|claude-desktop)$")
    ask_each: bool = False  # ask for your OK before every step
    in_chrome: bool = False  # in your own Chrome, with the extension (chrome.py)


def begin_run(
    name: str,
    values: dict,
    show: bool,
    wait_minutes: int,
    source: str,
    ask_each: bool = False,
    start_at: int = 1,
    start_url: str | None = None,
    teach_after: int | None = None,
    in_chrome: bool = False,
    test: bool = False,
    show_step: int | None = None,
) -> dict:
    """Start a skill in the background. Used by the dashboard, Telegram and Claude Desktop.
    Steps that need your OK wait for you in the dashboard (and Telegram, if connected)."""
    from walaa.skills import schedules

    assert source in RUN_SOURCES
    skill = load_skill(name)
    unknown = [k for k in values if k not in skill["variables"]]
    if unknown:
        raise HTTPException(400, f"Not variables of this skill: {', '.join(unknown)}")
    if schedules.RUN_LOCK.locked():
        raise HTTPException(409, "Walaa is already running a skill. Wait for it to finish.")
    entry = {
        "id": secrets.token_hex(3),
        "skill": skill["name"],
        "values": values,
        "headless": not show,
        "waitMinutes": wait_minutes,
        "source": source,
        "askEach": bool(ask_each),
        "startAt": start_at,
        "startUrl": start_url,
    }
    if teach_after is not None:
        entry["teachAfter"] = teach_after
    if test:
        entry["test"] = True
    if show_step is not None:
        entry["showStep"] = show_step
    if in_chrome:
        entry["inChrome"] = True
    threading.Thread(target=schedules.run_entry, args=(entry, lambda line: print(line, flush=True)), daemon=True).start()
    return {"started": True, "id": entry["id"], "skill": skill["name"], "task": skill.get("task")}


@app.post("/runs")
def start_run(body: NewRun):
    return begin_run(body.skill, body.values, body.show, body.wait_minutes, body.source, body.ask_each, in_chrome=body.in_chrome)


class Resume(BaseModel):
    show: bool = True
    ask_each: bool = False
    source: str = Field("dashboard", pattern="^(dashboard|telegram|claude-desktop)$")


def resume_point(run_id: str) -> dict:
    """Where a run that didn't finish stopped: its skill, values, step and that step's page."""
    from walaa.core import history

    path = history.path_of(RUNS, run_id)
    log = read_json(path) if path else None
    if not isinstance(log, dict) or not log.get("skill"):
        raise HTTPException(404, "No such run")
    if log.get("status") == "done":
        raise HTTPException(400, "That run finished: there is nothing to go on with")
    skill = load_skill(log["skill"])
    steps = [e for e in log.get("steps") or [] if e.get("result") not in ("skipped-slip", "before-resume")]
    if not steps:
        raise HTTPException(400, "That run stopped before its first step: run it again instead")
    n = int(steps[-1]["n"])
    if not 1 <= n <= len(skill["steps"]):
        raise HTTPException(409, "The skill changed since that run: run it again instead")
    url = steps[-1].get("url")
    if not url:  # older logs: the page the skill last opened before that step
        from walaa.skills.runner import fill

        gotos = [x for x in skill["steps"][: n - 1] if x["action"] == "goto"]
        try:
            url = fill(gotos[-1]["url"], log.get("values") or {}) if gotos else None
        except ValueError:
            url = None
    values = {k: str(v) for k, v in (log.get("values") or {}).items() if k in skill["variables"]}
    return {"skill": skill["name"], "values": values, "step": n, "url": url, "description": skill["steps"][n - 1]["description"]}


def resume_run(run_id: str, show: bool = True, ask_each: bool = False, source: str = "dashboard") -> dict:
    point = resume_point(run_id)
    started = begin_run(point["skill"], point["values"], show, 30, source, ask_each, point["step"], point["url"])
    return {**started, "from": point["step"], "description": point["description"]}


@app.post("/runs/{run_id}/resume")
def resume(run_id: str, body: Resume):
    """Go on with a run that stopped or failed, from the step where it stopped."""
    return resume_run(run_id, body.show, body.ask_each, body.source)


class Teach(BaseModel):
    after: int = Field(ge=1, le=500)  # show what comes after this step
    values: dict[str, str] = {}


@app.post("/skills/{name}/teach")
def teach_more(name: str, body: Teach):
    """Run the skill up to a step, then wait for you to show what comes next (showme.py)."""
    from walaa.skills.runner import headless_only

    if headless_only():
        raise HTTPException(400, "Showing me needs a screen: this Walaa runs without one (Docker).")
    skill = load_skill(name)
    if body.after > len(skill["steps"]):
        raise HTTPException(400, "That step isn't in this skill")
    return begin_run(skill["name"], body.values, True, 30, "dashboard", teach_after=body.after)


class TestRun(BaseModel):
    values: dict[str, str] = {}
    show_step: int | None = Field(None, ge=1, le=500)  # show this step again, then stop


@app.post("/skills/{name}/test")
def start_test(name: str, body: TestRun):
    """Try the skill on one item: every step, each result checked, and a stop before anything
    that sends, pays, deletes or submits (testrun.py). show_step: show me that step again."""
    from walaa.skills.runner import headless_only

    skill = load_skill(name)
    if body.show_step is not None:
        if body.show_step > len(skill["steps"]):
            raise HTTPException(400, "That step isn't in this skill")
        if headless_only() and engines.engine_of(skill) == "background":
            raise HTTPException(400, "Showing me needs a screen: this Walaa runs without one (Docker).")
    wait = 30 if body.show_step else 1
    return begin_run(skill["name"], body.values, True, wait, "dashboard", test=True, show_step=body.show_step)


def test_view(skill: dict, log: dict | None) -> dict | None:
    """What the Try page shows of a test run: each step's state in plain words."""
    if not log:
        return None
    keep = ("n", "description", "result", "why", "screenshot", "read", "lesson")
    return {
        "id": log["id"],
        "status": log.get("status"),
        "startedAt": log.get("startedAt"),
        "inChrome": bool(log.get("inChrome")),
        "values": log.get("values") or {},
        "steps": [{k: e[k] for k in keep if k in e} for e in log.get("steps") or []],
        "test": log["test"],
        "current": log["test"].get("fingerprint") == testrun.fingerprint(skill),
        "page": log.get("page"),
        "endShot": log.get("endShot"),
        "blockedSends": log.get("blockedSends", 0),
        "error": log.get("error"),
    }


@app.get("/skills/{name}/test")
def get_test(name: str):
    """The skill's steps as the Try page shows them, its newest test run and whether it passed."""
    from walaa.skills import schedules

    skill = load_skill(name)
    active = schedules.ACTIVE.get("run") or {}
    return {
        "skill": skill["name"],
        "task": skill.get("task") or skill["name"],
        "variables": skill["variables"],
        "engine": engines.engine_of(skill),
        "needsAccount": engines.needs_account(skill),
        "hosts": skill.get("allowedHosts", []),
        "steps": [
            {
                "n": i,
                "description": s["description"],
                "action": s["action"],
                "label": s.get("label") or "",
                "asksFirst": testrun.stops_before(s),
                "skip": bool(s.get("skip")),
            }
            for i, s in enumerate(skill["steps"], 1)
        ],
        "running": active.get("skill") == skill["name"],
        "lines": (active.get("lines") or [])[-6:] if active.get("skill") == skill["name"] else [],
        "latest": test_view(skill, testrun.latest(skill["name"])),
        "passed": testrun.passed(skill),
    }


class TestOk(BaseModel):
    log: str = Field(min_length=3, max_length=120)


@app.post("/skills/{name}/test/ok")
def test_ok(name: str, body: TestOk):
    """You saw the test's result and said "Yes, this is right": it may now be scheduled."""
    skill = load_skill(name)
    try:
        return testrun.confirm(skill, body.log)
    except ValueError as err:
        raise HTTPException(409, str(err))


@app.get("/skills/{name}/lessons")
def lessons(name: str):
    """What you showed while it ran, waiting for you to keep it or throw it away."""
    from walaa.skills import showme

    load_skill(name)
    return {"lessons": showme.list_lessons(name)}


class LessonChoice(BaseModel):
    keep: bool


@app.post("/skills/{name}/lessons/{lesson_id}")
def lesson_choice(name: str, lesson_id: str, body: LessonChoice):
    """Keep a lesson in the skill, or throw it away."""
    from walaa.skills import schedules, showme

    load_skill(name)
    try:
        if not body.keep:
            showme.discard(name, lesson_id)
            return {"kept": False}
        if schedules.RUN_LOCK.locked() and (schedules.ACTIVE.get("run") or {}).get("skill") == name:
            raise HTTPException(409, "This skill is running: keep it when the run has ended.")
        return {"kept": True, "skill": showme.keep(name, lesson_id)}
    except KeyError:
        raise HTTPException(404, "No such lesson")
    except (showme.Outdated, ValueError) as err:
        raise HTTPException(409, str(err))


class BatchTable(BaseModel):
    source: str = Field(pattern="^(file|sheet|google)$")
    name: str = Field("", max_length=200)  # the file's name, or Walaa's sheet
    content: str = Field("", max_length=7_000_000)  # the file, base64
    link: str = Field("", max_length=500)  # a Google Sheet


@app.post("/skills/{name}/batch/table")
def batch_table(name: str, body: BatchTable):
    """Read a table for "Repeat for each row": its columns, rows, and which column fills which value."""
    from walaa.skills import batch

    skill = load_skill(name)
    try:
        if body.source == "file":
            table = batch.table_from_file(body.name, body.content)
        elif body.source == "sheet":
            table = batch.table_from_sheet(body.name)
        else:
            table = batch.table_from_google(body.link)
    except batch.BatchError as err:
        raise HTTPException(400, str(err))
    except Exception as err:  # a Google Sheet that can't be read
        raise HTTPException(400, f"I couldn't read that table: {str(err)[:200]}")
    return {**table, "mapping": batch.suggest(skill, table["columns"])}


class NewBatch(BaseModel):
    rows: list[dict[str, str]] = Field(min_length=1, max_length=500)
    mapping: dict[str, str | None]
    columns: list[str] = Field([], max_length=200)
    in_chrome: bool = False
    show: bool = True
    wait_minutes: int = Field(30, ge=1, le=24 * 60)


BATCH_NOW = {"id": None}  # the batch running now (one at a time)


def start_batch(batch_id: str):
    from walaa.skills import batch

    def go():
        BATCH_NOW["id"] = batch_id
        try:
            batch.run(batch_id, log=lambda line: print(line, flush=True))
        finally:
            BATCH_NOW["id"] = None

    threading.Thread(target=go, daemon=True).start()


def batch_view(b: dict) -> dict:
    if b["status"] == "running" and BATCH_NOW["id"] != b["id"]:
        b = {**b, "status": "stopped"}  # Walaa restarted while it ran
    return b


@app.post("/skills/{name}/batches")
def new_batch(name: str, body: NewBatch):
    """Repeat the skill for each row: one run per row, one after another."""
    from walaa.skills import batch
    from walaa.skills.runner import headless_only

    skill = load_skill(name)
    if BATCH_NOW["id"]:
        raise HTTPException(409, "Walaa is already going through a table. Wait for it, or stop it.")
    try:
        b = batch.create(
            skill, body.rows, body.mapping, body.in_chrome, body.show and not headless_only(), body.wait_minutes, body.columns
        )
    except batch.BatchError as err:
        raise HTTPException(400, str(err))
    start_batch(b["id"])
    return batch.summary(b)


@app.get("/skills/{name}/batches")
def skill_batches(name: str):
    from walaa.skills import batch

    load_skill(name)
    return {"batches": [batch_view(b) for b in batch.list_for(name)]}


def get_batch(batch_id: str) -> dict:
    from walaa.skills import batch

    try:
        return batch.get(batch_id)
    except KeyError:
        raise HTTPException(404, "No such batch")


@app.get("/batches/{batch_id}")
def one_batch(batch_id: str):
    return batch_view(get_batch(batch_id))


@app.post("/batches/{batch_id}/stop")
def stop_batch(batch_id: str):
    """Stop going through the table: the row running now stops too."""
    from walaa.skills import batch, schedules

    b = get_batch(batch_id)
    batch.stop(batch_id)
    if BATCH_NOW["id"] == batch_id and (schedules.ACTIVE.get("run") or {}).get("skill") == b["skill"]:
        schedules.stop_current()
    return {"stopping": True}


@app.post("/batches/{batch_id}/again")
def batch_again(batch_id: str):
    """Run again only the rows that didn't finish."""
    from walaa.skills import batch

    get_batch(batch_id)
    if BATCH_NOW["id"]:
        raise HTTPException(409, "Walaa is already going through a table. Wait for it, or stop it.")
    try:
        b = batch.again(batch_id)
    except batch.BatchError as err:
        raise HTTPException(400, str(err))
    start_batch(b["id"])
    return batch.summary(b)


@app.get("/batches/{batch_id}/report.csv")
def batch_report(batch_id: str):
    from fastapi.responses import Response

    from walaa.skills import batch

    b = get_batch(batch_id)
    return Response(
        batch.report_csv(batch_id),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{b["skill"]}-{batch_id}.csv"'},
    )


class SignIn(BaseModel):
    url: str = Field(min_length=8, max_length=500, pattern=r"^https?://")


@app.post("/signin")
def sign_in(body: SignIn):
    """Open Walaa's browser on a site so you sign in yourself, once (Walaa never sees the password)."""
    from walaa.skills import schedules
    from walaa.skills.runner import headless_only

    if headless_only():
        raise HTTPException(400, "This Walaa runs without a screen (Docker): sign in with the Windows install.")
    if not schedules.RUN_LOCK.acquire(blocking=False):
        raise HTTPException(409, "Walaa is running a skill. Sign in when it has finished.")

    def run():
        try:
            subprocess.run(
                [sys.executable, "-m", "walaa", "signin", body.url],
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            )
        finally:
            schedules.RUN_LOCK.release()

    threading.Thread(target=run, daemon=True).start()
    return {"opened": body.url}


class ShowTask(BaseModel):
    url: str = Field(min_length=8, max_length=500, pattern=r"^https?://")
    task: str = Field("", max_length=200)
    sites: list[str] = Field([], max_length=6)


class TryTask(ShowTask):
    description: str = Field(min_length=3, max_length=2000)
    look: bool = True  # show the AI a picture of the page, when a local model can see
    in_chrome: bool = False  # in your own Chrome, through the extension


SHOWING = {"on": False, "last": None, "task": "", "mode": "show", "lines": [], "proc": None}


def browser_job(mode: str, body: ShowTask, extra: list) -> dict:
    """Run `walaa show` / `walaa try` in the background with Walaa's browser, one at a time.
    What it says goes to the server log and, for the app, to SHOWING["lines"]."""
    from walaa.skills import schedules, showme
    from walaa.skills.runner import headless_only

    if headless_only() and "--in-chrome" not in extra:
        raise HTTPException(400, "Showing me needs a screen: this Walaa runs without one (Docker). Use the Chrome extension.")
    sites = [s.strip().lower() for s in body.sites if re.fullmatch(r"[a-z0-9.-]+(:\d+)?", s.strip().lower())]
    from urllib.parse import urlparse

    from walaa.skills.runner import NEVER_HERE, never_here

    if never_here(urlparse(body.url).netloc):
        raise HTTPException(400, NEVER_HERE)
    sites = [s for s in sites if not never_here(s)]
    if not schedules.RUN_LOCK.acquire(blocking=False):
        raise HTTPException(409, "Walaa's browser is busy with a skill. Show me when it has finished.")
    showme.SHOW_DONE.unlink(missing_ok=True)
    SHOWING.update(on=True, last=None, task=body.task, mode=mode, lines=[])
    cmd = [sys.executable, "-m", "walaa", mode, body.url, "--task", body.task, *extra]
    for s in sites:
        cmd += ["--host", s]

    def run():
        try:
            proc = SHOWING["proc"] = subprocess.Popen(
                cmd,
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            )
            for line in proc.stdout:
                line = line.rstrip()
                print(line, flush=True)
                if line.startswith("RECORDING "):
                    SHOWING["last"] = line.split()[1]
                elif line.startswith("• "):
                    SHOWING["lines"] = [*SHOWING["lines"], line[2:]][-8:]
            proc.wait()
        finally:
            SHOWING.update(on=False, proc=None)
            schedules.RUN_LOCK.release()

    threading.Thread(target=run, daemon=True).start()
    return {"opened": body.url}


@app.post("/teach/show")
def show_task(body: ShowTask):
    """Teach without the extension: open Walaa's browser where the task starts and watch you
    do it there (only on these sites). It becomes a recording, like the extension's."""
    return browser_job("show", body, [])


@app.post("/teach/try")
def try_task(body: TryTask):
    """Let Walaa try the task itself from what you said (attempt.py). It asks you before
    anything risky and when it's stuck; what happened becomes a recording."""
    from walaa.core import settings

    if not settings.ai_ready():
        raise HTTPException(400, "Trying a task needs an AI: connect one in Settings, or show me the task instead.")
    extra = ["--describe", body.description, *([] if body.look else ["--no-look"])]
    return browser_job("try", body, [*extra, "--in-chrome"] if body.in_chrome else extra)


@app.get("/teach/look")
def try_can_look():
    """Can Walaa show the AI a picture of the page while it tries? (a local model that sees)"""
    from walaa.core.i18n import translate
    from walaa.skills.attempt import can_look

    ok, why = can_look()
    return {"can": ok, "why": translate(why)}


@app.get("/teach/show")
def showing_now():
    return {
        "showing": SHOWING["on"],
        "last": SHOWING["last"],
        "task": SHOWING["task"],
        "mode": SHOWING["mode"],
        "lines": SHOWING["lines"],
    }


@app.post("/teach/show/done")
def show_done():
    """The "Done, I finished" button: Walaa saves what you showed and closes its window."""
    from walaa.skills import showme

    if SHOWING["on"]:
        showme.SHOW_DONE.parent.mkdir(parents=True, exist_ok=True)
        showme.SHOW_DONE.write_text("done", encoding="utf-8")
        proc = SHOWING.get("proc")
        if proc is not None:
            threading.Thread(target=end_if_stuck, args=(proc,), daemon=True).start()
    return {"showing": SHOWING["on"]}


def end_if_stuck(proc, grace_s: float = 15):
    """Stop asks Walaa's browser to save and close. If it is still busy (an AI answer that
    takes long) after a grace time, end that process: Walaa started it."""
    try:
        proc.wait(timeout=grace_s)
    except subprocess.TimeoutExpired:
        proc.terminate()
        SHOWING["lines"] = [*SHOWING["lines"], "⏹ Stopped."][-8:]


@app.get("/tools")
def tools_list():
    from walaa.tools import registry as toolkit

    return {"tools": toolkit.describe()}


class ToolKey(BaseModel):
    value: str = Field(min_length=8, max_length=2000)


@app.put("/tools/{tool}/key")
def set_tool_key(tool: str, body: ToolKey):
    """Keep a tool's key (like TMDB's) in the vault. It is never shown again, only its last 4 characters."""
    from walaa.core import vault
    from walaa.tools import registry as toolkit

    try:
        key = toolkit.key_of(tool)
    except toolkit.ToolError as err:
        raise HTTPException(404, str(err)) from None
    vault.put(key["name"], body.value.strip())
    return {"key": toolkit.key_status(key)}


@app.delete("/tools/{tool}/key")
def delete_tool_key(tool: str):
    from walaa.core import vault
    from walaa.tools import registry as toolkit

    try:
        key = toolkit.key_of(tool)
    except toolkit.ToolError as err:
        raise HTTPException(404, str(err)) from None
    vault.delete(key["name"])
    return {"key": toolkit.key_status(key)}


# ------------------------------------------------------------------- connectors (your own tools)


def connector_error(err):
    return HTTPException(400, str(err))


@app.get("/connectors")
def list_connectors():
    from walaa.tools import connectors

    return connectors.load_all()


@app.get("/connectors/gallery")
def connector_gallery():
    from walaa.tools import connectors

    return connectors.gallery()


@app.post("/connectors/gallery/{name}")
def install_connector(name: str):
    """Install a ready connector. Nothing is called until a bloc, an agent or Test uses it."""
    from walaa.tools import connectors

    try:
        return connectors.install(name)
    except connectors.ConnectorError as err:
        raise connector_error(err) from None


class OpenAPIBody(BaseModel):
    text: str = ""
    url: str = ""


@app.post("/connectors/openapi")
def connector_from_openapi(body: OpenAPIBody):
    """A draft connector from an OpenAPI/Swagger file (pasted, or its address). Nothing is saved or called."""
    from walaa.tools import connectors

    try:
        url = body.url.strip()
        text = body.text if body.text.strip() else connectors.fetch_document(url) if url else ""
        if not text.strip():
            raise connectors.ConnectorError("Paste the OpenAPI file, or its address")
        return connectors.from_openapi(connectors.parse_document(text), source=url)
    except connectors.ConnectorError as err:
        raise HTTPException(400, str(err)) from None


class ConnectorBody(BaseModel):
    spec: dict


@app.post("/connectors/check")
def check_connector(body: ConnectorBody):
    """Is this connector right? (Nothing is saved.)"""
    from walaa.tools import connectors

    try:
        return {"ok": True, "spec": connectors.check(body.spec)}
    except connectors.ConnectorError as err:
        return {"ok": False, "error": str(err)}


@app.put("/connectors/{name}")
def save_connector(name: str, body: ConnectorBody):
    from walaa.tools import connectors

    if body.spec.get("name") != name:
        raise HTTPException(400, "The name in the address and in the connector differ")
    try:
        return connectors.save(body.spec)
    except connectors.ConnectorError as err:
        raise connector_error(err) from None


class ConnectorOn(BaseModel):
    on: bool


@app.patch("/connectors/{name}")
def turn_connector(name: str, body: ConnectorOn):
    from walaa.tools import connectors

    try:
        return connectors.set_on(name, body.on)
    except connectors.ConnectorError as err:
        raise HTTPException(404, str(err)) from None


@app.delete("/connectors/{name}")
def delete_connector(name: str):
    from walaa.tools import connectors

    try:
        if not connectors.delete(name):
            raise HTTPException(404, "No such connector")
    except connectors.ConnectorError as err:
        raise HTTPException(404, str(err)) from None
    return {"deleted": name}


class UseTool(BaseModel):
    values: dict = {}
    raw: bool = True  # False (Claude): only the useful fields, when the action says which


class AddressBody(BaseModel):
    url: str


@app.get("/addresses")
def list_addresses():
    """Every web address and model file the built-in tools use, and which ones you changed."""
    from walaa.core import addresses

    return addresses.listing()


@app.put("/addresses/{name}")
def change_address(name: str, body: AddressBody):
    from walaa.core import addresses

    try:
        return addresses.set_url(name, body.url)
    except addresses.AddressError as err:
        raise HTTPException(400, str(err)) from None


@app.delete("/addresses/{name}")
def reset_address(name: str):
    """Back to the default of walaa/addresses.json."""
    from walaa.core import addresses

    return addresses.reset(name)


class ActionOn(BaseModel):
    on: bool


@app.put("/tools/{tool}/{action}/on")
def switch_action(tool: str, action: str, body: ActionOn):
    """Switch one action of a tool on or off: off, nothing (bloc, agent, Telegram, Claude Desktop) can use it."""
    from walaa.tools import registry as toolkit

    try:
        return toolkit.set_on(tool, action, body.on)
    except toolkit.ToolError as err:
        raise HTTPException(404, str(err)) from None


class ChoicesBody(BaseModel):
    param: str
    values: dict = {}


@app.post("/tools/{tool}/{action}/choices")
def tool_choices(tool: str, action: str, body: ChoicesBody):
    """What a value may be, to pick from a list in the editor (only looks: never runs the action)."""
    from walaa.tools import registry as toolkit

    try:
        return toolkit.choices(tool, action, body.param, body.values)
    except toolkit.ToolError as err:
        raise HTTPException(404, str(err)) from None


class InputChoicesBody(BaseModel):
    text: str = Field(max_length=200_000)
    input: str = Field(max_length=60)
    values: dict = {}


@app.post("/blocs/input-choices")
def bloc_input_choices(body: InputChoicesBody):
    """The ▾ list of a bloc's input: its "one of" words, or what the tools it's given to list (only looks)."""
    from walaa.blocs import lang as bloc

    try:
        program = bloc.parse(body.text)
    except bloc.BlocError:
        return {"choices": []}
    return bloc.input_choices(program, body.input, {str(k): v for k, v in (body.values or {}).items()})


@app.post("/tools/{tool}/{action}/preview")
def preview_tool(tool: str, action: str, body: UseTool):
    """What an action would do with these values (the address it would use), without doing it."""
    from walaa.tools import registry as toolkit

    try:
        return toolkit.preview(tool, action, body.values)
    except toolkit.ToolError as err:
        raise HTTPException(404, str(err)) from None


@app.post("/tools/{tool}/{action}")
def use_tool(tool: str, action: str, body: UseTool):
    """Use one tool action (Claude Desktop, the dashboard). Risky actions can't be used this way:
    they need your yes, which only a bloc's “ask me” can ask for."""
    from walaa.tools import registry as toolkit

    try:
        result = toolkit.call(tool, action, body.values)
        a = toolkit.get(tool, action)
        if not body.raw and a.short:
            return {"result": a.short(result), "short": True}  # raw = true gives the whole answer
        return {"result": result}
    except toolkit.ToolError as err:
        raise HTTPException(400, str(err), headers={"X-Walaa-Error": toolkit.error_code(err)}) from None
    except Exception as err:  # noqa: BLE001 - a crash: the reason stays here, without secrets
        code = toolkit.error_code(err)
        log_crash(f"{tool}.{action}", err)
        if code == "internal":
            message = f"{tool}.{action} broke inside Walaa ({type(err).__name__}): the details are in the server log"
        else:
            message = f"{tool}.{action}: the service didn't answer ({type(err).__name__})"
        raise HTTPException(
            504 if code == "timeout" else 502 if code != "internal" else 500, message, headers={"X-Walaa-Error": code}
        ) from None


def log_crash(where: str, err: Exception):
    """The full trace of a crash, in the server's own log, with every saved key taken out."""
    import traceback

    from walaa.core import vault

    trace = "".join(traceback.format_exception(type(err), err, err.__traceback__))
    print(f"[crash] {where}\n{vault.scrub(trace)}", flush=True)


@app.get("/runs/active")
def active_run():
    from walaa.skills import schedules

    return schedules.ACTIVE["run"]


@app.post("/runs/active/stop")
def stop_active_run():
    """The Stop button of "Running now": the skill that runs stops (its question too)."""
    from walaa.skills import schedules

    skill = schedules.stop_current()
    if not skill:
        raise HTTPException(409, "Nothing is running now.")
    return {"stopping": skill}


@app.get("/runs")
def list_runs(limit: int = 30, skill: str | None = None):
    return runs_summary(max(1, min(limit, 200)), skill)


class ClearRuns(BaseModel):
    skill: str | None = Field(None, max_length=80)
    status: str | None = Field(None, pattern="^(done|failed|stopped|waiting)$")
    olderThanDays: int | None = Field(None, ge=1, le=3650)


@app.get("/runs/{run_id}")
def get_run(run_id: str):
    """One skill run: how it went, each step, where it stopped, and the question it waits on."""
    from walaa.core import approvals

    found = next((r for r in runs_summary() if r["id"] == run_id), None)
    if found is None:
        raise HTTPException(404, f'No run called "{run_id}"')
    raw = read_json(RUNS / f"{run_id}.json") or {}
    steps = [
        {"n": st.get("n"), "description": st.get("description"), "result": st.get("result"), "error": st.get("error")}
        for st in raw.get("steps", [])
        if isinstance(st, dict)
    ]
    waiting = None
    if found["status"] in ("running", "waiting"):
        ask = next((a for a in approvals.list_all("pending") if a.get("skill") == found["skill"]), None)
        waiting = ask and {"question": ask["description"], "step": ask["step"]}
    return {**found, "steps": steps, "waiting": waiting}


@app.post("/runs/clear")
def clear_runs(body: ClearRuns):
    """Delete run logs (all, one skill's, failed ones, or older ones). Skills and schedules stay."""
    from walaa.core import history

    return {"removed": history.clear(RUNS, "skill", body.skill, body.status, body.olderThanDays)}


@app.delete("/runs/{run_id}")
def delete_run(run_id: str):
    from walaa.core import history

    if not history.delete_run(RUNS, run_id):
        raise HTTPException(404, "No such run")
    return {"deleted": run_id}


@app.get("/skills/{name}/stats")
def skill_stats(name: str):
    from walaa.core import history

    return history.stats(RUNS, "skill", name)


def runs_summary(limit: int = 500, skill: str | None = None) -> list:
    from walaa.core.history import OWNER_RE

    if skill and not OWNER_RE.match(skill):
        return []
    files = sorted(RUNS.glob(f"{skill}-*.json" if skill else "*.json"), key=lambda f: f.stat().st_mtime, reverse=True)
    out = []
    for f in files:
        if len(out) >= limit:
            break
        r = read_json(f)
        if not isinstance(r, dict) or (skill and r.get("skill") != skill):
            continue
        steps = r.get("steps", [])
        last = steps[-1] if steps else {}
        out.append(
            {
                "id": f.stem,
                "skill": r.get("skill"),
                "source": r.get("source", "cli"),
                "status": r.get("status"),
                "startedAt": r.get("startedAt"),
                "endedAt": r.get("endedAt"),
                "stepsDone": sum(1 for s in steps if s.get("result") in ("done", "done-by-you", "skipped")),
                "stoppedAt": None
                if r.get("status") == "done"
                else {
                    "n": last.get("n"),
                    "description": last.get("description"),
                    "result": last.get("result"),
                    "screenshot": last.get("screenshot"),
                },
                "score": r.get("score"),
                "error": r.get("error"),
                "read": r.get("read") or {},
                "page": r.get("page"),
                "endShot": r.get("endShot"),
                "foundByAi": [
                    {"n": s.get("n"), "description": s.get("description"), "how": s.get("foundBy")}
                    for s in steps
                    if s.get("foundBy")
                ],
                "heals": [x for x in r.get("heals") or [] if isinstance(x, str)],  # lessons: steps found in a new place
            }
        )
    return out


# --------------------------------------------------------------- approvals


@app.get("/approvals")
def list_approvals(status: str | None = "pending"):
    from walaa.core import approvals

    return [approvals.public(a) for a in approvals.list_all(None if status == "all" else status)]


class Decision(BaseModel):
    decision: str
    edited: Any = None  # for a review: what you left (rows, items, values or text)
    password: str | None = None  # approving a command on a server: the owner's password again
    username: str | None = None  # whose, when this computer came in without signing in


class ShownInChrome(BaseModel):
    steps: list[dict] = Field(max_length=500)
    elsewhere: int = Field(0, ge=0, le=10000)


@app.post("/approvals/{approval_id}/shown")
def shown_in_chrome(approval_id: str, body: ShownInChrome, request: Request):
    """The extension's answer to a "show me" question you did in your Chrome: the steps it
    recorded there. Only the skill's sites are kept, and never what a secret field held."""
    from walaa.core import approvals
    from walaa.skills.runner import host_allowed

    asked = approvals.get(approval_id) if re.fullmatch(r"[0-9a-f]{8}", approval_id) else None
    if not asked or not asked.get("showMe"):
        raise HTTPException(404, "No such question")
    hosts = (asked["showMe"].get("hosts") or []) if isinstance(asked["showMe"], dict) else []
    sent = [s for s in body.steps if isinstance(s, dict)]
    if from_extension(request):
        refused = extension_refuses("teach", [str(s.get("host") or "") for s in sent])
        if refused:
            raise HTTPException(403, refused)
    kept, elsewhere = [], body.elsewhere
    for s in sent:
        if s.get("action") not in ("click", "fill", "select", "press", "read", "navigated"):
            continue
        if not hosts or not host_allowed(hosts, str(s.get("host") or "")):
            elsewhere += 1
            continue
        kept.append(dict(s))
    from walaa.skills.build import keep_private

    keep_private(kept)  # never what a secret field or a card number held: you type it yourself each time
    try:
        return approvals.public(approvals.shown_in_chrome(approval_id, kept, elsewhere))
    except approvals.NotPending as err:
        raise HTTPException(409, f"Too late: {err}")
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.post("/approvals/{approval_id}")
def decide_approval(approval_id: str, body: Decision, request: Request):
    from walaa.core import approvals

    asked = approvals.get(approval_id) if re.fullmatch(r"[0-9a-f]{8}", approval_id) else None
    user = getattr(request.state, "user", None)
    if asked and asked.get("ownerOnly") and user is not None and user.get("role") != "owner":
        raise HTTPException(403, "Only an owner can answer this one (a command on a server)")
    checked, by = False, who_did(request)
    if asked and asked.get("stepUp") and body.decision == "approve":
        from walaa.core import accounts

        if not body.password:
            raise HTTPException(400, "Type your password to approve a command on a server")
        name = body.username if user is None or user.get("id") == "local" else user["username"]
        confirmed = auth_call(accounts.confirm_password, name or "", body.password, address_of(request))
        if confirmed["role"] != "owner":
            raise HTTPException(403, "Only an owner can answer this one (a command on a server)")
        checked, by = True, confirmed["username"]  # who typed the password
    try:
        decided = approvals.decide(approval_id, body.decision, by=by, edited=body.edited, password_checked=checked)
        return approvals.public(decided)
    except KeyError:
        raise HTTPException(404, "No such approval")
    except approvals.NotPending as err:
        raise HTTPException(409, f"Too late: {err}")
    except approvals.PasswordNeeded as err:
        raise HTTPException(400, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))


# --------------------------------------------------------------- schedules


@app.get("/schedules")
def list_schedules():
    from walaa.skills import schedules

    out = []
    for s in schedules.load():
        try:
            nxt = schedules.next_run(s["cron"]).isoformat()
        except schedules.ScheduleError:
            nxt = None
        out.append({**s, "nextRun": nxt if s.get("enabled", True) else None})
    return {"running": STATE["scheduler"] is not None, "schedules": out}


class NewSchedule(BaseModel):
    skill: str
    cron: str
    values: dict[str, str] = {}
    show: bool = False
    wait_minutes: int = Field(60, ge=1, le=24 * 60)
    in_chrome: bool = False  # in your own Chrome, with the extension
    if_missed: Literal["run", "tell", "skip"] | None = None  # the computer was off when it was due
    ask_in: Literal["telegram", "walaa"] | None = None  # where a run asks for your yes


@app.post("/schedules")
def create_schedule(body: NewSchedule):
    from walaa.skills import schedules

    try:
        entry = schedules.add(
            safe_id(body.skill),
            body.cron,
            body.values,
            not body.show,
            body.wait_minutes,
            body.in_chrome,
            if_missed=body.if_missed,
            ask_in=body.ask_in,
        )
    except schedules.ScheduleError as err:
        raise HTTPException(400, str(err))
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {**entry, "nextRun": schedules.next_run(entry["cron"]).isoformat()}


@app.delete("/schedules/{schedule_id}")
def delete_schedule(schedule_id: str):
    from walaa.skills import schedules

    try:
        entry = schedules.remove(schedule_id)
    except schedules.ScheduleError as err:
        raise HTTPException(404, str(err))
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return entry


# ------------------------------------------------------------- skill edits


class SkillChange(BaseModel):
    minutesSaved: float | None = Field(None, ge=0, le=600)
    engine: Literal["auto", "chrome", "background"] | None = None  # where it runs (engines.py)
    needsAccount: bool | None = None  # it uses your account on its site: never moved off your Chrome
    approvals: dict[int, bool] = {}
    skips: dict[int, bool] = {}  # step number -> skip it (true) or bring it back (false)


SHOT_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}-\d{10,16}-(step\d{1,3}|end)\.png$")


@app.get("/runs/shots/{file}")
def run_screenshot(file: str):
    """The picture of the page taken when a step failed, or where the run ended."""
    from fastapi.responses import FileResponse

    path = RUNS / file
    if not SHOT_RE.match(file) or not path.is_file():
        raise HTTPException(404, "No such picture")
    return FileResponse(path, media_type="image/png")


@app.patch("/skills/{name}")
def change_skill(name: str, body: SkillChange):
    from walaa.skills.build import LockedStep, save_skill, set_approvals, set_skips

    skill = load_skill(name)
    if "minutesSaved" in body.model_fields_set:
        skill["minutesSaved"] = body.minutesSaved or None
    if body.engine:
        skill["engine"] = body.engine
    if "needsAccount" in body.model_fields_set:
        if body.needsAccount is None:
            skill.pop("needsAccount", None)  # Walaa decides again (a step only you type)
        else:
            skill["needsAccount"] = body.needsAccount
    try:
        set_approvals(skill, body.approvals)
        set_skips(skill, body.skips)
    except LockedStep as err:
        raise HTTPException(409, str(err))
    except ValueError as err:
        raise HTTPException(400, str(err))
    save_skill(skill)
    return skill


class InWords(BaseModel):
    instruction: str = Field(min_length=1, max_length=1000)


@app.post("/skills/{name}/edit")
def edit_skill(name: str, body: InWords):
    from walaa.ai.core import AIUnavailable, edit_in_words
    from walaa.skills.build import save_skill

    skill = load_skill(name)
    try:
        edited = edit_in_words(skill, body.instruction)
    except AIUnavailable as err:
        raise HTTPException(503, f"Claude couldn't help: {err}")
    save_skill(edited)
    return edited


# ------------------------------------------------------- home and noticing


def all_skills_full() -> list:
    from walaa.skills.build import migrate

    out = []
    for f in SKILLS.glob("*/skill.json"):
        s = read_json(f)
        if isinstance(s, dict):
            s = migrate(s)
            out.append({**s, "hosts": s.get("allowedHosts", [])})
    return out


@app.get("/overview")
def get_overview():
    from walaa.skills import insights, schedules

    out = insights.overview(all_skills_full(), runs_summary(), schedules.load())
    out["blocs"] = bloc_week()  # the numbers above count skills; blocs are counted here, apart
    return out


def bloc_week(now: float | None = None) -> dict:
    """This week's bloc runs: how many, done, failed (run logs written in the last 7 days)."""
    from walaa.blocs import lang as bloc

    since = (now or time.time()) - 7 * 24 * 3600
    out = {"runsWeek": 0, "doneWeek": 0, "failedWeek": 0}
    for f in bloc.BLOC_RUNS.glob("*.json") if bloc.BLOC_RUNS.is_dir() else []:
        try:
            if f.stat().st_mtime < since:
                continue
        except OSError:
            continue
        r = read_json(f)
        if isinstance(r, dict):
            out["runsWeek"] += 1
            out["doneWeek"] += r.get("status") == "done"
            out["failedWeek"] += r.get("status") == "failed"
    return out


@app.get("/insights")
def get_insights():
    from walaa.skills import insights, schedules

    return insights.insights(all_skills_full(), runs_summary(), list_recordings(), schedules.load())


# ---------------------------------------------------------------- teaching

TEACH_FILE = DATA / "teach.json"  # in the data folder, so WALAA_DATA (and Docker) moves it too


class Describe(BaseModel):
    description: str = Field(min_length=3, max_length=2000)


@app.post("/understand")
def understand(body: Describe):
    from walaa.ai.core import AIUnavailable, understand_task

    try:
        return understand_task(body.description)
    except AIUnavailable as err:
        raise HTTPException(503, f"Claude couldn't help: {err}")


class Tell(BaseModel):
    description: str = Field(min_length=3, max_length=2000)
    answer: str = Field("", max_length=500)  # your answer to the one question it asked


@app.post("/teach/understand")
def tell_understand(body: Tell):
    """Teach → Tell: your words as a plan you can change, checked part by part (walaa/ai/tell.py),
    and the way to do it: with Walaa's tools, or by showing it once. Nothing is saved."""
    from walaa.ai import tell
    from walaa.ai.core import AIUnavailable

    try:
        return tell.understand(body.description, list_skills(), body.answer)
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't help: {err}")


class Wish(BaseModel):
    text: str = Field(min_length=2, max_length=1500)


@app.post("/ask")
def ask_walaa(body: Wish):
    """Understand a free-text wish and propose one action. Nothing runs: the dashboard asks first."""
    from walaa.ai import assistant
    from walaa.ai.core import AIUnavailable
    from walaa.blocs import lang as bloc

    try:
        return assistant.understand(body.text, list_skills(), bloc.list_blocs())
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't help: {err}")


class TeachPlan(BaseModel):
    task: str = Field(min_length=1, max_length=80)
    sites: list[str] = Field(default_factory=list, max_length=8)
    minutes: float | None = Field(None, gt=0, le=600)
    when: str = Field("", max_length=80)
    cron: str | None = Field(None, max_length=60)
    steps: list[str] = Field(default_factory=list, max_length=12)  # what you said it does (Tell)
    asksFirst: list[str] = Field(default_factory=list, max_length=8)


@app.get("/teach")
def get_teach():
    """The task the person is about to show. The extension uses it to fill in its popup."""
    return read_json(TEACH_FILE)


@app.post("/teach")
def set_teach(body: TeachPlan):
    from walaa.ai.core import HOST_RE
    from walaa.core.store import write_json

    sites = []
    for s in body.sites:
        host = s.strip().lower().removeprefix("https://").removeprefix("http://").split("/")[0]
        if not HOST_RE.match(host):
            raise HTTPException(400, f'"{s}" isn\'t a site name like www.youtube.com')
        if host not in sites:
            sites.append(host)
    from walaa.ai.core import valid_cron

    plan = {
        **body.model_dump(),
        "sites": sites,
        "cron": valid_cron(body.cron),
        "steps": [" ".join(x.split())[:200] for x in body.steps if x.strip()],
        "asksFirst": [" ".join(x.split())[:200] for x in body.asksFirst if x.strip()],
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    write_json(TEACH_FILE, plan)
    return plan


@app.delete("/teach")
def clear_teach():
    TEACH_FILE.unlink(missing_ok=True)
    return {"cleared": True}


# --------------------------------------------------------------- watching

WATCH = {"session": None, "at": 0.0}


def describe_live(step: dict) -> dict:
    t = step.get("target") or {}
    what = t.get("label") or step.get("text") or t.get("tag") or ""
    action = step.get("action")
    text = {
        "goto": f"Open {step.get('url', '')}",
        "click": f"Click “{what}”",
        "fill": f"Type into “{what}”",
        "select": f"Choose in “{what}”",
        "press": f"Press {step.get('key')} in “{what}”",
    }.get(action, action)
    value = None if step.get("secret") else step.get("value")
    return {
        "action": action,
        "text": text,
        "value": (str(value)[:80] if value is not None else None),
        "private": bool(step.get("secret")),
        "host": step.get("host"),
    }


@app.post("/watch")
async def update_watch(request: Request):
    """The extension reports what it is recording, so the dashboard can show it live."""
    body = await request.body()
    if len(body) > MAX_BODY:
        raise HTTPException(413, "Too large")
    try:
        data = json.loads(body or b"null")
    except json.JSONDecodeError:
        raise HTTPException(400, "Not valid JSON")
    session = (data or {}).get("session") if isinstance(data, dict) else None
    if not isinstance(session, dict):
        WATCH.update(session=None, at=time.time())
        return {"watching": False}
    steps = [s for s in session.get("steps", []) if isinstance(s, dict) and s.get("action") != "navigated"]
    WATCH.update(
        at=time.time(),
        session={
            "task": session.get("task"),
            "allowedHosts": session.get("allowedHosts", []),
            "startedAt": iso_ms(session.get("startedAt")),
            "steps": [describe_live(s) for s in steps][-60:],
            # a step a run asked you to show: you answer where the run asked (Try, Needs you)
            "lesson": bool(session.get("lessonFor")),
            "paused": bool(session.get("paused")),
        },
    )
    return {"watching": True}


@app.post("/watch/clear")
def clear_watch():
    """Close the "watching" screen when the extension can't be reached to say it stopped."""
    WATCH.update(session=None, at=time.time())
    return {"watching": False}


@app.get("/watch")
def get_watch():
    if WATCH["session"] and time.time() - WATCH["at"] > 3 * 3600:
        WATCH["session"] = None  # the browser went away without saying so
    return WATCH["session"]


# ------------------------------------------------------------ find for me


class FindRequest(BaseModel):
    query: str = Field(min_length=2, max_length=300)
    budget: str = Field("", max_length=80)
    location: str = Field("", max_length=120)
    needs: str = Field("", max_length=500)
    sort: str = Field("best fit", pattern="^(best fit|lowest price|best rated|closest)$")
    page: str | None = Field(None, pattern=r"^[0-9]{13}-[0-9a-f]{6}$")  # pick from a page you gave Walaa


class PageLink(BaseModel):
    text: str = Field("", max_length=1000)
    url: str = Field(max_length=4000)
    image: str = Field("", max_length=4000)


class GivenPage(BaseModel):
    """One page, sent by the extension when you press "Read this page for Walaa"."""

    url: str = Field(max_length=4000)
    title: str = Field("", max_length=1000)
    text: str = Field("", max_length=200_000)
    links: list[PageLink] = Field(default_factory=list, max_length=2000)
    image: str = Field("", max_length=4000)  # the page's own picture (og:image), for a product page


@app.post("/pages")
def give_page(body: GivenPage, request: Request):
    from urllib.parse import urlsplit

    from walaa.find import pages

    if from_extension(request):
        refused = extension_refuses("read", [urlsplit(body.url).netloc])
        if refused:
            raise HTTPException(403, refused)

    try:
        return pages.save(body.model_dump())
    except ValueError as err:
        raise HTTPException(400, str(err))


@app.get("/pages")
def list_pages():
    from walaa.find import pages

    return pages.list_pages()


@app.delete("/pages/{page_id}")
def delete_page(page_id: str):
    from walaa.find import pages

    if not pages.delete(page_id):
        raise HTTPException(404, "No such page")
    return {"deleted": page_id}


class ReportAsk(BaseModel):
    question: str = Field("", max_length=500)  # empty: sum the page up


@app.post("/pages/{page_id}/report")
def page_report(page_id: str, body: ReportAsk, request: Request):
    """Read this page and report: the AI answers your question from the page (or sums it up)."""
    from urllib.parse import urlsplit

    from walaa.find import pages, report

    page = pages.get(page_id)
    if page is None:
        raise HTTPException(404, "No such page: read it again with the extension.")
    if from_extension(request):
        refused = extension_refuses("read", [urlsplit(page["url"]).netloc])
        if refused:
            raise HTTPException(403, refused)
    try:
        return report.make(page_id, body.question)
    except report.ReportError as err:
        raise HTTPException(400, str(err))
    except Exception as err:  # the AI couldn't answer
        raise HTTPException(502, f"The AI couldn't read the page: {str(err)[:200]}")


@app.get("/reports")
def reports_list():
    from walaa.find import report

    return report.list_reports()


def one_report(report_id: str) -> dict:
    from walaa.find import report

    r = report.get(report_id)
    if r is None:
        raise HTTPException(404, "No such report")
    return r


@app.get("/reports/{report_id}")
def report_get(report_id: str):
    return one_report(report_id)


@app.get("/reports/{report_id}/report.{kind}")
def report_file(report_id: str, kind: str):
    """The report to download: .csv (its table, for Excel) or .md (all of it)."""
    from fastapi.responses import Response

    from walaa.find import report

    r = one_report(report_id)
    if kind == "csv":
        return Response(
            report.as_csv(r),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="report-{report_id}.csv"'},
        )
    if kind == "md":
        return Response(
            report.as_markdown(r),
            media_type="text/markdown; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="report-{report_id}.md"'},
        )
    raise HTTPException(404, "Ask for report.csv or report.md")


@app.delete("/reports/{report_id}")
def report_delete(report_id: str):
    from walaa.find import report

    if not report.delete(report_id):
        raise HTTPException(404, "No such report")
    return {"deleted": report_id}


class PictureIn(BaseModel):
    """The picture to search with: one of upload (base64, from the page), url or path (your folders)."""

    upload: str = Field("", max_length=14_000_000)
    name: str = Field("", max_length=200)
    url: str = Field("", max_length=2000)
    path: str = Field("", max_length=500)


class PictureSearchIn(BaseModel):
    words: str = Field("", max_length=300)
    box: list[float] | None = Field(None, min_length=4, max_length=4)
    folders: list[str] = Field(default_factory=list, max_length=10)
    web: bool = True
    deep: bool = False  # several rounds: plan searches, compare, learn from the closest, search again
    rounds: int = Field(2, ge=1, le=3)
    read: bool = False  # open the closest pages (hidden, no cookies) for the real photo, price and stock
    readCount: int = Field(6, ge=1, le=10)
    watch: bool = False  # the live view: what the browser sees on each page, in the app
    window: bool = False  # and the pages in a browser window on this computer
    everything: bool = False  # one search for each thing in the picture, side by side
    finder: str = Field("auto", pattern=r"^(auto|onnx|ultralytics|ollama|claude|gemini)$")  # what finds the things
    seeWith: str = Field("auto", pattern=r"^(auto|onnx|ultralytics|ollama|claude|gemini)$")  # the things in each page's photo
    close: int = Field(83, ge=50, le=99)  # % alike from which a result counts as close
    google: bool = False  # sends the picture to Google: the page asks first
    engine: str = Field("auto", pattern=r"^(auto|onnx|ultralytics)$")
    count: int = Field(12, ge=1, le=40)


def _picture_call(fn, *args, **kw):
    from walaa.tools.registry import ToolError

    try:
        return fn(*args, **kw)
    except ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/finds/picture/engines")
def find_picture_engines():
    """What Find by picture can use on this PC: look-alike engines, the local model, web search, Google."""
    from walaa.find import bypicture

    return bypicture.engines()


class DescribeIn(BaseModel):
    think: str = Field("local", pattern=r"^(local|claude|gemini)$")
    kind: str = Field("auto", max_length=30)
    words: str = Field("", max_length=300)
    send: bool = False  # Claude or Gemini: the person said yes to sending the picture
    box: list[float] | None = Field(None, min_length=4, max_length=4)  # the part you picked, fractions 0..1


class LearnIn(BaseModel):
    think: str = Field("", pattern=r"^(|local|claude|gemini)$")
    titles: list[str] = Field(default_factory=list, max_length=12)
    tried: list[str] = Field(default_factory=list, max_length=40)
    words: str = Field("", max_length=300)
    send: bool = False
    box: list[float] | None = Field(None, min_length=4, max_length=4)  # the part you picked, fractions 0..1


class CandidatesIn(BaseModel):
    searches: list[str] = Field(default_factory=list, max_length=10)
    count: int = Field(24, ge=1, le=60)


class CheckIn(BaseModel):
    url: str = Field("", max_length=2000)
    image: str = Field("", max_length=2000)
    thumb: str = Field("", max_length=2000)
    parts: bool = True  # compare each thing the model that sees finds, not only the whole photo
    box: list[float] | None = Field(None, min_length=4, max_length=4)  # the part you picked, fractions 0..1
    page: dict = Field(default_factory=dict)  # what your Chrome read on the page (the extension): checked here
    see: str = Field("", pattern=r"^(|onnx|ultralytics|local|claude|gemini)$")
    engine: str = Field("auto", pattern=r"^(auto|onnx|ultralytics)$")


class ImagesIn(BaseModel):
    searches: list[str] = Field(default_factory=list, max_length=10)
    sources: list[str] = Field(default_factory=lambda: ["walaa"], max_length=4)
    perSearch: int = Field(16, ge=1, le=40)
    send: bool = False  # Google gets the picture: the page asked you first
    box: list[float] | None = Field(None, min_length=4, max_length=4)  # the part you picked, fractions 0..1


class FinishIn(BaseModel):
    request: dict = Field(default_factory=dict)
    items: list[dict] = Field(default_factory=list, max_length=200)


@app.get("/finds/picture/models")
def picture_models():
    """The live search's choices: what can think, what can see, what compares (as ready here)."""
    from walaa.find import livepicture

    return livepicture.models()


@app.post("/finds/picture/candidates")
def picture_candidates(body: CandidatesIn):
    """Your search engine runs the searches (all at once): the results to check, a few at a time."""
    from walaa.find import livepicture

    return _picture_call(livepicture.candidates, body.searches, body.count)


@app.get("/finds/picture/searches")
def picture_searches():
    from walaa.find import bypicture

    return bypicture.list_searches()


@app.post("/finds/picture/take")
def picture_take(body: PictureIn):
    from walaa.find import bypicture

    return _picture_call(bypicture.take, body.upload, body.name, body.url, body.path)


@app.get("/finds/picture/{pid}/{which}")
def picture_image(pid: str, which: str):
    """The picture you gave (image) or the part you picked (part)."""
    from walaa.find import bypicture

    if which not in ("image", "part") and not re.fullmatch(r"thing[0-5]", which):
        raise HTTPException(404, "No such picture")
    try:
        p = bypicture.image_file(pid, which)
    except Exception:  # noqa: BLE001 - a wrong id or a removed search
        raise HTTPException(404, "No such picture") from None
    return FileResponse(p, headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})


@app.post("/finds/picture/{pid}/objects")
def picture_objects(pid: str, engine: str = "auto"):
    """The things in the picture, with boxes, to pick the one to look for."""
    from walaa.find import bypicture

    return _picture_call(bypicture.objects, pid, engine)


@app.post("/finds/picture/{pid}/describe")
def picture_describe(pid: str, body: DescribeIn):
    """The model that thinks: what the picture shows, and searches to find it (you can change them)."""
    from walaa.find import livepicture

    if body.think != "local" and not body.send:
        raise HTTPException(400, "Claude and Gemini get the picture: say yes on the page first")
    return _picture_call(livepicture.describe, pid, body.think, body.kind, body.words, body.box)


@app.post("/finds/picture/{pid}/learn")
def picture_learn(pid: str, body: LearnIn):
    """From the pictures you kept: what the model learned, and better searches for another round."""
    from walaa.find import livepicture

    if body.think in ("claude", "gemini") and not body.send:
        raise HTTPException(400, "Claude and Gemini get the picture: say yes on the page first")
    return _picture_call(livepicture.learn, pid, body.think, body.titles, body.tried, body.words, body.box)


@app.post("/finds/picture/{pid}/check")
def picture_check(pid: str, body: CheckIn):
    """One result, live: how alike its photo is, and the things the model that sees finds in it."""
    from walaa.find import livepicture

    return _picture_call(livepicture.check, pid, body.model_dump(), body.see, body.engine, None, body.parts, body.box)


@app.post("/finds/picture/{pid}/images")
def picture_images(pid: str, body: ImagesIn):
    """Walaa Images: pictures for each search, from your search engine (and Google with your yes)."""
    from walaa.find import imagesearch, livepicture

    if "google" in body.sources and not body.send:
        raise HTTPException(400, "Google gets the picture: say yes on the page first")

    def run():
        picture = livepicture.picture(pid, body.box).read_bytes() if "google" in body.sources else None
        return imagesearch.search(body.searches, body.sources, body.perSearch, picture)

    return _picture_call(run)


@app.post("/finds/picture/{pid}/finish")
def picture_finish(pid: str, body: FinishIn):
    """The checked results, closest first, and the map: saved with the picture."""
    from walaa.find import livepicture

    return _picture_call(livepicture.finish, pid, body.request, body.items)


@app.post("/finds/picture/{pid}/start")
def picture_start(pid: str, body: PictureSearchIn):
    """Search in the background; follow it with GET /finds/jobs/{id}, then GET /finds/picture/{pid}."""
    from walaa.find import bypicture, jobs

    _picture_call(bypicture.source_of, pid)
    req = {**body.model_dump(), "picture": pid}
    return jobs.start(req, lambda r: bypicture.search(pid, r))


@app.get("/finds/picture/{pid}")
def picture_result(pid: str):
    from walaa.find import bypicture

    found = _picture_call(bypicture.get, pid)
    if not found:
        raise HTTPException(404, "This picture search hasn't finished")
    return found


@app.delete("/finds/picture/{pid}")
def picture_delete(pid: str):
    from walaa.find import bypicture

    if not _picture_call(bypicture.remove, pid):
        raise HTTPException(404, "No such picture search")
    return {"deleted": pid}


@app.post("/finds")
def new_find(body: FindRequest):
    from walaa.ai.core import AIUnavailable
    from walaa.find import finder

    req = body.model_dump()
    try:
        found = finder.search(req)
    except AIUnavailable as err:
        raise HTTPException(503, str(err))
    return finder.save(req, found)


@app.post("/finds/start")
def start_find(body: FindRequest):
    """Start a search in the background: it goes on if the page reloads; follow it with GET /finds/jobs/{id}."""
    from walaa.find import finder, jobs

    def work(req):
        return finder.save(req, finder.search(req))

    return jobs.start(body.model_dump(), work)


@app.get("/finds/jobs")
def find_jobs():
    from walaa.find import jobs

    return jobs.all_jobs()


@app.get("/finds/jobs/{job_id}")
def find_job(job_id: str):
    from walaa.find import jobs

    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "No such search (searches are remembered until Walaa restarts)")
    return job


class SavedFind(BaseModel):
    """Results found elsewhere (e.g. by Claude Desktop) to keep in Walaa's Find page."""

    query: str = Field(min_length=2, max_length=300)
    budget: str = Field("", max_length=80)
    location: str = Field("", max_length=120)
    needs: str = Field("", max_length=500)
    summary: str = Field("", max_length=2000)
    best_pick_url: str | None = Field(None, max_length=2000)
    best_pick_why: str | None = Field(None, max_length=500)
    results: list[dict] = Field(default_factory=list, max_length=30)
    tips: list[str] = Field(default_factory=list, max_length=10)


@app.post("/finds/save")
def save_find(body: SavedFind):
    from walaa.find import finder

    urls = [r.get("url") for r in body.results if isinstance(r, dict)]
    best = urls.index(body.best_pick_url) if body.best_pick_url in urls else None
    found = finder.clean(
        {
            "summary": body.summary,
            "best_pick": best,
            "best_pick_why": body.best_pick_why,
            "results": body.results,
            "tips": body.tips,
        }
    )
    req = {"query": body.query, "budget": body.budget, "location": body.location, "needs": body.needs, "sort": "best fit"}
    return finder.save(req, found)


@app.get("/trash")
def trash_list():
    from walaa.core import store

    return {"items": store.list_trash(), "days": store.TRASH_DAYS}


@app.post("/trash/{item_id}/restore")
def trash_restore(item_id: str):
    from walaa.core import store

    try:
        meta = store.restore(item_id)
    except ValueError as err:
        raise HTTPException(409 if "already there" in str(err) else 404, str(err))
    if meta["kind"] == "searches":  # "Clear all": put each search back in data/finds/
        from walaa.find import finder

        folder = Path(meta["from"])
        finder.FINDS.mkdir(parents=True, exist_ok=True)
        for f in folder.glob("*.json"):
            if not (finder.FINDS / f.name).exists():
                f.replace(finder.FINDS / f.name)
        shutil.rmtree(folder, ignore_errors=True)
    if meta["kind"] == "skill" and STATE["scheduler"]:
        STATE["scheduler"].sync()
    if meta["kind"] == "connector":  # back in the tool list
        from walaa.tools import connectors

        connectors.reload()
    return {"restored": meta}


@app.delete("/trash/{item_id}")
def trash_delete(item_id: str):
    from walaa.core import store

    if not store.empty_trash(item_id):
        raise HTTPException(404, "No such item in the trash")
    return {"deleted": item_id}


@app.post("/trash/empty")
def trash_empty():
    from walaa.core import store

    return {"deleted": store.empty_trash()}


@app.get("/finds")
def list_finds():
    from walaa.find import finder

    return finder.list_finds()


@app.get("/finds/{find_id}")
def get_find(find_id: str):
    from walaa.find import finder

    found = finder.get_find(find_id)
    if not found:
        raise HTTPException(404, "No such search")
    return found


@app.post("/finds/{find_id}/review")
def review_find(find_id: str):
    """An AI review of a saved search, made only from its results."""
    from walaa.ai.core import AIUnavailable
    from walaa.find import finder

    if not re.fullmatch(r"[\w-]{1,40}", find_id):
        raise HTTPException(404, "No such search")
    try:
        return finder.review(find_id)
    except KeyError:
        raise HTTPException(404, "No such search")
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't review it: {err}")


@app.post("/finds/clear")
def clear_finds():
    from walaa.find import finder

    return {"deleted": finder.clear_finds()}


@app.delete("/finds/{find_id}")
def delete_find(find_id: str):
    from walaa.find import finder

    if not finder.delete_find(find_id):
        raise HTTPException(404, "No such search")
    return {"deleted": find_id}


# ------------------------------------------------------------------- blocs


def bloc_error(err):
    return HTTPException(400, str(err))


@app.get("/blocs")
def list_blocs():
    from walaa.blocs import lang as bloc
    from walaa.skills import schedules

    out = []
    for b in bloc.list_blocs():
        nxt = None
        waiting = bloc.placeholder_inputs(b["inputs"]) if b["cron"] else []
        if waiting:
            b["scheduleWaits"] = f"It won't run on its own until you change {', '.join(waiting)} (still the example value)."
        elif b["cron"]:
            try:
                nxt = schedules.next_run(b["cron"]).isoformat()
            except schedules.ScheduleError:
                pass
        out.append({**b, "nextRun": nxt})
    return out


@app.get("/blocs/reference")
def bloc_reference():
    from walaa.blocs import lang as bloc

    return {"reference": bloc.REFERENCE}


@app.get("/blocs/active")
def active_blocs():
    from walaa.blocs import lang as bloc

    return bloc.active()


@app.get("/inspect/runs")
def inspect_runs(limit: int = 50, agents: bool = False):
    """What ran and who worked: blocs and agents, running ones first (History → Step by step)."""
    from walaa.blocs import lang as bloc

    return bloc.inspect_list(max(1, min(limit, 200)), agents)


@app.get("/inspect/runs/{key}")
def inspect_run(key: str):
    """One run, step by step: each step, and each agent's thought, action, input and result."""
    from walaa.blocs import lang as bloc

    found = bloc.inspect_one(key)
    if found is None:
        raise HTTPException(404, "No such run")
    return found


@app.get("/blocs/runs")
def bloc_runs(limit: int = 20):
    from walaa.blocs import lang as bloc

    return bloc.runs(max(1, min(limit, 100)))


class ClearBlocRuns(BaseModel):
    bloc: str | None = Field(None, max_length=60)
    olderThanDays: int | None = Field(None, ge=1, le=3650)


@app.post("/blocs/runs/clear")
def clear_bloc_runs(body: ClearBlocRuns):
    from walaa.blocs import lang as bloc
    from walaa.core import history

    return {"removed": history.clear(bloc.BLOC_RUNS, "bloc", body.bloc, None, body.olderThanDays)}


@app.delete("/blocs/runs/{file}")
def delete_bloc_run(file: str):
    from walaa.blocs import lang as bloc
    from walaa.core import history

    if not history.delete_run(bloc.BLOC_RUNS, file):
        raise HTTPException(404, "No such run")
    return {"deleted": file}


@app.get("/blocs/runs/now")
def runs_now():
    """What is running now, and what ended in the last 15 minutes, with where their outputs went:
    the bar at the top of every page follows this, so you never have to look for a result."""
    from walaa.blocs import lang as bloc
    from walaa.core import approvals

    pending = {a.get("run"): a for a in approvals.list_all("pending") if a.get("run")}
    running = []
    for r in bloc.active():
        ask = pending.get(r["id"])
        running.append(
            {
                "id": r["id"],
                "bloc": r["bloc"],
                "source": r.get("source"),
                "startedAt": r.get("startedAt"),
                "line": r.get("line"),
                "last": (r.get("lines") or [""])[-1][:200],
                "outputs": r.get("outputs") or [],
                "waiting": ask and {"id": ask["id"], "question": ask["description"]},
            }
        )
    ended = []
    cutoff = time.time() - 15 * 60
    for r in bloc.runs(30):
        try:
            at = datetime.fromisoformat(r.get("endedAt") or "").timestamp()
        except ValueError:
            continue
        if at >= cutoff and r.get("status") != "running":
            keep = ("id", "bloc", "source", "status", "startedAt", "endedAt", "error")
            ended.append(
                {k: r.get(k) for k in keep} | {"result": (r.get("result") or "")[:300], "outputs": r.get("outputs") or []}
            )
    return {"running": running, "ended": ended}


@app.get("/blocs/runs/{run_id}")
def bloc_run(run_id: str):
    """One run: running or ended, the line it is on, the lines it went through, and the
    question it is waiting on (answer it with POST /approvals/{id})."""
    from walaa.blocs import lang as bloc
    from walaa.core import approvals

    state = bloc.run_state(run_id)
    if state is None:
        raise HTTPException(404, "No such run")
    waiting = None
    if state.get("status") == "running":
        waiting = next((a for a in approvals.list_all("pending") if a.get("run") == run_id), None)
    asks = waiting and {"id": waiting["id"], "question": waiting["description"], "line": waiting["step"]}
    if asks and waiting.get("stepUp"):
        asks["stepUp"] = True  # approved only in Needs you, with the owner's password
    return {**state, "waiting": asks}


@app.post("/blocs/runs/{run_id}/stop")
def stop_bloc(run_id: str):
    from walaa.blocs import lang as bloc

    if not bloc.stop_run(run_id):
        raise HTTPException(404, "That run isn't running")
    return {"stopping": run_id}


def run_record(run_id: str) -> tuple[Path, dict]:
    """An ended run's log file and what it says."""
    from walaa.blocs import lang as bloc

    for r in bloc.runs(300):
        if r.get("id") == run_id:
            path = bloc.BLOC_RUNS / f"{r['file']}.json"
            return path, read_json(path)
    raise HTTPException(404, "No such run (or it is still running: export when it has ended)")


def run_value(record: dict, name: str):
    data = record.get("data") or {}
    if name not in data:
        known = ", ".join(data) or "none"
        raise HTTPException(404, f"The run kept no value called {name} (it kept: {known})")
    return data[name]


@app.get("/blocs/runs/{run_id}/export/{name}.{kind}")
def download_run_value(run_id: str, name: str, kind: str):
    """One value of a run as a file: .csv (opens in Excel) or .json."""
    from fastapi.responses import Response

    from walaa.blocs import outputs

    _, record = run_record(run_id)
    v = run_value(record, name)
    stem = safe_id(f"{record.get('bloc') or 'run'}-{name}") or "export"
    if kind == "csv":
        body, media = outputs.to_csv(outputs.rows_of(v)), "text/csv; charset=utf-8"
    elif kind == "json":
        body, media = json.dumps(v, ensure_ascii=False, indent=2), "application/json; charset=utf-8"
    else:
        raise HTTPException(400, "Export as .csv or .json")
    return Response(
        body.encode("utf-8"), media_type=media, headers={"Content-Disposition": f'attachment; filename="{stem}.{kind}"'}
    )


class RunExport(BaseModel):
    name: str = Field(min_length=1, max_length=80)  # the value to export
    to: str = Field(pattern="^(sheet|note|list|telegram|webhook|gsheet)$")
    target: str = Field("", max_length=300)  # the sheet, note, list, web address name or Google Sheet
    mode: str = Field("add", pattern="^(add|replace)$")


@app.post("/blocs/runs/{run_id}/export")
def export_run_value(run_id: str, body: RunExport):
    """Send one value of an ended run somewhere you chose (you pressed the button and said yes in the
    app: that is the approval). Where it went is added to the run, so it shows with the others."""
    from walaa.blocs import outputs
    from walaa.tools import registry as toolkit

    path, record = run_record(run_id)
    v = run_value(record, body.name)
    title = record.get("bloc") or "run"
    target = body.target.strip()
    try:
        if body.to == "sheet":
            from walaa.tools import sheets

            rows = outputs.rows_of(v)
            if body.mode == "add":
                old = sheets.sheet_rows(sheets.sheet_path(target or title))
                rows = old + rows
            result = sheets.save_table(target or title, rows)
            out = outputs.where("sheet", "save", {"sheet": target or title}, result)
        elif body.to == "note":
            values = {"note": target or title, "text": outputs.to_text(v), "mode": body.mode}
            result = toolkit.call("notes", "write", values)
            out = outputs.where("notes", "write", values, result)
        elif body.to == "list":
            values = {"list": target or title, "items": outputs.titles_of(v)}
            result = toolkit.call("lists", "add", values)
            out = outputs.where("lists", "add", values, result)
        elif body.to == "telegram":
            from walaa.channels import telegram

            bot = telegram.BOT["bot"]
            if not bot or bot.chat_id() is None:
                raise HTTPException(400, "Connect Telegram in Setup first (and send /start to your bot)")
            bot.send(f"📤 {title} · {body.name}\n{outputs.to_text(v)[:3800]}")
            out = outputs.output("telegram", "Your Telegram chat", "", body.name)
        elif body.to == "webhook":
            values = {"hook": target, "data": v, "about": body.name, "bloc": title, "run": run_id}
            result = toolkit.call("webhook", "send", values, approve=lambda question, **kw: True)
            out = outputs.where("webhook", "send", values, result)
        else:
            values = {"spreadsheet": target, "rows": outputs.rows_of(v)}
            result = toolkit.call("gsheets", "append", values, approve=lambda question, **kw: True)
            out = outputs.where("gsheets", "append", values, result)
    except toolkit.ToolError as err:
        raise HTTPException(400, str(err)) from None
    from walaa.core.store import write_json

    out = {
        **(out or outputs.output(body.to, body.to)),
        "exported": body.name,
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    record["outputs"] = [*(record.get("outputs") or []), out][-200:]
    write_json(path, record)
    return out


# ------------------------------------------------------------------ web addresses (webhooks)


class WebhookIn(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    secret: str | None = Field(None, max_length=500)  # None keeps it, "" removes it


@app.get("/webhooks")
def list_webhooks():
    """Your web addresses, by name: where each goes (the host only) and whether it has a secret."""
    from walaa.tools import webhooks

    return {"webhooks": webhooks.status()}


@app.put("/webhooks/{name}")
def save_webhook(name: str, body: WebhookIn):
    from walaa.tools import webhooks
    from walaa.tools.registry import ToolError

    try:
        webhooks.save(name, body.url, body.secret)
    except ToolError as err:
        raise HTTPException(400, str(err)) from None
    return {"webhooks": webhooks.status()}


@app.delete("/webhooks/{name}")
def delete_webhook(name: str):
    from walaa.tools import webhooks
    from walaa.tools.registry import ToolError

    try:
        webhooks.forget(name)
    except ToolError as err:
        raise HTTPException(400, str(err)) from None
    return {"webhooks": webhooks.status()}


@app.post("/webhooks/{name}/test")
def test_webhook(name: str):
    """Send a small test message (you pressed Test: that is the yes)."""
    from walaa.tools import webhooks
    from walaa.tools.registry import ToolError

    try:
        return webhooks.send({"hook": name, "data": {"test": True}, "about": "a test from Walaa"})
    except ToolError as err:
        raise HTTPException(400, str(err)) from None


# ------------------------------------------------------------------ your folders (files tool)


class FolderIn(BaseModel):
    path: str = Field(min_length=2, max_length=1000)


@app.get("/files/folders")
def list_folders():
    """The folders blocs and agents may use, by name."""
    from walaa.tools import files

    return {"folders": files.status()}


@app.put("/files/folders/{name}")
def add_folder(name: str, body: FolderIn):
    from walaa.tools import files

    try:
        return {"folders": files.add_folder(name, body.path)}
    except files.ToolError as err:
        raise HTTPException(400, str(err)) from None


class OpenWithIn(BaseModel):
    app: str = Field(min_length=2, max_length=30)


@app.get("/files/picture")
def folder_picture(path: str):
    """A picture of your allowed folders, for the thumbnails you review (nothing outside them)."""
    from walaa.tools import files

    try:
        p = files.resolve(path)
    except files.ToolError as err:
        raise HTTPException(404, str(err)) from None
    if p.is_dir() or p.suffix.lower() not in files.IMAGES - {".svg"}:
        raise HTTPException(404, "that isn't a picture")
    return FileResponse(p, headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})


@app.get("/files/open-with")
def open_with_choices():
    """Which app opens each kind of file, and the apps found on this computer."""
    from walaa.tools import openwith

    return openwith.status()


@app.put("/files/open-with/{ext}")
def set_open_with(ext: str, body: OpenWithIn):
    """Choose the app for a kind of file; "default" goes back to Windows' choice."""
    from walaa.tools import openwith

    try:
        openwith.set_choice(ext, body.app)
    except openwith.ToolError as err:
        raise HTTPException(400, str(err)) from None
    return openwith.status()


@app.delete("/files/folders/{name}")
def remove_folder(name: str):
    """Stop using a folder (its files stay where they are)."""
    from walaa.tools import files

    return {"folders": files.remove_folder(name)}


class DesktopApps(BaseModel):
    apps: list[str] = Field(default_factory=list, max_length=30)


@app.get("/desktop/apps")
def desktop_apps():
    """The desktop apps blocs and agents may use, and the ones Walaa knows by name."""
    from walaa.tools import desktop

    return desktop.status()


@app.put("/desktop/apps")
def set_desktop_apps(body: DesktopApps):
    from walaa.tools import desktop

    try:
        return desktop.set_apps(body.apps)
    except desktop.ToolError as err:
        raise HTTPException(400, str(err)) from None


class PictureEngine(BaseModel):
    engine: str = "auto"
    model: str = ""


@app.get("/pictures/engines")
def picture_engines():
    """The engines that see pictures on this PC: ready or not, and what each can do."""
    from walaa.tools import pictures

    return pictures.status()


@app.put("/pictures/engines")
def choose_picture_engine(body: PictureEngine):
    from walaa.tools import pictures

    try:
        return pictures.choose(body.engine, body.model)
    except pictures.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.post("/pictures/engines/{name}/install")
def install_picture_engine(name: str):
    """The owner pressed Install: its fixed packages from PyPI and model files, in the background."""
    from walaa.tools import pictures

    try:
        return pictures.install(name)
    except pictures.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/desktop/teach")
def desktop_teach_state():
    """Teach on the desktop: is Walaa watching, and the steps it saw (with the bloc, once stopped)."""
    from walaa.tools import watch

    return watch.status()


@app.post("/desktop/teach/start")
def desktop_teach_start():
    """Start watching the apps you allowed (at most an hour). You pressed Record: that is the yes."""
    from walaa.tools import watch

    try:
        return watch.start()
    except watch.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/desktop/teach/live")
async def desktop_teach_live(request: Request):
    """The same state as GET /desktop/teach, pushed the moment it changes (server-sent events):
    each button you press and what you type show up while you do the task, not seconds later."""
    import asyncio

    from walaa.tools import watch

    async def events():
        seen, quiet = None, 0.0
        while not await request.is_disconnected():
            version = watch.signature()
            if version != seen:
                seen, quiet = version, 0.0
                yield f"data: {json.dumps(watch.status(), ensure_ascii=False)}\n\n"
            elif quiet >= 15:
                quiet = 0.0
                yield ": still here\n\n"  # keeps proxies from closing a quiet stream
            await asyncio.sleep(0.1)
            quiet += 0.1

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )


@app.post("/desktop/teach/try")
def desktop_teach_try():
    """Run what was recorded now, and watch each step light up as it happens again."""
    from walaa.tools import watch

    try:
        return watch.try_it()
    except watch.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.post("/desktop/teach/try/stop")
def desktop_teach_try_stop():
    from walaa.tools import watch

    return watch.stop_try()


class TeachPause(BaseModel):
    paused: bool


@app.put("/desktop/teach/pause")
def desktop_teach_pause(body: TeachPause):
    """Pause while you do something Walaa shouldn't see; Resume to go on."""
    from walaa.tools import watch

    try:
        return watch.pause(body.paused)
    except watch.ToolError as err:
        raise HTTPException(400, str(err)) from None


class TeachHand(BaseModel):
    note: str


@app.post("/desktop/teach/hand")
def desktop_teach_hand(body: TeachHand):
    """A part you do by hand (drawing in Paint, dragging): when the bloc runs, it asks you to do it."""
    from walaa.tools import watch

    try:
        return watch.add_hand(body.note)
    except watch.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.post("/desktop/teach/stop")
def desktop_teach_stop():
    from walaa.tools import watch

    return watch.stop()


@app.delete("/desktop/teach/steps/{index}")
def desktop_teach_remove_step(index: int):
    """Take out one step you didn't mean (a double press, a wrong button)."""
    from walaa.tools import watch

    try:
        return watch.remove_step(index)
    except watch.ToolError as err:
        raise HTTPException(400, str(err)) from None


@app.post("/desktop/teach/forget")
def desktop_teach_forget():
    """Throw away what it saw."""
    from walaa.tools import watch

    watch.stop()
    watch.forget()
    return watch.status()


# ------------------------------------------------------------------ accounts (Google…, OAuth)


def account_redirect(request: Request, name: str = "google") -> str:
    """The address the provider sends you back to: WALAA_PUBLIC_URL when set (behind a proxy), else this one."""
    import os

    from walaa.core import connections, settings

    settings.load_env()
    base = (os.environ.get("WALAA_PUBLIC_URL") or "").strip().rstrip("/")
    if not base:
        scheme = "https" if secure(request) else request.url.scheme
        base = f"{scheme}://{request.headers.get('host') or request.url.netloc}"
    return base + connections.provider(name).callback


google_redirect = account_redirect  # the older name


def account_status(request: Request, name: str) -> dict:
    from walaa.core import connections

    try:
        return connections.status(name, account_redirect(request, name))
    except connections.AccountError as err:
        raise HTTPException(404, str(err)) from None


class GoogleClient(BaseModel):
    clientId: str = Field(min_length=4, max_length=300)
    clientSecret: str = Field(min_length=10, max_length=300)


@app.get("/accounts")
def accounts_list(request: Request):
    """Your accounts (Google…): connected or not, what each allowed and which tools use it."""
    from walaa.core import connections

    return [connections.status(n, account_redirect(request, n)) for n in connections.PROVIDERS]


@app.get("/accounts/presets")
def account_presets():
    """Ready accounts to add (GitHub, Microsoft, Spotify, Dropbox…): you add your own client id and secret."""
    from walaa.core import connections

    return connections.presets()


@app.get("/accounts/{name}")
def account_get(name: str, request: Request):
    return account_status(request, name)


@app.put("/accounts/{name}")
def account_save(name: str, body: dict, request: Request):
    """Add or change an account (any service that signs in with OAuth 2). Nothing is called."""
    from walaa.core import connections

    if (body or {}).get("name") != name:
        raise HTTPException(400, "the name in the address and in the account must be the same")
    try:
        connections.save_spec(body)
    except connections.AccountError as err:
        raise HTTPException(400, str(err)) from None
    reload_connectors()
    return account_status(request, name)


@app.delete("/accounts/{name}")
def account_delete(name: str):
    """Disconnect it, forget its client, and delete the account (built-in Google can't be deleted)."""
    from walaa.core import connections

    try:
        connections.delete_spec(name)
    except connections.AccountError as err:
        raise HTTPException(400, str(err)) from None
    reload_connectors()
    return {"deleted": name}


def reload_connectors():
    """Connectors that use an account are checked against the accounts there are now."""
    from walaa.tools import connectors

    connectors.reload()


@app.put("/accounts/{name}/client")
def account_save_client(name: str, body: GoogleClient, request: Request):
    from walaa.core import connections

    try:
        connections.save_client(name, body.clientId, body.clientSecret)
    except connections.AccountError as err:
        raise HTTPException(400, str(err)) from None
    return account_status(request, name)


@app.delete("/accounts/{name}/client")
def account_forget(name: str, request: Request):
    """Disconnect (revoked at the provider) and forget the OAuth client too."""
    from walaa.core import connections

    try:
        connections.forget_client(name)
    except connections.AccountError as err:
        raise HTTPException(404, str(err)) from None
    return account_status(request, name)


@app.post("/accounts/{name}/disconnect")
def account_disconnect(name: str, request: Request):
    from walaa.core import connections

    try:
        connections.disconnect(name)
    except connections.AccountError as err:
        raise HTTPException(404, str(err)) from None
    return account_status(request, name)


# The older Google addresses (Tools → Google Sheets), kept for links and scripts that use them.
@app.get("/google")
def google_status(request: Request):
    return account_status(request, "google")


@app.put("/google/client")
def google_save_client(body: GoogleClient, request: Request):
    return account_save_client("google", body, request)


@app.delete("/google/client")
def google_forget(request: Request):
    return account_forget("google", request)


@app.post("/google/disconnect")
def google_disconnect(request: Request):
    return account_disconnect("google", request)


@app.get("/oauth/{name}/start")
def account_start(name: str, request: Request, scope: list[str] = Query(default=[]), tool: str = Query("", alias="for")):
    """To the provider's own page: asks for the permissions named, or the ones a tool needs."""
    from urllib.parse import quote

    from fastapi.responses import RedirectResponse

    from walaa.core import connections

    back = f"/app/tools?open={quote(tool)}" if tool else "/app/tools/accounts?"
    try:
        scopes = connections.wanted(name, scope, tool)
        return RedirectResponse(connections.start(name, account_redirect(request, name), scopes, back), status_code=303)
    except connections.AccountError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/oauth/{name}/callback")
def account_callback(name: str, state: str = "", code: str = "", error: str = ""):
    """The provider sent you back here after you said yes (or no) on its page."""
    from urllib.parse import quote

    from fastapi.responses import RedirectResponse

    from walaa.core import connections

    back = connections.back_of(state) or "/app/tools/accounts?"
    sep = "" if back.endswith("?") else "&"
    if error or not code:
        connections._pending.pop(state, None)
        said = f"{name.title()} said: {error or 'no code'}"
        return RedirectResponse(f"{back}{sep}account={quote(said)}", status_code=303)
    try:
        connections.finish(state, code)
    except connections.AccountError as err:
        return RedirectResponse(f"{back}{sep}account={quote(str(err))}", status_code=303)
    return RedirectResponse(f"{back}{sep}account=connected", status_code=303)


# ------------------------------------------------------------------ plugins


class PluginFile(BaseModel):
    file: str = Field(min_length=10, max_length=7_200_000)  # base64 of a .zip (at most 5 MB)
    update: bool = False


def plugin_call(job):
    from walaa.core import plugins

    try:
        return job()
    except plugins.PluginError as err:
        raise HTTPException(400, str(err)) from None


def plugin_bytes(body: PluginFile) -> bytes:
    import base64

    try:
        return base64.b64decode(body.file.split(",", 1)[-1], validate=True)
    except ValueError:
        raise HTTPException(400, "the plugin file didn't arrive whole: try again") from None


@app.get("/plugins")
def plugins_list():
    """Installed plugins and the ones in the store (walaa/plugins/)."""
    from walaa.core import plugins

    return {"installed": plugins.installed(), "store": plugins.gallery()}


@app.post("/plugins/preview")
def plugin_preview(body: PluginFile):
    """What a plugin .zip would add and reach, without installing it."""
    from walaa.core import plugins

    return plugin_call(lambda: plugins.preview(plugin_bytes(body)))


@app.post("/plugins")
def plugin_install(body: PluginFile):
    from walaa.core import plugins

    return plugin_call(lambda: plugins.install(plugin_bytes(body), replace=body.update))


@app.post("/plugins/store/{name}")
def plugin_install_store(name: str, update: bool = False):
    from walaa.core import plugins

    return plugin_call(lambda: plugins.install_from_gallery(name, replace=update))


class PluginOn(BaseModel):
    on: bool


@app.put("/plugins/{name}/on")
def plugin_on(name: str, body: PluginOn):
    from walaa.core import plugins

    return plugin_call(lambda: plugins.set_on(name, body.on))


@app.delete("/plugins/{name}")
def plugin_remove(name: str):
    from walaa.core import plugins

    return plugin_call(lambda: plugins.remove(name))


class PluginMake(BaseModel):
    name: str = Field(min_length=2, max_length=30)
    title: str = Field("", max_length=60)
    about: str = Field("", max_length=500)
    connectors: list[str] = Field(default_factory=list, max_length=100)
    blocs: list[str] = Field(default_factory=list, max_length=100)
    skills: list[str] = Field(default_factory=list, max_length=100)


def zip_response(file_name: str, data: bytes):
    from fastapi.responses import Response

    return Response(
        data,
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{file_name}"', "X-Content-Type-Options": "nosniff"},
    )


@app.post("/plugins/make")
def plugin_make(body: PluginMake):
    """A plugin .zip from your connectors, blocs and skills, to share (keys never go in it)."""
    from walaa.core import plugins

    data = plugin_call(lambda: plugins.make(body.name, body.title, body.about, body.connectors, body.blocs, body.skills))
    return zip_response(f"{body.name}-1.0.0.zip", data)


@app.get("/plugins/{name}/download")
def plugin_download(name: str):
    """An installed plugin as it came, as a .zip."""
    from walaa.core import plugins

    if not plugins.NAME_RE.match(name) or not (plugins.PLUGINS / name / "plugin.json").is_file():
        raise HTTPException(404, "no such plugin")
    file_name, data = plugin_call(lambda: plugins.pack(plugins.PLUGINS / name))
    return zip_response(file_name, data)


@app.get("/plugins/{name}/icon")
def plugin_icon(name: str):
    from fastapi.responses import Response

    from walaa.core import plugins

    found = plugins.icon_file(name)
    if not found:
        raise HTTPException(404, "no picture")
    return Response(found[0], media_type=found[1], headers=PICTURE_HEADERS)


# ------------------------------------------------------------------ icons


@app.get("/icons/brands")
def icon_brands(q: str = "", limit: int = 60):
    """Logos that come with Walaa (Simple Icons, CC0), for the icon picker."""
    from walaa.core import icons

    return icons.search(q, max(1, min(limit, 200)))


PICTURE_HEADERS = {
    # a picture opened on its own can't run anything, whatever is in it
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, max-age=86400",
}


@app.get("/icons/brand/{slug}.svg")
def icon_brand(slug: str):
    from fastapi.responses import Response

    from walaa.core import icons

    try:
        return Response(icons.brand_svg(slug), media_type="image/svg+xml", headers=PICTURE_HEADERS)
    except icons.IconError as err:
        raise HTTPException(404, str(err)) from None


@app.get("/icons/mine/{name}")
def icon_mine(name: str):
    """Your own picture for a tool."""
    from fastapi.responses import Response

    from walaa.core import icons

    found = icons.mine_file(name)
    if not found:
        raise HTTPException(404, "no picture for that tool")
    return Response(found[0], media_type=found[1], headers=PICTURE_HEADERS)


class IconChoice(BaseModel):
    brand: str = Field("", max_length=40)
    file: str = Field("", max_length=400_000)  # base64 of an SVG or PNG


def icon_default(name: str) -> str:
    from walaa.tools.registry import TOOLS

    t = TOOLS.get(name)
    return t.icon if t else ""


@app.put("/icons/tool/{name}")
def icon_set(name: str, body: IconChoice):
    """Give a tool another logo (brand) or your own picture (file)."""
    from walaa.core import icons

    try:
        if body.file:
            return {"icon": icons.upload(name, body.file)}
        return {"icon": icons.choose(name, body.brand)}
    except icons.IconError as err:
        raise HTTPException(400, str(err)) from None


@app.delete("/icons/tool/{name}")
def icon_reset(name: str):
    """Back to the tool's own icon."""
    from walaa.core import icons

    try:
        return {"icon": icons.reset(name, icon_default(name))}
    except icons.IconError as err:
        raise HTTPException(400, str(err)) from None


# ------------------------------------------------------------------ sheets


@app.get("/sheets")
def list_sheets():
    from walaa.tools import sheets

    out = []
    for name in sheets.sheet_list({}):
        p = sheets.sheet_path(name)
        out.append({"name": name, "rows": len(sheets.sheet_rows(p)), "changed": int(p.stat().st_mtime)})
    return out


@app.get("/sheets/{name}/download")
def download_sheet(name: str):
    from fastapi.responses import Response

    from walaa.tools import sheets

    try:
        p = sheets.sheet_path(name)
    except Exception:
        raise HTTPException(400, "That isn't a sheet's name") from None
    if not p.is_file():
        raise HTTPException(404, f"No sheet called {name}")
    return Response(
        p.read_bytes(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{p.name}"'}
    )


@app.delete("/sheets/{name}")
def delete_sheet(name: str):
    """Move a sheet to the trash (Settings → Other puts it back), like a list or a note."""
    from walaa.core.store import to_trash
    from walaa.tools import sheets

    try:
        p = sheets.sheet_path(name)
    except Exception:
        raise HTTPException(400, "That isn't a sheet's name") from None
    if not p.is_file():
        raise HTTPException(404, f"No sheet called {name}")
    to_trash(p, "sheet", p.stem)
    return {"deleted": p.stem}


@app.get("/blocs/made")
def made_things():
    from walaa.blocs import lang as bloc

    return bloc.list_made()


class BlocText(BaseModel):
    text: str = Field(max_length=100_000)


@app.post("/blocs/check")
def check_bloc(body: BlocText):
    from walaa.blocs import lang as bloc

    result = bloc.check(body.text)
    if result["ok"]:
        result["missing"] = bloc.missing(body.text)  # skills, blocs, agents it uses that aren't there yet
    return result


class BlocWish(BaseModel):
    description: str = Field(min_length=3, max_length=3000)
    current: str | None = Field(None, max_length=20_000)  # change this bloc instead of writing a new one


@app.post("/blocs/write")
def write_bloc(body: BlocWish):
    """The AI writes a bloc from your description. It is only shown, not saved."""
    from walaa.ai.core import AIUnavailable
    from walaa.blocs import lang as bloc

    try:
        return bloc.write_for_me(body.description, list_skills(), current=body.current)
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't help: {err}")


class PlanAsk(BaseModel):
    request: str = Field(min_length=3, max_length=3000)


class Answer(BaseModel):
    ask: str = Field("", max_length=300)
    answer: str = Field("", max_length=1000)


class PlanWish(PlanAsk):
    answers: list[Answer] = Field(default_factory=list, max_length=5)
    inputs: dict[str, str] = Field(default_factory=dict, max_length=30)


class TryText(BaseModel):
    text: str = Field(max_length=100_000)
    inputs: dict[str, str] = Field(default_factory=dict, max_length=30)


@app.post("/plans/understand")
def understand_wish(body: PlanAsk):
    """Step 1 of the understanding loop: the goal in one sentence, and what Walaa needs to ask you."""
    from walaa.ai import understand
    from walaa.ai.core import AIUnavailable

    try:
        return understand.understand(body.request, list_skills())
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't help: {err}")


@app.post("/plans/write")
def plan_wish(body: PlanWish):
    """Steps 2 and 3: write the bloc from your words and answers, then try it reading only. Nothing is saved."""
    from walaa.ai import understand
    from walaa.ai.core import AIUnavailable

    try:
        return understand.plan(body.request, [a.model_dump() for a in body.answers], list_skills(), inputs=body.inputs)
    except AIUnavailable as err:
        raise HTTPException(503, f"The AI couldn't help: {err}")


@app.post("/blocs/new")
def new_bloc(body: BlocText):
    """Save a new bloc under a free name (never over one you have): {"name", "check"}."""
    from walaa.blocs import lang as bloc

    info = bloc.check(body.text)
    if not info["ok"]:
        e = info["errors"][0]
        raise HTTPException(400, f"Fix line {e['line']} first: {e['message']}")
    name = bloc.free_name(info.get("name") or "new bloc")
    try:
        result = bloc.save_text(name, body.text)
    except bloc.BlocError as err:
        raise bloc_error(err)
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {"name": name, "check": result}


@app.post("/blocs/try")
def try_bloc(body: TryText):
    """Run a bloc once reading only: real reads, and a list of what it would send or change (nothing is)."""
    from walaa.ai import understand

    return understand.try_bloc(body.text, body.inputs)


@app.get("/blocs/{name}")
def get_bloc(name: str):
    from walaa.blocs import lang as bloc

    text = bloc.load_text(name)
    if text is None:
        raise HTTPException(404, f'No bloc called "{name}"')
    return {"name": name, "text": text, "check": bloc.check(text)}


@app.put("/blocs/{name}")
def save_bloc(name: str, body: BlocText):
    from walaa.blocs import lang as bloc

    try:
        result = bloc.save_text(name, body.text)
    except bloc.BlocError as err:
        raise bloc_error(err)
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {"name": name, "check": result}


@app.delete("/blocs/{name}")
def delete_bloc(name: str):
    from walaa.blocs import lang as bloc

    try:
        if not bloc.delete(name):
            raise HTTPException(404, f'No bloc called "{name}"')
        from walaa.blocs import graph

        graph.delete_layout(name)
    except bloc.BlocError as err:
        raise bloc_error(err)
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {"deleted": name}


# ------------------------------------------------------------------- the visual editor


class Graph(BaseModel):
    nodes: list[dict] = Field(max_length=2000)
    edges: list[dict] = Field(max_length=4000)
    endNote: list[str] = Field([], max_length=200)  # noqa: N815 (the editor's JSON)
    # The version of the file the editor opened: Save refuses when the file changed since.
    base: str | None = Field(None, max_length=64)


@app.get("/blocs/{name}/values")
def bloc_values(name: str):
    """What each name held at the end of the bloc's last run: kind, .parts, a short preview."""
    from walaa.blocs import lang as bloc

    return bloc.last_values(name)


@app.get("/blocs/{name}/graph")
def bloc_graph(name: str):
    """A saved bloc as nodes, with where they were placed when it was saved from the editor."""
    from walaa.blocs import graph
    from walaa.blocs import lang as bloc

    text = bloc.load_text(name)
    if text is None:
        raise HTTPException(404, f'No bloc called "{name}"')
    try:
        return {"name": name, "graph": graph.open_bloc(text, name), "text": text, "hash": graph.text_hash(text)}
    except bloc.BlocError as err:
        raise bloc_error(err)


@app.get("/blocs/{name}/hash")
def bloc_hash(name: str):
    """The saved file's version, so an open editor sees when it was changed elsewhere."""
    from walaa.blocs import graph
    from walaa.blocs import lang as bloc

    text = bloc.load_text(name)
    return {"name": name, "hash": graph.text_hash(text) if text is not None else None}


@app.post("/blocs/graph")
def text_to_graph(body: BlocText):
    """Any bloc text (pasted, written by the AI) as nodes."""
    from walaa.blocs import graph
    from walaa.blocs import lang as bloc

    try:
        return {"graph": graph.open_bloc(body.text)}
    except bloc.BlocError as err:
        raise bloc_error(err)


@app.post("/blocs/code")
def graph_to_text(body: Graph):
    """The text the nodes write, and the check, without saving."""
    from walaa.blocs import graph

    return graph.check_graph(body.model_dump())


@app.put("/blocs/{name}/graph")
def save_bloc_graph(name: str, body: Graph):
    """Save from the editor: the text the nodes write is the bloc; where they sit goes on the side."""
    from walaa.blocs import graph
    from walaa.blocs import lang as bloc

    if body.base is not None:
        now = bloc.load_text(name)
        if now is not None and graph.text_hash(now) != body.base:
            raise HTTPException(
                409, {"changed": True, "hash": graph.text_hash(now), "message": "This bloc changed outside the editor"}
            )
    result = graph.check_graph(body.model_dump(exclude={"base"}))
    if result["code"] is None:
        raise HTTPException(400, {"node": result["node"], "message": result["error"]})
    try:
        check = bloc.save_text(name, result["code"])
        graph.save_layout(name, result["code"], body.model_dump())
    except bloc.BlocError as err:
        raise bloc_error(err)
    if STATE["scheduler"]:
        STATE["scheduler"].sync()
    return {
        "name": name,
        "code": result["code"],
        "check": check,
        "lineNodes": result["lineNodes"],
        "hash": graph.text_hash(result["code"]),
    }


@app.get("/editor")
@app.get("/editor/{path:path}")
def editor(request: Request, path: str = ""):
    """Old address of the editor: it now lives in the app at /app/editor."""
    from fastapi.responses import RedirectResponse

    query = request.url.query
    return RedirectResponse("/app/editor" + (f"?{query}" if query else ""), status_code=307)


class BlocStart(BaseModel):
    inputs: dict[str, str] = {}
    source: str = Field("dashboard", pattern="^(dashboard|claude-desktop)$")


@app.post("/blocs/{name}/run")
def run_bloc(name: str, body: BlocStart):
    from walaa.blocs import lang as bloc

    text = bloc.load_text(name)
    if text is None:
        raise HTTPException(404, f'No bloc called "{name}"')
    info = bloc.check(text)
    if not info["ok"]:
        e = info["errors"][0]
        raise HTTPException(400, f"Fix line {e['line']} first: {e['message']}")
    unknown = [k for k in body.inputs if k not in info["inputs"]]
    if unknown:
        raise HTTPException(400, f"Not inputs of this bloc: {', '.join(unknown)}")
    return {"started": True, "id": bloc.start(name, body.inputs, body.source)}


MADE_TYPES = {
    ".html": "text/html",
    ".js": "text/plain",
    ".css": "text/css",
    ".json": "application/json",
    ".md": "text/plain",
    ".txt": "text/plain",
    ".svg": "image/svg+xml",
    ".csv": "text/plain",
}
# A made page runs with an opaque origin and no network: it can't read or call Walaa.
SANDBOX = (
    "sandbox allow-scripts allow-forms allow-modals; default-src 'none'; script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; "
    "form-action 'none'; frame-ancestors 'self'"
)


@app.get("/made/{folder}/{path:path}")
def serve_made(folder: str, path: str):
    from fastapi.responses import Response

    from walaa.blocs import lang as bloc

    base = (bloc.MADE / safe_id(folder)).resolve()
    target = (base / path).resolve()
    if base not in target.parents or not target.is_file():
        raise HTTPException(404, "Not found")
    kind = MADE_TYPES.get(target.suffix.lower(), "text/plain")
    return Response(
        target.read_bytes(),
        media_type=kind,
        headers={"Content-Security-Policy": SANDBOX, "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"},
    )


# ---------------------------------------------------------------- settings
# Keys and tokens can be saved, replaced or removed here, but never read back:
# responses only say whether one is set and show its last 4 characters.


def ai_settings() -> dict:
    from walaa.core import settings, vault

    providers = {}
    for p, meta in settings.PROVIDERS.items():
        info = vault.info(f"{p}_key")
        providers[p] = {
            "label": meta["label"],
            "maker": meta["maker"],
            "keysUrl": meta["keysUrl"],
            "model": settings.model(p),
            "defaultModel": meta["model"],
            "key": {
                "set": bool(settings.key_source(p)),
                "source": settings.key_source(p),
                "hint": info["hint"] if info else "",
                "at": info["at"] if info else None,
            },
        }
    url = settings.local_url()
    brave = vault.info(settings.BRAVE_KEY)
    return {
        "provider": settings.provider(),
        "providers": providers,
        "encrypted": vault.encrypted(),
        "localUrl": url,
        "localIsThisComputer": settings.is_this_computer(url),
        "localSearch": settings.local_search(),
        "search": {
            "engine": settings.search_engine(),
            "ready": settings.search_ready(),
            "searxngUrl": settings.searxng_url(),
            "braveKey": {"set": bool(brave), "hint": brave["hint"] if brave else ""},
        },
    }


@app.get("/settings")
def get_settings():
    from walaa.channels import claude_desktop, telegram

    return {
        "ai": ai_settings(),
        "telegram": telegram.status(),
        "claudeDesktop": claude_desktop.status(),
        "setup": setup_state(),
    }


def setup_state() -> dict:
    """The first-run setup: done or not, where keys go, and the .env file it writes."""
    import os
    from pathlib import Path

    from walaa.core import envfile, settings, vault

    data = settings.load()["setup"]
    return {
        "done": bool(data.get("done")),
        "keys": settings.keys_store(),
        "envFile": envfile.status(),
        "encrypted": vault.encrypted(),
        "docker": Path("/.dockerenv").exists() or os.environ.get("WALAA_DATA") == "/data",
    }


@app.get("/settings/setup")
def get_setup():
    return setup_state()


class SetupChoice(BaseModel):
    keys: str | None = Field(None, pattern="^(env|vault)$")
    done: bool | None = None


@app.put("/settings/setup")
def set_setup(body: SetupChoice, request: Request):
    """Where keys go (moving the ones saved already), and whether the setup is finished."""
    from walaa.core import accounts, envfile, settings, vault

    moved = 0
    if body.keys and body.keys != settings.keys_store():
        if body.keys == "env" and not envfile.status()["writable"]:
            raise HTTPException(400, f"Walaa can't write {envfile.path()}: check the folder's rights")
        try:
            moved = vault.move_all(body.keys)
        except (envfile.EnvFileError, vault.VaultError) as err:
            raise HTTPException(400, str(err))
        settings.update("setup", keys=body.keys)
        accounts.log(
            "keys moved to " + (".env file" if body.keys == "env" else "the vault"), user=getattr(request.state, "user", None)
        )
    if body.done is not None:
        settings.update("setup", done=body.done)
    return {**setup_state(), "moved": moved}


class AIChoice(BaseModel):
    provider: str = Field(pattern="^(claude|openai|gemini|local)$")
    model: str | None = Field(None, max_length=120)
    localUrl: str | None = Field(None, max_length=300)
    localSearch: bool | None = None  # let a local model search the web (see websearch.py)
    searchEngine: str | None = Field(None, pattern="^(searxng|brave)$")
    searxngUrl: str | None = Field(None, max_length=300)


@app.put("/settings/ai")
def set_ai(body: AIChoice):
    from walaa.core import settings

    data = settings.load()
    data["ai"]["provider"] = body.provider
    if body.localUrl is not None:
        url = settings.valid_local_url(body.localUrl)
        if not url:
            raise HTTPException(400, "The server address should look like http://localhost:11434/v1")
        data["ai"]["localUrl"] = url
    if body.localSearch is not None:
        data["ai"]["localSearch"] = body.localSearch
    if body.searchEngine is not None:
        data["ai"]["searchEngine"] = body.searchEngine
    if body.searxngUrl is not None:
        url = settings.valid_local_url(body.searxngUrl)
        if not url:
            raise HTTPException(400, "The SearXNG address should look like http://localhost:8888")
        data["ai"]["searxngUrl"] = url
    if body.model is not None:
        model = body.model.strip()
        pattern = settings.LOCAL_MODEL_RE if body.provider == "local" else settings.MODEL_RE
        if model and not pattern.match(model):
            raise HTTPException(400, "That model name has characters it can't have.")
        if model and model != settings.PROVIDERS[body.provider]["model"]:
            data["ai"]["models"][body.provider] = model
        else:
            data["ai"]["models"].pop(body.provider, None)
    settings.save(data)
    return ai_settings()


class SecretValue(BaseModel):
    value: str = Field(min_length=8, max_length=400)


@app.put("/settings/keys/{provider}")
def set_key(provider: str, body: SecretValue):
    from walaa.core import settings, vault

    if provider not in settings.PROVIDERS:
        raise HTTPException(404, "Unknown provider")
    key = body.value.strip()
    if any(c.isspace() for c in key) or not key.isascii():
        raise HTTPException(400, "A key has no spaces or special letters. Copy it again.")
    prefix = settings.PROVIDERS[provider]["prefix"]
    if prefix and not key.startswith(prefix):
        raise HTTPException(400, f"{settings.PROVIDERS[provider]['label']} keys start with “{prefix}”.")
    vault.put(f"{provider}_key", key)
    return ai_settings()


@app.delete("/settings/keys/{provider}")
def delete_key(provider: str):
    from walaa.core import settings, vault

    if provider not in settings.PROVIDERS:
        raise HTTPException(404, "Unknown provider")
    vault.delete(f"{provider}_key")
    return ai_settings()


@app.put("/settings/search-key")
def set_search_key(body: SecretValue):
    """The Brave Search API key, for a local model's web search. Encrypted like the AI keys."""
    from walaa.core import settings, vault

    key = body.value.strip()
    if any(c.isspace() for c in key) or not key.isascii():
        raise HTTPException(400, "A key has no spaces or special letters. Copy it again.")
    vault.put(settings.BRAVE_KEY, key)
    return ai_settings()


@app.delete("/settings/search-key")
def delete_search_key():
    from walaa.core import settings, vault

    vault.delete(settings.BRAVE_KEY)
    return ai_settings()


# --------------------------------------------------------------- lists and notes


class NewList(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    about: str = Field("", max_length=300)
    statuses: list[Annotated[str, Field(max_length=30)]] = Field([], max_length=8)


class ListItems(BaseModel):
    items: Any
    status: str = Field("", max_length=30)


class ItemChange(BaseModel):
    values: dict


class NoteWrite(BaseModel):
    text: str = Field(max_length=1_000_000)
    mode: str = Field("replace", pattern="^(add|replace)$")


def lists_call(fn, *args):
    from walaa.core import lists

    try:
        return fn(*args)
    except lists.ListError as err:
        raise HTTPException(400, str(err)) from None


@app.get("/lists")
def all_lists():
    from walaa.core import lists

    return {"lists": lists.all_lists(), "notes": lists.all_notes()}


@app.post("/lists")
def make_list(body: NewList):
    """A new list; its name comes from the title (my-anime for “My anime”)."""
    from walaa.core import lists

    name = lists.slug(body.title)
    if lists.load(name):
        raise HTTPException(409, f"There's already a list called {name}")
    return lists_call(lists.make, name, body.title, body.about, body.statuses or None)


@app.get("/lists/{name}")
def get_list(name: str):
    from walaa.core import lists

    data = lists_call(lists.load, name)
    if data is None:
        raise HTTPException(404, f"No list called {name}")
    return data


@app.delete("/lists/{name}")
def delete_list(name: str):
    from walaa.core import lists

    if not lists_call(lists.delete, name):
        raise HTTPException(404, f"No list called {name}")
    return {"deleted": name}


@app.post("/lists/{name}/items")
def add_list_items(name: str, body: ListItems):
    from walaa.core import lists

    return lists_call(lists.add, name, body.items, body.status)


@app.patch("/lists/{name}/items/{item}")
def change_list_item(name: str, item: str, body: ItemChange):
    from walaa.core import lists

    return lists_call(lists.change, name, item, body.values)


@app.delete("/lists/{name}/items/{item}")
def remove_list_item(name: str, item: str):
    from walaa.core import lists

    if not lists_call(lists.remove, name, item):
        raise HTTPException(404, f"No list called {name}")
    return {"removed": item}


@app.get("/notes/{name}")
def get_note(name: str):
    from walaa.core import lists

    if lists.NAME_RE.match(name or "") and not lists.note_path(name).is_file():
        raise HTTPException(404, f"There's no note called {name}")
    return {"name": name, "text": lists_call(lists.read_note, name)}


@app.put("/notes/{name}")
def put_note(name: str, body: NoteWrite):
    from walaa.core import lists

    return lists_call(lists.write_note, name, body.text, body.mode)


@app.delete("/notes/{name}")
def delete_note(name: str):
    from walaa.core import lists

    if not lists_call(lists.delete_note, name):
        raise HTTPException(404, f"No note called {name}")
    return {"deleted": name}


# --------------------------------------------------------------- saved agents


class AgentText(BaseModel):
    text: str = Field(max_length=20_000)


class AgentForm(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    about: str = Field("", max_length=300)
    identity: str = Field("", max_length=2000)
    only: list[Annotated[str, Field(max_length=300)]] = Field([], max_length=10)
    role: str = Field("", max_length=4000)
    rules: list[Annotated[str, Field(max_length=300)]] = Field([], max_length=20)
    sources: list[Annotated[str, Field(max_length=500)]] = Field([], max_length=10)
    model: list[str] | None = Field(None, max_length=2)
    tools: list[str] = Field(max_length=60)
    max: int | None = Field(None, ge=1, le=10)


def agent_error(err):
    return HTTPException(400, f"line {err.line}: {err.message}" if err.line else err.message)


@app.get("/agents")
def list_agents():
    from walaa.ai import agents

    return agents.list_agents()


@app.get("/agents/models")
def agent_models():
    """The AIs an agent can use: which are connected, their model in Settings, and the local models."""
    from walaa.ai.core import AIUnavailable
    from walaa.ai.providers import local_models
    from walaa.core import settings

    try:
        local = local_models()
    except AIUnavailable:
        local = []
    providers = [
        {"id": p, "label": v["label"], "ready": settings.ai_ready(p), "model": settings.model(p)}
        for p, v in settings.PROVIDERS.items()
    ]
    return {"default": settings.provider(), "providers": providers, "local": local}


@app.post("/agents/check")
def check_agent(body: AgentText):
    from walaa.ai import agents

    return agents.check(body.text)


@app.post("/agents/write")
def write_agent(body: AgentForm):
    """The text of an agent from the form, checked (not saved)."""
    from walaa.ai import agents

    text = agents.write(body.model_dump())
    return {"text": text, "check": agents.check(text)}


class NoteText(BaseModel):
    text: str = Field(max_length=512_000)


class NoteQuestion(BaseModel):
    question: str = Field("", max_length=500)
    count: int = Field(4, ge=1, le=10)


class AgentTask(BaseModel):
    task: str = Field(min_length=1, max_length=4000)


def notes_call(fn, *args):
    from walaa.ai.knowledge import KnowledgeError
    from walaa.blocs.lang import BlocError

    try:
        return fn(*args)
    except KnowledgeError as err:
        raise HTTPException(400, str(err)) from None
    except BlocError as err:
        raise agent_error(err) from None


@app.get("/agents/{name}/notes")
def agent_notes(name: str):
    """The agent's knowledge: the notes it looks things up in."""
    from walaa.ai import knowledge

    return notes_call(knowledge.list_notes, name)


@app.post("/agents/{name}/notes/search")
def search_agent_notes(name: str, body: NoteQuestion):
    """What the agent would find in its notes for a question (the Agents page asks as you type)."""
    from walaa.ai import knowledge

    return notes_call(knowledge.search, name, body.question, body.count)


@app.get("/agents/{name}/notes/{file}")
def agent_note(name: str, file: str):
    from walaa.ai import knowledge

    return {"file": file, "text": notes_call(knowledge.read_note, name, file)}


@app.put("/agents/{name}/notes/{file}")
def save_agent_note(name: str, file: str, body: NoteText):
    from walaa.ai import agents, knowledge

    if agents.load_text(name) is None:
        raise HTTPException(404, f'Save the agent "{name}" first')
    return notes_call(knowledge.save_note, name, file, body.text)


@app.delete("/agents/{name}/notes/{file}")
def delete_agent_note(name: str, file: str):
    from walaa.ai import knowledge

    if not notes_call(knowledge.delete_note, name, file):
        raise HTTPException(404, f"No note called {file}")
    return {"deleted": file}


@app.post("/agents/{name}/sources/refresh")
def refresh_agent_sources(name: str):
    """Read the agent's page sources into its notes now (they are also read once a day when it works)."""
    from walaa.ai import agents
    from walaa.blocs.lang import BlocError
    from walaa.find import websearch

    try:
        a = agents.load(name)
    except BlocError as err:
        raise agent_error(err) from None
    if a is None:
        raise HTTPException(404, f'No agent called "{name}"')
    return {"sources": agents.refresh_sources(name, a["sources"], websearch.read_page, force=True)}


@app.post("/agents/{name}/run")
def try_agent(name: str, body: AgentTask):
    """Give a saved agent a task now: it runs like a small bloc (follow it with GET /blocs/runs/{id};
    its risky steps still wait for you in Needs you)."""
    from walaa.ai import agents
    from walaa.blocs import lang as bloc

    text = agents.load_text(name)
    if text is None:
        raise HTTPException(404, f'No agent called "{name}"')
    info = agents.check(text, name)
    if not info["ok"]:
        e = info["errors"][0]
        raise HTTPException(400, f"Fix line {e['line']} of the agent first: {e['message']}")
    program = f'bloc "Try {info["title"]}"\ninput task = ""\nask agent {name} "{{task}}" -> answer\ntell me "{{answer}}"\n'
    run_id = secrets.token_hex(4)
    threading.Thread(
        target=bloc.execute,
        args=(f"agent-{name}", {"task": body.task}, "dashboard"),
        kwargs={"text": program, "run_id": run_id},
        daemon=True,
    ).start()
    return {"started": True, "id": run_id}


@app.get("/agents/{name}")
def get_agent(name: str):
    from walaa.ai import agents

    text = agents.load_text(name)
    if text is None:
        raise HTTPException(404, f'No agent called "{name}"')
    return {"name": name, "text": text, "check": agents.check(text, name)}


@app.put("/agents/{name}")
def save_agent(name: str, body: AgentText):
    from walaa.ai import agents
    from walaa.blocs.lang import BlocError

    try:
        return {"name": name, "check": agents.save(name, body.text)}
    except BlocError as err:
        raise agent_error(err)


@app.delete("/agents/{name}")
def delete_agent(name: str):
    from walaa.ai import agents
    from walaa.blocs.lang import BlocError

    try:
        if not agents.delete(name):
            raise HTTPException(404, f'No agent called "{name}"')
    except BlocError as err:
        raise agent_error(err)
    return {"deleted": name}


class ServiceBody(BaseModel):
    title: str = ""
    about: str = ""
    fields: list[dict] = []


@app.get("/services")
def list_services():
    """Values you set once and many blocs use (use service pictures -> pictures.folder)."""
    from walaa.blocs import services

    return [{**s, "usedBy": services.used_by(s["name"])} for s in services.all_services()]


@app.put("/services/{name}")
def save_service(name: str, body: ServiceBody):
    from walaa.blocs import services

    try:
        return services.save(name, body.model_dump())
    except services.ServiceError as err:
        raise HTTPException(400, str(err)) from None


@app.delete("/services/{name}")
def delete_service(name: str):
    """Moves your service to the trash."""
    from walaa.blocs import services

    if not services.delete(name):
        raise HTTPException(404, f"No service of yours called {name}")
    return {"deleted": name}


@app.get("/settings/local-models")
def get_local_models():
    from walaa.ai.core import AIUnavailable
    from walaa.ai.providers import local_models

    try:
        return {"models": local_models()}
    except AIUnavailable as err:
        raise HTTPException(503, str(err))


@app.post("/settings/ai/test")
def test_ai():
    from walaa.ai.core import AIUnavailable
    from walaa.ai.providers import test_connection

    try:
        return test_connection()
    except AIUnavailable as err:
        raise HTTPException(503, str(err))


@app.put("/settings/telegram")
def set_telegram(body: SecretValue):
    from walaa.channels import telegram

    try:
        telegram.connect(body.value)
    except telegram.TelegramError as err:
        raise HTTPException(400, str(err))
    telegram.restart()
    return telegram.status()


@app.post("/settings/telegram/pair")
def new_telegram_code():
    from walaa.channels import telegram
    from walaa.core import settings

    if not telegram.status()["connected"]:
        raise HTTPException(400, "Connect a bot first.")
    settings.update("telegram", chatId=None, chatName=None)
    telegram.new_pair_code()
    return telegram.status()


@app.post("/settings/telegram/take-over")
def take_over_telegram():
    """Remove the bot's webhook (pressed by you in Settings) so Walaa gets its messages."""
    from walaa.channels import telegram

    try:
        telegram.take_over()
    except telegram.TelegramError as err:
        raise HTTPException(400, str(err))
    telegram.restart()
    return telegram.status()


@app.delete("/settings/telegram")
def delete_telegram():
    from walaa.channels import telegram

    telegram.stop()
    telegram.disconnect()
    return telegram.status()


@app.post("/settings/claude-desktop")
def connect_claude_desktop():
    from walaa.channels import claude_desktop

    try:
        written = claude_desktop.connect()
    except (OSError, ValueError) as err:
        raise HTTPException(500, f"Couldn't update Claude Desktop's settings: {err}")
    return {**claude_desktop.status(), "written": written}


@app.delete("/settings/claude-desktop")
def disconnect_claude_desktop():
    from walaa.channels import claude_desktop

    claude_desktop.disconnect()
    return claude_desktop.status()


def serve(port: int = 4317, scheduler: bool = True, host: str | None = None, build: bool = False, open_app: bool = False):
    import uvicorn

    if build:  # on your computer: the app is built again when its code changed (walaa/web/appbuild.py)
        from walaa.web import appbuild

        appbuild.ensure_built()
    if open_app:
        open_when_ready(port)
    SETTINGS["scheduler"] = scheduler
    print(f"Walaa is listening on http://localhost:{port}")
    print(f"Dashboard: http://localhost:{port}")
    print("Scheduled skills run while this window is open." if scheduler else "Scheduler is off (--no-scheduler).")
    # In Docker, WALAA_HOST=0.0.0.0 inside the container, and the port is published on 127.0.0.1 only.
    # Requests must still say Host: localhost (see guard), so other sites can't reach it through your browser.
    # The same settings as the production command (see docs/GUIDE.md, "Running in production").
    uvicorn.run(app, **UVICORN, host=host or os.environ.get("WALAA_HOST") or "127.0.0.1", port=port)


def open_when_ready(port: int, wait_s: float = 60.0):
    """Open the app in the browser as soon as the server answers (start.bat)."""
    import threading
    import time
    import urllib.request
    import webbrowser

    def wait():
        until = time.time() + wait_s
        while time.time() < until:
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2).close()
                webbrowser.open(f"http://localhost:{port}/app/")
                return
            except OSError:
                time.sleep(0.5)

    threading.Thread(target=wait, daemon=True, name="open-app").start()


# How uvicorn runs Walaa. One process only: runs, the scheduler and Telegram live in it (core/lock.py checks).
UVICORN = {"log_level": "warning", "server_header": False, "timeout_graceful_shutdown": 10}
