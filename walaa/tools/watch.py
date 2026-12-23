"""Teach on the desktop: Walaa watches what you do in the apps you allowed, then writes it as a bloc.

Like recording a task in Chrome, but for desktop apps. It only watches while you pressed Record
(at most an hour, and never while you pressed Pause), only in the apps you allowed in Tools →
Desktop apps, and it learns what you did the way a screen reader sees it: "pressed Save in
Notepad", "typed in the field Subject", "the window Save As opened". Never where the mouse was,
never a screenshot, never a key you pressed one by one, never a password field. What it saw stays
in memory until you stop; then you read it as a bloc and save it if you like it. Text you typed
becomes an input of the bloc, so you can change it each run.

It uses Windows UI Automation events (pywinauto's comtypes bindings): a button or menu item
invoked, a tab or list item selected, a box ticked, a window opened, and the text in the field you
are in (read a few times a second, so the app shows it while you type; kept once you leave it).
Every change bumps STATE["version"], which the app's live view waits on."""

import re
import threading
import time

from walaa.tools.registry import ToolError

MAX_MINUTES = 60
MAX_STEPS = 500
MAX_TYPED = 2000
ECHO_S = 0.25  # the same button reported again this quickly is the same press
TICK_S = 0.3  # how often the field you are typing in is read

STATE: dict = {
    "on": False,
    "paused": False,
    "since": None,
    "steps": [],
    "apps": [],
    "error": None,
    "typing": None,  # the field you are in right now: {app, window, field, text}
    "version": 0,
}
_LOCK = threading.RLock()
_STOP = threading.Event()
_THREAD: dict = {"t": None}


def _changed():
    """Something the app shows changed: its live view sends the new state."""
    with _LOCK:
        STATE["version"] += 1


def _at() -> float:
    since = STATE["since"]
    return round(time.time() - since, 1) if since else 0.0


# --- turning what it saw into a bloc (no Windows needed: tested everywhere) ---


def _same(a: dict, b: dict) -> bool:
    return {k: v for k, v in a.items() if k != "at"} == {k: v for k, v in b.items() if k != "at"}


def add_step(step: dict):
    """Keep a step, merging what is the same as the one before (typing in one field twice)."""
    with _LOCK:
        steps = STATE["steps"]
        if len(steps) >= MAX_STEPS:
            return
        step = {**step, "at": step.get("at", _at())}
        last = steps[-1] if steps else None
        if last and step["action"] == "type" and last["action"] == "type" and last.get("field") == step.get("field"):
            last["text"] = step["text"]
        elif last and step["action"] != "click" and _same(step, last):
            return
        else:
            steps.append(step)
        _changed()


def set_typing(draft: dict | None):
    """What you are typing right now, before you leave the field (shown live, not yet a step)."""
    with _LOCK:
        if draft != STATE["typing"]:
            STATE["typing"] = draft
            _changed()


def remove_step(index: int) -> dict:
    """Take out a step you didn't mean (a double press, a wrong button) before making the bloc."""
    with _LOCK:
        if STATE["on"]:
            raise ToolError("stop recording first")
        if not 0 <= index < len(STATE["steps"]):
            raise ToolError("there's no such step")
        STATE["steps"].pop(index)
        _changed()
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


def _note(text: str) -> str:
    return "# " + re.sub(r"\s+", " ", str(text))[:100]


def to_bloc(steps: list[dict], title: str = "Desktop task") -> str:
    """The steps as a bloc: apps opened, fields typed in (as inputs), buttons pressed, and the
    windows that opened on the way as comments, so you can follow it."""
    used: set = set()
    inputs, body, opened = [], [], set()
    for s in steps:
        app = s.get("app", "")
        if s["action"] == "window":
            if body:
                body.append(_note(f"the window “{s.get('name', '')}” opens"))
            continue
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
    if not any(not line.startswith("#") for line in body):
        raise ToolError("nothing to make a bloc from: Walaa saw no step in your allowed apps")
    head = [
        f"bloc {quoted(title)}",
        'about "Learned on the desktop: what I did, step by step. Pressing send, delete or pay asks me first"',
    ]
    return "\n".join([*head, *inputs, "", *body, f'tell me "Done: {title}"']) + "\n"


