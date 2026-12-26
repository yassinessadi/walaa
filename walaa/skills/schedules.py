"""Scheduled runs: "run this skill every weekday at 9".

Schedules live in data/schedules.json. The server runs them with APScheduler
and re-reads the file every few seconds, so a schedule added from another
terminal is picked up without a restart.

Each scheduled run is a separate `python -m walaa run` process with no
keyboard, one at a time (two browsers can't share the Walaa profile). When it
reaches a step that needs your OK it creates a pending approval and waits."""

import os
import re
import secrets
import subprocess
import sys
import threading
from datetime import UTC, datetime, timedelta

from walaa import ROOT, RUNS, SCHEDULES_FILE, SKILLS
from walaa.core.store import read_json, write_json

SYNC_EVERY_S = 15
DEFAULT_WAIT_MIN = 60

DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]  # cron numbering: 0 (and 7) = Sunday


class ScheduleError(ValueError):
    pass


# ------------------------------------------------------------------- cron


def _cron_days(field: str) -> str:
    """Standard cron counts weekdays from Sunday = 0; APScheduler counts from
    Monday = 0. "1-5" must mean Monday to Friday, so numbers become names."""
    if field == "*" or not re.search(r"\d", field):
        return field
    days = set()
    for part in field.split(","):
        rng, _, step = part.partition("/")
        step = int(step) if step else 1
        if rng == "*":
            lo, hi = 0, 6
        elif "-" in rng:
            lo, hi = (int(x) for x in rng.split("-", 1))
        else:
            lo = hi = int(rng)
            if step > 1:
                hi = 6
        if not (0 <= lo <= 7 and 0 <= hi <= 7 and lo <= hi) or step < 1:
            raise ScheduleError(f'bad day-of-week "{part}" (use 0-7, where 0 and 7 are Sunday)')
        days.update(d % 7 for d in range(lo, hi + 1, step))
    return ",".join(DAY_NAMES[d] for d in sorted(days))


def local_tz():
    from tzlocal import get_localzone

    return get_localzone()


def trigger_for(cron: str):
    from apscheduler.triggers.cron import CronTrigger

    fields = cron.split()
    if len(fields) != 5:
        raise ScheduleError('cron needs 5 fields: minute hour day month weekday, like "0 9 * * 1-5"')
    minute, hour, day, month, dow = fields
    try:
        return CronTrigger(minute=minute, hour=hour, day=day, month=month, day_of_week=_cron_days(dow), timezone=local_tz())
    except ScheduleError:
        raise
    except ValueError as err:
        raise ScheduleError(f"bad cron: {err}") from err


def next_run(cron: str, after: datetime | None = None) -> datetime | None:
    after = after or datetime.now(local_tz())
    return trigger_for(cron).get_next_fire_time(None, after)


# ------------------------------------------------------------------ store


def load() -> list:
    return read_json(SCHEDULES_FILE, default={"schedules": []}).get("schedules", [])


def save(schedules: list) -> None:
    write_json(SCHEDULES_FILE, {"version": 1, "schedules": schedules})


# A skill is scheduled only after one test run passed and you said it was right (testrun.py).
TEST_FIRST = True

# When a run was due while the computer was off (or asleep): run it when it is back, skip it
# and tell you, or skip it. Schedules made before this choice existed keep their old way: no
# catch-up after the computer was off, late runs after a sleep still happen.
IF_MISSED = ("run", "tell", "skip")
# Where a run asks for your yes: "telegram" (when it is connected; Needs you in Walaa too) or
# "walaa" (only Needs you). Schedules without it ask in both, as before.
ASK_IN = ("telegram", "walaa")
LATE_S = 120  # a run this late counts as missed


