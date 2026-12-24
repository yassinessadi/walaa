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
    s = attempt.decide({"do": "enter", "number": 0, "text": "", "say": ""}, [opt("Search", typing=True, search=True)])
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
        ({"do": "type", "number": 0, "text": "hi"}, [opt("Next")]),  # not a field
        ({"do": "type", "number": 0, "text": "  "}, [opt("Name", typing=True)]),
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
