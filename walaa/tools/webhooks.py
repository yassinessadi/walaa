"""Send what a run found to a web address of yours (n8n, Make, Zapier, your own server…).

Only addresses you named in Settings → Tools → Web addresses can be used: a bloc picks one by
its name ("crm"), never by typing an address, so text a page or a model wrote can't send your data
somewhere new. The address is kept in the vault like a key (they often carry a token), with an
optional secret sent as the X-Walaa-Secret header so your server knows it's Walaa.

What goes: a JSON body {"bloc", "run", "about", "data", "sent"}. Every send waits for your yes
(risky), shows where it goes and what, follows no redirects, and is capped at 1 MB."""

import json
import os
import re
from datetime import UTC, datetime
from ipaddress import ip_address
from urllib.parse import urlparse

import httpx

from walaa.tools.registry import Action, Tool, ToolError, register

NAME = re.compile(r"[a-z][a-z0-9_]{0,29}")
DEFAULT = "default"
MAX_BODY = 1_000_000
TIMEOUT = httpx.Timeout(20.0, connect=10.0)


def url_key(name: str) -> str:
    return f"webhook:{name}"


def secret_key(name: str) -> str:
    return f"webhook_secret:{name}"


def name_of(value) -> str:
    name = str(value or DEFAULT).strip().lower()
    if not NAME.fullmatch(name):
        raise ToolError("a web address's name is a short word: letters, numbers and _ (like crm or n8n)")
    return name


def check_url(url: str) -> str:
    """https:// anywhere; http:// only to this computer or your home network (a self-hosted n8n)."""
    url = str(url or "").strip()
    u = urlparse(url)
    if u.scheme not in ("https", "http") or not u.hostname:
        raise ToolError("the web address must start with https://")
    if u.username or u.password:
        raise ToolError("put a password in the secret, not in the address")
    if u.scheme == "http" and not local(u.hostname):
        raise ToolError("use https:// (http:// is only for this computer or your home network)")
    return url


def local(host: str) -> bool:
    if host == "localhost" or host.endswith((".local", ".lan", ".localhost", ".internal")):
        return True
    try:
        ip = ip_address(host)
    except ValueError:
        return "." not in host  # a name on your network, like http://n8n:5678 in Docker
    return ip.is_private or ip.is_loopback


def names() -> list[str]:
    """The web addresses that are set up: in the vault, or as WEBHOOK_<NAME>_URL in .env."""
    from walaa.core import envfile, settings, vault

    found = {k.split(":", 1)[1] for k in vault._items() if k.startswith("webhook:")}
    settings.load_env()
    try:
        saved = envfile.read()
    except Exception:  # noqa: BLE001 - no .env file is fine
        saved = {}
    for var in [*os.environ, *saved]:
        if m := re.fullmatch(r"WEBHOOK_([A-Z][A-Z0-9_]{0,29})_URL", var):
            found.add(m.group(1).lower())
    return sorted(n for n in found if NAME.fullmatch(n))


def status() -> list[dict]:
    from walaa.core import vault

    out = []
    for n in names():
        url = vault.get(url_key(n)) or ""
        host = urlparse(url).hostname or ""
        out.append(
            {
                "name": n,
                "host": host,  # where it goes, without the path (which may hold a token)
                "secret": bool(vault.get(secret_key(n))),
                "env": vault.env_name(url_key(n)),
                "fromEnv": (vault.info(url_key(n)) or {}).get("from") != "vault",
            }
        )
    return out


def save(name: str, url: str, secret: str | None = None):
    from walaa.core import vault

    name = name_of(name)
    vault.put(url_key(name), check_url(url))
    if secret is not None:
        if secret.strip():
            vault.put(secret_key(name), secret.strip())
        else:
            vault.delete(secret_key(name))
    return name


def forget(name: str):
    from walaa.core import vault

    name = name_of(name)
    vault.delete(url_key(name))
    vault.delete(secret_key(name))


def ready() -> tuple[bool, str]:
    if not names():
        return False, "add a web address in Settings → Tools → Web addresses (n8n, Make, Zapier or your own server)"
    return True, ""


def address(name: str) -> str:
    from walaa.core import vault

    url = vault.get(url_key(name))
    if not url:
        have = ", ".join(names()) or "none yet"
        raise ToolError(f"there's no web address called “{name}” (set up: {have}); add it in Settings → Tools")
    return check_url(url)


def body_of(values: dict) -> bytes:
    data = values.get("data")
    if data is None:
        data = values.get("text")
    if data is None:
        raise ToolError("there's nothing to send: give it data (a value, like data = offers)")
    body = {
        "bloc": str(values.get("bloc") or ""),
        "run": str(values.get("run") or ""),
        "about": str(values.get("about") or ""),
        "data": data,
        "sent": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    raw = json.dumps(body, ensure_ascii=False, default=str).encode("utf-8")
    if len(raw) > MAX_BODY:
        raise ToolError(f"that's {len(raw) // 1000} KB; a send may have at most {MAX_BODY // 1000} KB")
    return raw


def question(values: dict) -> str:
    name = name_of(values.get("hook"))
    try:
        host = urlparse(address(name)).hostname
    except ToolError:
        host = "?"
    data = values.get("data", values.get("text"))
    count = f"{len(data)} rows" if isinstance(data, list) else "this"
    shown = json.dumps(data, ensure_ascii=False, default=str)
    shown = shown if len(shown) <= 600 else shown[:600] + "…"
    about = f" ({values['about']})" if values.get("about") else ""
    return f"Send {count}{about} to your web address “{name}” ({host})?\n\n{shown}"


def send(values: dict) -> dict:
    from walaa.core import vault

    name = name_of(values.get("hook"))
    url = address(name)
    raw = body_of(values)
    headers = {"Content-Type": "application/json; charset=utf-8", "User-Agent": "Walaa"}
    if secret := vault.get(secret_key(name)):
        headers["X-Walaa-Secret"] = secret
    try:
        r = httpx.post(url, content=raw, headers=headers, timeout=TIMEOUT, follow_redirects=False)
    except httpx.HTTPError as e:
        raise ToolError(f"the web address “{name}” didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        raise ToolError(f"the web address “{name}” said no ({r.status_code})")
    answer = r.text[:500]
    try:
        answer = r.json()
    except ValueError:
        pass
    return {"sent": True, "hook": name, "host": urlparse(url).hostname, "status": r.status_code, "answer": answer}


register(
    Tool(
        "webhook",
        "Web address",
        "Send a run's data as JSON to a web address you set up (n8n, Make, Zapier, your server). Every send waits for your yes.",
        ready,
    ).add(
        Action(
            "send",
            "send data to one of your web addresses",
            {
                "hook": "the name of your web address (default: default)",
                "data": "what to send (a value, like offers)",
                "about": "a few words about it (optional)",
                "bloc": "which bloc it came from (optional)",
                "run": "which run it came from (optional)",
            },
            send,
            required=("data",),
            risky=True,
            question=question,
        )
    )
)
