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
Each press also keeps what the control is (a button, a tab, a menu item) and the named part of the
app it is in ("Red" in "Colors", "Brushes" in "Tools"), so you can follow what you did inside an
app. What has no name (drawing a line in Paint, dragging) is never recorded: you add a "by hand"
step there, and when the bloc runs it asks you to do that part yourself.
Every change bumps STATE["version"], which the app's live view waits on."""

import re
import secrets
import threading
import time

from walaa.tools.registry import ToolError

MAX_MINUTES = 60
MAX_STEPS = 500
MAX_TYPED = 2000
MAX_NOTE = 200
ECHO_S = 0.25  # the same button reported again this quickly is the same press
SETTLE_S = 1.0  # what a window selects by itself as it opens (Paint's colour, the zoom) isn't you
TICK_S = 0.3  # how often the field you are typing in is read

STATE: dict = {
    "on": False,
    "paused": False,
    "since": None,
    "steps": [],
    "apps": [],
    "error": None,
    "typing": None,  # the field you are in right now: {app, window, field, text}
    "now": None,  # where you are: {app, window, on (the control), control, away (now in another app)}
    "version": 0,
    "try": None,  # trying what was recorded: {run, lines}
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


def set_now(where: dict | None):
    """The app, window and control you are on right now: the live view shows it, it is no step."""
    with _LOCK:
        if where != STATE["now"]:
            STATE["now"] = where
            _changed()


def add_hand(note: str) -> dict:
    """A part Walaa can't see (drawing on the canvas, dragging): it becomes a step that asks you to
    do it yourself when the bloc runs, then goes on once you answer yes."""
    note = re.sub(r"\s+", " ", str(note or "")).strip()[:MAX_NOTE]
    if not note:
        raise ToolError("say what you do by hand, like “draw the logo”")
    with _LOCK:
        app = (STATE["now"] or {}).get("app") or next((s.get("app") for s in reversed(STATE["steps"]) if s.get("app")), "")
        if not STATE["on"] and not STATE["steps"]:
            raise ToolError("press Record first")
        window = (STATE["now"] or {}).get("window") or ""
        STATE["try"] = None
    add_step({"action": "hand", "app": app, "window": window, "text": note})
    return status()


def remove_step(index: int) -> dict:
    """Take out a step you didn't mean (a double press, a wrong button) before making the bloc."""
    with _LOCK:
        if STATE["on"]:
            raise ToolError("stop recording first")
        if not 0 <= index < len(STATE["steps"]):
            raise ToolError("there's no such step")
        STATE["steps"].pop(index)
        STATE["try"] = None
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


def _build(steps: list[dict], title: str) -> tuple[str, list]:
    """The bloc's text, and for each step the line that does it (a window note: its comment line)."""
    used: set = set()
    inputs, body, opened, at = [], [], set(), []
    for s in steps:
        app = s.get("app", "")
        if s["action"] == "window":
            if body:
                body.append(_note(f"the window “{s.get('name', '')}” opens"))
                at.append(len(body) - 1)
            else:
                at.append(None)
            continue
        if app and app not in opened:
            body.append(f"use tool desktop.open with app = {quoted(app)}")
            opened.add(app)
        if s["action"] == "hand":
            name = var_name("done", used)
            where = f"In {app.capitalize()}: " if app else ""
            body.append(f"ask me {quoted(where + s.get('text', '') + ' (do it yourself, then answer yes)')} -> {name}")
            at.append(len(body) - 1)
            body.extend([f"if {name} is no:", f"  stop {quoted('Stopped before: ' + s.get('text', ''))}"])
            continue
        if s["action"] == "type":
            name = var_name(s.get("field") or "text", used)
            inputs.append(f"input {name} = {quoted(s.get('text', ''))}")
            field = f", field = {quoted(s['field'])}" if s.get("field") else ""
            body.append(f'use tool desktop.type with app = {quoted(app)}{field}, text = {name}, mode = "replace"')
        elif s["action"] == "click":
            body.append(f"use tool desktop.click with app = {quoted(app)}, button = {quoted(s.get('name', ''))}")
        at.append(len(body) - 1)
    if not any(not line.startswith("#") for line in body):
        raise ToolError("nothing to make a bloc from: Walaa saw no step in your allowed apps")
    head = [
        f"bloc {quoted(title)}",
        'about "Learned on the desktop: what I did, step by step. Pressing send, delete or pay asks me first"',
    ]
    first = len(head) + len(inputs) + 2  # the line number of body[0] (after the inputs and a blank line)
    text = "\n".join([*head, *inputs, "", *body, f'tell me "Done: {title}"']) + "\n"
    return text, [None if i is None else first + i for i in at]


def title_of(steps: list[dict]) -> str:
    """A name from the apps it used: "Calculator task", "Notepad and Excel task"."""
    apps = list(dict.fromkeys(s.get("app", "") for s in steps if s.get("app")))[:3]
    if not apps:
        return "Desktop task"
    names = [a.capitalize() for a in apps]
    return (", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else names[0]) + " task"


def to_bloc(steps: list[dict], title: str = "Desktop task") -> str:
    """The steps as a bloc: apps opened, fields typed in (as inputs), buttons pressed, and the
    windows that opened on the way as comments, so you can follow it."""
    return _build(steps, title)[0]


# --- trying it: the steps run again, each one lit up as it happens ---

TRY_NAME = "desktop-try"


def try_it() -> dict:
    """Run what was recorded now, as the bloc would, so you watch each step happen again."""
    from walaa.blocs import lang as bloc

    with _LOCK:
        if STATE["on"]:
            raise ToolError("stop recording first")
        trying = STATE.get("try")
        if trying and (bloc.run_state(trying["run"]) or {}).get("status") == "running":
            raise ToolError("it is already trying it")
        text, lines = _build(STATE["steps"], title_of(STATE["steps"]))
        run_id = secrets.token_hex(4)
        STATE["try"] = {"run": run_id, "lines": lines, "text": text}
        _changed()
    threading.Thread(
        target=bloc.execute, args=(TRY_NAME,), kwargs={"text": text, "source": "teach", "run_id": run_id}, daemon=True
    ).start()
    return status()


def stop_try() -> dict:
    from walaa.blocs import lang as bloc

    trying = STATE.get("try")
    if trying:
        bloc.stop_run(trying["run"])
    return status()


def _trial() -> dict | None:
    """How the try is going, step by step: waiting, running, done or failed (with why)."""
    trying = STATE.get("try")
    if not trying:
        return None
    if trying.get("final"):
        return trying["final"]  # it ended: no need to look again (the live view asks often)
    from walaa.blocs import lang as bloc

    run = bloc.run_state(trying["run"])
    if run is None:
        return {"status": "starting", "steps": ["waiting"] * len(trying["lines"])}
    st, now = run.get("status"), run.get("line")
    visited = set(run.get("visited") or [])
    marks = []
    for line in trying["lines"]:
        if line is None:
            marks.append(None)  # a window that opened: done once a step after it ran
        elif line == now and st == "running":
            marks.append("running")
        elif line == now and st == "failed":
            marks.append("failed")
        elif line in visited or (now is not None and line < now) or st == "done":
            marks.append("done")
        else:
            marks.append("waiting")
    # On a line no step owns (opening the app before its first step): that next step shows it.
    if st in ("running", "failed") and (now not in trying["lines"]) and "waiting" in marks:
        marks[marks.index("waiting")] = "running" if st == "running" else "failed"
    after = "waiting"
    for i in range(len(marks) - 1, -1, -1):
        if marks[i] is None:
            marks[i] = "done" if after != "waiting" else "waiting"
        else:
            after = marks[i]
    out = {"status": st, "steps": marks, "error": run.get("error"), "said": (run.get("lines") or [])[-6:]}
    if st == "running" and now:
        text = trying["text"].splitlines()
        out["doing"] = text[now - 1].strip() if 0 < now <= len(text) else ""
    if st == "running":
        from walaa.core import approvals

        asks = next((a for a in approvals.list_all("pending") if a.get("run") == trying["run"]), None)
        if asks:
            out["asks"] = asks.get("description")
    elif st in ("done", "failed", "stopped", "waiting"):
        trying["final"] = out
    return out


def signature() -> tuple:
    """Changes when anything the Teach page shows changed: the live view sends it again then."""
    trial = _trial()
    return STATE["version"], trial and (trial["status"], tuple(trial["steps"]), trial.get("asks"))


# --- watching (Windows UI Automation) ---


def _watch(apps: dict, stop: threading.Event):
    """The watcher thread: listens to UI Automation events until stop is set (or an hour passed)."""
    import ctypes

    # isort: off
    # pywinauto first: it makes COM multithreaded for the whole process (sys.coinit_flags = 0).
    # Importing comtypes first would set this thread single-threaded, and pywinauto would then fall
    # back to single-threaded everywhere: the desktop tools could no longer find windows, and UI
    # Automation events would wait for a message loop nobody runs.
    from pywinauto.uia_defines import IUIA

    import comtypes
    from comtypes import COMObject

    # isort: on
    from walaa.tools import desktop

    comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
    try:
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

        controls = {
            getattr(lib, f"UIA_{k}ControlTypeId"): v
            for k, v in {
                "Button": "button",
                "SplitButton": "button",
                "MenuItem": "menu item",
                "TabItem": "tab",
                "ListItem": "list item",
                "TreeItem": "item",
                "CheckBox": "check box",
                "RadioButton": "option",
                "Hyperlink": "link",
                "ComboBox": "list",
                "Slider": "slider",
                "Edit": "field",
                "Document": "page",
            }.items()
            if hasattr(lib, f"UIA_{k}ControlTypeId")
        }
        parts = {
            getattr(lib, f"UIA_{k}ControlTypeId")
            for k in ("Group", "ToolBar", "Menu", "MenuBar", "Tab", "List", "Tree", "StatusBar")
            if hasattr(lib, f"UIA_{k}ControlTypeId")
        }

        def control_of(el) -> str:
            try:
                return controls.get(el.CurrentControlType, "")
            except Exception:  # noqa: BLE001
                return ""

        def section_of(el, own: str) -> str:
            """The named part of the app a control is in: "Colors", "Tools", "Home" (a ribbon tab)."""
            try:
                cur = walker.GetParentElement(el)
                for _ in range(6):
                    if not cur or cur.CurrentControlType == lib.UIA_WindowControlTypeId:
                        return ""
                    if cur.CurrentControlType in parts:
                        name = (cur.CurrentName or "").strip()
                        if name and name != own:
                            return name[:60]
                    cur = walker.GetParentElement(cur)
            except Exception:  # noqa: BLE001
                pass
            return ""

        last_press = {"element": None, "name": None, "at": 0.0}

        def echo(element, name: tuple) -> bool:
            """One press that Windows reports twice (some apps raise Invoked and Selected, or Invoked
            twice) is one step: the same button again within ECHO_S is the same press."""
            now = time.monotonic()
            same = now - last_press["at"] < ECHO_S and (last_press["element"] == element or last_press["name"] == name)
            last_press.update(element=element, name=name, at=now)
            return same

        opened_at: dict[str, float] = {}

        def settled(app: str):
            """A window just opened: items it chose by itself a moment before (its events can come
            first) weren't you either."""
            with _LOCK:
                steps, since = STATE["steps"], _at() - 1.5 * SETTLE_S
                while steps and steps[-1].get("kind") == "item" and steps[-1].get("app") == app and steps[-1]["at"] >= since:
                    steps.pop()
                _changed()

        def pressed(sender, kind: str):
            if STATE["paused"]:
                return
            app = app_of(sender)
            if not app:
                return  # not an app you allowed: not even looked at
            if kind == "item" and time.monotonic() - opened_at.get(app, 0.0) < SETTLE_S:
                return  # the window choosing its own first item as it opens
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
            if not echo(element, (app, name)):
                leave_field()
                window = window_of(sender)
                step = {"action": "click", "kind": kind, "app": app, "window": window, "name": name[:100]}
                control, section = control_of(sender), section_of(sender, name)
                if control:
                    step["control"] = control
                if section:
                    step["section"] = section
                add_step(step)
                set_now({"app": app, "window": window, "on": name[:100], "control": control})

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
                    opened_at[app] = time.monotonic()
                    settled(app)
                    later = threading.Timer(SETTLE_S / 2, settled, (app,))  # its events may still be on the way
                    later.daemon = True
                    later.start()
                    title = window_of(sender)
                    if title:
                        add_step({"action": "window", "app": app, "name": title})
                    return
                pressed(sender, "item" if event_id == selected else "button")

        class Ticked(COMObject):
            _com_interfaces_ = [lib.IUIAutomationPropertyChangedEventHandler]

            def HandlePropertyChangedEvent(self, sender, property_id, new_value):  # noqa: N802
                # Choosing a tool turns the last one off: only the one you turned on is a step
                # (a real check box keeps both: unticking is something you did).
                state = getattr(new_value, "value", new_value)  # a VARIANT: 0 off, 1 on
                if state == 0 and control_of(sender) in ("button", "option"):
                    return
                pressed(sender, "check")

        class Focus(COMObject):
            _com_interfaces_ = [lib.IUIAutomationFocusChangedEventHandler]

            def HandleFocusChangedEvent(self, sender):  # noqa: N802
                leave_field()
                if STATE["paused"]:
                    return
                app = app_of(sender)
                if not app:
                    if STATE["now"] and not STATE["now"].get("away"):  # another app: not looked at
                        set_now({**STATE["now"], "away": True})
                    return
                try:
                    if not sender.CurrentIsPassword:
                        set_now(
                            {
                                "app": app,
                                "window": window_of(sender),
                                "on": (sender.CurrentName or "").strip()[:100],
                                "control": control_of(sender),
                            }
                        )
                except Exception:  # noqa: BLE001
                    pass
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
                set_now(None)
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
        STATE["now"] = None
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
    old = _THREAD.get("t")
    if old is not None and old.is_alive():  # a watcher that didn't stop must not double every press
        _STOP.set()
        old.join(timeout=5)
        if old.is_alive():
            raise ToolError("the last recording is still closing: try again in a few seconds")
    _STOP.clear()
    with _LOCK:
        STATE.update(on=True, paused=False, since=time.time(), steps=[], apps=sorted(apps), error=None, typing=None, now=None)
        STATE["try"] = None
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
            STATE.update(typing=None, now=None)
        _changed()
    return status()


def stop() -> dict:
    _STOP.set()
    t = _THREAD.get("t")
    if t is not None:
        t.join(timeout=5)
    with _LOCK:
        STATE.update(on=False, paused=False, typing=None, now=None)
        _changed()
    return status()


def forget():
    with _LOCK:
        STATE.update(steps=[], since=None, error=None, typing=None, now=None, **{"try": None})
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
            "now": dict(STATE["now"]) if STATE["now"] else None,
            "error": STATE["error"],
            "maxMinutes": MAX_MINUTES,
            "version": STATE["version"],
        }
    if steps and not out["recording"]:
        try:
            out["bloc"] = to_bloc(steps, title_of(steps))
        except ToolError:
            pass
        out["trial"] = _trial()
    return out
