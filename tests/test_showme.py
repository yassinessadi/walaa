"""Show me this step: what you did while a skill ran becomes a lesson you keep or throw away."""

import json

import pytest
from fastapi.testclient import TestClient

from walaa.channels import telegram
from walaa.core import approvals
from walaa.skills import build as sk
from walaa.skills import runner, schedules, showme
from walaa.web import server

HOST = "localhost:4317"


def click(label, host=HOST):
    return {
        "action": "click",
        "host": host,
        "text": label,
        "target": {"tag": "button", "label": label, "selectors": [f'role=button[name="{label}"]']},
    }


def fill(label, value, host=HOST, secret=False):
    s = {
        "action": "fill",
        "host": host,
        "value": value,
        "target": {"tag": "input", "label": label, "selectors": [f'input[name="{label}"]']},
    }
    if secret:
        s["secret"] = True
        s.pop("value")
    return s


@pytest.fixture
def skills(tmp_path, monkeypatch):
    for mod in (server, sk, schedules, showme, runner):
        monkeypatch.setattr(mod, "SKILLS", tmp_path / "skills")
    monkeypatch.setattr(server, "RUNS", tmp_path / "runs")
    monkeypatch.setattr(approvals, "APPROVALS", tmp_path / "approvals")
    skill = {
        "version": sk.SKILL_VERSION,
        "name": "orders",
        "task": "New order",
        "learnedFrom": 1,
        "createdAt": "2026-12-24T10:00:00+00:00",
        "allowedHosts": [HOST],
        "variables": {"customer": {"label": "Customer", "default": "Karim"}},
        "steps": [
            {"action": "goto", "url": f"http://{HOST}/demo", "description": "Open the demo page"},
            {"action": "click", "description": "Click “Old button”", "target": {"selectors": ["#old"]}},
            {"action": "click", "description": "Click “Next”", "target": {"selectors": ["#next"]}},
        ],
        "warnings": [],
    }
    sk.save_skill(skill)
    return skill


def test_skill_version_7_needs_no_change():
    assert sk.SKILL_VERSION == 7
    assert sk.migrate({"version": 6, "name": "x", "steps": [], "variables": {}})["version"] == 7


def test_what_you_showed_becomes_steps():
    raw = [fill("Customer", "Sara"), click("Send order")]
    steps = showme.to_steps(raw, [HOST], {"customer": "Sara"})
    assert [s["action"] for s in steps] == ["fill", "click"]
    assert all(s["shown"] for s in steps)
    assert steps[0]["value"] == "{{customer}}"  # the run's value: next time it follows what it's given
    assert steps[1].get("needsApproval") and steps[1].get("risky")  # a send button still asks you first


def test_a_typed_text_that_isnt_a_value_stays_as_typed():
    steps = showme.to_steps([fill("Note", "fragile")], [HOST], {"customer": "Sara"})
    assert steps[0]["value"] == "fragile"


def test_nothing_shown_is_no_lesson():
    assert showme.to_steps([], [HOST], {}) == []
    assert showme.to_steps([{"action": "navigated", "url": f"http://{HOST}/x", "host": HOST}], [HOST], {}) == []


class FakeContext:
    pages = []

    def expose_binding(self, *a):
        pass

    def add_init_script(self, *a):
        pass

    def on(self, *a):
        pass


def test_watcher_keeps_only_allowed_sites_and_never_a_secret():
    w = showme.Watcher(FakeContext(), [HOST])
    w.start("Walaa is watching")
    for step in [fill("PIN", "1234", secret=True), click("Elsewhere", host="evil.example"), {"action": "scroll", "host": HOST}]:
        step2 = dict(step)
        if step.get("secret"):
            step2["value"] = "1234"
        w._got(None, json.dumps({"step": step2}))
    w._got(None, "not json")
    raw = w.stop()
    assert len(raw) == 1 and "value" not in raw[0]
    assert w.elsewhere == 1
    w._got(None, json.dumps({"step": click("After")}))  # stopped: no longer watching
    assert len(w.raw) == 1


def test_a_fix_replaces_the_step_and_an_addition_goes_after(skills):
    fix = showme.save(
        "orders", "fix", 2, [{"action": "click", "description": "Click “New button”", "shown": True}], "r1", "Click “Old button”"
    )
    add = showme.save(
        "orders", "add", 3, [{"action": "click", "description": "Click “Done”", "shown": True}], "r1", "Click “Next”"
    )
    assert [x["id"] for x in showme.list_lessons("orders")] == [fix["id"], add["id"]]
    kept = showme.keep("orders", fix["id"])
    assert [s["description"] for s in kept["steps"]] == ["Open the demo page", "Click “New button”", "Click “Next”"]
    assert any("You showed me 1 step" in w for w in kept["warnings"])
    kept = showme.keep("orders", add["id"])
    assert kept["steps"][-1]["description"] == "Click “Done”"
    assert showme.list_lessons("orders") == []
    on_disk = json.loads((sk.SKILLS / "orders" / "skill.json").read_text(encoding="utf-8"))
    assert len(on_disk["steps"]) == 4


