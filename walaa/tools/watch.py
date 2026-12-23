"""Teach on the desktop: Walaa watches what you do in the apps you allowed, then writes it as a bloc.

Like recording a task in Chrome, but for desktop apps. It only watches while you pressed Record
(at most an hour), only in the apps you allowed in Tools → Desktop apps, and it learns what you did
the way a screen reader sees it: "pressed Save in Notepad", "typed in the field Subject". Never
where the mouse was, never a screenshot, never a key you pressed one by one, never a password
field. What it saw stays in memory until you stop; then you read it as a bloc and save it if you
like it. Text you typed becomes an input of the bloc, so you can change it each run.

It uses Windows UI Automation events (pywinauto's comtypes bindings): a button or menu item
invoked, a tab or list item selected, and the text left in a field when you leave it."""

import re
import threading
import time

from walaa.tools.registry import ToolError

MAX_MINUTES = 60
MAX_STEPS = 500
MAX_TYPED = 2000
ECHO_S = 0.25  # the same button reported again this quickly is the same press

STATE: dict = {"on": False, "since": None, "steps": [], "apps": [], "error": None}
_LOCK = threading.Lock()
_STOP = threading.Event()
_THREAD: dict = {"t": None}


# --- turning what it saw into a bloc (no Windows needed: tested everywhere) ---


def add_step(step: dict):
    """Keep a step, merging what is the same as the one before (typing in one field twice)."""
    with _LOCK:
        steps = STATE["steps"]
        if len(steps) >= MAX_STEPS:
            return
        last = steps[-1] if steps else None
        if last and step["action"] == "type" and last["action"] == "type" and last["field"] == step["field"]:
            last["text"] = step["text"]
            return
        if last and step == last and step["action"] != "click":
            return
        steps.append(step)


def remove_step(index: int) -> dict:
    """Take out a step you didn't mean (a double press, a wrong button) before making the bloc."""
    with _LOCK:
        if STATE["on"]:
            raise ToolError("stop recording first")
        if not 0 <= index < len(STATE["steps"]):
            raise ToolError("there's no such step")
        STATE["steps"].pop(index)
    return status()


def var_name(field: str, used: set) -> str:
    base = re.sub(r"[^a-z0-9]+", "_", (field or "text").lower()).strip("_")[:24] or "text"
    if not base[0].isalpha():
        base = "text_" + base
    name, i = base, 2
    while name in used:
        name, i = f"{base}_{i}", i + 1
    used.add(name)
    return name


def quoted(text: str) -> str:
    return (
        '"' + str(text).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("{", "(").replace("}", ")") + '"'
    )


def to_bloc(steps: list[dict], title: str = "Desktop task") -> str:
    """The steps as a bloc: apps opened, fields typed in (as inputs), buttons pressed."""
    used: set = set()
    inputs, body, opened = [], [], set()
    for s in steps:
        app = s.get("app", "")
        if app and app not in opened:
            body.append(f"use tool desktop.open with app = {quoted(app)}")
            opened.add(app)
        if s["action"] == "type":
            name = var_name(s.get("field") or "text", used)
            inputs.append(f"input {name} = {quoted(s.get('text', ''))}")
            field = f", field = {quoted(s['field'])}" if s.get("field") else ""
            body.append(f'use tool desktop.type with app = {quoted(app)}{field}, text = {name}, mode = "replace"')
        elif s["action"] == "click":
            body.append(f"use tool desktop.click with app = {quoted(app)}, button = {quoted(s.get('name', ''))}")
    if not body:
        raise ToolError("nothing to make a bloc from: Walaa saw no step in your allowed apps")
    head = [
        f"bloc {quoted(title)}",
        'about "Learned on the desktop: what I did, step by step. Pressing send, delete or pay asks me first"',
    ]
    return "\n".join([*head, *inputs, "", *body, f'tell me "Done: {title}"']) + "\n"


# --- watching (Windows UI Automation) ---


