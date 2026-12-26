"""Plugins: what anyone can add to Walaa as files, without code that runs inside it.

A plugin is a folder (or the same folder as a .zip):

    my_plugin/
      plugin.json          who it is and the tools it adds (below)
      connectors/*.json    web APIs, the same files as Tools → Make a connector
      blocs/*.bloc         its logic, in the Bloc language (docs/BLOC.md)
      skills/<name>/       skills: skill.json and SKILL.md, as Walaa writes them
      icon.svg / icon.png  its picture (or "icon": "github", a logo that comes with Walaa)
      README.md            what it does, for people

plugin.json:

    {
      "version": 1,                        the file's format (this is 1)
      "name": "shop_helper", "title": "Shop helper", "release": "1.0.0",
      "about": "…", "author": "…", "homepage": "https://…",
      "icon": "shopify",                   a logo's short name, or icon.svg / icon.png in the folder
      "walaa": "0.3.12",                   the oldest Walaa it works with
      "tools": [                           tools whose actions are blocs of this plugin
        {"name": "shop_report", "title": "Shop report", "about": "…",
         "actions": [{"name": "weekly", "about": "…", "bloc": "weekly-report",
                      "params": {"week": "which week"}, "required": ["week"], "kind": "read"}]}
      ]
    }

Nothing in a plugin is Python, so installing one can't run code inside Walaa. Its connectors only
call the addresses in their files; its blocs only use Walaa's tools, so anything that sends, pays,
deletes or publishes still asks you; its skills ask before every click until you change them.
Before installing, Walaa shows what a plugin can reach (worked out from its files, not from what
it says about itself). Installed plugins are kept in data/plugins/<name>/; what each put where is
in data/plugins/<name>/.installed.json, so removing one takes away exactly what it added.
"""

import io
import json
import re
import shutil
import threading
import zipfile
from contextlib import contextmanager
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

from walaa import DATA, ROOT, __version__

PLUGINS = DATA / "plugins"
GALLERY = ROOT / "walaa" / "plugins"
FORMAT = 1
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{1,29}$")
BLOC_NAME_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,59}$")
RELEASE_RE = re.compile(r"^\d{1,4}(\.\d{1,4}){0,2}([-+][\w.]{1,20})?$")
FILE_TYPES = {".json", ".bloc", ".md", ".txt", ".svg", ".png"}
MAX_ZIP = 5 * 1024 * 1024
MAX_UNPACKED = 20 * 1024 * 1024
MAX_FILES = 300
MAX_TOOLS = 20
USES_TOOL = re.compile(r"\buse\s+tool\s+([a-z][a-z0-9_]*)\.([a-z][a-z0-9_]*)")
INSTALLED = ".installed.json"
_CHECKING = threading.Lock()


class PluginError(Exception):
    """Something the person can fix: said plainly."""


def _version_tuple(v: str) -> tuple:
    return tuple(int(x) for x in re.findall(r"\d+", v.split("-")[0].split("+")[0])[:3])


# ------------------------------------------------------------------ reading a plugin


def read_files(source) -> dict:
    """A plugin's files, from a folder or a zip (bytes or a path): {"path/in/plugin": bytes}. Checked for size and shape."""
    if isinstance(source, (bytes, bytearray)):
        return _from_zip(bytes(source))
    path = Path(source)
    if path.is_file() and path.suffix.lower() == ".zip":
        return _from_zip(path.read_bytes())
    if not path.is_dir():
        raise PluginError(f"there's no plugin folder or .zip at {path}")
    files, total = {}, 0
    for f in sorted(path.rglob("*")):
        if f.is_symlink():
            raise PluginError(f"{f.name}: links aren't allowed in a plugin")
        if not f.is_file() or any(part.startswith(".") for part in f.relative_to(path).parts):
            continue
        rel = f.relative_to(path).as_posix()
        _check_path(rel)
        total += f.stat().st_size
        if total > MAX_UNPACKED or len(files) >= MAX_FILES:
            raise PluginError("that plugin is too big (at most 300 files and 20 MB)")
        files[rel] = f.read_bytes()
    return files