def test_a_lesson_for_a_skill_that_changed_is_refused(skills):
    lesson = showme.save("orders", "fix", 2, [{"action": "click", "description": "x"}], "r1", "Click “Something else”")
    with pytest.raises(showme.Outdated):
        showme.keep("orders", lesson["id"])
    assert showme.get("orders", lesson["id"])  # still there to throw away


def test_lesson_names_are_checked(skills):
    with pytest.raises(KeyError):
        showme.get("orders", "../../x")
    with pytest.raises(KeyError):
        showme.folder("../evil")


@pytest.fixture
def client(skills):
    return TestClient(server.app, base_url="http://localhost:4317")


def test_lessons_over_the_api(client):
    a = showme.save("orders", "add", 1, [{"action": "click", "description": "Click “A”"}], "r1", "Open the demo page")
    b = showme.save("orders", "fix", 2, [{"action": "click", "description": "Click “B”"}], "r1", "Click “Old button”")
    assert len(client.get("/skills/orders/lessons").json()["lessons"]) == 2
    assert client.get("/skills/nope/lessons").status_code == 404
    r = client.post(f"/skills/orders/lessons/{a['id']}", json={"keep": False})
    assert r.json() == {"kept": False}
    assert client.post(f"/skills/orders/lessons/{a['id']}", json={"keep": True}).status_code == 404
    r = client.post(f"/skills/orders/lessons/{b['id']}", json={"keep": True})
    assert r.status_code == 200 and r.json()["skill"]["steps"][1]["description"] == "Click “B”"


def test_teach_more_checks_the_step(client, monkeypatch):
    monkeypatch.setattr(runner, "headless_only", lambda: False)
    started = []
    monkeypatch.setattr(server, "begin_run", lambda *a, **k: started.append(k) or {"started": True})
    assert client.post("/skills/orders/teach", json={"after": 4}).status_code == 400
    assert client.post("/skills/orders/teach", json={"after": 0}).status_code == 422
    assert client.post("/skills/orders/teach", json={"after": 2}).json() == {"started": True}
    assert started == [{"teach_after": 2}]
    monkeypatch.setattr(runner, "headless_only", lambda: True)
    assert client.post("/skills/orders/teach", json={"after": 2}).status_code == 400


def test_the_run_passes_teach_after_on():
    cmd = schedules.command_for({"id": "a1", "skill": "orders", "values": {}, "teachAfter": 3})
    assert cmd[cmd.index("--teach-after") + 1] == "3"
    assert "--teach-after" not in schedules.command_for({"id": "a1", "skill": "orders", "values": {}})


def test_a_show_me_question(skills):
    a = approvals.create(
        "orders",
        2,
        3,
        "Click “Old button”",
        "I couldn't find it on the page",
        show_me={"kind": "fix", "why": "I couldn't find it on the page"},
    )
    assert a["showMe"] == {"kind": "fix", "why": "I couldn't find it on the page"}
    text = telegram.approval_text(a)
    assert text.startswith("🖐") and "Show me: Click “Old button”" in text and "I did it" in text
    assert "Go ahead" not in text


# ------------------------------------------------- teach in Walaa's browser


def test_what_you_show_in_walaas_browser_is_a_recording(tmp_path, monkeypatch):
    monkeypatch.setattr(showme, "RECORDINGS", tmp_path / "recordings")
    raw = [fill("Customer", "Sara"), fill("PIN", "", secret=True), click("Send order")]
    rec = showme.as_recording("New order", f"http://{HOST}/demo", [HOST], raw, elsewhere=2)
    assert rec["steps"][0] == {"action": "goto", "url": f"http://{HOST}/demo", "host": HOST}
    assert rec["source"] == "walaa-browser" and rec["elsewhere"] == 2
    showme.save_recording(rec)
    built = sk.build_skill([json.loads((tmp_path / "recordings" / f"{rec['id']}.json").read_text(encoding="utf-8"))], "x")
    assert [s["action"] for s in built["steps"]] == ["goto", "fill", "fill", "click"]
    assert built["steps"][2].get("risky") and built["steps"][3].get("needsApproval")


def test_show_in_walaas_browser_over_the_api(client, monkeypatch, tmp_path):
    from types import SimpleNamespace

    monkeypatch.setattr(showme, "SHOW_DONE", tmp_path / "showing-done")
    monkeypatch.setattr(runner, "headless_only", lambda: False)
    monkeypatch.setattr(server, "SHOWING", {"on": False, "last": None, "task": ""})
    ran = []

    def fake_popen(cmd, **kw):
        ran.append(cmd)
        return SimpleNamespace(stdout=iter(["• Looking\n", "✓ Saved\n", "RECORDING wabc123\n"]), wait=lambda: 0)

    monkeypatch.setattr(server.subprocess, "Popen", fake_popen)
    monkeypatch.setattr(server.threading, "Thread", lambda target, daemon: SimpleNamespace(start=target))
    r = client.post("/teach/show", json={"url": f"http://{HOST}/demo", "task": "New order", "sites": [HOST, "bad site!"]})
    assert r.status_code == 200
    cmd = ran[0]
    assert cmd[cmd.index("show") + 1] == f"http://{HOST}/demo" and cmd.count("--host") == 1
    state = client.get("/teach/show").json()
    assert state["showing"] is False and state["last"] == "wabc123" and state["lines"] == ["Looking"]
    assert not schedules.RUN_LOCK.locked()
    assert client.post("/teach/show", json={"url": "javascript:alert(1)"}).status_code == 422