def _watch(apps: dict, stop: threading.Event):
    """The watcher thread: listens to UI Automation events until stop is set."""
    import comtypes
    from comtypes import COMObject

    from walaa.tools import desktop

    comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
    try:
        from pywinauto.uia_defines import IUIA

        uia = IUIA()
        auto, lib = uia.iuia, uia.UIA_dll
        process_app = {p: name for name, (_, procs) in apps.items() for p in procs}
        names: dict[int, str] = {}
        focused: dict = {"el": None, "value": None, "app": None, "field": ""}

        def app_of(el) -> str | None:
            try:
                pid = el.CurrentProcessId
            except Exception:  # noqa: BLE001
                return None
            if pid not in names:
                names[pid] = desktop.process_name(pid)
            return process_app.get(names[pid])

        def value_of(el):
            try:
                if el.CurrentIsPassword:
                    return None
                pattern = el.GetCurrentPattern(lib.UIA_ValuePatternId)
                if not pattern:
                    return None
                return pattern.QueryInterface(lib.IUIAutomationValuePattern).CurrentValue
            except Exception:  # noqa: BLE001
                return None

        def leave_field():
            el = focused["el"]
            if el is None:
                return
            now = value_of(el)
            if now is not None and now != focused["value"]:
                add_step({"action": "type", "app": focused["app"], "field": focused["field"], "text": now[:MAX_TYPED]})
            focused.update(el=None, value=None)

        def echo(element, event_id) -> bool:
            """One press that Windows reports twice (some apps raise Invoked and Selected, or Invoked
            twice) is one step: the same button again within ECHO_S is the same press."""
            now = time.monotonic()
            same = last_press["element"] == element and now - last_press["at"] < ECHO_S
            last_press.update(element=element, at=now)
            return same

        last_press = {"element": None, "at": 0.0}

        class Pressed(COMObject):
            _com_interfaces_ = [lib.IUIAutomationEventHandler]

            def HandleAutomationEvent(self, sender, event_id):  # noqa: N802 - UI Automation's name
                app = app_of(sender)
                if not app:
                    return  # not an app you allowed: not even looked at
                try:
                    name = (sender.CurrentName or "").strip()
                except Exception:  # noqa: BLE001
                    return
                if name:
                    try:
                        element = tuple(sender.GetRuntimeId())
                    except Exception:  # noqa: BLE001
                        element = (name,)
                    if not echo(element, event_id):
                        leave_field()
                        add_step({"action": "click", "app": app, "name": name[:100]})

        class Focus(COMObject):
            _com_interfaces_ = [lib.IUIAutomationFocusChangedEventHandler]

            def HandleFocusChangedEvent(self, sender):  # noqa: N802
                leave_field()
                app = app_of(sender)
                if not app:
                    return
                try:
                    kind = sender.CurrentControlType
                    if kind in (lib.UIA_EditControlTypeId, lib.UIA_DocumentControlTypeId) and not sender.CurrentIsPassword:
                        focused.update(el=sender, value=value_of(sender), app=app, field=(sender.CurrentName or "")[:80])
                except Exception:  # noqa: BLE001
                    pass

        pressed, focus = Pressed(), Focus()
        root = auto.GetRootElement()
        for event in (lib.UIA_Invoke_InvokedEventId, lib.UIA_SelectionItem_ElementSelectedEventId):
            auto.AddAutomationEventHandler(event, root, lib.TreeScope_Subtree, None, pressed)
        auto.AddFocusChangedEventHandler(None, focus)
        stop.wait(MAX_MINUTES * 60)
        leave_field()
        auto.RemoveAllEventHandlers()
    except Exception as e:  # noqa: BLE001
        STATE["error"] = f"{type(e).__name__}: {e}"
    finally:
        STATE["on"] = False
        comtypes.CoUninitialize()


def start() -> dict:
    import sys

    from walaa.tools import desktop

    if sys.platform != "win32":
        raise ToolError("watching the desktop works when Walaa runs on your Windows computer")
    apps = desktop.apps()
    if not apps:
        raise ToolError("allow the apps Walaa may watch first, in Tools → Desktop apps")
    if STATE["on"]:
        return status()
    _STOP.clear()
    with _LOCK:
        STATE.update(on=True, since=time.time(), steps=[], apps=sorted(apps), error=None)
    t = threading.Thread(target=_watch, args=(apps, _STOP), daemon=True, name="walaa-desktop-teach")
    _THREAD["t"] = t
    t.start()
    return status()


def stop() -> dict:
    _STOP.set()
    t = _THREAD.get("t")
    if t is not None:
        t.join(timeout=5)
    STATE["on"] = False
    return status()


def forget():
    with _LOCK:
        STATE.update(steps=[], since=None, error=None)


def status() -> dict:
    with _LOCK:
        steps = list(STATE["steps"])
    out = {
        "recording": STATE["on"],
        "since": STATE["since"],
        "apps": STATE["apps"],
        "steps": steps,
        "error": STATE["error"],
        "maxMinutes": MAX_MINUTES,
    }
    if steps and not STATE["on"]:
        try:
            out["bloc"] = to_bloc(steps)
        except ToolError:
            pass
    return out
