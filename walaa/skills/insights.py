"""What the Home screen shows: time saved, counts, today's activity, and
"I noticed something" suggestions.

Suggestions come only from data Walaa already keeps (skills, runs, recordings,
schedules). Walaa never watches anything to find them, and a suggestion only
offers: the user decides and starts every recording."""

from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta

MANUAL_RUNS_TO_SUGGEST = 3
MANUAL_WINDOW_DAYS = 14


def parse(ts):
    if not ts:
        return None
    try:
        d = datetime.fromisoformat(ts)
    except (TypeError, ValueError):
        return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def same_task(a: str, b: str) -> bool:
    return " ".join((a or "").lower().split()) == " ".join((b or "").lower().split())


def is_manual(run: dict) -> bool:
    return not (run.get("source") or "").startswith("schedule:")


def overview(skills: list, runs: list, schedules: list, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    week_ago = now - timedelta(days=7)
    minutes = {s["name"]: s.get("minutesSaved") or 0 for s in skills}
    week = [r for r in runs if (parse(r.get("startedAt")) or now) >= week_ago]
    done = [r for r in week if r.get("status") == "done"]
    scheduled = {s["skill"] for s in schedules if s.get("enabled", True)}
    local_today = now.astimezone().date()
    today = [r for r in runs if (d := parse(r.get("startedAt"))) and d.astimezone().date() == local_today]
    return {
        "savedMinutesWeek": round(sum(minutes.get(r.get("skill"), 0) for r in done)),
        "timeKnown": any(minutes.get(r.get("skill")) for r in done) or any(minutes.values()),
        "runsWeek": len(week),
        "doneWeek": len(done),
        "skillsOn": len(scheduled & set(minutes)),
        "mistakesWeek": sum(1 for r in week if r.get("status") == "failed"),
        "today": sorted(
            (
                {
                    "at": r.get("startedAt"),
                    "skill": r.get("skill"),
                    "status": r.get("status"),
                    "stepsDone": r.get("stepsDone"),
                    "source": r.get("source"),
                }
                for r in today
            ),
            key=lambda e: e["at"] or "",
        ),
    }


def insights(skills: list, runs: list, recordings: list, schedules: list, now: datetime | None = None) -> list:
    now = now or datetime.now(UTC)
    out = []
    scheduled = {s["skill"] for s in schedules if s.get("enabled", True)}
    by_skill = defaultdict(list)
    for r in sorted(runs, key=lambda r: r.get("startedAt") or "", reverse=True):
        by_skill[r.get("skill")].append(r)

    for s in skills:
        name, task = s["name"], s.get("task") or s["name"]
        history = by_skill.get(name, [])

        # 1. Run by hand again and again: offer a schedule.
        # Only for a skill that works: never offer to automate one that just failed.
        recent = [
            r for r in history if is_manual(r) and (parse(r.get("startedAt")) or now) >= now - timedelta(days=MANUAL_WINDOW_DAYS)
        ]
        works = bool(history) and history[0].get("status") == "done"
        if name not in scheduled and works and len(recent) >= MANUAL_RUNS_TO_SUGGEST:
            out.append(
                {
                    "kind": "schedule",
                    "skill": name,
                    "title": f"You ran “{task}” {len(recent)} times by hand",
                    "text": "in the last two weeks. Want me to run it on a schedule instead?",
                    "action": {"type": "schedule", "skill": name, "label": "Schedule it"},
                }
            )

        # 2. Failing: the site may have changed, so ask to be shown again.
        last_two = history[:2]
        if len(last_two) == 2 and all(r.get("status") == "failed" for r in last_two):
            where = (last_two[0].get("stoppedAt") or {}).get("description")
            out.append(
                {
                    "kind": "failing",
                    "skill": name,
                    "title": f"“{task}” failed the last 2 times",
                    "text": (f"at “{where}”. " if where else "") + "The page may have changed. Show me the task again?",
                    "action": {"type": "teach", "task": task, "hosts": s.get("hosts", []), "label": "Teach me again"},
                }
            )

        # 3. Asked and nobody answered, twice.
        if len(last_two) == 2 and all(r.get("status") == "waiting" for r in last_two):
            out.append(
                {
                    "kind": "unanswered",
                    "skill": name,
                    "title": f"“{task}” waited for you twice",
                    "text": "and nobody answered in time. Should it run at another hour, or should it ask you less?",
                    "action": {"type": "review", "skill": name, "label": "Review the skill"},
                }
            )

    # 4. Recordings that could become a skill, or need one more run.
    groups = defaultdict(list)
    for r in recordings:
        if r.get("typed", 0) + r.get("clicks", 0) > 0:
            groups[" ".join((r.get("task") or "").lower().split())].append(r)
    for key, recs in groups.items():
        if not key or any(same_task(s.get("task"), key) and (s.get("learnedFrom") or 0) >= min(2, len(recs)) for s in skills):
            continue
        recs = sorted(recs, key=lambda r: r.get("recordedAt") or "", reverse=True)
        task = recs[0].get("task")
        if len(recs) >= 2:
            out.append(
                {
                    "kind": "make",
                    "title": f"I have {len(recs)} recordings of “{task}”",
                    "text": "That's enough to learn what changes each time. Make it a skill?",
                    "action": {
                        "type": "make",
                        "recordings": [r["id"] for r in recs[:2]],
                        "task": task,
                        "label": "Make the skill",
                    },
                }
            )
        else:
            out.append(
                {
                    "kind": "once",
                    "title": f"You showed me “{task}” once",
                    "text": "Show me once more, changing only what changes (like the search or the customer), so I learn which parts vary.",
                    "action": {"type": "teach", "task": task, "hosts": recs[0].get("hosts", []), "label": "Show me again"},
                }
            )

    order = Counter({"failing": 0, "unanswered": 1, "make": 2, "schedule": 3, "once": 4})
    return sorted(out, key=lambda i: order[i["kind"]])