def add(
    skill_name: str,
    cron: str,
    values: dict,
    headless: bool = True,
    wait_min: int = DEFAULT_WAIT_MIN,
    in_chrome: bool = False,
    need_test: bool = True,
    if_missed: str | None = None,
    ask_in: str | None = None,
) -> dict:
    """A schedule for a skill. in_chrome: it runs in your own Chrome, with the extension (chrome.py).
    need_test=False (a bloc's "schedule skill" step, which worked before tests existed) adds it
    anyway, marked untested, so the bloc can say so."""
    path = SKILLS / skill_name / "skill.json"
    skill = read_json(path)
    if skill is None:
        raise ScheduleError(f'no skill called "{skill_name}". See them with: python -m walaa list')
    from walaa.skills import testrun
    from walaa.skills.build import migrate

    untested = TEST_FIRST and not testrun.passed(migrate(skill))
    if untested and need_test:
        raise ScheduleError(
            f"Test “{skill.get('task') or skill_name}” once first (Teach a task → Try it now): "
            "a task runs on its own only after one test passed."
        )
    unknown = [k for k in values if k not in skill.get("variables", {})]
    if unknown:
        known = ", ".join(skill.get("variables", {})) or "none"
        raise ScheduleError(f"{', '.join(unknown)} isn't a variable of this skill (it has: {known})")
    trigger_for(cron)  # validates
    if wait_min < 0:
        raise ScheduleError("--wait can't be negative")
    if if_missed is not None and if_missed not in IF_MISSED:
        raise ScheduleError(f"if missed must be one of: {', '.join(IF_MISSED)}")
    if ask_in is not None and ask_in not in ASK_IN:
        raise ScheduleError(f"ask in must be one of: {', '.join(ASK_IN)}")
    entry = {
        "id": secrets.token_hex(3),
        "skill": skill_name,
        "cron": cron,
        "values": values,
        "headless": headless,
        "waitMinutes": wait_min,
        **({"inChrome": True} if in_chrome else {}),
        **({"untested": True} if untested else {}),
        **({"ifMissed": if_missed} if if_missed else {}),
        **({"askIn": ask_in} if ask_in else {}),
        "enabled": True,
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
    }
    schedules = load()
    schedules.append(entry)
    save(schedules)
    return entry


def remove(schedule_id: str) -> dict:
    schedules = load()
    match = [s for s in schedules if s["id"] == schedule_id]
    if not match:
        raise ScheduleError(f'no schedule "{schedule_id}". See them with: python -m walaa schedule list')
    save([s for s in schedules if s["id"] != schedule_id])
    return match[0]


def record_last_run(schedule_id: str, status: str) -> None:
    schedules = load()
    for s in schedules:
        if s["id"] == schedule_id:
            s["lastRun"] = {"at": datetime.now(UTC).isoformat(timespec="seconds"), "status": status}
    save(schedules)


def by_source(source: str) -> dict | None:
    """The schedule a run (or its question) came from: "schedule:<id>"."""
    if not str(source or "").startswith("schedule:") or source.startswith("schedule:bloc:"):
        return None
    return next((s for s in load() if s.get("id") == source.split(":", 1)[1]), None)


def asks_in_telegram(source: str) -> bool:
    """May this run's question go to Telegram? Not when its schedule said "only in Walaa"."""
    entry = by_source(source)
    return not entry or entry.get("askIn") != "walaa"


def _when(text) -> datetime | None:
    try:
        when = datetime.fromisoformat(str(text))
    except (TypeError, ValueError):
        return None
    return when if when.tzinfo else when.replace(tzinfo=UTC)


def missed_due(entry: dict, now: datetime | None = None) -> datetime | None:
    """The last time this schedule was due and didn't run (the computer was off), or None.
    Counted from its last run, its creation or the last time this was checked."""
    now = now or datetime.now(local_tz())
    since = [_when((entry.get("lastRun") or {}).get("at")), _when(entry.get("createdAt")), _when(entry.get("checkedAt"))]
    since = [x for x in since if x]
    if not since:
        return None
    try:
        trigger = trigger_for(entry["cron"])
    except ScheduleError:
        return None
    due, after = None, max(since)
    for _ in range(2000):  # every 5 minutes for a week: enough
        nxt = trigger.get_next_fire_time(None, after + timedelta(seconds=1))
        if nxt is None or nxt > now - timedelta(seconds=LATE_S):
            break
        due, after = nxt, nxt
    return due


