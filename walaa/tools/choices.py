"""What a tool's value may be, to pick it from a list in the editor (▾) instead of guessing it.

One place for every list, so adding one is one line:

- OPTIONS: fixed words an action understands ("youtube.*.order": relevance, date…).
- LISTS: things you have, looked up when you open the list: your folders and files, saved
  sheets, lists and their statuses and items, notes, servers, web addresses, the apps that
  open files. "tool.action.value", or "tool.*.value" for every action of the tool.

A tool with lists of its own (desktop: the buttons of the open window) passes choices= to its
Tool; a connector's lists come from its file ("options", filled from an OpenAPI file's enums).
Every list only looks: nothing runs, nothing changes."""

import os
from collections.abc import Callable
from pathlib import Path

OPTIONS: dict[str, list[str]] = {
    "youtube.search.order": ["relevance", "date", "viewCount", "rating"],
    "youtube.search.via": ["api", "searxng"],
    "titles.top.kind": ["anime", "kdrama", "cdrama", "jdrama", "series", "movie"],
    "titles.top.deep": ["yes", "no"],
    "notes.write.mode": ["add", "replace"],
    "files.write.mode": ["new", "add", "replace"],
    "files.find.kind": ["image"],
    "desktop.type.mode": ["add", "replace"],
}

PICTURES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".avif", ".heic"}
DOCUMENTS = {".docx", ".xlsx", ".xlsm", ".csv", ".txt", ".md", ".pdf", ".pptx", ".json"}
MAX_FILES = 300


def _choices(values: list, hint: str = "") -> dict:
    out = [v if isinstance(v, dict) else {"value": str(v)} for v in values]
    return {"choices": out, **({"hint": hint} if hint and not out else {})}


def folders(values: dict | None = None) -> dict:
    """Your folders and the folders inside them (two levels), like pictures/2026."""
    from walaa.tools import files

    out = []
    for name, root in files.folders().items():
        out.append({"value": name, "label": f"{name} ({root})"})
        try:
            for sub in sorted(p for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")):
                out.append({"value": f"{name}/{sub.name}"})
                for deeper in sorted(p for p in sub.iterdir() if p.is_dir() and not p.name.startswith("."))[:30]:
                    out.append({"value": f"{name}/{sub.name}/{deeper.name}"})
        except OSError:
            continue
        if len(out) > MAX_FILES:
            break
    return _choices(out[:MAX_FILES], "allow a folder first in Tools → Files")


def file_list(kinds: set | None = None) -> Callable[[dict], dict]:
    """The files of your folders (the newest first), only these kinds when given."""

    def look(values: dict) -> dict:
        from walaa.tools import files

        found: list[tuple[float, str]] = []
        roots = files.folders().items()
        if values.get("folder"):  # only what's in this folder: named from it when asked (input pic: picture in folder)
            try:
                roots = [(str(values["folder"]).strip("/\\"), files.resolve(values["folder"]))]
            except Exception as err:  # noqa: BLE001 - shown as the list's hint
                return _choices([], str(err))
        for name, root in roots:
            seen = 0
            for dirpath, dirnames, names in os.walk(root):
                dirnames[:] = [d for d in dirnames if not d.startswith(".")]
                for n in names:
                    seen += 1
                    if seen > 20_000:
                        break
                    p = Path(dirpath) / n
                    if n.startswith(".") or (kinds and p.suffix.lower() not in kinds):
                        continue
                    try:
                        rel = p.relative_to(root).as_posix()
                        found.append((p.stat().st_mtime, rel if values.get("inside") else f"{name}/{rel}"))
                    except (OSError, ValueError):
                        continue
        found.sort(reverse=True)
        what = "pictures" if kinds == PICTURES else "documents" if kinds == DOCUMENTS else "files"
        return _choices([v for _, v in found[:MAX_FILES]], f"no {what} in your folders yet (Tools → Files)")

    return look


def sheets(values: dict) -> dict:
    from walaa.tools import sheets as sh

    return _choices(sh.sheet_list({}), "no sheets yet: sheet.save makes one")


def lists(values: dict) -> dict:
    from walaa.core import lists as ls

    return _choices([{"value": x["name"], "label": f"{x['title']} ({x['count']})"} for x in ls.all_lists()], "no lists yet")


def _list_named(values: dict):
    from walaa.core import lists as ls

    name = str(values.get("list") or "").strip().strip('"')
    return ls.load(name) if name else None


def statuses(values: dict) -> dict:
    from walaa.core import lists as ls

    data = _list_named(values)
    return _choices((data or {}).get("statuses") or list(ls.STATUSES))


def list_items(values: dict) -> dict:
    data = _list_named(values)
    if not data:
        return _choices([], "choose the list first")
    return _choices([str(i.get("title") or i.get("id")) for i in data.get("items") or []][:MAX_FILES], "that list is empty")


def notes(values: dict) -> dict:
    from walaa.core import lists as ls

    return _choices([n["name"] for n in ls.all_notes()], "no notes yet: notes.write makes one")


def servers(values: dict) -> dict:
    from walaa.tools import ssh

    return _choices([s["name"] for s in ssh.servers()], "add a server first in Servers")


def hooks(values: dict) -> dict:
    from walaa.tools import webhooks

    return _choices(webhooks.names(), "add a web address first in Tools → Web addresses")


def open_apps(values: dict) -> dict:
    from walaa.tools import openwith

    return _choices([{"value": k, "label": v[0]} for k, v in openwith.APPS.items()])


LISTS: dict[str, Callable[[dict], dict]] = {
    "files.*.folder": folders,
    "files.copy.to": folders,
    "files.move.to": folders,
    "files.download.to": folders,
    "files.*.path": file_list(),
    "files.open.app": open_apps,
    "docs.word.path": folders,
    "docs.excel.path": folders,
    "docs.read.path": file_list(DOCUMENTS),
    "docs.open.path": file_list(DOCUMENTS),
    "docs.open.app": open_apps,
    "desktop.open.file": file_list(),
    "gmail.send.attach": file_list(),
    "pictures.*.path": file_list(PICTURES),
    "pictures.*.folder": folders,
    "pictures.segment.cutouts": folders,
    "images.similar.path": file_list(PICTURES),
    "sheet.*.sheet": sheets,
    "titles.top.sheet": sheets,
    "lists.*.list": lists,
    "lists.*.status": statuses,
    "lists.mark.item": list_items,
    "notes.*.note": notes,
    "ssh.run.server": servers,
    "webhook.send.hook": hooks,
}


def find(tool: str, action: str, param: str):
    """The list for this value: (fixed words) or a function, or None."""
    for key in (f"{tool}.{action}.{param}", f"{tool}.*.{param}"):
        if key in OPTIONS:
            return OPTIONS[key]
        if key in LISTS:
            return LISTS[key]
    return None
