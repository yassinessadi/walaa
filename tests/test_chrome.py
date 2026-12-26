"""Run in my Chrome: Walaa decides each step, the extension does it in your Chrome."""

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

from walaa.core import approvals
from walaa.skills import build as sk
from walaa.skills import chrome, runner, schedules, showme
from walaa.web import server

HOST = "shop.example"
EXT = "chrome-extension://" + "a" * 32


@pytest.fixture
def bridge(tmp_path, monkeypatch):
    monkeypatch.setattr(chrome, "CHROME", tmp_path / "chrome")
    monkeypatch.setattr(chrome, "RUNS", tmp_path / "runs")
    for mod in (sk, runner, showme, server, schedules):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
    return tmp_path


def test_a_command_goes_to_the_extension_and_its_answer_comes_back(bridge):
    def extension():
        cmd = chrome.take(wait_s=5)
        assert cmd["op"] == "open" and "until" not in cmd
        assert chrome.answer(cmd["id"], {"ok": True, "url": "https://shop.example/"})

    t = threading.Thread(target=extension)
    t.start()
    assert chrome.send({"op": "open", "url": "https://shop.example/"}, timeout_s=5) == {
        "ok": True,
        "url": "https://shop.example/",
    }
    t.join()
    assert not chrome.waiting()


def test_no_answer_in_time_and_old_commands_go_away(bridge):
    assert chrome.send({"op": "where"}, timeout_s=0.3) is None
    assert not chrome.waiting() and chrome.take(wait_s=0) is None
    assert not chrome.answer("deadbeef", {"ok": True})  # nobody asked
    assert not chrome.answer("../x", {})


def skill_with(*steps):
    s = {
        "version": sk.SKILL_VERSION,
        "name": "order",
        "task": "New order",
        "learnedFrom": 1,
        "createdAt": "2026-12-24T00:00:00+00:00",
        "allowedHosts": [HOST],
        "variables": {"customer": {"label": "Customer", "default": "Sara"}},
        "warnings": [],
        "steps": [{"action": "goto", "url": f"https://{HOST}/new", "description": "Open the form"}, *steps],
    }
    sk.save_skill(s)
    return s


class FakeChrome:
    """The extension, played by the test: answers each command from a script."""

    def __init__(self, url=f"https://{HOST}/new", **answers):
        self.url, self.answers, self.got = url, answers, []

    def __call__(self, command, timeout):
        self.got.append(command)
        op = command["op"]
        if op == "open":
            self.url = command["url"]
            return {"ok": True, "url": self.url}
        if op == "where":
            return {"ok": True, "url": self.url}
        if op == "show-start":
            return {"ok": True}
        if op == "show-end":
            return {"ok": True, "steps": self.answers.get("shown", [])}
        if op == "ended":
            return {"ok": False, "error": "unknown ended"}  # an older extension
        label = command["step"].get("label")
        return self.answers.get(label, {"ok": True, "found": True, "how": "css", "url": self.url})


def answer_all(decision="approve"):
    stop = threading.Event()

    def loop():
        while not stop.is_set():
            for a in approvals.list_all("pending"):
                approvals.decide(a["id"], decision, "test")
            stop.wait(0.1)

    threading.Thread(target=loop, daemon=True).start()
    return stop


def test_a_run_in_chrome_does_each_step_and_asks_before_a_send(bridge):
    skill_with(
        {"action": "fill", "description": "Type the name", "label": "Name", "selectors": ["#n"], "value": "{{customer}}"},
        {"action": "read", "description": "Read the price", "label": "Price", "name": "price", "selectors": ["#p"]},
        {
            "action": "click",
            "description": "Click “Send”",
            "label": "Send",
            "selectors": ["#s"],
            "needsApproval": True,
            "risky": True,
        },
    )
    fake = FakeChrome(Price={"ok": True, "found": True, "text": "99 MAD", "url": f"https://{HOST}/new"})
    stop = answer_all()
    try:
        status = chrome.run_in_chrome("order", {"customer": "Karim"}, wait_approvals_s=30, call=fake)
    finally:
        stop.set()
    assert status == "done"
    steps = [c for c in fake.got if c["op"] == "step"]
    assert steps[0]["value"] == "Karim" and steps[0]["hosts"] == [HOST]
    log = json.loads(next((bridge / "runs").glob("*.json")).read_text(encoding="utf-8"))
    assert log["inChrome"] and log["read"] == {"price": "99 MAD"}
    assert [e["result"] for e in log["steps"]] == ["done", "done", "done", "done"]
    assert log["steps"][3].get("approval")  # it asked you first


def test_a_step_it_cant_find_you_show_in_chrome_and_it_becomes_a_lesson(bridge):
    skill_with({"action": "click", "description": "Click “Old”", "label": "Old", "selectors": ["#old"]})
    shown = [{"action": "click", "host": HOST, "text": "New", "target": {"tag": "button", "label": "New", "selectors": ["#new"]}}]
    fake = FakeChrome(Old={"ok": False, "found": False}, shown=shown)
    stop = answer_all()
    try:
        assert chrome.run_in_chrome("order", {}, wait_approvals_s=30, call=fake) == "done"
    finally:
        stop.set()
    assert [c["op"] for c in fake.got][-3:] == ["show-start", "show-end", "ended"]
    lessons = showme.list_lessons("order")
    assert lessons[0]["kind"] == "fix" and lessons[0]["steps"][0]["description"] == "Click “New”"