def missed(entry: dict, due: datetime | None, log=print) -> None:
    """A run that didn't happen in time: noted on the schedule (Automations shows it) and, for
    "skip and tell me", told to the listeners (Telegram, when connected)."""
    record_last_run(entry["id"], "missed")
    log(f"[{entry['skill']} · {entry['id']}] missed its run of {due.isoformat(timespec='minutes') if due else 'earlier'}")
    if entry.get("ifMissed") != "tell":
        return
    status = RunResult("missed", {"due": due.isoformat(timespec="minutes") if due else ""})
    for listener in list(LISTENERS):
        try:
            listener(entry, source_of(entry), status)
        except Exception as err:  # a listener must never break the scheduler
            log(f"  listener failed: {err}")


# -------------------------------------------------------------- running


def source_of(entry: dict) -> str:
    return entry.get("source") or f"schedule:{entry['id']}"


def command_for(entry: dict) -> list:
    cmd = [
        sys.executable,
        "-m",
        "walaa",
        "run",
        entry["skill"],
        "--wait-approvals",
        str(entry.get("waitMinutes", DEFAULT_WAIT_MIN)),
        "--source",
        source_of(entry),
    ]
    if entry.get("logId"):
        cmd += ["--log-id", entry["logId"]]
    if entry.get("startAt", 1) > 1:
        cmd += ["--from", str(entry["startAt"])] + (["--from-url", entry["startUrl"]] if entry.get("startUrl") else [])
    if entry.get("askEach"):
        cmd.append("--ask-each")
    if entry.get("inChrome"):
        cmd.append("--in-chrome")
    if entry.get("test"):
        cmd.append("--test")
    if entry.get("showStep"):
        cmd += ["--show-step", str(int(entry["showStep"]))]
    if entry.get("teachAfter"):
        cmd += ["--teach-after", str(int(entry["teachAfter"]))]
    if entry.get("headless", True):
        cmd.append("--headless")
    for k, v in entry.get("values", {}).items():
        cmd += ["-v", f"{k}={v}"]
    return cmd


EXIT_STATUS = {0: "done", 1: "stopped", 2: "failed", 3: "waiting"}


class RunResult(str):
    """How a run ended ("done", "failed"…), still usable as that text everywhere, plus what it
    saw: `.data` = {"status", "title", "url", "read": {name: text}, …and each read by its name}."""

    data: dict

    def __new__(cls, status: str, data: dict | None = None):
        obj = super().__new__(cls, status)
        obj.data = {"status": status, **(data or {})}
        return obj


def results_of(log_id: str, status: str) -> RunResult:
    """The status, with what the run's log says it read and where it ended."""
    log = read_json(RUNS / f"{log_id}.json")
    if not isinstance(log, dict):
        return RunResult(status)
    reads = {k: str(v) for k, v in (log.get("read") or {}).items()}
    page = log.get("page") or {}
    data = {
        **reads,
        "title": page.get("title") or "",
        "url": page.get("url") or "",
        "read": reads,
        "found": [f for f in page.get("found") or [] if isinstance(f, dict)],
    }
    data["status"] = status
    return RunResult(status, data)


# Every run started by the server (schedules and the dashboard) goes through
# here, one at a time: two browsers can't share the Walaa profile.
RUN_LOCK = threading.Lock()
LISTENERS = []  # called with (entry, source, status) after every run
ACTIVE = {"run": None}  # what is running now, with its latest output lines
MAX_LINES = 200


RUNNING = {"proc": None, "stopped": False}  # the skill process now (not in ACTIVE: that one is sent as JSON)


