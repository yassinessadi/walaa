"""Teach on the desktop: what Walaa saw in your allowed apps becomes a bloc you read before saving."""

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.tools import watch
from walaa.tools.registry import ToolError


@pytest.fixture(autouse=True)
def fresh():
    watch.forget()
    watch.STATE.update(on=False, apps=[])
    yield
    watch.forget()


def test_steps_become_a_bloc_with_inputs():
    for step in [
        {"action": "type", "app": "notepad", "field": "Text editor", "text": "Hello"},
        {"action": "type", "app": "notepad", "field": "Text editor", "text": 'Hello "Sara" {x}\nبالسلامة'},  # merged
        {"action": "click", "app": "notepad", "name": "Save"},
        {"action": "click", "app": "notepad", "name": "Save"},  # pressed twice: kept twice
        {"action": "type", "app": "calculator", "field": "", "text": "12"},
    ]:
        watch.add_step(step)
    steps = watch.status()["steps"]
    assert [s["action"] for s in steps] == ["type", "click", "click", "type"]
    text = watch.to_bloc(steps, "Write a note")
    assert bloc.check(text)["ok"], bloc.check(text)["errors"]
    assert 'input text_editor = "Hello \\"Sara\\" (x)\\nبالسلامة"' in text
    assert 'use tool desktop.type with app = "notepad", field = "Text editor", text = text_editor, mode = "replace"' in text
    assert text.count('use tool desktop.open with app = "notepad"') == 1 and 'app = "calculator", text = text,' in text
    assert text.count('button = "Save"') == 2 and watch.status()["bloc"]


def test_nothing_seen_and_limits():
    with pytest.raises(ToolError, match="nothing to make a bloc"):
        watch.to_bloc([])
    for i in range(watch.MAX_STEPS + 10):
        watch.add_step({"action": "click", "app": "notepad", "name": f"b{i}"})
    assert len(watch.status()["steps"]) == watch.MAX_STEPS


def test_from_the_app(env, monkeypatch):
    import sys

    c = env["client"]
    monkeypatch.setattr(sys, "platform", "win32")
    no = c.post("/desktop/teach/start")
    assert no.status_code == 400 and "allow the apps" in no.json()["detail"]
    started = []
    monkeypatch.setattr(watch, "_watch", lambda apps, stop: started.append(sorted(apps)))
    c.put("/desktop/apps", json={"apps": ["notepad"]})
    assert c.post("/desktop/teach/start").json()["apps"] == ["notepad"] and started == [["notepad"]]
    watch.add_step({"action": "click", "app": "notepad", "name": "Save"})
    got = c.post("/desktop/teach/stop").json()
    assert not got["recording"] and 'button = "Save"' in got["bloc"]
    assert c.post("/desktop/teach/forget").json()["steps"] == []


def test_a_wrong_step_can_be_taken_out():
    for name in ("Five", "Five", "Equals"):
        watch.add_step({"action": "click", "app": "calculator", "name": name})
    assert [s["name"] for s in watch.remove_step(1)["steps"]] == ["Five", "Equals"]
    with pytest.raises(ToolError, match="no such step"):
        watch.remove_step(5)
    watch.STATE["on"] = True
    with pytest.raises(ToolError, match="stop recording first"):
        watch.remove_step(0)
    watch.STATE["on"] = False


def test_windows_become_notes_and_steps_keep_their_time():
    watch.STATE["since"] = 1000.0
    watch.add_step({"action": "click", "app": "notepad", "name": "Save", "window": "Untitled - Notepad", "at": 2.5})
    watch.add_step({"action": "window", "app": "notepad", "name": "Save As"})
    watch.add_step({"action": "window", "app": "notepad", "name": "Save As"})  # reported twice: once
    watch.add_step({"action": "type", "app": "notepad", "window": "Save As", "field": "File name:", "text": "a.txt"})
    steps = watch.status()["steps"]
    assert [s["action"] for s in steps] == ["click", "window", "type"] and steps[0]["at"] == 2.5
    assert all("at" in s for s in steps)
    text = watch.to_bloc(steps)
    assert bloc.check(text)["ok"], bloc.check(text)["errors"]
    assert "# the window “Save As” opens" in text and 'input file_name = "a.txt"' in text
    with pytest.raises(ToolError, match="nothing to make a bloc"):
        watch.to_bloc([{"action": "window", "app": "notepad", "name": "Save As"}])


def test_typing_shows_live_and_every_change_is_counted():
    before = watch.status()["version"]
    watch.set_typing({"app": "notepad", "window": "", "field": "Subject", "text": "Hel"})
    watch.set_typing({"app": "notepad", "window": "", "field": "Subject", "text": "Hel"})  # no change, no push
    got = watch.status()
    assert got["typing"]["text"] == "Hel" and got["version"] == before + 1
    watch.add_step({"action": "click", "app": "notepad", "name": "Send"})
    assert watch.status()["version"] == before + 2


def test_pause_and_the_live_view(env, monkeypatch):
    import json
    import sys

    c = env["client"]
    assert c.put("/desktop/teach/pause", json={"paused": True}).status_code == 400  # not recording
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(watch, "_watch", lambda apps, stop: None)
    c.put("/desktop/apps", json={"apps": ["notepad"]})
    c.post("/desktop/teach/start")
    watch.set_typing({"app": "notepad", "window": "", "field": "", "text": "x"})
    got = c.put("/desktop/teach/pause", json={"paused": True}).json()
    assert got["paused"] and got["typing"] is None and got["elapsed"] is not None
    assert not c.put("/desktop/teach/pause", json={"paused": False}).json()["paused"]
    watch.add_step({"action": "click", "app": "notepad", "name": "Save"})
    with c.stream("GET", "/desktop/teach/live") as live:
        assert live.headers["content-type"].startswith("text/event-stream")
        line = next(x for x in live.iter_lines() if x.startswith("data: "))
    state = json.loads(line[6:])
    assert state["recording"] and state["steps"][0]["name"] == "Save"
    c.post("/desktop/teach/stop")
