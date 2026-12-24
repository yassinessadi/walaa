"""Let Walaa try it first: the AI picks the next step, the rules are checked in code."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from walaa.core import settings
from walaa.skills import attempt, runner, showme
from walaa.web import server


def opt(name, role="button", typing=False, secret=False, submit=False, search=False, select=False):
    return {
        "i": 0,
        "role": role,
        "name": name,
        "typing": typing,
        "secret": secret,
        "submit": submit,
        "search": search,
        "select": select,
    }


def test_a_harmless_click_or_typing_is_done_at_once():
    s = attempt.decide({"do": "click", "number": 0, "text": "", "say": "Opening"}, [opt("Next page", role="link")])
    assert s["kind"] == "act" and s["what"] == "Click “Next page”"
    s = attempt.decide(
        {"do": "type", "number": 0, "text": "used PS5", "say": ""}, [opt("Search", role="searchbox", typing=True, search=True)]
    )
    assert s["kind"] == "act" and s["text"] == "used PS5"
    s = attempt.decide(
        {"do": "enter", "number": 0, "text": "", "say": ""}, [opt("Search", typing=True, search=True) | {"value": "used PS5"}]
    )
    assert s["kind"] == "act"


@pytest.mark.parametrize(
    "answer, option",
    [
        ({"do": "click", "number": 0}, opt("Send order")),
        ({"do": "click", "number": 0}, opt("حذف")),
        ({"do": "click", "number": 0}, opt("Continue", submit=True)),  # it sends a form
        ({"do": "enter", "number": 0}, opt("Message", typing=True)),  # Enter may send it
    ],
)
def test_anything_that_can_send_asks_you_first(answer, option):
    s = attempt.decide({"text": "", "say": "", **answer}, [option])
    assert s["kind"] == "ask"


def test_a_search_button_doesnt_ask():
    assert attempt.decide({"do": "click", "number": 0, "text": "", "say": ""}, [opt("Search", submit=True)])["kind"] == "act"


@pytest.mark.parametrize(
    "answer, options",
    [
        ({"do": "type", "number": 0, "text": "hunter2"}, [opt("Password", typing=True, secret=True)]),  # never types a secret
        ({"do": "click", "number": 7}, [opt("Next")]),  # not on the page
        ({"do": "click", "number": "x"}, [opt("Next")]),
        ({"do": "stuck", "number": -1}, [opt("Next")]),
        ({"do": "delete everything", "number": 0}, [opt("Next")]),
    ],
)
def test_otherwise_it_asks_you_to_show_it(answer, options):
    assert attempt.decide({"text": "", "say": "", **answer}, options)["kind"] == "show"


def test_done():
    assert attempt.decide({"do": "done", "number": -1, "text": "", "say": "All done"}, [])["kind"] == "done"


def test_the_menu_marks_fields_you_type_yourself():
    m = attempt.menu([opt("Email", role="field", typing=True), opt("Password", role="field", typing=True, secret=True)])
    assert "0. field “Email” (field, empty)" in m and "you type this yourself" in m.splitlines()[1]


def test_try_needs_an_ai_and_a_screen(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "headless_only", lambda: False)
    monkeypatch.setattr(settings, "ai_ready", lambda: False)
    client = TestClient(server.app, base_url="http://localhost:4317")
    body = {
        "url": "https://www.youtube.com",
        "task": "Episodes",
        "sites": ["www.youtube.com"],
        "description": "open new episodes",
    }
    assert client.post("/teach/try", json=body).status_code == 400
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    monkeypatch.setattr(showme, "SHOW_DONE", tmp_path / "done")
    ran = []
    monkeypatch.setattr(
        server.subprocess, "Popen", lambda cmd, **kw: ran.append(cmd) or SimpleNamespace(stdout=iter([]), wait=lambda: 0)
    )
    monkeypatch.setattr(server.threading, "Thread", lambda target, daemon: SimpleNamespace(start=target))
    monkeypatch.setattr(server, "SHOWING", {"on": False, "last": None, "task": "", "mode": "show", "lines": []})
    assert client.post("/teach/try", json=body).status_code == 200
    cmd = ran[0]
    assert cmd[cmd.index("-m") + 2] == "try" and cmd[cmd.index("--describe") + 1] == "open new episodes"
    assert client.post("/teach/try", json={**body, "description": ""}).status_code == 422


def test_clicking_into_a_field_means_typing_in_it():
    field = opt("Customer name", role="field", typing=True)
    s = attempt.decide({"do": "click", "number": 0, "text": "Sara", "say": ""}, [field])
    assert s["kind"] == "act" and s["do"] == "type" and s["text"] == "Sara"
    s = attempt.decide({"do": "click", "number": 0, "text": "", "say": ""}, [field])
    assert s["kind"] == "retry" and s["field"] == 0  # Walaa asks the AI only what goes in it


def test_the_menu_shows_what_a_field_holds():
    m = attempt.menu(
        [opt("Customer name", role="field", typing=True) | {"value": "Sara"}, opt("Amount", role="field", typing=True)]
    )
    assert "now: “Sara”" in m.splitlines()[0] and "empty" in m.splitlines()[1]


@pytest.mark.parametrize(
    "host", ["www.google.com", "google.com", "google.co.ma", "www.google.fr", "lens.google.com", "images.google.com:443"]
)
def test_walaa_never_works_on_google_search(host):
    assert runner.never_here(host)


@pytest.mark.parametrize("host", ["mail.google.com", "docs.google.com", "www.youtube.com", "googleblog.com", "notgoogle.com"])
def test_other_google_sites_stay_possible(host):
    assert not runner.never_here(host)


def test_try_and_show_refuse_google_search(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "headless_only", lambda: False)
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    client = TestClient(server.app, base_url="http://localhost:4317")
    for path, extra in (("/teach/try", {"description": "find the best k-drama"}), ("/teach/show", {})):
        r = client.post(path, json={"url": "https://www.google.com", "task": "x", "sites": ["www.google.com"], **extra})
        assert r.status_code == 400 and "Google" in r.json()["detail"]
    with pytest.raises(SystemExit):
        attempt.try_task("find", "x", "https://www.google.com/search?q=a", [], ask=lambda *a, **k: {})
    with pytest.raises(SystemExit):
        runner.show_task("https://lens.google.com", "x", [])


def test_the_ai_never_suggests_google_search(monkeypatch):
    from walaa.ai import core

    answer = {"task": "K-drama", "sites": ["www.google.com", "www.youtube.com", "lens.google.com"]}
    monkeypatch.setattr(core, "ask_json", lambda *a, **k: answer)
    assert core.understand_task("find the best kdrama")["sites"] == ["www.youtube.com"]


def test_a_field_without_words_or_a_button_to_type_in_asks_the_ai_again():
    s = attempt.decide({"do": "type", "number": 0, "text": " ", "say": ""}, [opt("Name", typing=True)])
    assert s["kind"] == "retry" and s["field"] == 0
    s = attempt.decide({"do": "type", "number": 0, "text": "hi", "say": ""}, [opt("Next")])
    assert s["kind"] == "retry" and "field" not in s


def test_closing_the_window_while_waiting_is_a_stop(tmp_path, monkeypatch):
    from walaa.core import approvals

    monkeypatch.setattr(approvals, "APPROVALS", tmp_path / "approvals")
    a = approvals.create("try", 1, 3, "Click “Sign in”", "x", timeout_s=60)
    assert runner.wait_in_window(a["id"], SimpleNamespace(pages=[])) == "stop"
    assert approvals.get(a["id"])["status"] != "pending"  # gone from Needs you

    class Tab:
        def wait_for_timeout(self, ms):
            approvals.decide(b["id"], "approve", "test")

    b = approvals.create("try", 2, 3, "Click “Next”", "x", timeout_s=60)
    assert runner.wait_in_window(b["id"], SimpleNamespace(pages=[Tab()])) == "approve"


def test_searching_with_an_empty_box_types_the_search_first():
    box = opt("Search", role="combobox", typing=True, search=True) | {"value": ""}
    button = opt("Search", search=True)
    s = attempt.decide({"do": "click", "number": 1, "text": "", "say": ""}, [box, button])
    assert s["kind"] == "retry" and s["field"] == 0
    s = attempt.decide({"do": "click", "number": 1, "text": "", "say": ""}, [box | {"value": "kdrama"}, button])
    assert s["kind"] == "act"


def test_pressing_stop_while_waiting_ends_the_wait_and_the_question(tmp_path, monkeypatch):
    from walaa.core import approvals

    monkeypatch.setattr(approvals, "APPROVALS", tmp_path / "approvals")
    a = approvals.create("try", 1, 3, "Click “Send”", "x", timeout_s=60)

    class Tab:
        def wait_for_timeout(self, ms):
            pass

    assert runner.wait_in_window(a["id"], SimpleNamespace(pages=[Tab()]), stopped=lambda: True) == "stop"
    assert approvals.get(a["id"])["status"] != "pending"


def test_on_screen_elements_come_first(monkeypatch):
    found = [
        {**opt("Footer link"), "visible": True, "onscreen": False},
        {**opt("Search"), "visible": True, "onscreen": True},
        {**opt("Hidden"), "visible": False, "onscreen": False},
    ]
    page = SimpleNamespace(locator=lambda _: SimpleNamespace(evaluate_all=lambda js: found))
    usable, _ = attempt.options_on(page)
    assert [o["name"] for o in usable] == ["Search", "Footer link"]


def test_stop_ends_a_stuck_try_process_after_a_grace_time():
    import subprocess
    import sys

    proc = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    server.end_if_stuck(proc, grace_s=0.5)
    assert proc.wait(timeout=10) is not None


def test_only_a_local_model_that_sees_gets_the_page_picture(monkeypatch):
    from walaa.tools import pictures

    monkeypatch.setattr(settings, "provider", lambda: "anthropic")
    assert attempt.can_look()[0] is False  # never a cloud AI
    monkeypatch.setattr(settings, "provider", lambda: "local")
    monkeypatch.setattr(settings, "model", lambda p=None: "qwen3.5:4b")
    monkeypatch.setattr(pictures, "vision_models", lambda http=None: ["qwen3.5:4b"])
    assert attempt.can_look() == (True, "")
    monkeypatch.setattr(pictures, "vision_models", lambda http=None: [])
    ok, why = attempt.can_look()
    assert not ok and "can't see pictures" in why


def test_the_screen_picture_has_the_numbers_then_takes_them_away():
    calls = []

    class Page:
        def evaluate(self, js, *args):
            calls.append((js, args))

        def screenshot(self, **kw):
            return b"\xff\xd8 not really a jpeg"

    shot = attempt.screen_picture(
        Page(), [opt("Search") | {"i": 7, "onscreen": True}, opt("Footer") | {"i": 9, "onscreen": False}]
    )
    assert shot.startswith("data:image/jpeg;base64,")
    assert calls[0] == (attempt.MARKS_JS, ([[0, 7]],)) and calls[-1][0] == attempt.UNMARK_JS


class FakeChrome:
    """Answers like the extension's drive.js: a search page, then results."""

    def __init__(self):
        self.ops, self.box, self.searched = [], "", False

    def __call__(self, command, timeout):
        op = command["op"]
        self.ops.append(command)
        url = "https://www.youtube.com/results" if self.searched else "https://www.youtube.com/"
        if op == "look":
            box = opt("Search", role="searchbox", typing=True, search=True) | {"i": 4, "value": self.box, "visible": True}
            return {"ok": True, "url": url, "title": "YouTube", "text": "videos", "elements": [box]}
        if op == "act":
            if command["do"] == "type":
                self.box = command["text"]
            elif command["do"] == "enter":
                self.searched = True
            return {"ok": True, "found": True, "url": url}
        if op == "show-end":
            return {"ok": True, "steps": [{"action": "fill", "value": self.box}, {"action": "press", "key": "Enter"}]}
        return {"ok": True, "url": url}