def _from_zip(raw: bytes) -> dict:
    if len(raw) > MAX_ZIP:
        raise PluginError("that plugin file is too big (at most 5 MB)")
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
    except zipfile.BadZipFile:
        raise PluginError("that isn't a plugin .zip file") from None
    entries = [i for i in z.infolist() if not i.is_dir()]
    if len(entries) > MAX_FILES or sum(i.file_size for i in entries) > MAX_UNPACKED:
        raise PluginError("that plugin is too big (at most 300 files and 20 MB)")
    names = [i.filename for i in entries]
    # one folder around everything (my_plugin/plugin.json) is fine: it is taken away
    top = {n.split("/", 1)[0] for n in names}
    strip = len(top) == 1 and all("/" in n for n in names) and f"{next(iter(top))}/plugin.json" in names
    files = {}
    for info in entries:
        if (info.external_attr >> 16) & 0o170000 == 0o120000:
            raise PluginError(f"{info.filename}: links aren't allowed in a plugin")
        rel = info.filename.split("/", 1)[1] if strip else info.filename
        if ".." in rel.replace("\\", "/").split("/"):
            raise PluginError(f"{rel}: a file outside the plugin's folder")
        if any(part.startswith(".") for part in rel.split("/")):
            continue  # .DS_Store, .git…: left out
        _check_path(rel)
        data = z.read(info)
        if len(data) != info.file_size:
            raise PluginError(f"{rel}: the file isn't whole")
        files[rel] = data
    return files


def _check_path(rel: str):
    p = PurePosixPath(rel)
    if p.is_absolute() or ".." in p.parts or "\\" in rel or ":" in rel or not rel:
        raise PluginError(f"{rel}: a file outside the plugin's folder")
    if not re.fullmatch(r"[A-Za-z0-9_\-./ ]{1,200}", rel):
        raise PluginError(f"{rel}: use plain letters, digits, - and _ in file names")
    if p.suffix.lower() not in FILE_TYPES:
        raise PluginError(f"{rel}: a plugin holds only .json, .bloc, .md, .txt, .svg and .png files (no code)")


def _text(files: dict, rel: str) -> str:
    try:
        return files[rel].decode("utf-8")
    except UnicodeDecodeError:
        raise PluginError(f"{rel} isn't UTF-8 text") from None


def _json(files: dict, rel: str):
    try:
        return json.loads(_text(files, rel))
    except ValueError as err:
        raise PluginError(f"{rel} isn't valid JSON: {err}") from None


