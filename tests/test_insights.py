from datetime import UTC, datetime, timedelta

from walaa.skills import insights

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


def at(days=0, hours=0):
    return (NOW - timedelta(days=days, hours=hours)).isoformat()


def skill(name="order", task="Send order", learned=2, minutes=None, hosts=("shop.example",)):
    return {"name": name, "task": task, "learnedFrom": learned, "minutesSaved": minutes, "hosts": list(hosts)}


def run(name="order", status="done", days=0, hours=1, source="dashboard", **extra):
    return {"skill": name, "status": status, "startedAt": at(days, hours), "source": source, "stepsDone": 3, **extra}


def rec(rid, task="Find anime", typed=1, clicks=1, days=0):
    return {"id": rid, "task": task, "typed": typed, "clicks": clicks, "hosts": ["www.youtube.com"], "recordedAt": at(days)}


def kinds(items):
    return [i["kind"] for i in items]


# ------------------------------------------------------------------ overview


def test_overview_counts_the_week_only():
    runs = [run(), run(status="failed"), run(days=9), run(status="waiting", days=2)]
    o = insights.overview([skill(minutes=10)], runs, [], NOW)
    assert o["runsWeek"] == 3 and o["doneWeek"] == 1 and o["mistakesWeek"] == 1
    assert o["savedMinutesWeek"] == 10 and o["timeKnown"]


def test_overview_without_minutes_says_time_unknown():
    o = insights.overview([skill()], [run()], [], NOW)
    assert o["savedMinutesWeek"] == 0 and not o["timeKnown"]


def test_overview_skills_on_counts_enabled_schedules_of_existing_skills():
    schedules = [{"skill": "order"}, {"skill": "gone"}, {"skill": "order", "enabled": False}]
    assert insights.overview([skill()], [], schedules, NOW)["skillsOn"] == 1


def test_overview_today_is_sorted_oldest_first():
    o = insights.overview([skill()], [run(hours=1), run(hours=3, status="failed")], [], NOW)
    assert [e["status"] for e in o["today"]] == ["failed", "done"]


# ------------------------------------------------------------------ noticing


def test_suggests_a_schedule_after_three_runs_by_hand():
    runs = [run(days=d) for d in (1, 3, 5)]
    items = insights.insights([skill()], runs, [], [], NOW)
    assert kinds(items) == ["schedule"]
    assert items[0]["action"] == {"type": "schedule", "skill": "order", "label": "Schedule it"}


def test_no_schedule_suggestion_when_scheduled_old_or_automatic():
    runs = [run(days=d) for d in (1, 3, 5)]
    assert insights.insights([skill()], runs, [], [{"skill": "order"}], NOW) == []
    assert insights.insights([skill()], [run(days=d) for d in (20, 21, 22)], [], [], NOW) == []
    auto = [run(days=d, source="schedule:abc") for d in (1, 3, 5)]
    assert insights.insights([skill()], auto, [], [], NOW) == []


def test_two_failures_ask_to_be_shown_again():
    runs = [run(status="failed", hours=1, stoppedAt={"description": "Click “Send”"}), run(status="failed", hours=2), run(days=3)]
    items = insights.insights([skill()], runs, [], [], NOW)
    assert kinds(items) == ["failing"]
    assert "Click “Send”" in items[0]["text"]
    assert items[0]["action"]["type"] == "teach" and items[0]["action"]["hosts"] == ["shop.example"]


def test_one_failure_after_success_is_not_noticed():
    assert insights.insights([skill()], [run(status="failed", hours=1), run(hours=2)], [], [], NOW) == []


def test_unanswered_twice():
    runs = [run(status="waiting", hours=1), run(status="waiting", hours=2)]
    assert kinds(insights.insights([skill()], runs, [], [], NOW)) == ["unanswered"]


def test_two_recordings_of_a_task_offer_a_skill():
    recs = [rec("a", days=1), rec("b", task="  find ANIME "), rec("empty", typed=0, clicks=0)]
    items = insights.insights([], [], recs, [], NOW)
    assert kinds(items) == ["make"]
    assert items[0]["action"]["recordings"] == ["b", "a"]  # newest first, empty one left out


def test_one_recording_asks_for_another():
    items = insights.insights([], [], [rec("a")], [], NOW)
    assert kinds(items) == ["once"]
    assert items[0]["action"] == {"type": "teach", "task": "Find anime", "hosts": ["www.youtube.com"], "label": "Show me again"}


def test_recordings_already_learned_are_quiet():
    learned = skill(name="find-anime", task="Find anime", learned=2)
    assert insights.insights([learned], [], [rec("a"), rec("b")], [], NOW) == []
    once = skill(name="find-anime", task="Find anime", learned=1)
    assert insights.insights([once], [], [rec("a")], [], NOW) == []
    # Learned from one, but now there are two: offer to relearn from both.
    assert kinds(insights.insights([once], [], [rec("a"), rec("b")], [], NOW)) == ["make"]


def test_most_urgent_first():
    runs = [run("order", status="failed", hours=1), run("order", status="failed", hours=2)] + [
        run("other", days=d) for d in (1, 2, 3)
    ]
    items = insights.insights([skill(), skill("other", "Other")], runs, [rec("a")], [], NOW)
    assert kinds(items) == ["failing", "schedule", "once"]


def test_bad_timestamps_do_not_crash():
    runs = [{"skill": "order", "status": "done", "startedAt": "nonsense"}, {"skill": "order"}]
    insights.insights([skill()], runs, [], [], NOW)
    insights.overview([skill()], runs, [], NOW)
