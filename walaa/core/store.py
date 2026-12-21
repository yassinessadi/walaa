"""Small JSON file helpers that are safe when two processes (the server and a
command in another terminal) read and write the same file on Windows."""

import json
import os
import time
from datetime import UTC
from pathlib import Path

RETRIES = 20


def read_json(path: Path, default=None):
    for _ in range(RETRIES):
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return default
        except (PermissionError, json.JSONDecodeError):
            time.sleep(0.05)  # another process is replacing it right now
    return default


def write_json(path: Path, data) -> None:
    """Write to a temporary file, then swap it in, so readers never see half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    for i in range(RETRIES):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:  # Windows: the target is open in another process
            if i == RETRIES - 1:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(0.05)


# ---------------------------------------------------------------- trash
# Deleting a skill, bloc, saved search, page or recording moves it to data/trash/ for
# TRASH_DAYS days, so a wrong click (or a deletion you didn't expect) can be undone.

TRASH_DAYS = 7


def trash_root() -> Path:
    from walaa import DATA

    return TRASH if TRASH is not None else DATA / "trash"


TRASH = None  # tests point this at a temporary folder


def to_trash(path: Path, kind: str, label: str = "") -> str | None:
    """Move a file or folder to the trash. Returns the trash id (None if there was nothing)."""
    import secrets
    import shutil
    from datetime import datetime

    path = Path(path)
    if not path.exists():
        return None
    prune_trash()
    item_id = datetime.now(UTC).strftime("%Y%m%d%H%M%S") + "-" + secrets.token_hex(3)
    box = trash_root() / item_id
    box.mkdir(parents=True)
    shutil.move(str(path), str(box / path.name))
    write_json(
        box / "trash.json",
        {
            "id": item_id,
            "kind": kind,
            "label": label or path.stem,
            "name": path.name,
            "from": str(path.resolve()),
            "at": datetime.now(UTC).isoformat(timespec="seconds"),
            "t": time.time_ns(),
        },
    )
    print(f"[trash] {kind} “{label or path.stem}” moved to the trash ({item_id})", flush=True)
    return item_id


def list_trash() -> list:
    root = trash_root()
    if not root.is_dir():
        return []
    items = [read_json(d / "trash.json") for d in root.iterdir() if d.is_dir()]
    return sorted((i for i in items if isinstance(i, dict)), key=lambda i: (i["at"], i.get("t", 0)), reverse=True)


def restore(item_id: str) -> dict:
    """Put an item back where it was. Raises ValueError if it can't."""
    import re
    import shutil

    if not re.fullmatch(r"\d{14}-[0-9a-f]{6}", item_id or ""):
        raise ValueError("No such item in the trash")
    box = trash_root() / item_id
    meta = read_json(box / "trash.json")
    if not isinstance(meta, dict) or not (box / meta["name"]).exists():
        raise ValueError("No such item in the trash")
    target = Path(meta["from"])
    from walaa import DATA

    if DATA.resolve() not in target.parents and trash_root().resolve().parent not in target.parents:
        raise ValueError("That item came from outside Walaa's data folder")
    if target.exists():
        raise ValueError(f"Something called {meta['name']} is already there: rename or delete it first")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(box / meta["name"]), str(target))
    shutil.rmtree(box, ignore_errors=True)
    print(f"[trash] {meta['kind']} “{meta['label']}” restored", flush=True)
    return meta


def empty_trash(item_id: str | None = None) -> int:
    """Delete for good: one item, or everything. Returns how many."""
    import shutil

    items = [i for i in list_trash() if item_id in (None, i["id"])]
    for i in items:
        shutil.rmtree(trash_root() / i["id"], ignore_errors=True)
    return len(items)


def prune_trash() -> None:
    import shutil
    from datetime import datetime, timedelta

    cutoff = (datetime.now(UTC) - timedelta(days=TRASH_DAYS)).isoformat(timespec="seconds")
    for i in list_trash():
        if i["at"] < cutoff:
            shutil.rmtree(trash_root() / i["id"], ignore_errors=True)