def test_trying_in_chrome_does_the_steps_there_and_keeps_a_recording(tmp_path, monkeypatch):
    monkeypatch.setattr(showme, "RECORDINGS", tmp_path / "rec")
    monkeypatch.setattr(showme, "SHOW_DONE", tmp_path / "done")
    answers = iter(
        [
            {"do": "type", "number": 0, "text": "cats", "say": "Typing"},
            {"do": "enter", "number": 0, "text": "", "say": "Searching"},
            {"do": "done", "number": -1, "text": "", "say": "Done"},
        ]
    )
    chrome = FakeChrome()
    rid = attempt.try_in_chrome(
        "search youtube for cats", "Cats", "https://www.youtube.com/", [], ask=lambda *a, **k: next(answers), call=chrome
    )
    assert [c["op"] for c in chrome.ops][:2] == ["open", "record-start"]
    acts = [(c["i"], c["do"], c["text"]) for c in chrome.ops if c["op"] == "act"]
    assert acts == [(4, "type", "cats"), (4, "enter", "")]  # by the element's own number on the page
    import json

    rec = json.loads((tmp_path / "rec" / f"{rid}.json").read_text(encoding="utf-8"))
    assert rec["triedBy"] == "walaa-chrome" and rec["finished"] is True
    assert [s["action"] for s in rec["steps"]] == ["goto", "fill", "press"]


def test_trying_in_chrome_stops_when_chrome_does_not_answer(tmp_path, monkeypatch):
    monkeypatch.setattr(showme, "SHOW_DONE", tmp_path / "done")
    rid = attempt.try_in_chrome("x", "x", "https://www.youtube.com/", [], ask=lambda *a, **k: {}, call=lambda c, t: None)
    assert rid is None


def test_trying_in_chrome_never_starts_on_google_search():
    with pytest.raises(SystemExit):
        attempt.try_in_chrome("x", "x", "https://www.google.com/", [], ask=lambda *a, **k: {}, call=lambda c, t: None)