def check(files: dict) -> dict:
    """Everything in a plugin, checked: its manifest, connectors, blocs, skills and tools, and what it can reach.
    Raises PluginError for the first thing wrong."""
    from walaa.blocs import lang as bloc
    from walaa.core import icons
    from walaa.tools import connectors

    if "plugin.json" not in files:
        raise PluginError("a plugin needs a plugin.json at its top")
    m = _json(files, "plugin.json")
    if not isinstance(m, dict):
        raise PluginError("plugin.json is a JSON object")
    fmt = m.get("version", 1)
    if not isinstance(fmt, int) or fmt > FORMAT:
        raise PluginError(f"this plugin was made for a newer Walaa (plugin format {fmt}): update Walaa first")
    name = str(m.get("name") or "")
    if not NAME_RE.match(name):
        raise PluginError("plugin.json: its name is 2 to 30 small letters, digits or _, starting with a letter")
    release = str(m.get("release") or "1.0.0")
    if not RELEASE_RE.match(release):
        raise PluginError("plugin.json: release is a version like 1.0.0")
    need = str(m.get("walaa") or "")
    if need and _version_tuple(need) > _version_tuple(__version__):
        raise PluginError(f"this plugin needs Walaa {need} or newer (this is {__version__}): update Walaa first")
    homepage = str(m.get("homepage") or "").strip()
    if homepage and urlsplit(homepage).scheme != "https":
        raise PluginError("plugin.json: homepage starts with https://")
    icon = str(m.get("icon") or "").strip()
    if icon and icon not in files and not icons.brand(icon.lower()):
        raise PluginError(f"plugin.json: icon “{icon}” is neither a file in the plugin nor a logo that comes with Walaa")

    out = {
        "version": FORMAT,
        "name": name,
        "title": str(m.get("title") or name).strip()[:60],
        "release": release,
        "about": str(m.get("about") or "").strip()[:500],
        "author": str(m.get("author") or "").strip()[:80],
        "homepage": homepage[:300],
        "icon": icon,
        "walaa": need,
        "connectors": [],
        "blocs": [],
        "skills": [],
        "tools": [],
        "services": [],
    }

    # connectors: the same checks as Tools → Make a connector
    for rel in sorted(f for f in files if f.startswith("connectors/") and f.endswith(".json") and f.count("/") == 1):
        try:
            spec = connectors.check(_json(files, rel))
        except connectors.ConnectorError as err:
            raise PluginError(f"{rel}: {err}") from None
        if f"connectors/{spec['name']}.json" != rel:
            raise PluginError(f"{rel}: the file's name must be its connector's name ({spec['name']}.json)")
        out["connectors"].append(spec)

    # skills: a skill.json each (made safe when installed)
    for rel in sorted(f for f in files if f.startswith("skills/") and f.endswith("/skill.json") and f.count("/") == 2):
        sname = rel.split("/")[1]
        if not BLOC_NAME_RE.match(sname):
            raise PluginError(f"{rel}: a skill's folder name is small letters, digits and -")
        skill = _json(files, rel)
        if not isinstance(skill, dict) or not isinstance(skill.get("steps"), list):
            raise PluginError(f"{rel}: a skill has its steps in a list")
        out["skills"].append({"name": sname, "skill": skill})

    # tools whose actions are blocs of this plugin
    tools = m.get("tools") or []
    if not isinstance(tools, list) or len(tools) > MAX_TOOLS:
        raise PluginError(f"plugin.json: tools is a list (at most {MAX_TOOLS})")
    have_blocs = {f[6:-5] for f in files if f.startswith("blocs/") and f.endswith(".bloc") and f.count("/") == 1}
    for i, t in enumerate(tools, 1):
        if not isinstance(t, dict) or not NAME_RE.match(str(t.get("name") or "")):
            raise PluginError(f"plugin.json, tool {i}: its name is 2 to 30 small letters, digits or _")
        actions = []
        for j, a in enumerate(t.get("actions") or [], 1):
            aname = str(a.get("name") or "") if isinstance(a, dict) else ""
            if not re.fullmatch(r"[a-z][a-z0-9_]{0,39}", aname):
                raise PluginError(f"plugin.json, {t['name']} action {j}: its name is small letters, digits or _")
            if a.get("bloc") not in have_blocs:
                raise PluginError(f"plugin.json, {t['name']}.{aname}: “{a.get('bloc')}” isn't a bloc in blocs/")
            params = a.get("params") or {}
            if not isinstance(params, dict) or not all(re.fullmatch(r"[a-z_][a-z0-9_]{0,39}", str(k)) for k in params):
                raise PluginError(f"plugin.json, {t['name']}.{aname}: params are names (small letters) and what each is")
            required = [str(x) for x in a.get("required") or [] if str(x) in params]
            kind = str(a.get("kind") or "read")
            if kind not in ("read", "create", "update", "delete", "send"):
                raise PluginError(f"plugin.json, {t['name']}.{aname}: kind is read, create, update, delete or send")
            alias = str(a.get("alias") or "").strip().lower()
            if alias and not re.fullmatch(r"[a-z][a-z0-9_-]{0,19}", alias):  # as registry.ALIAS_RE
                raise PluginError(f"plugin.json, {t['name']}.{aname}: alias is 1 to 20 small letters, digits, - or _")
            actions.append(
                {
                    "name": aname,
                    "about": str(a.get("about") or "").strip()[:300] or f"runs the bloc {a['bloc']}",
                    "bloc": a["bloc"],
                    "params": {str(k): str(v)[:200] for k, v in params.items()},
                    "required": required,
                    "kind": kind,
                    **({"alias": alias} if alias else {}),  # a short name for Telegram's /tool
                }
            )
        if not actions:
            raise PluginError(f"plugin.json, {t['name']}: a tool has at least one action")
        out["tools"].append(
            {
                "name": t["name"],
                "title": str(t.get("title") or t["name"]).strip()[:60],
                "about": str(t.get("about") or "").strip()[:300],
                "actions": actions,
            }
        )
    # services: values its blocs share (use service pictures), set once; never passwords or keys
    from walaa.blocs import services as svc

    for rel in sorted(f for f in files if f.startswith("services/") and f.endswith(".json") and f.count("/") == 1):
        try:
            out["services"].append(svc.clean(_json(files, rel), rel[9:-5]))
        except svc.ServiceError as err:
            raise PluginError(f"{rel}: {err}") from None
    # blocs: they must read as Bloc (with this plugin's own connectors and tools there while checking)
    with _own_tools(out):
        for rel in sorted(f for f in files if f.startswith("blocs/") and f.endswith(".bloc") and f.count("/") == 1):
            stem = rel[6:-5]
            if not BLOC_NAME_RE.match(stem):
                raise PluginError(f"{rel}: a bloc's file name is small letters, digits and -")
            text = _text(files, rel)
            info = bloc.check(text)
            if not info["ok"]:
                first = info["errors"][0] if info["errors"] else "it doesn't read as Bloc"
                raise PluginError(f"{rel}: {first.get('message', first) if isinstance(first, dict) else first}")
            out["blocs"].append(
                {"name": stem, "title": info.get("name") or stem, "text": text, "inputs": info.get("inputs") or {}}
            )

    if not (out["connectors"] or out["blocs"] or out["skills"]):
        raise PluginError("this plugin adds nothing: put connectors, blocs or skills in it")
    out["reach"] = reach(out)
    return out


