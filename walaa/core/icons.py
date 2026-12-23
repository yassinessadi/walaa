"""Icons for tools, connectors and accounts: brand logos that come with Walaa, or your own file.

Brand logos are a picked set from Simple Icons (CC0, simpleicons.org) in walaa/icons/brands.json,
made by `npm run brand-icons` in frontend/. Nothing is ever fetched from the internet (no
favicons). A connector names its logo in its file ("icon": "github"); built-in tools have theirs
below. You can choose another logo for any tool, or give it your own SVG or PNG (Tools → a tool
→ Icon): kept in data/icons/, cleaned first so a picture can't carry a script.
"""

import base64
import json
import re
import xml.etree.ElementTree as ET
from functools import lru_cache

from walaa import DATA, ROOT

BRANDS_FILE = ROOT / "walaa" / "icons" / "brands.json"
MINE = DATA / "icons"
SLUG_RE = re.compile(r"^[a-z0-9]{1,40}$")
NAME_RE = re.compile(r"^[a-z0-9][a-z0-9_\-:]{0,79}$")
MAX_SVG = 64 * 1024
MAX_PNG = 256 * 1024
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"

# Built-in tools: their logo (the others keep their drawn icon in the app).
BUILT_IN = {
    "youtube": "youtube",
    "gmail": "gmail",
    "gsheets": "googlesheets",
    "channel": "telegram",
    "discord": "discord",
}

SVG = "http://www.w3.org/2000/svg"
# What a picture may hold: shapes, groups, gradients and masks. No scripts, links, images,
# fonts, foreign HTML or animation.
ELEMENTS = {
    "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs", "title", "desc",
    "lineargradient", "radialgradient", "stop", "clippath", "mask", "symbol",
}  # fmt: skip
ATTRIBUTES = {
    "viewbox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
    "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
    "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "stroke-opacity", "opacity", "transform",
    "id", "class", "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform", "spreadmethod",
    "fx", "fy", "clip-path", "clip-rule", "clippathunits", "mask", "maskunits", "maskcontentunits",
    "preserveaspectratio", "version", "style", "color", "display", "visibility",
}  # fmt: skip
SAFE_URL = re.compile(r"url\(\s*#[\w\-]+\s*\)")  # only url(#an-id-in-this-picture)


class IconError(Exception):
    """Something the person can fix: said plainly."""


@lru_cache(maxsize=1)
def _brands() -> dict:
    try:
        return json.loads(BRANDS_FILE.read_text(encoding="utf-8"))["icons"]
    except (OSError, ValueError, KeyError):
        return {}


def brand(slug: str) -> dict | None:
    """A logo that comes with Walaa: {slug, title, hex, path}, or None."""
    data = _brands().get(slug or "")
    return {"slug": slug, **data} if data else None


def search(q: str = "", limit: int = 60) -> list:
    """Logos whose name or title has these words, for the picker."""
    words = q.lower().split()
    found = []
    for slug, data in _brands().items():
        title = data["title"].lower()
        text = f"{slug} {title}"
        if all(w in text for w in words):
            # names that start with what you typed first: "git" finds GitHub before DigitalOcean
            first = 0 if not words or slug.startswith(words[0]) or title.startswith(words[0]) else 1
            found.append((first, slug, data))
    return [{"slug": slug, **data} for _, slug, data in sorted(found, key=lambda x: (x[0], x[1]))[:limit]]


def brand_svg(slug: str) -> str:
    b = brand(slug)
    if not b:
        raise IconError(f"no logo called “{slug}”")
    title = b["title"].replace("&", "&amp;").replace("<", "&lt;")
    return f'<svg xmlns="{SVG}" viewBox="0 0 24 24" fill="#{b["hex"]}"><title>{title}</title><path d="{b["path"]}"/></svg>'


# --- your own choices and files ---


def _check_name(name: str) -> str:
    if not NAME_RE.match(name or ""):
        raise IconError("a tool name is small letters, digits, _ or -")
    return name