# --- watching (Windows UI Automation) ---


def _watch(apps: dict, stop: threading.Event):
    """The watcher thread: listens to UI Automation events until stop is set (or an hour passed)."""
    import ctypes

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
        focused: dict = {"el": None, "value": None, "app": None, "field": "", "window": ""}
        focus_lock = threading.Lock()
        walker = auto.ControlViewWalker

        def app_of(el) -> str | None:
            try:
                pid = el.CurrentProcessId
            except Exception:  # noqa: BLE001
                return None
            if pid not in names:
                names[pid] = desktop.process_name(pid)
            return process_app.get(names[pid])

        def window_of(el) -> str:
            """The title of the window (or dialog) a control is in: "Save As", "Untitled - Notepad"."""
            try:
                cur = el
                for _ in range(40):
                    if not cur:
                        return ""
                    if cur.CurrentControlType == lib.UIA_WindowControlTypeId:
                        return (cur.CurrentName or "").strip()[:100]
                    cur = walker.GetParentElement(cur)
            except Exception:  # noqa: BLE001
                pass
            return ""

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
            """You left the field: what you typed there becomes a step."""
            with focus_lock:
                el = focused["el"]
                if el is None:
                    return
                now = value_of(el)
                if now is not None and now != focused["value"]:
                    add_step(
                        {
                            "action": "type",
                            "app": focused["app"],
                            "window": focused["window"],
                            "field": focused["field"],
                            "text": now[:MAX_TYPED],
                        }
                    )
                focused.update(el=None, value=None)
            set_typing(None)

        def peek_field():
            """While you type: show what is in the field so far (not a step until you leave it)."""
            with focus_lock:
                el = focused["el"]
                if el is None:
                    draft = None
                else:
                    now = value_of(el)
                    draft = None
                    if now is not None and now != focused["value"]:
                        draft = {
                            "app": focused["app"],
                            "window": focused["window"],
                            "field": focused["field"],
                            "text": now[:MAX_TYPED],
                        }
            set_typing(draft)

        last_press = {"element": None, "at": 0.0}

        def echo(element) -> bool:
            """One press that Windows reports twice (some apps raise Invoked and Selected, or Invoked
            twice) is one step: the same button again within ECHO_S is the same press."""
            now = time.monotonic()
            same = last_press["element"] == element and now - last_press["at"] < ECHO_S
            last_press.update(element=element, at=now)
            return same

        def pressed(sender, kind: str):
            if STATE["paused"]:
                return
            app = app_of(sender)
            if not app:
                return  # not an app you allowed: not even looked at
            try:
                name = (sender.CurrentName or "").strip()
            except Exception:  # noqa: BLE001
                return
            if not name:
                return
            try:
                element = tuple(sender.GetRuntimeId())
            except Exception:  # noqa: BLE001
                element = (name,)
            if not echo(element):
                leave_field()
                add_step({"action": "click", "kind": kind, "app": app, "window": window_of(sender), "name": name[:100]})

        invoked, selected, opened = (
            lib.UIA_Invoke_InvokedEventId,
            lib.UIA_SelectionItem_ElementSelectedEventId,
            lib.UIA_Window_WindowOpenedEventId,
        )

        class Events(COMObject):
            _com_interfaces_ = [lib.IUIAutomationEventHandler]

            def HandleAutomationEvent(self, sender, event_id):  # noqa: N802 - UI Automation's name
                if event_id == opened:
                    if STATE["paused"] or not (app := app_of(sender)):
                        return
                    title = window_of(sender)
                    if title:
                        add_step({"action": "window", "app": app, "name": title})
                    return
                pressed(sender, "item" if event_id == selected else "button")

        class Ticked(COMObject):
            _com_interfaces_ = [lib.IUIAutomationPropertyChangedEventHandler]

            def HandlePropertyChangedEvent(self, sender, property_id, new_value):  # noqa: N802
                pressed(sender, "check")

        class Focus(COMObject):
            _com_interfaces_ = [lib.IUIAutomationFocusChangedEventHandler]

            def HandleFocusChangedEvent(self, sender):  # noqa: N802
                leave_field()
                if STATE["paused"]:
                    return
                app = app_of(sender)
                if not app:
                    return
                try:
                    kind = sender.CurrentControlType
                    if kind in (lib.UIA_EditControlTypeId, lib.UIA_DocumentControlTypeId) and not sender.CurrentIsPassword:
                        with focus_lock:
                            focused.update(
                                el=sender,
                                value=value_of(sender),
                                app=app,
                                field=(sender.CurrentName or "")[:80],
                                window=window_of(sender),
                            )
                except Exception:  # noqa: BLE001
                    pass

        events, ticked, focus = Events(), Ticked(), Focus()
        root = auto.GetRootElement()
        for event in (invoked, selected, opened):
            auto.AddAutomationEventHandler(event, root, lib.TreeScope_Subtree, None, events)
        props = (ctypes.c_long * 1)(lib.UIA_ToggleToggleStatePropertyId)
        auto.AddPropertyChangedEventHandlerNativeArray(root, lib.TreeScope_Subtree, None, ticked, props, 1)
        auto.AddFocusChangedEventHandler(None, focus)
        _changed()
        deadline = time.monotonic() + MAX_MINUTES * 60
        while not stop.wait(TICK_S) and time.monotonic() < deadline:
            if STATE["paused"]:
                leave_field()  # what you typed before Pause is kept; nothing after it
            else:
                peek_field()
        leave_field()
        auto.RemoveAllEventHandlers()
    except Exception as e:  # noqa: BLE001
        STATE["error"] = f"{type(e).__name__}: {e}"
    finally:
        STATE["on"] = False
        STATE["paused"] = False
        STATE["typing"] = None
        _changed()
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
    # Importing comtypes sets up COM in the thread that imports it (single-threaded). Do it here,
    # so the watcher thread can join the multithreaded one, where UI Automation events arrive at
    # once instead of waiting for a message loop the watcher doesn't run.
    import comtypes  # noqa: F401
    from pywinauto.uia_defines import IUIA  # noqa: F401

    _STOP.clear()
    with _LOCK:
        STATE.update(on=True, paused=False, since=time.time(), steps=[], apps=sorted(apps), error=None, typing=None)
        _changed()
    t = threading.Thread(target=_watch, args=(apps, _STOP), daemon=True, name="walaa-desktop-teach")
    _THREAD["t"] = t
    t.start()
    return status()