@contextmanager
def _own_tools(p: dict):
    """While a plugin's blocs are checked: its connectors and tools are tools, as they will be once installed."""
    from walaa.tools import connectors
    from walaa.tools.registry import TOOLS, Action, Tool

    added = []
    with _CHECKING:
        try:
            for c in p["connectors"]:
                if c["name"] not in TOOLS:
                    TOOLS[c["name"]] = connectors.to_tool(c)
                    added.append(c["name"])
            for t in p["tools"]:
                if t["name"] not in TOOLS:
                    tool = Tool(t["name"], t["title"], t["about"], lambda: (True, ""))
                    for a in t["actions"]:
                        tool.add(Action(a["name"], a["about"], a["params"], lambda v: None, required=tuple(a["required"])))
                    TOOLS[t["name"]] = tool
                    added.append(t["name"])
            yield
        finally:
            for name in added:
                TOOLS.pop(name, None)


def reach(p: dict) -> dict:
    """What a plugin can reach, worked out from its files (not from what it says): for the person, before installing."""
    from walaa.tools.registry import TOOLS

    hosts, keys, accounts, risky = set(), [], set(), []
    for c in p["connectors"]:
        hosts.add(urlsplit(c["base"]).hostname or c["base"])
        if c["auth"]["type"] == "account":
            accounts.add(c["auth"]["account"])
        elif c["auth"]["type"] != "none":
            keys.append(c["title"])
        risky += [f"{c['name']}.{a['name']}" for a in c["actions"] if a.get("risky")]
    uses = set()
    for b in p["blocs"]:
        uses |= {f"{t}.{a}" for t, a in USES_TOOL.findall(b["text"])}
    own = {c["name"] for c in p["connectors"]} | {t["name"] for t in p["tools"]}
    for use in sorted(uses):
        tool, action = use.split(".")
        found = TOOLS.get(tool)
        act = found.actions.get(action) if found else None
        if act is not None and act.risky and tool not in own:
            risky.append(use)
    sites = set()
    for s in p["skills"]:
        sites |= {str(h) for h in s["skill"].get("allowedHosts") or []}
    return {
        "hosts": sorted(hosts),
        "keys": keys,
        "accounts": sorted(accounts),
        "uses": sorted(uses),
        "risky": sorted(set(risky)),
        "sites": sorted(sites),
    }


