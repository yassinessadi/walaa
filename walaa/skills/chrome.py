"""“Run in my Chrome”: a skill's steps done in your own Chrome, by the Walaa extension.

Sites that refuse a browser driven by a program (Google's sign-in says "This browser or app
may not be secure") work in your own Chrome, with your own sessions. Walaa still decides
everything here: which step comes next, that the page is one of the skill's sites, asking you
before anything risky, the run's log. The extension only does the one step it is given, in one
tab, by code (drive.js), and only on sites you allowed in Walaa and in Chrome.

Walaa and the extension talk through the server, like questions do: a run puts a command in
data/chrome/queue, the extension takes it (GET /chrome/next) and sends back what happened
(POST /chrome/done/<id>), which the run reads from data/chrome/done.

Only one Chrome is paired (pair.json: its extension id, and a key it checks in every command, so
it takes commands only from this Walaa). Chrome may stop the extension's worker at any time: the
extension notes the command it is doing before it starts, and when it wakes up it says the step
was interrupted instead of doing it again. A command it took but never started goes back in the
queue. A click or Enter that was interrupted is never repeated: the run stops and says so.

When a step can't be found or doesn't move the page on, Walaa asks you to show it in that
Chrome tab (the extension records it, only on the skill's sites) and keeps it as a lesson;
a field only you type (a password, a card) you type yourself in the tab."""

import json
import re
import secrets
import time
from datetime import UTC, datetime

from walaa import DATA, RUNS

CHROME = DATA / "chrome"
PICKUP_S = 150  # the first step waits for Chrome (a scheduled run: the extension checks every 2 min)
STEP_S = 60


class ChromeGone(Exception):
    """Chrome or its extension can't do the run (not open, a site not allowed, the tab closed)."""


class StoppedInChrome(Exception):
    """You pressed Stop in Chrome, or a step that may send was interrupted: never done twice."""


# ------------------------------------------------------------------ pairing


def _pair_file():
    return CHROME / "pair.json"


def paired() -> dict | None:
    from walaa.core.store import read_json

    p = read_json(_pair_file(), None)
    return p if isinstance(p, dict) and re.fullmatch(r"[a-p]{32}", str(p.get("id") or "")) else None


def pair(ext_id: str) -> dict | None:
    """The first extension that says hello is paired (until you unpair it in Walaa)."""
    from walaa.core.store import write_json

    if not re.fullmatch(r"[a-p]{32}", ext_id or ""):
        return None
    current = paired()
    if current:
        return current if current["id"] == ext_id else None
    CHROME.mkdir(parents=True, exist_ok=True)
    p = {"id": ext_id, "key": secrets.token_urlsafe(24), "at": datetime.now(UTC).isoformat(timespec="seconds")}
    write_json(_pair_file(), p)
    return p


def unpair() -> bool:
    if not _pair_file().exists():
        return False
    _pair_file().unlink()
    return True


def is_paired(origin: str) -> bool:
    p = paired()
    return bool(p and origin == f"chrome-extension://{p['id']}")


# ------------------------------------------------------------------ the bridge


def _dirs():
    for d in ("queue", "taken", "done"):
        (CHROME / d).mkdir(parents=True, exist_ok=True)


def send(command: dict, timeout_s: float = STEP_S, sleep=time.sleep) -> dict | None:
    """Give the extension a command and wait for its answer (None: no answer in time)."""
    _dirs()
    cid = secrets.token_hex(4)
    item = {**command, "id": cid, "until": time.time() + timeout_s}
    (CHROME / "queue" / f"{cid}.json").write_text(json.dumps(item, ensure_ascii=False), encoding="utf-8")
    done = CHROME / "done" / f"{cid}.json"
    end = time.monotonic() + timeout_s
    while time.monotonic() < end:
        if done.exists():
            try:
                answer = json.loads(done.read_text(encoding="utf-8"))
            except ValueError:
                answer = {"ok": False, "error": "unreadable answer"}
            done.unlink(missing_ok=True)
            return answer if isinstance(answer, dict) else {"ok": False}
        sleep(0.25)
    for d in ("queue", "taken"):
        (CHROME / d / f"{cid}.json").unlink(missing_ok=True)
    return None