def test_it_never_goes_to_google_search_or_another_site(bridge):
    skill_with({"action": "click", "description": "Click", "label": "X", "selectors": ["#x"]})
    fake = FakeChrome()
    fake.url = "https://www.google.com/search?q=x"
    original = fake.__call__

    def stays_on_google(command, timeout):
        r = original(command, timeout)
        fake.url = "https://www.google.com/search?q=x"
        return r

    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=stays_on_google) == "stopped"
    assert not [c for c in fake.got if c["op"] == "step"]


def test_no_chrome_or_a_site_not_allowed_ends_the_run_with_why(bridge):
    skill_with()
    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=lambda c, t: None) == "failed"
    log = json.loads(next((bridge / "runs").glob("*.json")).read_text(encoding="utf-8"))
    assert "Chrome didn't answer" in log["error"]
    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=lambda c, t: {"ok": False, "needs": [HOST]}) == "failed"


def test_a_secret_field_is_yours_to_type_in_chrome(bridge):
    skill_with({"action": "fill", "description": "You type the PIN", "label": "PIN", "selectors": ["#pin"], "secret": True})
    fake = FakeChrome()
    stop = answer_all()
    try:
        assert chrome.run_in_chrome("order", {}, wait_approvals_s=30, call=fake) == "done"
    finally:
        stop.set()
    assert not [c for c in fake.got if c["op"] == "step"]  # never typed by Walaa


def test_only_the_paired_extension_takes_steps(bridge):
    client = TestClient(server.app, base_url="http://localhost:4317")
    assert client.get("/chrome/next?wait=0").status_code == 403
    assert client.get("/chrome/next?wait=0", headers={"Origin": EXT}).status_code == 403  # not paired yet
    hello = {"version": "0.13.0", "id": "a" * 32, "granted": []}
    # a hello that claims another extension's id doesn't pair it, nor get the key
    assert "driveKey" not in client.post("/extension/hello", json={**hello, "id": "b" * 32}, headers={"Origin": EXT}).json()
    key = client.post("/extension/hello", json=hello, headers={"Origin": EXT}).json()["driveKey"]
    assert client.post("/chrome/next?wait=0", headers={"Origin": EXT}).json() == {"command": None, "key": key}
    assert client.post("/chrome/done/deadbeef", json={"ok": True}, headers={"Origin": EXT}).status_code == 404
    # a second Chrome (another extension id) isn't paired while the first one is
    other = "chrome-extension://" + "c" * 32
    assert "driveKey" not in client.post("/extension/hello", json={**hello, "id": "c" * 32}, headers={"Origin": other}).json()
    assert client.get("/chrome/next?wait=0", headers={"Origin": other}).status_code == 403
    assert client.get("/extension").json()["paired"] == "a" * 32
    # unpaired in Walaa: the next one that says hello is paired, with a new key
    assert client.post("/extension/unpair").json() == {"unpaired": True}
    key2 = client.post("/extension/hello", json={**hello, "id": "c" * 32}, headers={"Origin": other}).json()["driveKey"]
    assert key2 != key and client.get("/chrome/next?wait=0", headers={"Origin": EXT}).status_code == 403


def test_a_command_taken_but_never_started_goes_back_to_the_queue(bridge):
    chrome._dirs()
    item = {"op": "where", "id": "abcd1234", "until": time.time() + 60}
    (bridge / "chrome" / "taken" / "abcd1234.json").write_text(json.dumps(item), encoding="utf-8")
    # The extension asks again only after it reported what it did: this one never started.
    assert chrome.take(wait_s=0)["id"] == "abcd1234"


def interrupted_at(label):
    class Fake(FakeChrome):
        def __call__(self, command, timeout):
            if command.get("step", {}).get("label") == label and not getattr(self, "once", False):
                self.got.append(command)
                self.once = True
                return {"ok": False, "interrupted": True}
            return super().__call__(command, timeout)

    return Fake()


def test_an_interrupted_read_is_done_again_but_a_click_never(bridge):
    skill_with(
        {"action": "read", "description": "Read the price", "label": "Price", "name": "price", "selectors": ["#p"]},
        {"action": "click", "description": "Click “Send”", "label": "Send", "selectors": ["#s"]},
    )
    fake = interrupted_at("Price")
    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=fake) == "done"
    assert [c["step"]["label"] for c in fake.got if c["op"] == "step"] == ["Price", "Price", "Send"]

    fake = interrupted_at("Send")
    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=fake) == "stopped"
    assert [c["step"]["label"] for c in fake.got if c["op"] == "step"] == ["Price", "Send"]  # never twice
    log = sorted((bridge / "runs").glob("*.json"))[-1]
    data = json.loads(log.read_text(encoding="utf-8"))
    assert data["steps"][-1]["result"] == "interrupted" and "won't do it again" in data["error"]