# ------------------------------------------------------------------ installing


def _installed_record(name: str) -> dict | None:
    f = PLUGINS / name / INSTALLED
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def installed() -> list:
    """The installed plugins, with what each added."""
    out = []
    if not PLUGINS.is_dir():
        return out
    for d in sorted(PLUGINS.iterdir()):
        rec = _installed_record(d.name) if d.is_dir() else None
        if rec:
            out.append({**rec, "logo": logo(rec["name"], rec.get("icon", ""), True)})
    return out


def logo(name: str, icon: str, installed_: bool) -> dict | None:
    """What to show for a plugin: a logo that comes with Walaa, or its own picture (once installed)."""
    from walaa.core import icons

    if icon and "." in icon:
        return {"kind": "file", "url": f"/plugins/{name}/icon"} if installed_ else None
    b = icons.brand((icon or name).lower())
    return {"kind": "brand", **b} if b else None


def _owner_of(kind: str, name: str) -> str | None:
    for rec in installed():
        if name in rec["added"].get(kind, []):
            return rec["name"]
    return None


def conflicts(p: dict) -> list:
    """What this plugin would replace that isn't its own (an older release of itself may be replaced)."""
    from walaa.blocs import lang as bloc
    from walaa.tools import connectors
    from walaa.tools.registry import TOOLS
    from walaa.web import server

    out = []
    for c in p["connectors"]:
        if connectors.path_of(c["name"]).exists() and _owner_of("connectors", c["name"]) != p["name"]:
            out.append(f"connector {c['name']}")
        elif c["name"] in TOOLS and c["name"] not in connectors.MINE:
            out.append(f"the built-in tool {c['name']}")
    for b in p["blocs"]:
        if bloc.path_of(b["name"]).exists() and _owner_of("blocs", b["name"]) != p["name"]:
            out.append(f"bloc {b['name']}")
    for s in p["skills"]:
        if (server.SKILLS / s["name"]).exists() and _owner_of("skills", s["name"]) != p["name"]:
            out.append(f"skill {s['name']}")
    for t in p["tools"]:
        if t["name"] in TOOLS and _owner_of("tools", t["name"]) != p["name"]:
            out.append(f"tool {t['name']}")
    return out


def safe_skill(skill: dict, plugin: str) -> dict:
    """A plugin's skill asks before every click and key press until you change it, and its risky steps stay risky."""
    from walaa.skills.build import RISKY, migrate

    skill = migrate(json.loads(json.dumps(skill)))
    for s in skill.get("steps", []):
        if s.get("action") in ("click", "press", "submit"):
            if RISKY.search(f"{s.get('text') or ''} {s.get('label') or ''}"):
                s["risky"] = True
            s["needsApproval"] = True
            s.setdefault("approvalReason", f"from the plugin {plugin}: it asks before each click until you change that")
    return skill


def install(source, replace: bool = False) -> dict:
    """Install a plugin from a folder or a .zip (path or bytes). Nothing it holds is run."""
    from walaa.blocs import lang as bloc
    from walaa.core.store import write_json
    from walaa.tools import connectors
    from walaa.web import server

    files = read_files(source)
    p = check(files)
    clash = conflicts(p)
    if clash:
        raise PluginError("it would replace what is yours: " + ", ".join(clash) + ". Rename or remove those first")
    old = _installed_record(p["name"])
    if old and not replace:
        raise PluginError(f"{p['title']} is installed already ({old['release']}): remove it first, or update it")
    if old:
        _take_away(old, trash=False)
    home = PLUGINS / p["name"]
    if home.exists():
        shutil.rmtree(home)
    for rel, data in files.items():  # keep the plugin as it came, to share or install again
        target = home / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    for c in p["connectors"]:
        write_json(connectors.path_of(c["name"]), {**c, "from": f"plugin:{p['name']}"})
    for b in p["blocs"]:
        bloc.save_text(b["name"], b["text"])
    for s in p["skills"]:
        folder = server.SKILLS / s["name"]
        folder.mkdir(parents=True, exist_ok=True)
        write_json(folder / "skill.json", safe_skill(s["skill"], p["name"]))
        md = files.get(f"skills/{s['name']}/SKILL.md")
        if md:
            (folder / "SKILL.md").write_bytes(md)
    record = {
        "name": p["name"],
        "title": p["title"],
        "release": p["release"],
        "about": p["about"],
        "author": p["author"],
        "homepage": p["homepage"],
        "icon": p["icon"],
        "on": True,
        "reach": p["reach"],
        "tools": p["tools"],
        "added": {
            "connectors": [c["name"] for c in p["connectors"]],
            "blocs": [b["name"] for b in p["blocs"]],
            "skills": [s["name"] for s in p["skills"]],
            "tools": [t["name"] for t in p["tools"]],
        },
    }
    write_json(home / INSTALLED, record)
    reload()
    return record


