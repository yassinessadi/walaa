"""Keys and tokens typed in the dashboard, kept encrypted on this computer.

On Windows they are encrypted with DPAPI, tied to your Windows account: another
user of this PC, or someone who copies the file to another computer, can't read
them. Elsewhere the file is readable only by you (chmod 600) but not encrypted,
and the dashboard says so.

The dashboard can save, replace or remove a key, but it can never read one back:
only the last 4 characters are shown.

A key can also come from the environment or the .env file next to Walaa (handy with
Docker): ANTHROPIC_API_KEY, TELEGRAM_BOT_TOKEN, TMDB_API_KEY, CONNECTOR_NEWS_KEY…
(ENV_NAMES below). A key saved in the dashboard wins; .env is plain text, so the vault
stays the safer place on a computer you share."""

import base64
import ctypes
import os
import re
import sys
from datetime import UTC, datetime

from walaa import DATA
from walaa.core.store import read_json, write_json

VAULT = DATA / "vault.json"
ENTROPY = b"walaa-vault-v1"
CRYPTPROTECT_UI_FORBIDDEN = 0x1


# vault name -> the environment variable that may hold the same key
ENV_NAMES = {
    "claude_key": "ANTHROPIC_API_KEY",
    "openai_key": "OPENAI_API_KEY",
    "gemini_key": "GEMINI_API_KEY",
    "telegram_token": "TELEGRAM_BOT_TOKEN",
    "brave_key": "BRAVE_API_KEY",
    "tmdb_key": "TMDB_API_KEY",
    "youtube_key": "YOUTUBE_API_KEY",
    "discord_webhook": "DISCORD_WEBHOOK_URL",
    "google_client_id": "GOOGLE_CLIENT_ID",
    "google_client_secret": "GOOGLE_CLIENT_SECRET",
    "google_refresh_token": "GOOGLE_REFRESH_TOKEN",
    "vision_key": "GOOGLE_VISION_KEY",
}


class VaultError(Exception):
    pass


def env_name(name: str) -> str | None:
    """The environment variable for a key: connector:news -> CONNECTOR_NEWS_KEY."""
    if name in ENV_NAMES:
        return ENV_NAMES[name]
    m = re.fullmatch(r"connector:([a-z][a-z0-9_]{1,29})", name or "")
    if m:
        return f"CONNECTOR_{m.group(1).upper()}_KEY"
    m = re.fullmatch(r"account:([a-z][a-z0-9_]{1,29}):(client_id|client_secret|refresh_token|access_token)", name or "")
    if m:  # an account you added (walaa/core/connections.py): ACCOUNT_GITHUB_CLIENT_ID
        return f"ACCOUNT_{m.group(1).upper()}_{m.group(2).upper()}"
    m = re.fullmatch(r"webhook(_secret)?:([a-z][a-z0-9_]{0,29})", name or "")  # your web addresses
    return f"WEBHOOK_{m.group(2).upper()}_{'SECRET' if m.group(1) else 'URL'}" if m else None


def from_env(name: str) -> str | None:
    var = env_name(name)
    if not var:
        return None
    from walaa.core import settings

    settings.load_env()
    return (os.environ.get(var) or "").strip() or None


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _blob(data: bytes):
    buf = ctypes.create_string_buffer(data, len(data))
    return _Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), buf


def _dpapi(data: bytes, protect: bool) -> bytes:
    crypt32, kernel32 = ctypes.windll.crypt32, ctypes.windll.kernel32
    fn = crypt32.CryptProtectData if protect else crypt32.CryptUnprotectData
    fn.argtypes = [
        ctypes.POINTER(_Blob),
        ctypes.c_wchar_p,
        ctypes.POINTER(_Blob),
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.POINTER(_Blob),
    ]
    fn.restype = ctypes.c_int
    kernel32.LocalFree.argtypes = [ctypes.c_void_p]
    data_in, keep1 = _blob(data)
    entropy, keep2 = _blob(ENTROPY)
    out = _Blob()
    ok = fn(
        ctypes.byref(data_in),
        "Walaa" if protect else None,
        ctypes.byref(entropy),
        None,
        None,
        CRYPTPROTECT_UI_FORBIDDEN,
        ctypes.byref(out),
    )
    if not ok:
        raise VaultError("Windows couldn't " + ("encrypt" if protect else "decrypt") + " the key")
    try:
        return ctypes.string_at(out.pbData, out.cbData)
    finally:
        kernel32.LocalFree(ctypes.cast(out.pbData, ctypes.c_void_p))


def encrypted() -> bool:
    return sys.platform == "win32"


def _items() -> dict:
    data = read_json(VAULT, None)
    return data.get("items", {}) if isinstance(data, dict) else {}


