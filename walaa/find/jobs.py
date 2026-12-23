"""Find for me in the background: a search keeps going when the page reloads or closes,
and the page follows it live (what it is doing now), then opens the result.

POST /finds/start starts one and returns its job; GET /finds/jobs lists the running and the
last finished ones; GET /finds/jobs/{id} is one job with its steps."""

import secrets
import threading
import time
from datetime import UTC, datetime

JOBS: dict[str, dict] = {}
LOCK = threading.Lock()
KEEP = 20  # finished jobs remembered (the finds themselves are saved in data/finds)
LOCAL = threading.local()


def step(text: str):
    """Say what the search is doing now (anywhere in the search, on its thread)."""
    job = getattr(LOCAL, "job", None)
    if job is not None:
        with LOCK:
            job["steps"].append({"at": round(time.monotonic() - job["_t0"], 1), "text": str(text)[:300]})
            del job["steps"][:-50]


def carry(fn):
    """fn, run on another thread as part of this search: its steps and live results still reach it."""
    job = getattr(LOCAL, "job", None)

    def run(*args, **kw):
        before = getattr(LOCAL, "job", None)
        LOCAL.job = job
        try:
            return fn(*args, **kw)
        finally:
            LOCAL.job = before

    return run


def live(data: dict):
    """What the search has found so far, for the page to show before it ends (replaced each time)."""
    job = getattr(LOCAL, "job", None)
    if job is not None:
        with LOCK:
            job["live"] = data


def public(job: dict) -> dict:
    return {k: v for k, v in job.items() if not k.startswith("_")}


def start(req: dict, work) -> dict:
    """Run `work(req)` (it returns the saved find) on its own thread; returns the job."""
    job = {
        "id": secrets.token_hex(4),
        "request": req,
        "status": "running",
        "startedAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "steps": [],
        "findId": None,
        "error": None,
        "_t0": time.monotonic(),
    }
    with LOCK:
        JOBS[job["id"]] = job
        done = [j for j in JOBS.values() if j["status"] != "running"]
        for old in sorted(done, key=lambda j: j["startedAt"])[:-KEEP]:
            JOBS.pop(old["id"], None)

    def run():
        LOCAL.job = job
        step("Started")
        try:
            found = work(req)
            job["findId"] = found["id"]
            job["status"] = "done"
            step(f"Done: {len(found.get('results') or [])} results")
        except Exception as err:  # the message is for a person (AIUnavailable says why)
            job["status"] = "failed"
            job["error"] = str(err)[:500] or type(err).__name__
            step(f"Didn't work: {job['error']}")
        finally:
            job["endedAt"] = datetime.now(UTC).isoformat(timespec="seconds")
            LOCAL.job = None

    threading.Thread(target=run, daemon=True, name=f"find-{job['id']}").start()
    return public(job)


def all_jobs() -> list:
    with LOCK:
        jobs = sorted(JOBS.values(), key=lambda j: j["startedAt"], reverse=True)
        return [public(j) for j in jobs]


def get(job_id: str) -> dict | None:
    with LOCK:
        job = JOBS.get(job_id)
        return public(job) if job else None