def _take_away(rec: dict, trash: bool = True):
    from walaa.blocs import lang as bloc
    from walaa.core.store import to_trash
    from walaa.tools import connectors
    from walaa.web import server

    def gone(path: Path, kind: str, label: str):
        if trash:
            to_trash(path, kind, label)
        elif path.is_dir():
            shutil.rmtree(path)
        else:
            path.unlink(missing_ok=True)

    for n in rec["added"].get("connectors", []):
        gone(connectors.path_of(n), "connector", n)
    for n in rec["added"].get("blocs", []):
        gone(bloc.path_of(n), "bloc", n)
    for n in rec["added"].get("skills", []):
        gone(server.SKILLS / n, "skill", n)


def remove(name: str) -> dict:
    """Uninstall: what it added goes to the trash (you can bring it back), its folder is deleted."""
    rec = _installed_record(name or "") if NAME_RE.match(name or "") else None
    if not rec:
        raise PluginError(f"no plugin called “{name}” is installed")
    _take_away(rec)
    shutil.rmtree(PLUGINS / name, ignore_errors=True)
    reload()
    return rec


def set_on(name: str, on: bool) -> dict:
    """Turn a plugin's tools and connectors off (nothing can use them) or on again."""
    from walaa.core.store import write_json
    from walaa.tools import connectors

    rec = _installed_record(name or "") if NAME_RE.match(name or "") else None
    if not rec:
        raise PluginError(f"no plugin called “{name}” is installed")
    rec["on"] = bool(on)
    for c in rec["added"].get("connectors", []):
        if connectors.path_of(c).is_file():
            connectors.set_on(c, on)
    write_json(PLUGINS / name / INSTALLED, rec)
    reload()
    return rec


# ------------------------------------------------------------------ the tools plugins add

PLUGIN_TOOLS: set = set()


def _bloc_action(plugin: str, tool: str, a: dict):
    def run(values: dict):
        from walaa.blocs import lang as bloc
        from walaa.tools.registry import ToolError

        text = bloc.load_text(a["bloc"])
        if text is None:
            raise ToolError(f"the bloc {a['bloc']} of the plugin {plugin} is gone: install the plugin again")
        got: dict = {}
        record = bloc.execute(a["bloc"], values, source=f"plugin {plugin}", text=text, give=got)
        if record["status"] != "done":
            raise ToolError(record.get("error") or f"{tool}.{a['name']} {record['status']}")
        return got.get("value")

    return run


def _bloc_lists(actions: list) -> tuple:
    """A plugin tool's ▾ lists: each value takes its bloc input's list ("one of" words, or what the
    tools it is given to list). (choices(param, values), the values that have one)."""
    from walaa.blocs import lang as bloc

    programs = {}
    for a in actions:
        try:
            program = bloc.parse(bloc.load_text(a["bloc"]) or "")
        except Exception:  # noqa: BLE001 - a bloc that doesn't read has no lists; its check says why
            continue
        for param in a["params"]:
            if param in bloc.picks_of(program):  # only values that have a list
                programs.setdefault(param, program)

    def choices(param: str, values: dict) -> dict:
        return bloc.input_choices(programs[param], param, values) if param in programs else {"choices": []}

    return choices, tuple(programs)


