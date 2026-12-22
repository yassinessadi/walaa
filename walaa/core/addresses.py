"""The web addresses and model files the built-in tools use, in one list you can change.

The defaults are in walaa/addresses.json (one line each, with what it is for). When an API
moves or a newer model comes out, change the address in Tools → Addresses: it is kept in
data/addresses.json and wins over the default, and Reset brings the default back. No code
changes, and an update of Walaa never overwrites yours.

Safety: only https:// addresses (http:// only on this computer), and an address keeps the
same {placeholders} as its default. Addresses marked sendsKey get your key or sign-in, so the
Tools page says so before you change one. Only the owner can change them."""

import json
import re
from urllib.parse import urlsplit

from walaa import DATA, ROOT

DEFAULTS_FILE = ROOT / "walaa" / "addresses.json"
LOCAL_HOSTS = ("localhost", "127.0.0.1", "[::1]", "::1", "host.docker.internal")
_cache: dict = {}


class AddressError(ValueError):
    """The address can't be used; the message says why."""


def mine_file():
    return DATA / "addresses.json"


def defaults() -> dict:
    if "defaults" not in _cache:
        _cache["defaults"] = json.loads(DEFAULTS_FILE.read_text(encoding="utf-8"))["addresses"]
    return _cache["defaults"]


def mine() -> dict:
    """Your changes: name -> address."""
    f = mine_file()
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    got = data.get("addresses") if isinstance(data, dict) else None
    return {k: v for k, v in (got or {}).items() if k in defaults() and isinstance(v, str)}


def url(name: str) -> str:
    """The address to use now: yours if you changed it, else the default."""
    if name not in defaults():
        raise KeyError(f"no address called {name} in walaa/addresses.json")
    return mine().get(name) or defaults()[name]["url"]


def check(name: str, value: str) -> str:
    if name not in defaults():
        raise AddressError(f"there's no address called {name}")
    value = str(value or "").strip()
    parts = urlsplit(value)
    if not (parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in LOCAL_HOSTS)) or not parts.hostname:
        raise AddressError("it must start with https:// (or http://localhost for something on this computer)")
    if parts.username or parts.password or parts.fragment or any(c.isspace() for c in value):
        raise AddressError("just the address, without a password, # or spaces")
    want = set(re.findall(r"\{(\w+)\}", defaults()[name]["url"]))
    have = set(re.findall(r"\{(\w+)\}", value))
    if want != have:
        raise AddressError(
            f"keep {', '.join('{' + w + '}' for w in sorted(want)) or 'no {placeholders}'} in it, like the default"
        )
    return value


def _save(changes: dict):
    from walaa.core.store import write_json

    write_json(mine_file(), {"version": 1, "addresses": dict(sorted(changes.items()))})


def set_url(name: str, value: str) -> dict:
    value = check(name, value)
    changes = mine()
    if value == defaults()[name]["url"]:
        changes.pop(name, None)
    else:
        changes[name] = value
    _save(changes)
    return listing()


def reset(name: str) -> dict:
    changes = mine()
    changes.pop(name, None)
    _save(changes)
    return listing()


def listing() -> dict:
    changes = mine()
    rows = [
        {
            "name": name,
            "group": d.get("group", "More"),
            "about": d.get("about", ""),
            "default": d["url"],
            "url": changes.get(name) or d["url"],
            "changed": name in changes,
            "sendsKey": bool(d.get("sendsKey")),
        }
        for name, d in defaults().items()
    ]
    return {"addresses": rows}
