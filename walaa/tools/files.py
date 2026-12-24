"""Your files and folders: list, find, read, write, copy, move, download into, and open.

Only inside folders you allowed in Tools → Files (each with a short name, like "pictures"), or
in WALAA_FOLDERS=pictures=C:/Users/me/Pictures;docs=D:/Docs. Nothing outside them, and nothing
at all until you add one. A path is a folder's name, then the rest: "pictures/2026/cat.png".

Safety: paths are resolved first, so "..", links and other drives can't get out of a folder.
Nothing here deletes. Copy never replaces a file (it picks a free name); move, replacing a file,
and downloading from the internet ask you first. Open won't start programs or scripts."""

import fnmatch
import os
import re
import shutil
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import unquote, urlparse

import httpx

from walaa.tools.registry import Action, Tool, ToolError, number, register

FOLDER_NAME = re.compile(r"[a-z][a-z0-9_-]{0,29}")
TEXT_FILES = {".txt", ".md", ".csv", ".json", ".html", ".htm", ".xml", ".log", ".tsv", ".yaml", ".yml", ".ini"}
IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".heic", ".avif", ".tif", ".tiff"}
# Never opened: they would run code.
PROGRAMS = {
    ".exe", ".bat", ".cmd", ".com", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh", ".msi",
    ".msp", ".scr", ".lnk", ".url", ".hta", ".cpl", ".jar", ".reg", ".pif", ".appref-ms", ".py", ".pyw", ".sh",
}  # fmt: skip
MAX_LIST = 500
MAX_READ = 200_000
MAX_WRITE = 2_000_000
MAX_DOWNLOAD = 50_000_000
TIMEOUT = httpx.Timeout(60.0, connect=10.0)


# --- the folders you allowed ---


def folders() -> dict[str, Path]:
    """name -> folder, from Tools → Files and WALAA_FOLDERS."""
    from walaa.core import settings

    out: dict[str, Path] = {}
    settings.load_env()
    for part in (os.environ.get("WALAA_FOLDERS") or "").split(";"):
        name, _, path = part.partition("=")
        if FOLDER_NAME.fullmatch(name.strip().lower()) and path.strip():
            out[name.strip().lower()] = Path(path.strip()).expanduser()
    for f in settings.load()["files"].get("folders") or []:
        if isinstance(f, dict) and FOLDER_NAME.fullmatch(str(f.get("name") or "")) and f.get("path"):
            out[f["name"]] = Path(f["path"]).expanduser()
    return out


def status() -> list[dict]:
    from walaa.core import settings

    mine = {f.get("name") for f in settings.load()["files"].get("folders") or [] if isinstance(f, dict)}
    return [{"name": n, "path": str(p), "exists": p.is_dir(), "fromEnv": n not in mine} for n, p in sorted(folders().items())]


def add_folder(name: str, path: str) -> list[dict]:
    from walaa.core import settings

    name = str(name or "").strip().lower()
    if not FOLDER_NAME.fullmatch(name):
        raise ToolError("a folder's name is a short word: letters, numbers, - and _ (like pictures)")
    folder = Path(str(path or "").strip()).expanduser()
    if not folder.is_absolute():
        raise ToolError("give the folder's full path, like C:\\Users\\you\\Pictures")
    if not folder.is_dir():
        raise ToolError(f"there's no folder at {folder}")
    folder = folder.resolve()
    if folder == Path(folder.anchor) or folder == Path.home():
        raise ToolError("pick a folder inside, not a whole drive or your whole user folder")
    from walaa import DATA

    if folder == DATA.resolve() or DATA.resolve().is_relative_to(folder):
        raise ToolError("that folder holds Walaa's own data (keys, accounts): pick another one")
    kept = [f for f in settings.load()["files"].get("folders") or [] if isinstance(f, dict) and f.get("name") != name]
    settings.update("files", folders=[*kept, {"name": name, "path": str(folder)}])
    return status()


def remove_folder(name: str) -> list[dict]:
    from walaa.core import settings

    kept = [f for f in settings.load()["files"].get("folders") or [] if isinstance(f, dict) and f.get("name") != name]
    settings.update("files", folders=kept)
    return status()


def ready() -> tuple[bool, str]:
    if not folders():
        return False, "allow a folder first in Tools → Files (Walaa uses nothing outside the folders you allow)"
    return True, ""