def stop_current(grace_s: float = 10) -> str | None:
    """Stop the skill that is running now (Telegram's /stop, the app's Stop). Returns its name,
    or None. Its open question in Needs you is answered "stop", so the run ends by itself, writes
    its log and leaves nothing behind (a Chrome tab being watched…); if it's still running after
    grace_s (busy in a step), its process is ended: Walaa started it."""
    from walaa.core import approvals

    proc, active = RUNNING["proc"], ACTIVE["run"]
    if proc is None or proc.poll() is not None or not active:
        return None
    RUNNING["stopped"] = True
    for a in approvals.list_all("pending"):
        if a.get("skill") == active["skill"]:
            try:
                approvals.decide(a["id"], "stop", by="you (Stop)")
            except Exception:  # noqa: BLE001 - answered at the same moment: fine
                pass

    def end_if_stuck():
        try:
            proc.wait(timeout=grace_s)
        except subprocess.TimeoutExpired:
            proc.terminate()

    if grace_s > 0:
        threading.Thread(target=end_if_stuck, daemon=True).start()
    else:
        proc.terminate()
    return active["skill"]


def run_entry(entry: dict, log=print) -> str:
    """Run one skill in its own process, with no keyboard attached. Returns a RunResult:
    the status, carrying what the run read (see RunResult)."""
    source = source_of(entry)
    entry.setdefault("logId", f"{entry['skill']}-{int(datetime.now(UTC).timestamp() * 1000)}")
    tag = f"[{entry['skill']} · {entry['id']}]"
    with RUN_LOCK:
        active = {
            "skill": entry["skill"],
            "source": source,
            "lines": [],
            "startedAt": datetime.now(UTC).isoformat(timespec="seconds"),
        }
        ACTIVE["run"] = active
        try:
            log(f"{tag} starting")
            proc = subprocess.Popen(
                command_for(entry),
                cwd=ROOT,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                encoding="utf-8",
                errors="replace",
                env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
            )
            RUNNING.update(proc=proc, stopped=False)
            for line in proc.stdout:
                if line.strip():
                    active["lines"] = (active["lines"] + [line.rstrip()])[-MAX_LINES:]
                    log(f"{tag} {line.rstrip()}")
            status = EXIT_STATUS.get(proc.wait(), "failed")
            if RUNNING["stopped"]:
                status = "stopped"
        finally:
            ACTIVE["run"] = None
            RUNNING.update(proc=None, stopped=False)
    status = results_of(entry["logId"], status)
    if source.startswith("schedule:"):
        record_last_run(entry["id"], status)
    log(f"{tag} ended: {status}")
    for listener in list(LISTENERS):  # e.g. the Telegram bot tells you how it went
        try:
            listener(entry, source, status)
        except Exception as err:  # a listener must never break a run
            log(f"{tag} listener failed: {err}")
    return status


def bloc_triggers() -> list:
    from walaa.blocs import lang as bloc

    try:
        return [
            {"name": b["name"], "cron": b["cron"]}
            for b in bloc.list_blocs()
            if b["ok"] and b["cron"] and not bloc.placeholder_inputs(b["inputs"])  # example.com: not on its own
        ]
    except OSError:
        return []


def run_bloc_job(name):
    from walaa.blocs import lang as bloc

    text = bloc.load_text(name)
    waiting = bloc.placeholder_inputs(bloc.check(text).get("inputs", {})) if text else []
    if waiting:  # changed back to an example value since the schedule was made
        print(f"[bloc {name}] not run on its schedule: change {', '.join(waiting)} first (it has its example value)", flush=True)
        return
    bloc.execute(name, source=f"schedule:bloc:{name}")