def reload():
    """Put the installed plugins' tools in the tool list again, and their connectors."""
    from walaa.tools import connectors
    from walaa.tools.registry import TOOLS, Action, Tool, register

    for name in list(PLUGIN_TOOLS):
        TOOLS.pop(name, None)
    PLUGIN_TOOLS.clear()
    connectors.reload()
    for rec in installed():
        if not rec.get("on", True):
            continue
        for t in rec.get("tools", []):
            if t["name"] in TOOLS:
                continue  # never over a tool that is there already
            lists = _bloc_lists(t["actions"])
            tool = Tool(
                t["name"],
                t["title"],
                t["about"] or f"From the plugin {rec['title']}",
                lambda: (True, ""),
                choices=lists[0],
                choice_params=lists[1],
            )
            icon = rec.get("icon", "")
            tool.icon = icon if re.fullmatch(r"[a-z0-9]{1,40}", icon or "") else ""
            for a in t["actions"]:
                tool.add(
                    Action(
                        a["name"],
                        a["about"],
                        a["params"],
                        _bloc_action(rec["name"], t["name"], a),
                        required=tuple(a["required"]),
                        kind=a["kind"],
                        # its blocs ask you themselves before anything risky; a "send" or "delete" action asks first too
                        risky=a["kind"] in ("send", "delete"),
                        alias=a.get("alias", ""),
                    )
                )
            register(tool)
            PLUGIN_TOOLS.add(t["name"])


def icon_file(name: str):
    """A plugin's own picture (icon.svg / icon.png in its folder), cleaned: (bytes, type) or None."""
    from walaa.core import icons

    rec = _installed_record(name or "") if NAME_RE.match(name or "") else None
    if not rec or not rec.get("icon") or "." not in rec["icon"]:
        return None
    f = PLUGINS / name / rec["icon"]
    if not f.is_file() or f.resolve().parent != (PLUGINS / name).resolve():
        return None
    raw = f.read_bytes()
    if f.suffix.lower() == ".png" and raw.startswith(icons.PNG_MAGIC):
        return raw, "image/png"
    if f.suffix.lower() == ".svg":
        try:
            return icons.clean_svg(raw), "image/svg+xml"
        except icons.IconError:
            return None
    return None


# ------------------------------------------------------------------ the store and making your own


def gallery() -> list:
    """Plugins that come with Walaa (walaa/plugins/<name>/), ready to install."""
    have = {r["name"]: r for r in installed()}
    out = []
    if not GALLERY.is_dir():
        return out
    for d in sorted(GALLERY.iterdir()):
        if not (d / "plugin.json").is_file():
            continue
        try:
            p = check(read_files(d))
        except PluginError as err:
            out.append({"name": d.name, "title": d.name, "error": str(err)})
            continue
        for b in p["blocs"]:
            b.pop("text", None)
        for s in p["skills"]:
            s.pop("skill", None)
        p["installed"] = p["name"] in have
        p["logo"] = logo(p["name"], p["icon"], False)
        p["installedRelease"] = have.get(p["name"], {}).get("release")
        out.append(p)
    return out


def install_from_gallery(name: str, replace: bool = False) -> dict:
    d = GALLERY / (name or "")
    if not NAME_RE.match(name or "") or not (d / "plugin.json").is_file():
        raise PluginError("no such plugin in the store")
    return install(d, replace=replace)


def preview(source) -> dict:
    """What installing would add and reach, without installing."""
    p = check(read_files(source))
    for b in p["blocs"]:
        b.pop("text", None)
    for s in p["skills"]:
        s.pop("skill", None)
    p["conflicts"] = conflicts(p)
    p["installedRelease"] = (_installed_record(p["name"]) or {}).get("release")
    return p