def test_stop_in_chrome_stops_the_run(bridge):
    skill_with({"action": "click", "description": "Click “Next”", "label": "Next", "selectors": ["#n"]})
    fake = FakeChrome(Next={"ok": False, "stopped": True})
    assert chrome.run_in_chrome("order", {}, wait_approvals_s=0, call=fake) == "stopped"
    data = json.loads(next((bridge / "runs").glob("*.json")).read_text(encoding="utf-8"))
    assert data["steps"][-1]["result"] == "stopped-by-you"


def test_ask_each_asks_before_every_step_in_chrome_too(bridge):
    skill_with({"action": "click", "description": "Click “Next”", "label": "Next", "selectors": ["#n"]})
    fake = FakeChrome()
    # nobody answers: it waits for you instead of clicking
    status = chrome.run_in_chrome("order", {}, wait_approvals_s=0.2, call=fake, ask_each=True)
    assert status == "waiting" and not [c for c in fake.got if c["op"] == "step"]


def test_the_run_goes_to_chrome():
    cmd = schedules.command_for({"id": "a1", "skill": "order", "values": {}, "inChrome": True})
    assert "--in-chrome" in cmd


def test_a_schedule_can_run_in_chrome(bridge, tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "SCHEDULES_FILE", tmp_path / "schedules.json")
    skill_with()
    entry = schedules.add("order", "0 9 * * 1-5", {}, in_chrome=True)
    assert entry["inChrome"] is True and "--in-chrome" in schedules.command_for(entry)
    plain = schedules.add("order", "0 10 * * *", {})
    assert "inChrome" not in plain and "--in-chrome" not in schedules.command_for(plain)
    client = TestClient(server.app, base_url="http://localhost:4317")
    r = client.post("/schedules", json={"skill": "order", "cron": "0 8 * * *", "in_chrome": True})
    assert r.status_code == 200 and r.json()["inChrome"] is True
    assert any(s.get("inChrome") for s in client.get("/schedules").json()["schedules"])


def test_a_run_in_chrome_keeps_where_it_ended_and_what_it_found(tmp_path, monkeypatch):
    import json

    from walaa.skills import build as sk
    from walaa.skills import chrome, runner

    monkeypatch.setattr(chrome, "RUNS", tmp_path / "runs")
    for mod in (sk, runner):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
    sk.save_skill(
        {
            "version": sk.SKILL_VERSION,
            "name": "find",
            "task": "Find",
            "learnedFrom": 1,
            "createdAt": "2026-12-24T00:00:00+00:00",
            "allowedHosts": ["www.youtube.com"],
            "variables": {},
            "warnings": [],
            "steps": [{"action": "goto", "url": "https://www.youtube.com/", "description": "Open"}],
        }
    )

    def call(cmd, timeout):
        if cmd["op"] == "ended":
            return {
                "ok": True,
                "url": "https://www.youtube.com/results?q=x",
                "title": "x",
                "found": [{"text": "Video one", "url": "https://y/1"}],
            }
        return {"ok": True, "url": "https://www.youtube.com/"}

    assert chrome.run_in_chrome("find", {}, call=call, log_id="find-1234567890") == "done"
    log = json.loads((tmp_path / "runs" / "find-1234567890.json").read_text(encoding="utf-8"))
    assert log["page"]["found"] == [{"text": "Video one", "url": "https://y/1"}]


def test_each_skill_says_where_it_runs(bridge):
    skill_with({"action": "fill", "description": "Type the password", "label": "Password", "secret": True})
    client = TestClient(server.app, base_url="http://localhost:4317")
    listed = next(s for s in client.get("/skills").json() if s["name"] == "order")
    assert listed["engine"] == "background" and listed["needsAccount"] is True  # made before engines; a password step
    changed = client.patch("/skills/order", json={"engine": "auto", "needsAccount": False}).json()
    assert changed["engine"] == "auto" and changed["needsAccount"] is False
    assert client.patch("/skills/order", json={"engine": "firefox"}).status_code == 422
    assert "needsAccount" not in client.patch("/skills/order", json={"needsAccount": None}).json()  # Walaa decides again


def test_a_test_in_chrome_stops_before_send(bridge):
    skill_with(
        {"action": "fill", "description": "Type the customer", "label": "Customer", "selectors": ["#c"], "value": "{{customer}}"},
        {"action": "click", "description": "Click “Send”", "label": "Send", "selectors": ["#s"], "needsApproval": True},
    )
    fake = FakeChrome()
    assert chrome.run_in_chrome("order", {}, call=fake, test=True) == "tested"
    clicked = [c["step"]["label"] for c in fake.got if c["op"] == "step"]
    assert clicked == ["Customer"]  # never Send
    data = json.loads(next((bridge / "runs").glob("*.json")).read_text(encoding="utf-8"))
    assert [e["result"] for e in data["steps"]] == ["done", "done", "asks-first"]
    assert data["test"]["passed"] and data["test"]["typed"] == [{"label": "Customer", "value": "Sara"}]
