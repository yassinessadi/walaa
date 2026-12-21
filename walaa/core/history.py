"""Cleaning up run history: skill runs (data/runs/) and bloc runs (data/blocs/runs/).

A run log is one JSON file named "<skill or bloc>-<milliseconds>.json"; its file name
(without .json) is the run's id. Only these files are ever deleted: never a skill, a bloc,
or a schedule.
"""

import re
from datetime import UTC, datetime, timedelta
from pathlib import Path

from walaa.core.store import read_json

RUN_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}-\d{10,16}$")
OWNER_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,80}$")  # a skill or bloc name: safe inside a file pattern
STATUSES = ("done", "failed", "stopped", "waiting")


def path_of(folder: Path, run_id: str) -> Path | None:
    """The run's file, if the id is well formed (no folders, no tricks) and it exists."""
    if not RUN_ID_RE.match(run_id or ""):
        return None
    p = folder / f"{run_id}.json"
    return p if p.is_file() else None


def remove_log(p: Path):
    """A run log and its pictures: where steps failed (<id>-step<n>.png) and where it ended (<id>-end.png)."""
    p.unlink(missing_ok=True)
    for shot in [*p.parent.glob(f"{p.stem}-step*.png"), p.parent / f"{p.stem}-end.png"]:
        shot.unlink(missing_ok=True)


def delete_run(folder: Path, run_id: str) -> bool:
    p = path_of(folder, run_id)
    if not p:
        return False
    remove_log(p)
    return True


def started(record: dict, file: Path) -> datetime:
    try:
        return datetime.fromisoformat(record["startedAt"])
    except (KeyError, TypeError, ValueError):
        return datetime.fromtimestamp(file.stat().st_mtime, UTC)


def clear(
    folder: Path, owner_key: str, owner: str | None = None, status: str | None = None, older_than_days: int | None = None
) -> int:
    """Delete the run logs that match every filter given; returns how many.

    owner_key is "skill" or "bloc"; owner limits it to one skill or bloc.
    """
    if not folder.is_dir():
        return 0
    cutoff = datetime.now(UTC) - timedelta(days=older_than_days) if older_than_days else None
    removed = 0
    for f in folder.glob("*.json"):
        if not RUN_ID_RE.match(f.stem):
            continue
        record = read_json(f)
        if not isinstance(record, dict):
            # A broken log tells nothing: it goes with any clean-up of everything.
            if owner is None and status is None and cutoff is None:
                remove_log(f)
                removed += 1
            continue
        if owner is not None and record.get(owner_key) != owner:
            continue
        if status is not None and record.get("status") != status:
            continue
        if cutoff is not None and started(record, f) >= cutoff:
            continue
        remove_log(f)
        removed += 1
    return removed


def stats(folder: Path, owner_key: str, owner: str) -> dict:
    """How a skill or bloc has done: counts by result, and its last run."""
    counts = {s: 0 for s in STATUSES}
    last = None
    if folder.is_dir() and OWNER_RE.match(owner or ""):
        for f in folder.glob(f"{owner}-*.json"):
            record = read_json(f)
            if not isinstance(record, dict) or record.get(owner_key) != owner:
                continue
            s = record.get("status")
            if s in counts:
                counts[s] += 1
            if last is None or (record.get("startedAt") or "") > (last.get("startedAt") or ""):
                last = record
    total = sum(counts.values())
    return {
        "total": total,
        **counts,
        "successRate": round(100 * counts["done"] / total) if total else None,
        "lastAt": last.get("startedAt") if last else None,
        "lastStatus": last.get("status") if last else None,
        "lastScore": last.get("score") if last else None,
    }