def make(
    name: str, title: str = "", about: str = "", connectors_: list = (), blocs: list = (), skills: list = (), author=""
) -> bytes:
    """A plugin .zip from what you have: your connectors, blocs and skills, to share. Keys never go in it."""
    from walaa.blocs import lang as bloc
    from walaa.tools import connectors
    from walaa.web import server

    if not NAME_RE.match(name or ""):
        raise PluginError("a plugin's name is 2 to 30 small letters, digits or _, starting with a letter")
    files: dict[str, bytes] = {}
    for c in connectors_:
        f = connectors.path_of(c)
        if not f.is_file():
            raise PluginError(f"no connector called “{c}”")
        spec = json.loads(f.read_text(encoding="utf-8"))
        for k in ("from", "on"):
            spec.pop(k, None)
        files[f"connectors/{c}.json"] = json.dumps(spec, ensure_ascii=False, indent=2).encode("utf-8")
    for b in blocs:
        text = bloc.load_text(b)
        if text is None:
            raise PluginError(f"no bloc called “{b}”")
        files[f"blocs/{b}.bloc"] = text.encode("utf-8")
    for s in skills:
        folder = server.SKILLS / s
        if not (folder / "skill.json").is_file():
            raise PluginError(f"no skill called “{s}”")
        files[f"skills/{s}/skill.json"] = (folder / "skill.json").read_bytes()
        if (folder / "SKILL.md").is_file():
            files[f"skills/{s}/SKILL.md"] = (folder / "SKILL.md").read_bytes()
    manifest = {
        "version": FORMAT,
        "name": name,
        "title": title or name.replace("_", " ").capitalize(),
        "release": "1.0.0",
        "about": about,
        "author": author,
        "walaa": __version__,
        "tools": [],
    }
    files["plugin.json"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    check(files)  # the same checks as installing: what you share installs
    return pack_files(name, files)


def pack_files(name: str, files: dict) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in sorted(files):
            z.writestr(f"{name}/{rel}", files[rel])
    return buf.getvalue()


def pack(folder) -> tuple[str, bytes]:
    """A plugin folder as a .zip to share, after the same checks as installing. Returns (file name, bytes)."""
    files = read_files(folder)
    p = check(files)
    return f"{p['name']}-{p['release']}.zip", pack_files(p["name"], files)


def scaffold(folder, name: str, title: str = "") -> Path:
    """A new plugin folder to start from: plugin.json, a connector, a bloc and a tool that runs it."""
    if not NAME_RE.match(name or ""):
        raise PluginError("a plugin's name is 2 to 30 small letters, digits or _, starting with a letter")
    root = Path(folder) / name
    if root.exists():
        raise PluginError(f"{root} is there already")
    title = title or name.replace("_", " ").capitalize()
    (root / "connectors").mkdir(parents=True)
    (root / "blocs").mkdir()
    api = f"{name}_api"[:30]
    files = {
        "plugin.json": {
            "version": FORMAT,
            "name": name,
            "title": title,
            "release": "0.1.0",
            "about": "What it does, in one line",
            "author": "",
            "icon": "",
            "walaa": __version__,
            "tools": [
                {
                    "name": name,
                    "title": title,
                    "about": "What its actions do",
                    "actions": [
                        {
                            "name": "hello",
                            "about": "says hello to someone",
                            "bloc": f"{name.replace('_', '-')}-hello",
                            "params": {"who": "who to greet"},
                            "required": ["who"],
                            "kind": "read",
                        }
                    ],
                }
            ],
        },
        f"connectors/{api}.json": {
            "version": 2,
            "name": api,
            "title": f"{title} API",
            "about": "The web API it uses",
            "base": "https://api.example.com",
            "auth": {"type": "none"},
            "actions": [{"name": "status", "about": "the API's status", "method": "GET", "path": "/status", "params": {}}],
        },
    }
    for rel, data in files.items():
        (root / rel).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (root / "blocs" / f"{name.replace('_', '-')}-hello.bloc").write_text(
        f'bloc "{title}: hello"\nabout "Says hello: the logic of {name}.hello"\ninput who = "friend"\n\nreturn "Hello {{who}}!"\n',
        encoding="utf-8",
    )
    (root / "README.md").write_text(
        f"# {title}\n\nWhat it does and how to set it up. See docs/PLUGINS.md in Walaa.\n", encoding="utf-8"
    )
    return root