class Scheduler:
    """APScheduler inside the server, kept in step with data/schedules.json."""

    def __init__(self, log=print):
        from apscheduler.executors.pool import ThreadPoolExecutor
        from apscheduler.schedulers.background import BackgroundScheduler

        self.log = log
        self.lock = threading.Lock()
        self.loaded = {}  # schedule id -> fingerprint
        self.aps = BackgroundScheduler(
            timezone=local_tz(),
            executors={"default": ThreadPoolExecutor(1), "sync": ThreadPoolExecutor(1), "blocs": ThreadPoolExecutor(2)},
            # one run at a time; a run that is late (another run was waiting for you) still happens
            job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 6 * 3600},
        )

    def start(self):
        # start paused so jobs land in the real job store (re-adding a job
        # before start() doesn't replace it), then let them run
        self.aps.start(paused=True)
        self.sync()
        self.aps.add_job(self.sync, "interval", seconds=SYNC_EVERY_S, id="_sync", executor="sync")
        from apscheduler.events import EVENT_JOB_MISSED

        self.aps.add_listener(self.on_missed, EVENT_JOB_MISSED)
        self.catch_up()
        self.aps.resume()

    def catch_up(self, now: datetime | None = None):
        """Walaa just started: runs that were due while the computer was off, for schedules
        that chose what happens then (Relax: run when it's back, skip and tell me, skip)."""
        for entry in load():
            if not entry.get("enabled", True) or entry.get("ifMissed") not in IF_MISSED:
                continue
            due = missed_due(entry, now)
            if due is None:
                continue
            if entry["ifMissed"] == "run":
                self.log(f"  {entry['skill']} was due {due.isoformat(timespec='minutes')}: running it now")
                self.aps.add_job(run_entry, "date", args=[entry, self.log], id=f"{entry['id']}:catch-up", replace_existing=True)
            else:
                missed(entry, due, self.log)

    def on_missed(self, event):
        """Too late after a sleep (only schedules that said skip): noted, and told if asked."""
        entry = next((s for s in load() if s.get("id") == event.job_id), None)
        if entry:
            missed(entry, event.scheduled_run_time, self.log)

    def shutdown(self):
        self.aps.shutdown(wait=False)

    def sync(self):
        """Add, change and remove jobs to match the schedules file."""
        with self.lock:
            wanted = {s["id"]: s for s in load() if s.get("enabled", True)}
            for b in bloc_triggers():  # blocs with a "when" line
                wanted[f"bloc:{b['name']}"] = b
            for sid in list(self.loaded):
                if sid not in wanted:
                    self.aps.remove_job(sid)
                    del self.loaded[sid]
                    self.log(f"  schedule {sid} removed")
            for sid, entry in wanted.items():
                if sid.startswith("bloc:"):
                    if self.loaded.get(sid) == entry["cron"]:
                        continue
                    try:
                        trigger = trigger_for(entry["cron"])
                    except ScheduleError as err:
                        self.log(f"! bloc {entry['name']} not scheduled: {err}")
                        continue
                    self.aps.add_job(run_bloc_job, trigger, args=[entry["name"]], id=sid, replace_existing=True, executor="blocs")
                    self.loaded[sid] = entry["cron"]
                    self.log(f'  bloc {entry["name"]} at "{entry["cron"]}", next {self.next_of(sid)}')
                    continue
                fingerprint = (
                    entry["skill"],
                    entry["cron"],
                    tuple(sorted(entry.get("values", {}).items())),
                    entry.get("headless", True),
                    entry.get("waitMinutes"),
                    bool(entry.get("inChrome")),
                    entry.get("ifMissed"),
                )
                if self.loaded.get(sid) == fingerprint:
                    continue
                try:
                    trigger = trigger_for(entry["cron"])
                except ScheduleError as err:
                    self.log(f"! schedule {sid} skipped: {err}")
                    continue
                late = {"misfire_grace_time": LATE_S} if entry.get("ifMissed") in ("tell", "skip") else {}
                self.aps.add_job(run_entry, trigger, args=[entry, self.log], id=sid, replace_existing=True, **late)
                self.loaded[sid] = fingerprint
                self.log(f'  schedule {sid}: {entry["skill"]} at "{entry["cron"]}", next {self.next_of(sid)}')

    def next_of(self, sid):
        job = self.aps.get_job(sid)
        when = getattr(job, "next_run_time", None) if job else None
        if when is None and sid in self.loaded:
            if sid.startswith("bloc:"):
                when = next_run(self.loaded[sid])
            else:
                entry = next((s for s in load() if s["id"] == sid), None)
                when = next_run(entry["cron"]) if entry else None
        return when.strftime("%a %d %b %H:%M") if when else "never"