def resolve(where, must_exist: bool = True) -> Path:
    """'pictures/2026/cat.png' -> the real path, only if it stays inside that folder."""
    text = str(where or "").strip().replace("\\", "/").strip("/")
    if not text:
        raise ToolError("say which folder: its name, like pictures, or pictures/2026")
    have = folders()
    name, _, rest = text.partition("/")
    root = have.get(name.lower())
    if root is None:
        # a full path is fine too, when it is inside one of your folders
        full = Path(str(where).strip()).expanduser()
        for r in have.values():
            if full.is_absolute() and _inside(full, r):
                root, rest = r, str(full.resolve().relative_to(r.resolve()))
                break
        else:
            raise ToolError(f"“{name}” isn't one of your folders ({', '.join(have) or 'none yet'}): allow it in Tools → Files")
    root = root.resolve()
    path = (root / rest).resolve() if rest else root
    if not _inside(path, root):
        raise ToolError("that path goes outside your folder")
    if must_exist and not path.exists():
        raise ToolError(f"there's nothing at {shown(path)}")
    return path


def _inside(path: Path, root: Path) -> bool:
    try:
        return path.resolve().is_relative_to(root.resolve())
    except (OSError, ValueError):
        return False


def shown(path: Path) -> str:
    """A path as a folder name and the rest (pictures/2026/cat.png), never the full path when it can help it."""
    path = path.resolve()
    for name, root in folders().items():
        if _inside(path, root):
            rest = path.relative_to(root.resolve()).as_posix()
            return f"{name}/{rest}" if rest != "." else name
    return path.name


def info(path: Path) -> dict:
    st = path.stat()
    kind = "folder" if path.is_dir() else "image" if path.suffix.lower() in IMAGES else "file"
    return {
        "name": path.name,
        "path": shown(path),
        "kind": kind,
        "size": None if path.is_dir() else st.st_size,
        "modified": datetime.fromtimestamp(st.st_mtime, UTC).isoformat(timespec="seconds"),
        "full": str(path),  # for open, Word, Excel… on this computer
    }


# --- actions ---


def list_files(values: dict) -> list[dict]:
    folder = resolve(values.get("folder"))
    if not folder.is_dir():
        raise ToolError(f"{shown(folder)} is a file, not a folder")
    pattern = str(values.get("name") or "*")
    out = []
    for p in sorted(folder.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower())):
        if fnmatch.fnmatch(p.name.lower(), pattern.lower()) and not p.name.startswith("."):
            out.append(info(p))
            if len(out) >= number(values.get("limit"), MAX_LIST, 1, MAX_LIST):
                break
    return out


def find_files(values: dict) -> list[dict]:
    folder = resolve(values.get("folder"))
    pattern = str(values.get("name") or "*").lower()
    words = str(values.get("text") or "").lower().strip()
    kind = str(values.get("kind") or "").lower().strip()
    limit = number(values.get("limit"), 100, 1, MAX_LIST)
    out, seen = [], 0
    for dirpath, dirnames, filenames in os.walk(folder):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for f in sorted(filenames):
            seen += 1
            if seen > 50_000:
                return out
            p = Path(dirpath) / f
            if not fnmatch.fnmatch(f.lower(), pattern):
                continue
            if kind == "image" and p.suffix.lower() not in IMAGES:
                continue
            if words and not _has_text(p, words):
                continue
            out.append(info(p))
            if len(out) >= limit:
                return out
    return out


def _has_text(p: Path, words: str) -> bool:
    if words in p.name.lower():
        return True
    if p.suffix.lower() not in TEXT_FILES or p.stat().st_size > MAX_READ * 5:
        return False
    try:
        return words in p.read_text(encoding="utf-8", errors="ignore").lower()
    except OSError:
        return False


def read_file(values: dict) -> dict:
    p = resolve(values.get("path"))
    if p.is_dir():
        raise ToolError(f"{shown(p)} is a folder: use files.list")
    if p.suffix.lower() not in TEXT_FILES:
        raise ToolError(f"I can read text files ({', '.join(sorted(TEXT_FILES))}); {p.name} isn't one")
    text = p.read_text(encoding="utf-8-sig", errors="replace")
    return {**info(p), "text": text[:MAX_READ], "cut": len(text) > MAX_READ}


