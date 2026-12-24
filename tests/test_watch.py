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


def test_trying_it_lights_up_each_step(env, monkeypatch):
    import time

    c = env["client"]
    from walaa.tools.registry import TOOLS

    pressed = []
    tool = TOOLS["desktop"]
    monkeypatch.setattr(tool, "status", lambda: (True, ""))
    monkeypatch.setattr(tool.actions["open"], "run", lambda v: {"app": v["app"]})
    monkeypatch.setattr(tool.actions["click"], "run", lambda v: pressed.append(v["button"]) or {"pressed": v["button"]})
    for name in ("Two", "Equals"):
        watch.add_step({"action": "click", "app": "calculator", "window": "Calculator", "name": name})
    watch.add_step({"action": "window", "app": "calculator", "name": "History"})
    started = c.post("/desktop/teach/try").json()
    assert started["trial"]["status"] in ("starting", "running", "done")
    for _ in range(100):
        trial = watch.status()["trial"]
        if trial["status"] not in ("starting", "running"):
            break
        time.sleep(0.05)
    assert trial["status"] == "done", trial
    assert trial["steps"] == ["done", "done", "done"] and pressed == ["Two", "Equals"]


def test_a_failed_try_marks_the_step():
    watch.STATE["steps"] = [
        {"action": "click", "app": "calculator", "name": "Two"},
        {"action": "click", "app": "calculator", "name": "Equals"},
    ]
    _, lines = watch._build(watch.STATE["steps"], "t")
    watch.STATE["try"] = {"run": "x", "lines": lines, "text": ""}
    import walaa.blocs.lang as bloc

    real = bloc.run_state
    try:
        bloc.run_state = lambda rid: {"status": "failed", "line": lines[0] - 1, "visited": [], "error": "line 4: no window"}
        trial = watch.status()["trial"]  # it failed opening the app: the first step shows it
        assert trial["steps"] == ["failed", "waiting"] and "no window" in trial["error"]
        watch.STATE["try"] = {"run": "x", "lines": lines, "text": ""}
        bloc.run_state = lambda rid: {"status": "failed", "line": lines[1], "visited": [lines[0]], "error": "line 6: no"}
        assert watch.status()["trial"]["steps"] == ["done", "failed"]
    finally:
        bloc.run_state = real


def test_the_ai_finds_a_renamed_button_but_never_a_risky_one(monkeypatch):
    from types import SimpleNamespace

    import walaa.ai.core as ai
    from walaa.tools import desktop

    def control(name, kind="Button"):
        c = SimpleNamespace(element_info=SimpleNamespace(control_type=kind), window_text=lambda: name)
        c.invoke = lambda: pressed.append(name)
        return c

    pressed, asked = [], []
    window = SimpleNamespace(
        window_text=lambda: "الآلة الحاسبة",
        descendants=lambda: [control("يساوي"), control("حذف"), control("Inbox: secret subject", "ListItem")],
    )
    monkeypatch.setattr(desktop, "window", lambda values: window)
    desktop.PICKED.clear()

    def fake_ai(system, schema, content, **kw):
        asked.append(content)
        return {"choice": "يساوي" if "Equals" in content else "حذف"}

    monkeypatch.setattr(ai, "ask_json", fake_ai)
    got = desktop.click({"app": "calculator", "button": "Equals"})
    assert pressed == ["يساوي"] and "the AI chose" in got["note"]
    assert "secret subject" not in asked[0]  # list items never go to the AI
    desktop.click({"app": "calculator", "button": "Equals"})
    assert len(asked) == 1  # asked once, remembered
    with pytest.raises(ToolError, match="needs your OK"):
        desktop.click({"app": "calculator", "button": "Clear"})  # it picked حذف (delete): you ask for it by name

    def no_ai(*a, **kw):
        raise ai.AIUnavailable("none")

    monkeypatch.setattr(ai, "ask_json", no_ai)
    desktop.PICKED.clear()
    with pytest.raises(ToolError, match="there's no “Plus”"):
        desktop.click({"app": "calculator", "button": "Plus"})


def test_a_recording_is_named_after_its_apps():
    assert watch.title_of([]) == "Desktop task"
    assert watch.title_of([{"action": "click", "app": "calculator", "name": "Two"}]) == "Calculator task"
    two = [{"action": "click", "app": "notepad", "name": "a"}, {"action": "click", "app": "excel", "name": "b"}]
    assert watch.title_of(two) == "Notepad and Excel task"
    watch.add_step(two[0])
    assert watch.status()["bloc"].startswith('bloc "Notepad task"')


