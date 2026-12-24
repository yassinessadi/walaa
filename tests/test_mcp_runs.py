"""Claude sees blocs as well as skills: their schedules, their runs, and how one run went.

Before, walaa_status.nextRuns, list_schedules and list_runs only knew skills: two scheduled blocs
and the day's bloc runs looked like nothing at all, and a started bloc's result was out of reach."""

import json
import time

from tests.test_remote import env, tools  # noqa: F401 (fixtures)


def wait_for(get, until, tries=100):
    for _ in range(tries):
        got = get()
        if until(got):
            return got
        time.sleep(0.05)
    return got


def test_bloc_schedules_and_runs_are_listed_with_their_kind(tools, env):  # noqa: F811
    c = env["client"]
    c.put("/blocs/hourly", json={"text": 'bloc "Hourly"\nwhen every 1 hour\ntell me "tick"'})
    c.put("/blocs/greet", json={"text": 'bloc "Greet"\ninput who = "you"\ntell me "hi {who}"'})
    sch = tools.list_schedules()
    assert sch["count"] == 1 and sch["schedules"][0]["kind"] == "bloc" and sch["schedules"][0]["name"] == "hourly"
    status = tools.walaa_status()
    assert status["nextRuns"][0]["kind"] == "bloc" and status["nextRuns"][0]["name"] == "hourly"
    assert status["thisWeek"]["blocs"]["runsWeek"] == 0
    started = tools.run_bloc("greet", {"who": "Sara"})
    run = wait_for(lambda: tools.get_run(started["id"]), lambda r: r["status"] != "running")
    assert run["kind"] == "bloc" and run["status"] == "done" and any("hi Sara" in m for m in run["messages"])
    listed = tools.list_runs()
    assert listed["count"] == 1 and listed["runs"][0]["kind"] == "bloc" and listed["runs"][0]["id"] == started["id"]
    assert tools.walaa_status()["thisWeek"]["blocs"] == {"runsWeek": 1, "doneWeek": 1, "failedWeek": 0}


def test_a_failed_bloc_says_why_and_where(tools, env):  # noqa: F811
    c = env["client"]
    c.put("/blocs/fails", json={"text": 'bloc "Fails"\ntell me "start"\nfail "the shop page was empty"'})
    started = tools.run_bloc("fails")
    run = wait_for(lambda: tools.get_run(started["id"], "bloc"), lambda r: r["status"] != "running")
    assert run["status"] == "failed" and "the shop page was empty" in run["error"] and run["line"] == 3


def test_a_skill_run_in_full_and_an_unknown_run(tools, env):  # noqa: F811
    runs = env["tmp"] / "runs"
    runs.mkdir(exist_ok=True)
    (runs / "new-order-1.json").write_text(
        json.dumps(
            {
                "skill": "new-order",
                "status": "failed",
                "startedAt": "2026-12-24T09:00:00+00:00",
                "error": "the Send button wasn't there",
                "steps": [
                    {"n": 1, "description": "Open the shop", "result": "done"},
                    {"n": 2, "description": "Press Send", "result": "failed"},
                ],
            }
        ),
        encoding="utf-8",
    )
    run = tools.get_run("new-order-1")
    assert run["kind"] == "skill" and run["status"] == "failed" and run["stoppedAt"]["n"] == 2
    assert [s["description"] for s in run["steps"]] == ["Open the shop", "Press Send"]
    assert tools.list_runs()["runs"][0]["kind"] == "skill"
    try:
        tools.get_run("nope")
    except tools.WalaaError as err:
        assert err.code == "not_found"
    else:
        raise AssertionError("an unknown run must say not_found")


def test_nothing_is_an_explicit_empty_list(tools):  # noqa: F811
    assert tools.list_runs() == {"runs": [], "count": 0}
    assert tools.list_schedules() == {"schedules": [], "count": 0}
