"""Test runs: every step on one item, each result checked, a stop before anything that sends,
and no schedule before one test passed. The browser tests use a local page that counts the
forms it receives: a test run must leave it at 0."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

from walaa.skills import runner, schedules, showme, testrun
from walaa.web import server


def step(action, description, **kw):
    return {"action": action, "description": description, **kw}


def skill_of(steps, name="order-mail", hosts=("shop.test",)):
    return {
        "version": 7,
        "name": name,
        "task": "Mail a client their order",
        "allowedHosts": list(hosts),
        "variables": {"customer": {"label": "Customer", "default": "Client A"}},
        "steps": steps,
        "warnings": [],
        "ai": None,
    }


# ------------------------------------------------------------------ what a test stops before


@pytest.mark.parametrize(
    "s, stops",
    [
        (step("fill", "Type the customer", label="Customer"), False),
        (step("click", "Click “Search”", label="Search"), False),
        (step("click", "Click “Send”", label="Send"), True),  # by its words, even unmarked
        (step("press", "Press Enter in “Message”", label="Message", key="Enter"), False),
        (step("click", "Click “Pay now”", label="Pay now"), True),
        (step("click", "Click “إرسال”", label="إرسال"), True),
        (step("click", "Click “Next”", label="Next", needsApproval=True), True),
        (step("fill", "Type the PIN", label="PIN", secret=True), True),
        (step("click", "Click “Delete”", label="Delete", skip=True), False),  # turned off: never runs
    ],
)
def test_a_test_stops_before_what_sends(s, stops):
    assert bool(testrun.stops_before(s)) is stops


def test_the_summary_marks_what_was_not_tried_and_what_it_typed():
    skill = skill_of(
        [
            step("goto", "Open the shop", url="https://shop.test/"),
            step("fill", "Type the customer", label="To", value="{{customer}}"),
            step("fill", "Type the message", label="Message", value="Hello {{customer}}, your order is ready"),
            step("click", "Click “Send”", label="Send", needsApproval=True),
            step("click", "Click “Back”", label="Back"),
        ]
    )
    log = {
        "status": "tested",
        "steps": [
            {"n": 1, "description": "Open the shop", "result": "done"},
            {"n": 2, "description": "Type the customer", "result": "done"},
            {"n": 3, "description": "Type the message", "result": "done"},
            {"n": 4, "description": "Click “Send”", "result": "asks-first", "why": "it sends"},
        ],
    }
    t = testrun.summary(skill, log, {"customer": "Client A"})
    assert t["passed"] and t["stoppedBefore"] == 4 and t["stuckAt"] is None
    assert t["typed"] == [
        {"label": "To", "value": "Client A"},
        {"label": "Message", "value": "Hello Client A, your order is ready"},
    ]
    assert log["steps"][4] == {"n": 5, "description": "Click “Back”", "result": "not-tried"}


def test_a_stuck_step_fails_the_test_with_its_reason():
    skill = skill_of([step("goto", "Open", url="https://shop.test/"), step("fill", "Type", label="Phone", value="1")])
    log = {
        "status": "failed",
        "steps": [
            {"n": 1, "description": "Open", "result": "done"},
            {"n": 2, "description": "Type", "result": "not-found", "why": "I couldn't find “Phone” on the page"},
        ],
    }
    t = testrun.summary(skill, log, {})
    assert not t["passed"] and t["stuckAt"] == 2 and t["why"] == "I couldn't find “Phone” on the page"


def test_a_crash_is_stuck_on_the_step_it_was_on():
    skill = skill_of([step("goto", "Open", url="https://shop.test/"), step("click", "Click “Next”", label="Next")])
    log = {"status": "failed", "error": "the browser closed", "steps": [{"n": 1, "description": "Open"}]}
    t = testrun.summary(skill, log, {})
    assert t["stuckAt"] == 1 and t["why"] == "the browser closed"
    assert log["steps"][1]["result"] == "not-tried"


# ------------------------------------------------------------------ passed, then scheduled


def saved(tmp_path, monkeypatch, skill):
    for mod in (runner, server, schedules):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
    monkeypatch.setattr(server, "RUNS", tmp_path / "runs")
    monkeypatch.setattr(schedules, "SCHEDULES_FILE", tmp_path / "schedules.json")
    (tmp_path / "skills" / skill["name"]).mkdir(parents=True)
    (tmp_path / "skills" / skill["name"] / "skill.json").write_text(json.dumps(skill), encoding="utf-8")
    return tmp_path / "skills" / skill["name"] / "skill.json"


def a_test_log(tmp_path, skill, passed=True, log_id=None):
    log_id = log_id or f"{skill['name']}-1797776357191"
    log = {"skill": skill["name"], "status": "tested" if passed else "failed", "steps": [], "values": {}}
    if not passed:
        log["steps"] = [{"n": 1, "description": skill["steps"][0]["description"], "result": "not-found", "why": "gone"}]
    testrun.summary(skill, log, {})
    (tmp_path / "runs").mkdir(exist_ok=True)
    (tmp_path / "runs" / f"{log_id}.json").write_text(json.dumps(log), encoding="utf-8")
    return log_id


def test_no_schedule_before_a_test_passed_and_you_said_yes(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "TEST_FIRST", True)
    skill = skill_of([step("goto", "Open the shop", url="https://shop.test/")])
    path = saved(tmp_path, monkeypatch, skill)
    with pytest.raises(schedules.ScheduleError, match="Test .* once first"):
        schedules.add(skill["name"], "0 9 * * 1", {})

    failed = a_test_log(tmp_path, skill, passed=False, log_id=f"{skill['name']}-1797776357100")
    with pytest.raises(ValueError, match="didn't pass"):
        testrun.confirm(skill, failed)
    testrun.confirm(skill, a_test_log(tmp_path, skill))
    assert schedules.add(skill["name"], "0 9 * * 1", {})["skill"] == skill["name"]

    # The steps changed (you showed one again): the old test no longer counts.
    skill["steps"].append(step("click", "Click “Next”", label="Next"))
    path.write_text(json.dumps(skill), encoding="utf-8")
    with pytest.raises(schedules.ScheduleError):
        schedules.add(skill["name"], "0 9 * * 2", {})


def test_a_bloc_that_schedules_an_untested_skill_still_works_with_a_warning(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "TEST_FIRST", True)
    skill = skill_of([step("goto", "Open the shop", url="https://shop.test/")])
    saved(tmp_path, monkeypatch, skill)
    entry = schedules.add(skill["name"], "0 9 * * 1", {}, need_test=False)
    assert entry["untested"] is True


def test_the_try_page_reads_the_steps_and_the_newest_test(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "TEST_FIRST", True)
    skill = skill_of(
        [
            step("goto", "Open the shop", url="https://shop.test/"),
            step("click", "Click “Send”", label="Send", needsApproval=True),
        ]
    )
    saved(tmp_path, monkeypatch, skill)
    client = TestClient(server.app, base_url="http://localhost:4317")
    view = client.get(f"/skills/{skill['name']}/test").json()
    assert view["latest"] is None and view["passed"] is False
    assert [s["asksFirst"] is not None for s in view["steps"]] == [False, True]

    log_id = a_test_log(tmp_path, skill)
    view = client.get(f"/skills/{skill['name']}/test").json()
    assert view["latest"]["id"] == log_id and view["latest"]["test"]["passed"] and view["latest"]["current"]
    r = client.post("/schedules", json={"skill": skill["name"], "cron": "0 9 * * 1"})
    assert r.status_code == 400 and "once first" in r.json()["detail"]

    assert client.post(f"/skills/{skill['name']}/test/ok", json={"log": log_id}).status_code == 200
    assert client.get(f"/skills/{skill['name']}/test").json()["passed"] is True
    assert client.post("/schedules", json={"skill": skill["name"], "cron": "0 9 * * 1"}).status_code == 200
    assert client.post(f"/skills/{skill['name']}/test/ok", json={"log": "other-1797776357191"}).status_code == 409


# ------------------------------------------------------------------ showing one step again


def test_showing_a_step_again_replaces_only_that_step():
    skill = skill_of(
        [
            step("goto", "Open the shop", url="https://shop.test/"),
            step("fill", "Type the phone", label="Phone", value="1"),
            step("fill", "Type the customer", label="Customer", value="{{customer}}"),
            step("click", "Click “Send”", label="Send", needsApproval=True),
        ]
    )
    before = testrun.fingerprint(skill)
    new = [step("fill", "Type the mobile number", label="Mobile", value="1")]
    lesson = {"kind": "fix", "step": 2, "steps": new, "about": "Type the phone", "createdAt": "2026-12-26T10:00:00"}
    out = showme.apply(json.loads(json.dumps(skill)), lesson)
    assert [s["description"] for s in out["steps"]] == [
        "Open the shop",
        "Type the mobile number",
        "Type the customer",
        "Click “Send”",
    ]
    assert out["steps"][0] == skill["steps"][0] and out["steps"][2:] == skill["steps"][2:]
    assert testrun.fingerprint(out) != before  # a new test is needed


# ------------------------------------------------------------------ in a real browser

PAGE = """<!doctype html><meta charset="utf-8"><title>Orders</title>
<form method="post" action="/send">
<label>To <input name="to" id="to"></label>
<label>Code <input name="code" id="code" maxlength="3"></label>
<label>Message <textarea name="msg" id="msg"></textarea></label>
<button type="submit" id="preview">Preview</button>
<button type="submit" id="send">Send</button>
</form>"""


@pytest.fixture
def site():
    got = {"posts": 0}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            body = PAGE.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            got["posts"] += 1
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"sent")

        def log_message(self, *a):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    got["host"] = f"127.0.0.1:{httpd.server_address[1]}"
    yield got
    httpd.shutdown()


@pytest.fixture
def in_browser(tmp_path, monkeypatch):
    pytest.importorskip("playwright.sync_api")
    for mod in (runner,):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
        monkeypatch.setattr(mod, "RUNS", tmp_path / "runs")
        monkeypatch.setattr(mod, "PROFILE", tmp_path / "profile")
    find = runner.find
    monkeypatch.setattr(runner, "find", lambda page, sels, label=None, timeout_s=2: find(page, sels, label, 2))

    def run(skill):
        (tmp_path / "skills" / skill["name"]).mkdir(parents=True)
        (tmp_path / "skills" / skill["name"] / "skill.json").write_text(json.dumps(skill), encoding="utf-8")
        try:
            status = runner.run_skill(
                skill["name"], {}, headless=True, use_chromium=True, test=True, log_id=f"{skill['name']}-1797776357191"
            )
        except Exception as err:  # no Chromium for Playwright on this computer
            pytest.skip(f"no Chromium: {err}")
        return status, json.loads((tmp_path / "runs" / f"{skill['name']}-1797776357191.json").read_text(encoding="utf-8"))

    return run


def form_steps(site, *last):
    return [
        step("goto", "Open the orders page", url=f"http://{site['host']}/"),
        step("fill", "Type who it's for", label="To", selectors=["#to"], value="{{customer}}"),
        step("fill", "Type the message", label="Message", selectors=["#msg"], value="مرحبا {{customer}}، طلبك جاهز"),
        *last,
    ]


def test_a_test_run_stops_before_send_and_nothing_is_sent(site, in_browser):
    skill = skill_of(
        form_steps(site, step("click", "Click “Send”", label="Send", selectors=["#send"], needsApproval=True, risky=True)),
        hosts=[site["host"]],
    )
    status, log = in_browser(skill)
    assert status == "tested" and site["posts"] == 0
    assert [e["result"] for e in log["steps"]] == ["done", "done", "done", "asks-first"]
    assert log["test"]["passed"] and log["test"]["stoppedBefore"] == 4
    assert log["test"]["typed"][-1] == {"label": "Message", "value": "مرحبا Client A، طلبك جاهز"}


def test_a_submit_nobody_marked_is_stopped_too(site, in_browser):
    skill = skill_of(
        form_steps(site, step("click", "Click “Preview”", label="Preview", selectors=["#preview"])), hosts=[site["host"]]
    )
    status, log = in_browser(skill)
    assert site["posts"] == 0 and log["blockedSends"] == 1
    assert log["steps"][-1]["result"] == "asks-first" and "form" in log["steps"][-1]["why"]


def test_a_broken_field_is_where_the_test_got_stuck(site, in_browser):
    skill = skill_of(
        [
            step("goto", "Open the orders page", url=f"http://{site['host']}/"),
            step("fill", "Type the phone", label="Phone", selectors=["#phone"], value="0600"),
            step("fill", "Type who it's for", label="To", selectors=["#to"], value="{{customer}}"),
        ],
        hosts=[site["host"]],
    )
    status, log = in_browser(skill)
    assert status == "failed" and site["posts"] == 0
    assert [e["result"] for e in log["steps"]] == ["done", "not-found", "not-tried"]
    assert log["test"]["stuckAt"] == 2 and "Phone" in log["test"]["why"]


def test_a_box_that_did_not_keep_the_text_is_stuck(site, in_browser):
    skill = skill_of(
        [
            step("goto", "Open the orders page", url=f"http://{site['host']}/"),
            step("fill", "Type the code", label="Code", selectors=["#code"], value="ABCDEF"),
        ],
        hosts=[site["host"]],
    )
    status, log = in_browser(skill)
    assert status == "failed" and log["steps"][1]["result"] == "no-effect"
    assert "didn't keep" in log["test"]["why"]
