"""Teach → Relax: when it runs, what happens when the computer was off, and where it asks you."""

import json
from datetime import datetime, timedelta

import pytest

from walaa.skills import schedules


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "SCHEDULES_FILE", tmp_path / "schedules.json")
    monkeypatch.setattr(schedules, "SKILLS", tmp_path / "skills")
    skill = tmp_path / "skills" / "mail" / "skill.json"
    skill.parent.mkdir(parents=True)
    skill.write_text(json.dumps({"name": "mail", "variables": {"to": {"label": "To", "default": "Client A"}}}), encoding="utf-8")
    return tmp_path


def at(day, hour=10, minute=0):
    return datetime(2026, 12, day, hour, minute, tzinfo=schedules.local_tz())


def test_the_choices_are_kept_on_the_schedule(store):
    e = schedules.add("mail", "0 9 * * 1", {}, if_missed="tell", ask_in="walaa")
    assert (e["ifMissed"], e["askIn"]) == ("tell", "walaa")
    assert schedules.load()[0]["ifMissed"] == "tell"
    plain = schedules.add("mail", "0 9 * * 1", {})
    assert "ifMissed" not in plain and "askIn" not in plain  # as before


@pytest.mark.parametrize("kw", [{"if_missed": "maybe"}, {"ask_in": "email"}])
def test_unknown_choices_are_refused(store, kw):
    with pytest.raises(schedules.ScheduleError):
        schedules.add("mail", "0 9 * * 1", {}, **kw)


def test_a_run_due_while_the_computer_was_off_is_found():
    entry = {"cron": "0 9 * * *", "createdAt": at(20).isoformat()}
    assert schedules.missed_due(entry, at(23)) == at(23, 9)  # the latest one
    # it ran after that: nothing missed
    assert schedules.missed_due({**entry, "lastRun": {"at": at(23, 9, 1).isoformat()}}, at(23)) is None
    # due a minute ago: not late yet, the scheduler is about to run it
    assert schedules.missed_due(entry, at(20, 9, 1)) is None
    assert schedules.missed_due({"cron": "0 9 * * *"}, at(23)) is None  # nothing to count from


class FakeAps:
    def __init__(self):
        self.jobs = []

    def add_job(self, func, trigger, **kw):
        self.jobs.append((trigger, kw.get("id")))


def scheduler():
    s = schedules.Scheduler.__new__(schedules.Scheduler)
    s.aps, s.log = FakeAps(), lambda *a: None
    return s


@pytest.mark.parametrize("choice", ["run", "tell", "skip", None])
def test_after_the_computer_was_off(store, monkeypatch, choice):
    told = []
    monkeypatch.setattr(schedules, "LISTENERS", [lambda entry, source, status: told.append((source, str(status)))])
    entry = {"id": "abc123", "skill": "mail", "cron": "0 9 * * *", "createdAt": at(20).isoformat(), "enabled": True}
    if choice:
        entry["ifMissed"] = choice
    schedules.save([entry])
    s = scheduler()
    s.catch_up(at(23))
    last = (schedules.load()[0].get("lastRun") or {}).get("status")
    if choice == "run":
        assert s.aps.jobs == [("date", "abc123:catch-up")] and last is None and not told
    elif choice == "tell":
        assert not s.aps.jobs and last == "missed" and told == [("schedule:abc123", "missed")]
    elif choice == "skip":
        assert not s.aps.jobs and last == "missed" and not told
    else:  # made before this choice existed: as before, no catch-up
        assert not s.aps.jobs and last is None and not told
    # noted once: the next start doesn't tell it again
    if choice in ("tell", "skip"):
        s.catch_up(at(23, 10, 5))
        assert len(told) == (1 if choice == "tell" else 0)


def test_a_disabled_schedule_is_not_caught_up(store):
    schedules.save(
        [{"id": "x", "skill": "mail", "cron": "0 9 * * *", "createdAt": at(20).isoformat(), "enabled": False, "ifMissed": "run"}]
    )
    s = scheduler()
    s.catch_up(at(23))
    assert not s.aps.jobs


def test_where_it_asks_for_your_yes(store):
    schedules.save(
        [
            {"id": "aaa111", "skill": "mail", "cron": "0 9 * * *", "askIn": "walaa"},
            {"id": "bbb222", "skill": "mail", "cron": "0 9 * * *", "askIn": "telegram"},
            {"id": "ccc333", "skill": "mail", "cron": "0 9 * * *"},
        ]
    )
    assert not schedules.asks_in_telegram("schedule:aaa111")
    assert schedules.asks_in_telegram("schedule:bbb222")
    assert schedules.asks_in_telegram("schedule:ccc333")  # as before
    assert schedules.asks_in_telegram("dashboard") and schedules.asks_in_telegram("schedule:bloc:x")


def test_telegram_keeps_quiet_about_questions_asked_only_in_walaa(store, monkeypatch):
    from walaa.channels import telegram
    from walaa.core import approvals

    schedules.save([{"id": "aaa111", "skill": "mail", "cron": "0 9 * * *", "askIn": "walaa"}])
    pending = [
        {"id": "q1", "source": "schedule:aaa111", "skill": "mail", "step": 1, "total": 2, "description": "Send", "values": {}},
        {"id": "q2", "source": "dashboard", "skill": "mail", "step": 1, "total": 2, "description": "Send", "values": {}},
    ]
    monkeypatch.setattr(approvals, "list_all", lambda status=None: pending)
    sent = []
    bot = telegram.Bot.__new__(telegram.Bot)
    bot.sent, bot.lock = {}, __import__("threading").Lock()
    monkeypatch.setattr(bot, "chat_id", lambda: 1, raising=False)
    monkeypatch.setattr(bot, "send", lambda text, buttons=None: sent.append(text) or len(sent), raising=False)
    monkeypatch.setattr(bot, "save_state", lambda: None, raising=False)
    bot.check_approvals()
    assert list(bot.sent) == ["q2"]


def test_the_endpoint_takes_the_choices(store, monkeypatch):
    from fastapi.testclient import TestClient

    from walaa.web import server

    client = TestClient(server.app, base_url="http://localhost:4317")
    r = client.post("/schedules", json={"skill": "mail", "cron": "0 9 * * 1", "if_missed": "skip", "ask_in": "telegram"})
    assert r.status_code == 200, r.text
    assert (r.json()["ifMissed"], r.json()["askIn"]) == ("skip", "telegram")
    assert client.post("/schedules", json={"skill": "mail", "cron": "0 9 * * 1", "if_missed": "later"}).status_code == 422
    listed = client.get("/schedules").json()["schedules"]
    assert listed[0]["ifMissed"] == "skip"


def test_a_late_run_after_a_sleep_is_skipped_only_when_you_said_so(store):
    """Skip / tell: a short grace time, so a run hours late after a sleep is not done."""
    s = schedules.Scheduler(log=lambda *a: None)
    s.aps.start(paused=True)
    try:
        schedules.save(
            [
                {"id": "skip01", "skill": "mail", "cron": "0 9 * * *", "ifMissed": "skip"},
                {"id": "old001", "skill": "mail", "cron": "0 9 * * *"},
            ]
        )
        s.sync()
        assert s.aps.get_job("skip01").misfire_grace_time == schedules.LATE_S
        assert s.aps.get_job("old001").misfire_grace_time == 6 * 3600  # as before
    finally:
        s.aps.shutdown(wait=False)


def test_late_by_a_minute_does_not_count(store):
    entry = {"cron": "*/5 * * * *", "createdAt": (at(20) - timedelta(minutes=1)).isoformat()}
    assert schedules.missed_due(entry, at(20, 10, 1)) is None