def _save(items: dict):
    write_json(VAULT, {"version": 1, "items": items})
    if not encrypted():
        os.chmod(VAULT, 0o600)


def to_env_file() -> bool:
    from walaa.core import settings

    return settings.keys_store() == "env"


def put(name: str, value: str):
    value = (value or "").strip()
    if not value:
        raise VaultError("empty value")
    var = env_name(name)
    if var and to_env_file():  # you chose the .env file in Setup: it goes there, in plain text
        from walaa.core import envfile

        try:
            envfile.write(var, value)
        except envfile.EnvFileError as e:
            raise VaultError(str(e)) from e
        if name in _items():
            delete(name)
        return
    items = _items()
    items[name] = _sealed(value, value.encode("utf-8"))
    _save(items)


def _sealed(value: str, raw: bytes) -> dict:
    sealed = _dpapi(raw, True) if encrypted() else raw
    return {
        "data": base64.b64encode(sealed).decode("ascii"),
        "protected": encrypted(),
        "hint": value[-4:] if len(value) >= 12 else "",
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
    }


def get(name: str) -> str | None:
    """The key saved in the dashboard; without one, the one in the environment or .env."""
    item = _items().get(name)
    if not item:
        return from_env(name)
    try:
        raw = base64.b64decode(item["data"])
        if item.get("protected"):
            if not encrypted():
                return None
            raw = _dpapi(raw, False)
        return raw.decode("utf-8")
    except (VaultError, ValueError, KeyError):
        return None  # encrypted by another Windows account, or damaged


SECRET_SHAPES = re.compile(
    r"(?i)((?:api[_-]?key|token|secret|password|passwd|authorization)\s*[=:]\s*[\"']?(?:bearer\s+)?|bearer\s+)"
    r"[^\s\"'&,;]{6,}"
)


def scrub(text: str) -> str:
    """Text safe for a log or an error: every saved key, and anything shaped like one, as •••."""
    text = str(text)
    for name in _items():
        value = get(name)
        if value and len(value) >= 6:
            text = text.replace(value, "•••")
    return SECRET_SHAPES.sub(lambda m: m.group(1) + "•••", text)


def info(name: str) -> dict | None:
    """What the dashboard may know about a key: that it exists, where from, and its last 4 characters."""
    item = _items().get(name)
    if not item:
        value = from_env(name)
        if not value:
            return None
        return {"hint": value[-4:] if len(value) >= 12 else "", "at": None, "protected": False, "from": env_name(name)}
    return {
        "hint": item.get("hint", ""),
        "at": item.get("at"),
        "protected": bool(item.get("protected")),
        "from": "vault",
    }


def delete(name: str) -> bool:
    """Forget a key: from the vault, and from the .env file Setup writes (never from .env lines you wrote)."""
    removed = False
    var = env_name(name)
    if var and to_env_file():
        from walaa.core import envfile

        removed = envfile.remove(var)
    items = _items()
    if name not in items:
        return removed
    del items[name]
    _save(items)
    return True


def move_all(to: str) -> int:
    """Move every key that has a .env name to "env" (the .env file) or back to "vault". How many moved."""
    from walaa.core import envfile

    moved = 0
    if to == "env":
        for name in list(_items()):
            var = env_name(name)
            value = get(name)
            if var and value:
                envfile.write(var, value)
                delete_from_vault(name)
                moved += 1
    else:
        saved = envfile.read()
        for name, var in [(n, env_name(n)) for n in [*ENV_NAMES, *connector_names(saved)]]:
            if var and saved.get(var):
                value = saved[var]
                items = _items()
                raw = value.encode("utf-8")
                items[name] = _sealed(value, raw)
                _save(items)
                envfile.remove(var)
                moved += 1
    return moved


def connector_names(saved: dict) -> list[str]:
    """The vault names of connector keys and web addresses kept in a .env file."""
    out = [f"connector:{m.group(1).lower()}" for k in saved if (m := re.fullmatch(r"CONNECTOR_([A-Z][A-Z0-9_]{1,29})_KEY", k))]
    for k in saved:
        if m := re.fullmatch(r"ACCOUNT_([A-Z][A-Z0-9_]{1,29})_(CLIENT_ID|CLIENT_SECRET|REFRESH_TOKEN|ACCESS_TOKEN)", k):
            out.append(f"account:{m.group(1).lower()}:{m.group(2).lower()}")
    for k in saved:
        if m := re.fullmatch(r"WEBHOOK_([A-Z][A-Z0-9_]{0,29})_(URL|SECRET)", k):
            out.append(f"webhook{'_secret' if m.group(2) == 'SECRET' else ''}:{m.group(1).lower()}")
    return out


def delete_from_vault(name: str):
    items = _items()
    if items.pop(name, None) is not None:
        _save(items)
