"""The Chrome extension as a store item: download it, see that it is connected, and choose what it
may do and where.

Two locks, both needed: Walaa's (here) says what the extension may do at all, teach by recording,
read a page, and on which sites; Chrome's says which sites it may touch, and Chrome asks you for
each one in the extension's popup (optional host permissions: nothing is allowed by default). The
extension follows Walaa's policy, and Walaa checks it again when a recording or a page arrives, so
an old or changed extension can't go around it."""

import io
import json
import re
import threading
import time
import zipfile

from walaa import DATA, ROOT
from walaa.core import settings
from walaa.core.store import read_json, write_json

FOLDER = ROOT / "extension"
STORE = FOLDER / "store"  # the Chrome Web Store listing, for you: not part of the package
HELLO = DATA / "extension.json"
HOST = re.compile(r"^(?=.{1,253}$)([a-z0-9-]{1,63}\.)*[a-z0-9-]{1,63}(:\d{1,5})?$")
MAX_SITES = 100
QUIET_S = 120  # the extension says hello at least this often while Chrome is open
_WRITING = threading.Lock()  # two hellos at once (install and popup) write one after the other


class ExtensionError(ValueError):
    pass


def manifest() -> dict | None:
    try:
        return json.loads((FOLDER / "manifest.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None  # not in this install (the Docker image has it; a pip install may not)


def policy() -> dict:
    p = settings.load()["extension"]
    return {"teach": bool(p.get("teach", True)), "read": bool(p.get("read", True)), "sites": list(p.get("sites") or [])}


def site_of(text: str) -> str:
    """ "https://www.Shop.com/x" or "shop.com" -> "shop.com" (www. and the path go)."""
    t = str(text or "").strip().lower()
    t = re.sub(r"^[a-z*]+://", "", t).split("/")[0].split("?")[0]
    t = t.removeprefix("www.").removeprefix("*.")
    if not HOST.match(t):
        raise ExtensionError(f"“{str(text)[:80]}” isn't a site: write it like shop.com")
    return t


def set_policy(teach: bool | None = None, read: bool | None = None, sites: list | None = None) -> dict:
    p = policy()
    if teach is not None:
        p["teach"] = bool(teach)
    if read is not None:
        p["read"] = bool(read)
    if sites is not None:
        clean = list(dict.fromkeys(site_of(s) for s in sites if str(s).strip()))
        if len(clean) > MAX_SITES:
            raise ExtensionError(f"at most {MAX_SITES} sites")
        p["sites"] = clean
    settings.update("extension", **p)
    return p


def site_allowed(host: str, p: dict | None = None) -> bool:
    """A site Walaa lets the extension work on (any, when the list is empty)."""
    p = p or policy()
    if not p["sites"]:
        return True
    h = str(host or "").lower().split(":")[0].removeprefix("www.")
    return any(h == s.split(":")[0] or h.endswith("." + s.split(":")[0]) for s in p["sites"])


def check(ability: str, hosts: list) -> str | None:
    """Why Walaa refuses what the extension sent (None: it may). ability: teach or read."""
    p = policy()
    if not p[ability]:
        what = "Teaching in Chrome" if ability == "teach" else "Reading a page from Chrome"
        return f"{what} is turned off in Walaa (Tools → Sites & extension)"
    bad = [h for h in hosts if h and not site_allowed(h, p)]
    if bad:
        return f"Walaa doesn't let the extension work on {', '.join(sorted(set(bad))[:5])}: add it in Tools → Sites & extension"
    return None


def hello(version: str, granted: list, ext_id: str = "") -> dict:
    """The extension says it is there: its version, the sites Chrome lets it touch and its id (the
    app's pages talk to it by that id, for Find by picture's page reading)."""
    v = str(version or "")[:20]
    ext_id = ext_id if re.fullmatch(r"[a-p]{32}", ext_id or "") else ""
    sites = []
    for g in (granted or [])[:MAX_SITES]:
        try:
            sites.append(site_of(g))
        except ExtensionError:
            continue
    with _WRITING:
        write_json(HELLO, {"version": v, "at": time.time(), "granted": sorted(set(sites)), "id": ext_id})
    return status()


def status() -> dict:
    """What the store card shows: the version here, the one in Chrome, connected or not, the policy."""
    m = manifest() or {}
    seen = read_json(HELLO, {}) or {}
    at = seen.get("at")
    return {
        "version": m.get("version"),
        "available": bool(m),
        "installed": seen.get("version") or None,
        "lastSeen": at,
        "connected": bool(at and time.time() - at < QUIET_S * 2.5),
        "granted": seen.get("granted") or [],
        "id": seen.get("id") or None,
        "outdated": bool(seen.get("version") and m.get("version") and seen["version"] != m["version"]),
        "policy": policy(),
        "paired": _paired_id(),
    }


def _paired_id() -> str | None:
    """The extension id of the one Chrome that does runs (skills/chrome.py), or None."""
    from walaa.skills import chrome

    p = chrome.paired()
    return p["id"] if p else None


def package(for_store: bool = False) -> tuple[str, bytes]:
    """The extension as a .zip: to load in Chrome (unzip, Load unpacked), or for the Web Store
    (manifest.json at the top, without the listing notes)."""
    m = manifest()
    if not m:
        raise ExtensionError("the extension isn't part of this install: get it from the Walaa repository")
    buf = io.BytesIO()
    top = "" if for_store else "walaa-extension/"
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(FOLDER.rglob("*")):
            if not f.is_file() or STORE in f.parents or f.name.startswith("."):
                continue
            z.write(f, top + f.relative_to(FOLDER).as_posix())
    return f"walaa-extension-{m.get('version', '0')}.zip", buf.getvalue()
