"""A test run: every step on one item, each result checked, and a stop before anything that
sends, pays, deletes or submits. Nothing leaves the computer. A skill is scheduled only after
you saw one test pass and said it was right (kept in data/tests/, never in the skill itself)."""

import hashlib
import json
from datetime import UTC, datetime

from walaa import DATA, RUNS
from walaa.core.store import read_json, write_json

TESTS = DATA / "tests"

# What a step of a test did, for the Try page: checked, stuck, asks you first, not tried.
CHECKED = ("done", "skipped")
STUCK = ("not-found", "no-effect", "failed")


def stops_before(s: dict) -> str | None:
    """Why a test stops before this step, or None when the test may do it."""
    from walaa.skills.build import RISKY

    if s.get("skip"):
        return None
    if s.get("secret"):
        return "only you type this"
    if s.get("needsApproval") or s.get("risky"):
        return s.get("approvalReason") or "it sends, pays, deletes or submits"
    if s["action"] in ("click", "press"):
        words = " ".join(str(s.get(k) or "") for k in ("label", "text", "description"))
        if RISKY.search(words):
            return "it sends, pays, deletes or submits"
    return None


def what_it_typed(skill: dict, upto: int, values: dict) -> list:
    """The values the test typed or chose before it stopped (the email it would send…),
    never a secret: [{"label", "value"}]."""
    from walaa.skills.runner import fill

    out = []
    for s in skill["steps"][: max(0, upto - 1)]:
        if s.get("skip") or s.get("secret") or s["action"] not in ("fill", "select"):
            continue
        try:
            value = fill(s.get("value") or "", values)
        except ValueError:
            continue
        label = s.get("label") or s["description"]
        out = [o for o in out if o["label"] != label]  # typed twice in the same box: the last one
        out.append({"label": label, "value": str(value)[:2000]})
    return out[-8:]


def summary(skill: dict, log: dict, values: dict) -> dict:
    """Mark the steps the test didn't reach and say how it went, into log["test"]."""
    seen = {e["n"] for e in log["steps"]}
    for i, s in enumerate(skill["steps"], 1):
        if i not in seen:
            log["steps"].append({"n": i, "description": s["description"], "result": "not-tried"})
    log["steps"].sort(key=lambda e: e["n"])
    for e in log["steps"]:
        if "result" not in e:  # the step it was on when something broke
            e["result"], e["why"] = "failed", log.get("error") or "Something went wrong on this step"
    stuck = next((e for e in log["steps"] if e.get("result") in STUCK), None)
    stop = next((e for e in log["steps"] if e.get("result") == "asks-first"), None)
    passed = log.get("status") == "tested" and stuck is None and "error" not in log
    upto = stop["n"] if stop else len(skill["steps"]) + 1
    log["test"] = {
        "passed": passed,
        "stuckAt": stuck["n"] if stuck else None,
        "why": (stuck.get("why") if stuck else None) or (log.get("error") if not passed else None),
        "stoppedBefore": stop["n"] if stop else None,
        "typed": what_it_typed(skill, upto, values),
        "fingerprint": fingerprint(skill),
    }
    return log["test"]


def fingerprint(skill: dict) -> str:
    """The steps as they were tested: a test of other steps doesn't count."""
    keep = [
        {
            k: s.get(k)
            for k in (
                "action",
                "description",
                "label",
                "url",
                "value",
                "key",
                "selectors",
                "skip",
                "pick",
                "needsApproval",
                "secret",
            )
        }
        for s in skill["steps"]
    ]
    return hashlib.sha256(json.dumps(keep, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def latest(skill_name: str) -> dict | None:
    """The newest test run of this skill (its run log), or None."""
    if not RUNS.is_dir():
        return None
    logs = sorted(RUNS.glob(f"{skill_name}-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in logs[:200]:
        log = read_json(path)
        if isinstance(log, dict) and log.get("skill") == skill_name and isinstance(log.get("test"), dict):
            return {**log, "id": path.stem}
    return None


def confirm(skill: dict, log_id: str) -> dict:
    """You saw this test pass and said "Yes, this is right": the skill may now be scheduled."""
    log = read_json(RUNS / f"{log_id}.json") if log_id.startswith(f"{skill['name']}-") else None
    test = (log or {}).get("test") if isinstance(log, dict) else None
    if not test or not test.get("passed"):
        raise ValueError("That test didn't pass: try it again first")
    if test.get("fingerprint") != fingerprint(skill):
        raise ValueError("The steps changed since that test: try it again first")
    entry = {"log": log_id, "fingerprint": test["fingerprint"], "at": datetime.now(UTC).isoformat(timespec="seconds")}
    write_json(TESTS / f"{skill['name']}.json", entry)
    return entry


def passed(skill: dict) -> bool:
    """True once a test of the skill's current steps passed and you said it was right."""
    entry = read_json(TESTS / f"{skill['name']}.json")
    return isinstance(entry, dict) and entry.get("fingerprint") == fingerprint(skill)