def test_done_only_while_showing(client, monkeypatch, tmp_path):
    monkeypatch.setattr(showme, "SHOW_DONE", tmp_path / "showing-done")
    monkeypatch.setitem(server.SHOWING, "on", False)
    client.post("/teach/show/done")
    assert not (tmp_path / "showing-done").exists()
    monkeypatch.setitem(server.SHOWING, "on", True)
    assert client.post("/teach/show/done").json() == {"showing": True}
    assert (tmp_path / "showing-done").exists()


def test_show_needs_a_screen_and_a_free_browser(client, monkeypatch):
    monkeypatch.setattr(runner, "headless_only", lambda: True)
    assert client.post("/teach/show", json={"url": f"http://{HOST}/demo"}).status_code == 400
    monkeypatch.setattr(runner, "headless_only", lambda: False)
    with schedules.RUN_LOCK:
        assert client.post("/teach/show", json={"url": f"http://{HOST}/demo"}).status_code == 409


# ------------------------------------------------- show me in Chrome (the extension)


def ask_show_me(url=f"http://{HOST}/demo"):
    return approvals.create(
        "orders",
        2,
        3,
        "Click “Old button”",
        "I couldn't find it on the page",
        show_me={"kind": "fix", "why": "x", "url": url, "hosts": [HOST]},
    )


def test_a_show_me_question_says_where_to_show_it_in_chrome(skills):
    a = ask_show_me()
    assert a["showMe"]["url"] == f"http://{HOST}/demo" and a["showMe"]["hosts"] == [HOST]


def test_what_you_showed_in_chrome_answers_the_question(client):
    a = ask_show_me()
    steps = [
        click("New button"),
        fill("PIN", "1234") | {"secret": True},
        click("Elsewhere", host="evil.example"),
        {"action": "scroll", "host": HOST},
    ]
    r = client.post(f"/approvals/{a['id']}/shown", json={"steps": steps})
    assert r.status_code == 200 and r.json()["status"] == "approved" and r.json()["decidedBy"] == "chrome"
    shown = approvals.get(a["id"])["shownInChrome"]
    assert [s.get("text") or s["target"]["label"] for s in shown["steps"]] == ["New button", "PIN"]
    assert "value" not in shown["steps"][1]  # a secret field's value is never kept
    assert shown["elsewhere"] == 1
    assert client.post(f"/approvals/{a['id']}/shown", json={"steps": []}).status_code == 409  # answered already


def test_only_a_show_me_question_takes_steps(client):
    plain = approvals.create("orders", 3, 3, "Click “Send order”", "Sends", timeout_s=60)
    assert client.post(f"/approvals/{plain['id']}/shown", json={"steps": []}).status_code == 404
    assert client.post("/approvals/nothere1/shown", json={"steps": []}).status_code == 404


class FakeLoc:
    def __init__(self, did):
        self.did = did

    def click(self):
        self.did.append("click")

    def fill(self, v):
        self.did.append(f"fill {v}")


class FakePage:
    url = f"http://{HOST}/demo"

    def __init__(self):
        self.did = []

    def goto(self, url, **kw):
        self.did.append(f"goto {url}")

    def wait_for_load_state(self, *a, **kw):
        pass


def test_walaas_window_does_what_you_showed_in_chrome(monkeypatch):
    page = FakePage()
    monkeypatch.setattr(runner, "find", lambda pg, sels, label=None, timeout_s=0: (FakeLoc(page.did), sels[0]))
    steps = [
        {"action": "fill", "description": "Type", "selectors": ["#c"], "value": "{{customer}}"},
        {"action": "click", "description": "Click “Next”", "selectors": ["#next"]},
    ]
    assert runner.replay(page, steps, {"customer": "Sara"}, [HOST]) == (True, "")
    assert page.did == ["fill Sara", "click"]


def test_it_never_does_a_send_twice(monkeypatch):
    page = FakePage()
    monkeypatch.setattr(runner, "find", lambda *a, **k: (FakeLoc(page.did), "x"))
    done, why = runner.replay(
        page, [{"action": "click", "description": "Send", "selectors": ["#s"], "needsApproval": True, "risky": True}], {}, [HOST]
    )
    assert not done and "twice" in why and page.did == []
    done, why = runner.replay(page, [{"action": "goto", "description": "Open", "url": "https://evil.example/"}], {}, [HOST])
    assert not done and page.did == []
    monkeypatch.setattr(runner, "find", lambda *a, **k: (None, None))
    done, why = runner.replay(
        page, [{"action": "click", "description": "Click “Gone”", "label": "Gone", "selectors": ["#g"]}], {}, [HOST]
    )
    assert not done and "Gone" in why
