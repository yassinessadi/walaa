import json
from datetime import datetime, timedelta

import pytest

from walaa.skills import schedules


@pytest.fixture
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "SCHEDULES_FILE", tmp_path / "schedules.json")
    monkeypatch.setattr(schedules, "SKILLS", tmp_path / "skills")
    skill = tmp_path / "skills" / "new-order" / "skill.json"
    skill.parent.mkdir(parents=True)
    skill.write_text(
        json.dumps(
            {
                "name": "new-order",
                "variables": {
                    "customer_name": {"label": "Customer", "default": "Karim"},
                    "amount_mad": {"label": "Amount", "default": "990"},
                },
            }
        ),
        encoding="utf-8",
    )
    return tmp_path


@pytest.mark.parametrize(
    "field, want",
    [
        ("1-5", "mon,tue,wed,thu,fri"),
        ("0", "sun"),
        ("7", "sun"),
        ("0,6", "sun,sat"),
        ("5-7", "sun,fri,sat"),
        ("*/2", "sun,tue,thu,sat"),
        ("1/2", "mon,wed,fri"),
        ("*", "*"),
        ("mon-fri", "mon-fri"),
    ],
)
def test_cron_days_use_standard_cron_numbering(field, want):
    assert schedules._cron_days(field) == want


@pytest.mark.parametrize("field", ["8", "5-2", "1-9"])
def test_bad_days(field):
    with pytest.raises(schedules.ScheduleError):
        schedules._cron_days(field)


def weekdays_fired(cron, n=7):
    tz = schedules.local_tz()
    t = datetime(2026, 12, 20, 10, 0, tzinfo=tz)  # a Sunday
    out = []
    for _ in range(n):
        t = schedules.next_run(cron, t + timedelta(seconds=1))
        out.append(t.strftime("%a %H:%M"))
    return out


def test_weekdays_at_nine_really_means_monday_to_friday():
    got = weekdays_fired("0 9 * * 1-5", 6)
    assert got == ["Mon 09:00", "Tue 09:00", "Wed 09:00", "Thu 09:00", "Fri 09:00", "Mon 09:00"]


def test_sunday_only():
    assert set(weekdays_fired("30 8 * * 0", 3)) == {"Sun 08:30"}


@pytest.mark.parametrize("cron", ["0 9 * *", "61 9 * * *", "0 25 * * *", "hello", "0 9 * * 1-5 2026"])
def test_bad_cron_rejected(cron):
    with pytest.raises(schedules.ScheduleError):
        schedules.trigger_for(cron)


def test_add_list_remove(store):
    e = schedules.add("new-order", "0 9 * * 1-5", {"customer_name": "سارة"})
    assert e["headless"] and e["waitMinutes"] == 60 and e["enabled"]
    saved = json.loads((store / "schedules.json").read_text(encoding="utf-8"))
    assert saved["schedules"][0]["values"]["customer_name"] == "سارة"
    assert [s["id"] for s in schedules.load()] == [e["id"]]
    schedules.remove(e["id"])
    assert schedules.load() == []


def test_add_checks_skill_variables_and_cron(store):
    with pytest.raises(schedules.ScheduleError, match="no skill"):
        schedules.add("nope", "0 9 * * *", {})
    with pytest.raises(schedules.ScheduleError, match="isn't a variable"):
        schedules.add("new-order", "0 9 * * *", {"colour": "red"})
    with pytest.raises(schedules.ScheduleError):
        schedules.add("new-order", "every day", {})
    assert schedules.load() == []


def test_remove_unknown(store):
    with pytest.raises(schedules.ScheduleError):
        schedules.remove("abc")


def test_command_has_no_keyboard_options(store):
    e = schedules.add("new-order", "0 9 * * *", {"customer_name": "A B"}, headless=False, wait_min=15)
    cmd = schedules.command_for(e)
    assert cmd[1:5] == ["-m", "walaa", "run", "new-order"]
    assert cmd[cmd.index("--wait-approvals") + 1] == "15"
    assert f"schedule:{e['id']}" in cmd and "--headless" not in cmd
    assert cmd[-2:] == ["-v", "customer_name=A B"]


def test_record_last_run(store):
    e = schedules.add("new-order", "0 9 * * *", {})
    schedules.record_last_run(e["id"], "waiting")
    assert schedules.load()[0]["lastRun"]["status"] == "waiting"


def test_scheduler_sync_follows_the_file(store):
    sched = schedules.Scheduler(log=lambda *_: None)
    sched.aps.start(paused=True)  # jobs are kept but don't fire
    a = schedules.add("new-order", "0 9 * * 1-5", {})
    sched.sync()
    assert sched.aps.get_job(a["id"]) is not None
    assert sched.next_of(a["id"]).startswith(("Mon", "Tue", "Wed", "Thu", "Fri"))

    # editing the cron in the file replaces the job
    items = schedules.load()
    items[0]["cron"] = "0 18 * * *"
    schedules.save(items)
    sched.sync()
    assert "18:00" in sched.next_of(a["id"])

    # a broken entry is skipped, not fatal
    items = schedules.load()
    items.append({**items[0], "id": "bad", "cron": "nonsense"})
    schedules.save(items)
    sched.sync()
    assert sched.aps.get_job("bad") is None

    schedules.remove(a["id"])
    sched.sync()
    assert sched.aps.get_job(a["id"]) is None
    sched.shutdown()