def waiting() -> bool:
    """A run is waiting for Chrome (the extension's hello says so, to start)."""
    q = CHROME / "queue"
    return q.is_dir() and any(_fresh(p) for p in q.glob("*.json"))


def _fresh(p) -> dict | None:
    try:
        item = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if item.get("until", 0) < time.time():
        p.unlink(missing_ok=True)  # its run stopped waiting
        return None
    return item


def take(wait_s: float = 25, sleep=time.sleep) -> dict | None:
    """The next command for the extension, waiting up to wait_s for one.

    The extension asks only when it is doing nothing and has reported everything it did (or was
    doing when Chrome stopped it), so a command still in taken/ was never started: it goes back."""
    _dirs()
    for p in (CHROME / "taken").glob("*.json"):
        if _fresh(p):
            p.replace(CHROME / "queue" / p.name)
    end = time.monotonic() + max(0.0, min(wait_s, 30))
    while True:
        for p in sorted((CHROME / "queue").glob("*.json"), key=lambda x: x.stat().st_mtime):
            item = _fresh(p)
            if item:
                p.replace(CHROME / "taken" / p.name)
                return {k: v for k, v in item.items() if k != "until"}
        if time.monotonic() >= end:
            return None
        sleep(0.25)


def answer(cid: str, result: dict) -> bool:
    if not re.fullmatch(r"[0-9a-f]{8}", cid or ""):
        return False
    taken = CHROME / "taken" / f"{cid}.json"
    if not taken.exists():
        return False  # nobody asked this, or its run stopped waiting
    _dirs()
    (CHROME / "done" / f"{cid}.json").write_text(json.dumps(result, ensure_ascii=False)[:200_000], encoding="utf-8")
    taken.unlink(missing_ok=True)
    return True


# ------------------------------------------------------------------ the run