def _chosen() -> dict:
    try:
        return json.loads((MINE / "chosen.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save_chosen(data: dict):
    from walaa.core.store import write_json

    MINE.mkdir(parents=True, exist_ok=True)
    write_json(MINE / "chosen.json", data)


def _file_of(name: str):
    for ext in ("svg", "png"):
        f = MINE / f"{name.replace(':', '__')}.{ext}"
        if f.is_file():
            return f
    return None


def of(name: str, default: str = "") -> dict | None:
    """The icon to show for a tool (or "account:<name>"): your file, your chosen logo, its own logo, or None."""
    f = _file_of(name) if NAME_RE.match(name or "") else None
    if f:
        return {"kind": "file", "url": f"/icons/mine/{name}?v={int(f.stat().st_mtime)}", "mine": True}
    chosen = _chosen().get(name)
    slug = chosen or default or BUILT_IN.get(name, "")
    b = brand(slug)
    return {"kind": "brand", **b, "mine": bool(chosen)} if b else None


def choose(name: str, slug: str) -> dict | None:
    _check_name(name)
    if not brand(slug):
        raise IconError(f"no logo called “{slug}”: pick one from the list, or give your own file")
    _remove_file(name)
    _save_chosen({**_chosen(), name: slug})
    return of(name)


def clean_svg(raw: bytes) -> bytes:
    """Your SVG with only shapes and colors kept, or IconError. Scripts, links and events go."""
    if len(raw) > MAX_SVG:
        raise IconError("that SVG is too big (at most 64 KB)")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise IconError("that SVG isn't UTF-8 text") from None
    if re.search(r"<!(DOCTYPE|ENTITY)", text, re.I):
        raise IconError("that SVG has a DOCTYPE or ENTITY: save it again as plain SVG")
    try:
        root = ET.fromstring(text)
    except ET.ParseError:
        raise IconError("that isn't an SVG picture") from None
    if _local(root.tag) != "svg":
        raise IconError("that isn't an SVG picture")
    ET.register_namespace("", SVG)
    _clean(root)
    return ET.tostring(root, encoding="utf-8")


def _local(tag) -> str:
    return str(tag).rsplit("}", 1)[-1].lower() if isinstance(tag, str) else ""


def _clean(el):
    for child in list(el):
        if _local(child.tag) in ELEMENTS:
            _clean(child)
        else:
            el.remove(child)
    for attr in list(el.attrib):
        name, value = _local(attr), el.attrib[attr]
        bad_url = "url(" in value.lower() and not all(SAFE_URL.fullmatch(u) for u in re.findall(r"url\([^)]*\)", value))
        if name not in ATTRIBUTES or bad_url or re.search(r"javascript:|expression|@import|<", value, re.I):
            del el.attrib[attr]


def upload(name: str, data_b64: str) -> dict | None:
    """Your own picture for a tool: an SVG (cleaned) or a PNG, sent as base64."""
    _check_name(name)
    try:
        raw = base64.b64decode(data_b64.split(",", 1)[-1], validate=True)
    except ValueError:
        raise IconError("the picture didn't arrive whole: try again") from None
    if raw.startswith(PNG_MAGIC):
        if len(raw) > MAX_PNG:
            raise IconError("that PNG is too big (at most 256 KB): a small square picture is best")
        body, ext = raw, "png"
    elif b"<svg" in raw[:2048].lower():
        body, ext = clean_svg(raw), "svg"
    else:
        raise IconError("give an SVG or PNG picture")
    _remove_file(name)
    MINE.mkdir(parents=True, exist_ok=True)
    (MINE / f"{name.replace(':', '__')}.{ext}").write_bytes(body)
    chosen = _chosen()
    if chosen.pop(name, None):
        _save_chosen(chosen)
    return of(name)


def _remove_file(name: str):
    f = _file_of(name)
    if f:
        f.unlink()


def reset(name: str, default: str = "") -> dict | None:
    """Back to the tool's own icon."""
    _check_name(name)
    _remove_file(name)
    chosen = _chosen()
    if chosen.pop(name, None):
        _save_chosen(chosen)
    return of(name, default)


def mine_file(name: str):
    """Your picture for a tool, to serve: (bytes, media type) or None."""
    if not NAME_RE.match(name or ""):
        return None
    f = _file_of(name)
    if not f:
        return None
    return f.read_bytes(), "image/svg+xml" if f.suffix == ".svg" else "image/png"