def write_question(values: dict) -> str:
    return f"Replace the file {values.get('path')} with new text?\n\n{str(values.get('text') or '')[:600]}"


WRITE_MODES = ("new", "add", "replace")


def write_mode(values: dict) -> str:
    """new, add or replace; anything else is refused, so it can't write over a file without asking."""
    mode = str(values.get("mode") or "new").strip().lower()
    if mode not in WRITE_MODES:
        raise ToolError(f"mode is new, add or replace (not “{str(values.get('mode'))[:30]}”)", code="invalid_value")
    return mode


def write_file(values: dict) -> dict:
    p = resolve(values.get("path"), must_exist=False)
    if p.suffix.lower() not in TEXT_FILES:
        raise ToolError(f"write a text file ({', '.join(sorted(TEXT_FILES))})")
    text = values.get("text")
    text = text if isinstance(text, str) else _as_text(text)
    if len(text) > MAX_WRITE:
        raise ToolError("that's too much text for one file")
    mode = write_mode(values)
    if p.exists() and mode == "new":
        p = free(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    if mode == "add" and p.exists():
        with p.open("a", encoding="utf-8") as f:
            f.write(("\n" if p.stat().st_size else "") + text)
    elif mode == "replace" or not p.exists():  # replace was asked about first (needs_ok)
        p.write_text(text, encoding="utf-8")
    else:
        raise ToolError(f"{p.name} is already there", code="invalid_value")  # never happens: new picks a free name
    return info(p)


def _as_text(v) -> str:
    from walaa.blocs.lang import to_text

    return to_text(v)


def free(p: Path) -> Path:
    """cat.png, then cat (2).png, cat (3).png…"""
    if not p.exists():
        return p
    for i in range(2, 10_000):
        q = p.with_name(f"{p.stem} ({i}){p.suffix}")
        if not q.exists():
            return q
    raise ToolError("too many files with that name")


def safe_name(name: str) -> str:
    name = str(name or "").strip()
    if not name:
        return ""
    if name != Path(name).name or name in (".", "..") or re.search(r'[<>:"/\\|?*\x00-\x1f]', name):
        raise ToolError("a file name can't have / \\ : * ? \" < > | in it")
    return name[:150]


def _target(values: dict, source: Path) -> Path:
    """Where a copy or move goes: into the folder "to" (made if needed), or to the file "to" names."""
    to = resolve(values.get("to"), must_exist=False)
    if to.is_dir() or not to.suffix:
        to.mkdir(parents=True, exist_ok=True)
        return to / (safe_name(values.get("name")) or source.name)
    return to


def copy_file(values: dict) -> dict:
    source = resolve(values.get("path"))
    if source.is_dir():
        raise ToolError("copy files one at a time (for each f in files: …)")
    to = free(_target(values, source))
    to.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, to)
    return info(to)


def move_question(values: dict) -> str:
    return f"Move {values.get('path')} to {values.get('to')}?"


def move_file(values: dict) -> dict:
    source = resolve(values.get("path"))
    to = free(_target(values, source))
    to.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(source), str(to))
    return info(to)


def download_question(values: dict) -> str:
    return f"Download {values.get('url')} into {values.get('to')}?"


