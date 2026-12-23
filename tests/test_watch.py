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
