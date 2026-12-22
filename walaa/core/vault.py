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
}


class VaultError(Exception):
    pass


def env_name(name: str) -> str | None:
    """The environment variable for a key: connector:news -> CONNECTOR_NEWS_KEY."""
    if name in ENV_NAMES:
        return ENV_NAMES[name]
    m = re.fullmatch(r"connector:([a-z][a-z0-9_]{1,29})", name or "")
    return f"CONNECTOR_{m.group(1).upper()}_KEY" if m else None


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


def put(name: str, value: str):
    value = (value or "").strip()
    if not value:
        raise VaultError("empty value")
    raw = value.encode("utf-8")
    sealed = _dpapi(raw, True) if encrypted() else raw
    items = _items()
    items[name] = {
        "data": base64.b64encode(sealed).decode("ascii"),
        "protected": encrypted(),
        "hint": value[-4:] if len(value) >= 12 else "",
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    _save(items)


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
    items = _items()
    if name not in items:
        return False
    del items[name]
    _save(items)
    return True