def test_each_bloc_says_what_it_works_with(env):
    from walaa.blocs import lang

    lang.save_text("mail-desk", 'bloc "Mail"\nuse tool desktop.open with app = "notepad"\nuse tool gmail.send with to = "a"\n')
    lang.save_text("asker", 'bloc "Ask"\nask ai "hi" into x\n')
    got = {b["name"]: b for b in lang.list_blocs()}
    assert got["mail-desk"]["tools"] == ["desktop", "gmail"] and got["mail-desk"]["look"] == "desktop"
    assert got["mail-desk"]["icon"] is None  # the first tool, desktop, has no logo: its look shows
    lang.save_text("mail-only", 'bloc "M"\nuse tool gmail.send with to = "a"\nuse tool desktop.open with app = "x"\n')
    assert {b["name"]: b for b in lang.list_blocs()}["mail-only"]["icon"]["slug"] == "gmail"
    assert got["asker"]["look"] == "ai" and got["asker"]["icon"] is None


def test_a_part_done_by_hand_asks_you_when_it_runs(env, monkeypatch):
    """Drawing on Paint's canvas has no name Walaa can see: you add it as a step you do yourself."""
    import sys

    c = env["client"]
    assert c.post("/desktop/teach/hand", json={"note": "draw"}).status_code == 400  # nothing recorded yet
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(watch, "_watch", lambda apps, stop: None)
    c.put("/desktop/apps", json={"apps": ["paint"]})
    c.post("/desktop/teach/start")
    watch.add_step({"action": "click", "app": "paint", "name": "Brushes", "control": "button", "section": "Tools"})
    watch.set_now({"app": "paint", "window": "Untitled - Paint", "on": "Canvas", "control": ""})
    assert c.get("/desktop/teach").json()["now"]["on"] == "Canvas"
    assert c.post("/desktop/teach/hand", json={"note": "   "}).status_code == 400
    got = c.post("/desktop/teach/hand", json={"note": "draw  the\nlogo"}).json()
    assert got["steps"][-1] == {**got["steps"][-1], "action": "hand", "app": "paint", "text": "draw the logo"}
    watch.add_step({"action": "click", "app": "paint", "name": "Save"})
    got = c.post("/desktop/teach/stop").json()
    assert got["now"] is None
    text = got["bloc"]
    assert bloc.check(text)["ok"], bloc.check(text)["errors"]
    assert 'ask me "In Paint: draw the logo (do it yourself, then answer yes)" -> done' in text
    assert 'if done is no:\n  stop "Stopped before: draw the logo"' in text
    _, lines = watch._build(got["steps"], "t")
    assert text.splitlines()[lines[1] - 1].startswith("ask me")  # the step lights up on its question
    assert text.splitlines()[lines[2] - 1].endswith('button = "Save"')


def test_media_players_can_be_allowed(env):
    c = env["client"]
    got = c.put("/desktop/apps", json={"apps": ["Media Player", "vlc"]}).json()
    assert got["apps"] == ["media player", "vlc"] and "media player" in got["known"]


def test_a_tool_button_is_turned_on_never_off():
    """Replaying “Pencil” in Paint: a tool already chosen stays chosen."""
    from walaa.tools import desktop

    class Tool:
        def __init__(self, on):
            self.on, self.toggled = on, 0

        def get_toggle_state(self):
            return self.on

        def toggle(self):
            self.on, self.toggled = 1 - self.on, self.toggled + 1

    off, on = Tool(0), Tool(1)
    assert desktop._toggle_on(off) and off.on == 1 and off.toggled == 1
    assert desktop._toggle_on(on) and on.on == 1 and on.toggled == 0
    assert not desktop._toggle_on(object())  # not a toggle: it selects or clicks instead


def test_key_names_are_sent_as_pywinauto_knows_them():
    """{esc} and {enter} failed with “Unknown code” everywhere: pywinauto knows only {ESC}, {ENTER}."""
    from walaa.tools import desktop

    assert desktop.pywinauto_keys("{esc}20{+}20{enter}") == "{ESC}20{+}20{ENTER}"
    assert desktop.pywinauto_keys("^s{tab 2}{a}{%}{Escape}{f5}") == "^s{TAB 2}{a}{%}{ESC}{F5}"


def test_a_window_without_a_field_takes_text_as_plain_keys(monkeypatch):
    """Calculator has no text field: type sends the characters, never Enter or a shortcut."""
    from walaa.tools import desktop

    class Win:
        sent = []

        def window_text(self):
            return "Calculator"

        def set_focus(self):
            pass

        def type_keys(self, keys, **kw):
            self.sent.append(keys)

    w = Win()
    monkeypatch.setattr(desktop, "window", lambda values: w)
    monkeypatch.setattr(desktop, "controls", lambda w: [])
    assert desktop.type_text({"app": "calculator", "text": "5+2^3"})["as"].startswith("keys")
    assert w.sent == ["5{+}2{^}3"]
    with pytest.raises(ToolError, match="has no text field"):
        desktop.type_text({"app": "calculator", "text": "5\n"})
    from walaa.tools import registry

    registry.load_built_in()
    keys = registry.get("desktop", "keys")
    assert not keys.needs_ok({"keys": "{esc}"}) and keys.needs_ok({"keys": "{enter}"})  # the same rules as before