def download(values: dict) -> dict:
    url = str(values.get("url") or "").strip()
    u = urlparse(url)
    if u.scheme != "https" or not u.hostname:
        raise ToolError("download from an https:// address")
    from walaa.find.websearch import public_url

    if not public_url(url):
        raise ToolError("that address isn't a public web address")
    name = safe_name(values.get("name")) or re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", unquote(Path(u.path).name))[:120]
    name = name or "download"
    if Path(name).suffix.lower() in PROGRAMS:
        raise ToolError("Walaa doesn't download programs or scripts")
    folder = resolve(values.get("to"), must_exist=False)
    if folder.exists() and not folder.is_dir():
        raise ToolError("“to” is a folder, like pictures/kept")
    folder.mkdir(parents=True, exist_ok=True)
    try:
        for _ in range(5):  # follow redirects by hand: every address on the way must be public
            with httpx.stream("GET", url, timeout=TIMEOUT, follow_redirects=False, headers={"User-Agent": "Walaa"}) as r:
                if r.is_redirect:
                    url = str(r.url.join(r.headers.get("location", "")))
                    if urlparse(url).scheme != "https" or not public_url(url):
                        raise ToolError("that address led somewhere that isn't a public https:// address")
                    continue
                if r.status_code >= 300:
                    raise ToolError(f"the site said no ({r.status_code})")
                kind = r.headers.get("content-type", "").split(";")[0].strip()
                if not Path(name).suffix:
                    ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}.get(kind, "")
                    name += ext
                target = free(folder / name)
                got = 0
                with target.open("wb") as f:
                    for chunk in r.iter_bytes():
                        got += len(chunk)
                        if got > MAX_DOWNLOAD:
                            break
                        f.write(chunk)
                if got > MAX_DOWNLOAD:
                    target.unlink(missing_ok=True)
                    raise ToolError(f"that file is bigger than {MAX_DOWNLOAD // 1_000_000} MB")
                break
        else:
            raise ToolError("that address redirects too many times")
    except httpx.HTTPError as e:
        raise ToolError(f"the download didn't work: {type(e).__name__}") from e
    return {**info(target), "from": url, "type": kind}


def open_file(values: dict) -> dict:
    p = resolve(values.get("path"))
    if p.suffix.lower() in PROGRAMS:
        raise ToolError("Walaa doesn't open programs or scripts, only documents, pictures and folders")
    from walaa.tools import openwith

    app = openwith.open_with(p, values.get("app") or None)
    return {"opened": shown(p), "app": app}


PATH = "a folder's name and the rest, like pictures/2026/cat.png"

register(
    Tool(
        "files",
        "Files",
        "List, find, read, write, copy, move and download files, only in the folders you allow. Nothing here deletes.",
        ready,
    )
    .add(
        Action(
            "folders",
            "the names of the folders you allowed (use them as folder = …); never their place on this computer",
            {},
            lambda values: [{"name": f["name"], "exists": f["exists"]} for f in status()],
            live=True,
        )
    )
    .add(
        Action(
            "list",
            "what is in a folder",
            {"folder": "a folder's name, like pictures or pictures/2026", "name": "only names like this (*.png)", "limit": ""},
            list_files,
            required=("folder",),
        )
    )
    .add(
        Action(
            "find",
            "find files in a folder and the folders inside it",
            {
                "folder": "where to look",
                "name": "names like this (cat*.png)",
                "text": "words in the name, or inside a text file",
                "kind": "image for pictures only",
                "limit": "at most this many (100)",
            },
            find_files,
            required=("folder",),
        )
    )
    .add(Action("read", "the text of a text file (.txt, .md, .csv, .json…)", {"path": PATH}, read_file, required=("path",)))
    .add(
        Action(
            "write",
            "write a text file (new: a new file; add: at its end; replace: asks you first)",
            {"path": PATH, "text": "what to write", "mode": "new, add or replace"},
            write_file,
            required=("path", "text"),
            needs_ok=lambda v: str(v.get("mode") or "new").strip().lower() not in ("new", "add"),  # replace, or a mistake
            options={"mode": list(WRITE_MODES)},
            question=write_question,
        )
    )
    .add(
        Action(
            "copy",
            "copy a file into a folder (never replaces one: it picks a free name)",
            {"path": PATH, "to": "the folder (or folder/new-name.png)", "name": "a new name (optional)"},
            copy_file,
            required=("path", "to"),
        )
    )
    .add(
        Action(
            "move",
            "move a file into another folder",
            {"path": PATH, "to": "the folder", "name": "a new name (optional)"},
            move_file,
            required=("path", "to"),
            risky=True,
            question=move_question,
        )
    )
    .add(
        Action(
            "download",
            "download a file or picture from the web into one of your folders",
            {"url": "its https:// address", "to": "the folder, like pictures/kept", "name": "its name (optional)"},
            download,
            required=("url", "to"),
            risky=True,
            question=download_question,
        )
    )
    .add(
        Action(
            "open",
            "open a file or folder on this computer, in the app you chose for it (never a program)",
            {"path": PATH, "app": "word, excel, notepad, vscode, paint… (optional: your choice for its kind, or Windows')"},
            open_file,
            required=("path",),
        )
    )
)