def pause(paused: bool) -> dict:
    """Pause: it stops looking (do something private), Resume: it looks again."""
    with _LOCK:
        if not STATE["on"]:
            raise ToolError("it isn't recording")
        STATE["paused"] = bool(paused)
        if paused:
            STATE["typing"] = None
        _changed()
    return status()


def stop() -> dict:
    _STOP.set()
    t = _THREAD.get("t")
    if t is not None:
        t.join(timeout=5)
    with _LOCK:
        STATE.update(on=False, paused=False, typing=None)
        _changed()
    return status()


def forget():
    with _LOCK:
        STATE.update(steps=[], since=None, error=None, typing=None)
        _changed()


def status() -> dict:
    with _LOCK:
        steps = [dict(s) for s in STATE["steps"]]
        out = {
            "recording": STATE["on"],
            "paused": STATE["paused"],
            "since": STATE["since"],
            "elapsed": _at() if STATE["on"] else None,
            "apps": STATE["apps"],
            "steps": steps,
            "typing": dict(STATE["typing"]) if STATE["typing"] else None,
            "error": STATE["error"],
            "maxMinutes": MAX_MINUTES,
            "version": STATE["version"],
        }
    if steps and not out["recording"]:
        try:
            out["bloc"] = to_bloc(steps)
        except ToolError:
            pass
    return out