def run_in_chrome(
    name: str,
    overrides: dict,
    wait_approvals_s: float = 30 * 60,
    source: str = "cli",
    log_id: str | None = None,
    teach_after: int | None = None,
    call=None,
    ask_each: bool = False,
    test: bool = False,
    show_step: int | None = None,
) -> str:
    """Run a skill in your Chrome. Returns done / stopped / failed / waiting, like run_skill.
    ask_each asks for your OK before every step, not only the risky ones. test / show_step: a
    test run that stops before anything that sends (testrun.py), as in run_skill."""
    from walaa.core import approvals
    from walaa.skills import showme, testrun
    from walaa.skills.runner import NEVER_HERE, fill, get_approval, host_allowed, load_skill, never_here, page_of

    skill = load_skill(name)
    values = {k: v["default"] for k, v in skill["variables"].items()}
    values.update({k: v for k, v in overrides.items() if k in skill["variables"]})
    hosts = [h for h in skill["allowedHosts"] if not never_here(h)]
    total = len(skill["steps"])
    if test and show_step is None:
        wait_approvals_s = 0  # a test never waits for an OK: it stops before those steps
    print(f"\n◉ Walaa · {skill['task']} · in your Chrome{' · test run, nothing is sent' if test else ''}")
    log = {
        "skill": skill["name"],
        "source": source,
        "startedAt": datetime.now(UTC).isoformat(),
        "values": values,
        "steps": [],
        "inChrome": True,
    }
    if not (log_id and re.fullmatch(rf"{re.escape(skill['name'])}-\d{{10,16}}", log_id)):
        log_id = f"{skill['name']}-{int(time.time() * 1000)}"
    reads, status = {}, "done"
    first = [True]

    def do(op: str, **kw) -> dict:
        timeout = PICKUP_S if first[0] else STEP_S
        r = (call or send)({"op": op, "hosts": hosts, **kw}, timeout)
        first[0] = False
        if r is not None and r.get("interrupted"):
            step = kw.get("step") or {}
            if op == "step" and (step.get("action") in ("click", "press") or step.get("needsApproval") or step.get("risky")):
                raise StoppedInChrome(
                    f"Chrome stopped Walaa's extension in the middle of “{step.get('description', '')}”. "
                    "I won't do it again, in case it already went through: look at Walaa's tab, then run the rest."
                )
            print(f"↻ Chrome stopped Walaa's extension for a moment: doing “{op}” again.", flush=True)
            r = (call or send)({"op": op, "hosts": hosts, **kw}, PICKUP_S)
            if r is not None and r.get("interrupted"):
                raise ChromeGone("Chrome keeps stopping Walaa's extension. Run it again.")
        if r is None:
            raise ChromeGone("Chrome didn't answer: is it open, with the Walaa extension 0.13.0 or newer?")
        if r.get("stopped"):
            raise StoppedInChrome("You pressed Stop in Chrome.")
        if r.get("needs"):
            raise ChromeGone(f"Allow Walaa on {', '.join(r['needs'])} in Chrome first (Walaa's popup), then run it again.")
        if r.get("closed"):
            raise ChromeGone("You closed Walaa's tab in Chrome.")
        if r.get("error") and not r.get("ok") and not r.get("found") and op != "step":
            raise ChromeGone(r["error"])
        return r

    def ask_you(i: int, s: dict, what: str, why: str, kind: str | None) -> str:
        """A question in Needs you. kind = fix / add: show it in the Chrome tab (recorded)."""
        if wait_approvals_s <= 0:
            return "nobody"
        if kind:
            do("show-start", task=skill["task"])
        a = approvals.create(
            skill["name"],
            i,
            total,
            what,
            why,
            values,
            source,
            wait_approvals_s,
            show_me={"kind": kind, "why": why} if kind else None,
        )
        entry["approval"] = a["id"]
        print(f"🖐 {i}/{total} {why}: do it in the Chrome tab, then answer in Walaa.", flush=True)
        decision = approvals.wait(a["id"])
        if kind:
            shown = do("show-end").get("steps") or []
            steps = showme.to_steps(shown, hosts, values) if decision == "approve" else []
            if steps:
                lesson = showme.save(skill["name"], kind, i, steps, log_id, s["description"])
                entry["lesson"] = lesson["id"]
                log.setdefault("lessons", []).append(lesson["id"])
                print(f"📝 I learned {len(steps)} step(s) from you. Keep them in the skill's page.", flush=True)
        return decision

    def where() -> str:
        from urllib.parse import urlparse

        return urlparse(do("where").get("url") or "").netloc

    try:
        for i, s in enumerate(skill["steps"], 1):
            n = f"{i}/{total}"
            entry = {"n": i, "description": s["description"]}
            log["steps"].append(entry)
            if s.get("skip"):
                entry["result"] = "skipped-slip"
                continue
            if ask_each and s["action"] != "goto" and not s.get("needsApproval"):
                s = {**s, "needsApproval": True, "approvalReason": "you asked to OK every step"}
            if s["action"] == "goto":
                from urllib.parse import urlparse

                url = fill(s["url"], values)
                here = urlparse(url).netloc
            else:
                here = where()
            if never_here(here):
                print(f"✋ {n} {s['description']}: {NEVER_HERE} Stopping.")
                entry["result"], status = "blocked-site", "stopped"
                break
            if not host_allowed(hosts, here):
                print(f"✋ {n} {s['description']}: {here} isn't a site this skill was taught on. Stopping.")
                entry["result"], status = "blocked-site", "stopped"
                break

            if test and show_step == i:
                decision = ask_you(i, s, s["description"], "Show me this step again", "fix")
                entry["result"] = "shown" if decision == "approve" and entry.get("lesson") else "stopped-by-you"
                status = "shown" if entry["result"] == "shown" else "stopped"
                break
            if test and (why := testrun.stops_before(s)):
                print(f"⏸ {n} {s['description']}: a test stops here ({why}). Nothing was sent.", flush=True)
                entry["result"], entry["why"], status = "asks-first", why, "tested"
                break

            if s.get("needsApproval") and not s.get("secret"):
                decision, approval_id = get_approval(skill, s, i, values, False, wait_approvals_s, source)
                if approval_id:
                    entry["approval"] = approval_id
                if decision in ("nobody", "expired"):
                    print(f"⏸ {n} {s['description']}: nobody answered. Stopping.")
                    entry["result"], status = "waiting-approval", "waiting"
                    break
                if decision == "skip":
                    entry["result"] = "skipped"
                    print(f"↷ {n} {s['description']}: skipped, as you said")
                    continue
                if decision != "approve":
                    entry["result"], status = "stopped-by-you", "stopped"
                    break

            if s["action"] == "goto":
                do("open", url=url)
                entry["result"] = "done"
                print(f"✓ {n} {s['description']}")
                continue

            secret = bool(s.get("secret"))
            result = {}
            before = ""
            if not secret:
                before = page_of(do("where").get("url") or "")
                value = fill(s.get("value") or "", values) if s["action"] in ("fill", "select") else ""
                result = do("step", step=s, value=value, waitMs=8000)
                secret = bool(result.get("secret"))
            if secret:
                decision = ask_you(i, s, s["description"], "Only you type this: type it in the Chrome tab", None)
                if decision != "approve":
                    entry["result"], status = (
                        ("waiting-for-you", "waiting") if decision in ("nobody", "expired") else ("stopped-by-you", "stopped")
                    )
                    break
                entry["result"] = "done-by-you"
                continue
            if result.get("elsewhere"):
                print(f"✋ {n} {s['description']}: the tab is on a site this skill wasn't taught on. Stopping.")
                entry["result"], status = "blocked-site", "stopped"
                break
            moved_on = True
            if result.get("ok") and (s.get("expect") or {}).get("leavesPage"):
                moved_on = page_of(result.get("url") or "") != before
            if not result.get("ok") or not moved_on:
                why = (
                    "I couldn't find it on the page"
                    if not result.get("found")
                    else "The page didn't move on, as it did when you showed me"
                )
                print(f"✗ {n} {s['description']}: {why}.")
                if test:
                    entry["why"] = (
                        f"I couldn't find “{s.get('label') or s['description']}” on the page" if not result.get("found") else why
                    )
                decision = ask_you(i, s, s["description"], why, "fix")
                if decision in ("approve", "skip"):
                    entry["result"] = "shown" if decision == "approve" else "skipped"
                    continue
                entry["result"], status = (
                    ("not-found", "failed") if decision in ("nobody", "expired") else ("stopped-by-you", "stopped")
                )
                break
            if s["action"] == "read":
                reads[s["name"]] = result.get("text") or ""
                entry["read"] = reads[s["name"]][:300]
                print(f"📖 {n} {s.get('label') or s['name']}: {reads[s['name']][:200]}", flush=True)
            entry["result"], entry["selector"] = "done", result.get("how")
            print(f"✓ {n} {s['description']}")
            if teach_after == i:
                decision = ask_you(i, s, f"After “{s['description']}”", "Show me what comes next", "add")
                if decision not in ("approve", "skip"):
                    status = "stopped" if decision == "stop" else status
                    break
    except ChromeGone as err:
        status = "failed"
        log["error"] = str(err)
        print(f"✗ {err}")
    except StoppedInChrome as err:
        status = "stopped"
        log["error"] = str(err)
        if log["steps"] and "result" not in log["steps"][-1]:
            log["steps"][-1]["result"] = "stopped-by-you" if str(err).startswith("You pressed") else "interrupted"
        print(f"⏹ {err}")
    else:
        try:  # where the run ended and what was on that page (a search's first results…)
            end = do("ended")
            log["page"] = {
                "title": str(end.get("title") or "")[:200],
                "url": str(end.get("url") or ""),
                "found": [
                    {"text": str(f.get("text") or "")[:200], "url": str(f.get("url") or "")[:500]}
                    for f in (end.get("found") or [])[:5]
                    if isinstance(f, dict)
                ],
            }
        except Exception:  # noqa: BLE001 - an older extension doesn't know "ended": the run still counts
            pass
    finally:
        if test and status == "done":
            status = "tested"  # it reached the end, and nothing in it sends
        log["status"] = status
        log["endedAt"] = datetime.now(UTC).isoformat()
        log["read"] = reads
        if test:
            testrun.summary(skill, log, values)
        counted = [e for e in log["steps"] if e.get("result") not in ("skipped-slip", "before-resume")]
        log["score"] = {
            "done": sum(1 for e in counted if e.get("result") in ("done", "skipped", "shown", "done-by-you")),
            "total": sum(1 for x in skill["steps"] if not x.get("skip")),
        }
        RUNS.mkdir(parents=True, exist_ok=True)
        (RUNS / f"{log_id}.json").write_text(json.dumps(log, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"\n{'✓ Finished' if status == 'done' else f'◌ Ended: {status}'}. The run log is in data/runs/.")
    return status
