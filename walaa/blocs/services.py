"""Services: values you set once and many blocs use, like NiFi's parameter contexts.

A service is a JSON file, data/services/<name>.json:

    {"name": "pictures", "title": "My pictures", "about": "Where the shop's photos are",
     "fields": [{"key": "folder", "kind": "folder", "value": "pictures/shop", "about": "The photos"},
                {"key": "model", "kind": "model", "value": "qwen2.5:7b"}]}

A bloc says `use service pictures` at its top, then reads `pictures.folder` anywhere a value goes.
Change the folder in the service and every bloc that uses it follows.

A plugin can bring services (services/<name>.json in it): they are there once it is installed, and a
service of yours with the same name wins. Services keep folders, names and models, never passwords,
tokens or keys: those go in Settings, where they are kept safe.
"""

import json
import re
from pathlib import Path

from walaa import DATA

SERVICES = DATA / "services"
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
KEY_RE = re.compile(r"^[A-Za-z_]\w{0,39}$")
SECRET_RE = re.compile(r"pass(word)?|secret|token|api_?key|private|credential", re.IGNORECASE)
KINDS = ("text", "number", "yes/no", "folder", "file", "picture", "list", "note", "sheet", "model")
MOST_FIELDS = 40


class ServiceError(ValueError):
    pass


def clean(data: dict, name: str = "") -> dict:
    """A service as Walaa keeps it, checked: a name, a title, what it is for, and its fields."""
    if not isinstance(data, dict):
        raise ServiceError("a service is a JSON object")
    name = str(name or data.get("name") or "").strip()
    if not NAME_RE.match(name):
        raise ServiceError("a service's name is small letters, digits and _, starting with a letter, like pictures")
    fields, seen = [], set()
    for f in data.get("fields") or []:
        if not isinstance(f, dict):
            raise ServiceError("each field is an object with a key, a kind and a value")
        key = str(f.get("key") or "").strip()
        if not key:
            continue
        if not KEY_RE.match(key):
            raise ServiceError(f"a field's key is one word, like folder (not “{key[:40]}”)")
        if key == "count":  # shop.count is how many fields the service has, in Bloc
            raise ServiceError("count is a word Bloc keeps for itself (shop.count): call it copies, or how_many")
        if key in seen:
            raise ServiceError(f"{key} is in the service twice")
        if SECRET_RE.search(key):
            raise ServiceError(f"{key}: a service keeps folders, names and models, not passwords or keys (Settings keeps those)")
        kind = str(f.get("kind") or "text").strip().lower()
        if kind not in KINDS:
            raise ServiceError(f"{key}: its kind is {', '.join(KINDS)}")
        seen.add(key)
        fields.append(
            {
                "key": key,
                "kind": kind,
                "value": str(f.get("value") if f.get("value") is not None else "")[:2000],
                "about": str(f.get("about") or "").strip()[:300],
            }
        )
    if len(fields) > MOST_FIELDS:
        raise ServiceError(f"a service has at most {MOST_FIELDS} fields")
    return {
        "name": name,
        "title": str(data.get("title") or name).strip()[:60],
        "about": str(data.get("about") or "").strip()[:300],
        "fields": fields,
    }


def _read(path: Path, plugin: str = "") -> dict | None:
    try:
        s = clean(json.loads(path.read_text(encoding="utf-8")), path.stem)
    except (OSError, ValueError):
        return None
    return {**s, "plugin": plugin} if plugin else s


def _from_plugins() -> dict:
    from walaa.core.plugins import PLUGINS

    out = {}
    if PLUGINS.is_dir():
        for d in sorted(PLUGINS.iterdir()):
            folder = d / "services"
            if d.is_dir() and folder.is_dir():
                for p in sorted(folder.glob("*.json")):
                    s = _read(p, d.name)
                    if s and s["name"] not in out:
                        out[s["name"]] = s
    return out


def all_services() -> list:
    """Yours, and the ones your plugins bring (a service of yours with the same name wins)."""
    found = _from_plugins()
    if SERVICES.is_dir():
        for p in sorted(SERVICES.glob("*.json")):
            s = _read(p)
            if s:
                found[s["name"]] = s
    return sorted(found.values(), key=lambda s: s["name"])


def get(name: str) -> dict | None:
    if not NAME_RE.match(name or ""):
        return None
    mine = SERVICES / f"{name}.json"
    return _read(mine) if mine.is_file() else _from_plugins().get(name)


def values_of(name: str) -> dict | None:
    """What a bloc reads as pictures.folder: the service's fields as a record, typed by their kind."""
    s = get(name)
    if s is None:
        return None
    out = {}
    for f in s["fields"]:
        v = f["value"]
        if f["kind"] == "yes/no":
            out[f["key"]] = v.strip().lower() in ("yes", "true", "1", "on", "نعم")
        elif f["kind"] == "number":
            try:
                n = float(v.replace(",", "."))
                out[f["key"]] = int(n) if n.is_integer() else n
            except ValueError:
                out[f["key"]] = v
        else:
            out[f["key"]] = v
    return out


def save(name: str, data: dict) -> dict:
    s = clean(data, name)
    SERVICES.mkdir(parents=True, exist_ok=True)
    (SERVICES / f"{s['name']}.json").write_text(json.dumps(s, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return s


def delete(name: str) -> bool:
    """Moves your service to the trash (a plugin's own comes back while the plugin is installed)."""
    from walaa.core.store import to_trash

    p = SERVICES / f"{name}.json"
    if NAME_RE.match(name or "") and p.is_file():
        to_trash(p, "service", name)
        return True
    return False


def read_in(text: str, names: list | None = None) -> list:
    """The services a bloc reads, as pictures.folder, with or without “use service” (every
    service on this computer is known to every bloc). A tool's name (use tool pictures.describe)
    and comments don't count."""
    from walaa.blocs.lang import strip_comment

    if names is None:
        names = [s["name"] for s in all_services()]
    code = "\n".join(
        re.sub(r"\buse\s+tool\s+\w+\.\w+", "", strip_comment(x), flags=re.IGNORECASE)
        for x in text.replace("\r\n", "\n").split("\n")
    )
    return [n for n in names if re.search(r"(?<![\w.])" + re.escape(n) + r"\.\w", code)]


def used_by(name: str) -> list:
    """The saved blocs that read the service <name> (pictures.folder, or use service pictures)."""
    from walaa.blocs import lang as bloc

    out = []
    for p in sorted(bloc.BLOCS.glob("*.bloc")) if bloc.BLOCS.is_dir() else []:
        try:
            text = p.read_text(encoding="utf-8")
        except OSError:
            continue
        said = re.search(r"^\s*use\s+service\s+" + re.escape(name) + r"\s*$", text, re.MULTILINE | re.IGNORECASE)
        if said or read_in(text, [name]):
            out.append(p.stem)
    return out
