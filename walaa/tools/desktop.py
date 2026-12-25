"""Desktop apps on this Windows computer: open one, read it, type in it, press its buttons.

It works through Windows UI Automation (pywinauto): a button is found by its name ("Save",
"Bold"), a field by its label, the way a screen reader does it, never by where it is on the
screen. Only the apps you allowed in Tools → Desktop can be used (Notepad, Word, Excel, Paint…,
or another program by its .exe name), and only while Walaa runs on your Windows computer.

Safety: nothing is ever typed into a password field, and a window's text is read only from the
apps you allowed. Pressing a button whose name sends, deletes, pays, buys, posts, submits or
confirms asks you first, and so does a key press other than the everyday ones (Ctrl+S, Ctrl+C,
Tab, arrows…). Walaa doesn't close apps (you could lose your work): you close them."""

import ctypes
import os
import re
import subprocess
import sys
import time

from walaa.tools.registry import Action, Tool, ToolError, register

# Apps by their everyday name -> the program, as Windows starts it, and the process names to look for.
KNOWN = {
    "notepad": ("notepad.exe", ("notepad.exe",)),
    "word": ("winword", ("winword.exe",)),
    "excel": ("excel", ("excel.exe",)),
    "powerpoint": ("powerpnt", ("powerpnt.exe",)),
    "paint": ("mspaint", ("mspaint.exe",)),
    "calculator": ("calc.exe", ("calculatorapp.exe", "applicationframehost.exe")),
    "media player": ("ms-media-player:", ("microsoft.media.player.exe",)),
    "vlc": ("vlc", ("vlc.exe",)),
}
# Store apps show their window through ApplicationFrameHost.exe: only its windows with this title count.
FRAMED = {"calculator": "calculator"}
EXE = re.compile(r"[A-Za-z0-9][\w .-]{0,60}\.exe")
NEVER = {"cmd.exe", "powershell.exe", "pwsh.exe", "wt.exe", "windowsterminal.exe", "regedit.exe", "mmc.exe", "explorer.exe"}
RISKY = re.compile(
    r"\b(send|delete|remove|erase|pay|buy|order|purchase|checkout|submit|publish|post|share|transfer|confirm|"
    r"uninstall|format|sign ?out|log ?out|empty|discard|reply|forward)\b|إرسال|ارسال|حذف|ادفع|دفع|شراء|نشر|تأكيد",
    re.IGNORECASE,
)
SAFE_KEYS = {
    "^s", "^c", "^v", "^x", "^a", "^z", "^y", "^b", "^i", "^u", "^f", "^n", "^home", "^end", "{tab}", "+{tab}",
    "{up}", "{down}", "{left}", "{right}", "{home}", "{end}", "{pgup}", "{pgdn}", "{esc}", "{f2}", "{f5}",
}  # fmt: skip
CLICKABLE = ("Button", "MenuItem", "TabItem", "Hyperlink", "ListItem", "CheckBox", "RadioButton", "SplitButton", "TreeItem")
MAX_READ = 20_000
WAIT_S = 15


def apps() -> dict[str, tuple[str, tuple]]:
    """The apps you allowed: name -> (what starts it, its process names)."""
    from walaa.core import settings

    out = {}
    for a in settings.load()["desktop"].get("apps") or []:
        a = str(a).strip().lower()
        if a in KNOWN:
            out[a] = KNOWN[a]
        elif EXE.fullmatch(a) and a not in NEVER:
            out[a.removesuffix(".exe")] = (a, (a,))
    return out


def status() -> dict:
    from walaa.core import settings

    return {
        "apps": settings.load()["desktop"].get("apps") or [],
        "known": list(KNOWN),
        "works": sys.platform == "win32",
    }


def set_apps(names: list[str]) -> dict:
    from walaa.core import settings

    keep = []
    for n in names:
        n = str(n).strip().lower()
        if n in KNOWN or (EXE.fullmatch(n) and n not in NEVER):
            keep.append(n)
        elif n:
            raise ToolError(f"“{n}” isn't an app Walaa knows: use notepad, word, excel… or a program's .exe name")
    settings.update("desktop", apps=sorted(set(keep)))
    return status()


def ready() -> tuple[bool, str]:
    if sys.platform != "win32":
        return False, "desktop apps work when Walaa runs on your Windows computer (not on a server)"
    if not apps():
        return False, "allow the apps Walaa may use in Tools → Desktop"
    return True, ""


def app_of(values: dict) -> tuple[str, tuple]:
    name = str(values.get("app") or "").strip().lower().removesuffix(".exe")
    have = apps()
    if name not in have:
        raise ToolError(f"“{name}” isn't one of the apps you allowed ({', '.join(have) or 'none yet'}): see Tools → Desktop")
    return name, have[name]


# --- the windows of an app (UI Automation) ---


def process_name(pid: int) -> str:
    handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        size = ctypes.c_uint32(len(buf))
        if ctypes.windll.kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return os.path.basename(buf.value).lower()
        return ""
    finally:
        ctypes.windll.kernel32.CloseHandle(handle)


def top_windows():
    from pywinauto import Desktop

    return Desktop(backend="uia").windows()


def windows_of(processes: tuple, title: str = "") -> list:
    out = []
    for w in top_windows():
        try:
            proc = process_name(w.process_id())
            if proc == "applicationframehost.exe":
                hint = next((FRAMED[a] for a, (_, ps) in KNOWN.items() if ps == processes and a in FRAMED), None)
                if not hint or hint not in w.window_text().lower():
                    continue
            if proc in processes and w.window_text().strip():
                if not title or title.lower() in w.window_text().lower():
                    out.append(w)
        except Exception:  # noqa: BLE001 - a window that closed meanwhile
            continue
    return out


def window(values: dict):
    name, (_, processes) = app_of(values)
    title = str(values.get("window") or "").strip()
    found = windows_of(processes, title)
    if not found:
        raise ToolError(f"{name} has no window open{f' with “{title}” in its title' if title else ''}: open it first")
    w = found[0]
    try:
        if w.is_minimized():
            w.restore()
        w.set_focus()
    except Exception:  # noqa: BLE001 - focus is a nicety
        pass
    return w


def controls(w) -> list:
    try:
        return w.descendants()
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"I couldn't look inside that window: {type(e).__name__}") from e


def is_password(c) -> bool:
    try:
        return bool(c.element_info.element.CurrentIsPassword)
    except Exception:  # noqa: BLE001
        return True  # not sure: treat it as a password field


def kind(c) -> str:
    try:
        return c.element_info.control_type or ""
    except Exception:  # noqa: BLE001
        return ""


def text_of(c) -> str:
    try:
        if kind(c) in ("Edit", "Document"):
            if is_password(c):
                return ""
            try:
                return c.iface_value.CurrentValue or c.window_text()
            except Exception:  # noqa: BLE001
                return c.window_text()
        return c.window_text()
    except Exception:  # noqa: BLE001
        return ""


# --- what a value may be (the editor's lists): only looks, never focuses or presses ---


def choices(param: str, values: dict) -> dict:
    allowed = apps()
    if param == "app":
        return {
            "choices": [{"value": a} for a in sorted(allowed)],
            **({} if allowed else {"hint": "allow apps first in Tools → Desktop apps"}),
        }
    if param == "keys":
        return {"choices": [{"value": k} for k in sorted(SAFE_KEYS)]}
    app = str(values.get("app") or "").strip().strip('"').lower()
    if app not in allowed:
        return {"choices": [], "hint": "choose the app first"}
    if not sys.platform.startswith("win"):
        return {"choices": [], "hint": "this works when Walaa runs on your Windows computer"}
    found = windows_of(allowed[app][1], str(values.get("window") or "").strip().strip('"'))
    if not found:
        return {"choices": [], "hint": f"open {app} to see its buttons and fields", "open": app}
    w = found[0]
    if param == "window":
        return {"choices": [{"value": x.window_text()} for x in windows_of(allowed[app][1])]}
    kinds = CLICKABLE if param == "button" else ("Edit", "Document", "ComboBox")
    seen, out = set(), []
    for c in controls(w):
        if kind(c) not in kinds or (param == "field" and is_password(c)):
            continue
        try:
            name = c.window_text().strip()
        except Exception:  # noqa: BLE001
            continue
        if name and name not in seen and len(name) <= 100:
            seen.add(name)
            out.append({"value": name, "label": f"{name} ({kind(c)})", **({"risky": True} if RISKY.search(name) else {})})
    return {"choices": out, **({} if out else {"hint": f"nothing to pick in {w.window_text()}: type the name"})}


# --- actions ---


def open_app(values: dict) -> dict:
    name, (start, processes) = app_of(values)
    before = {w.handle for w in windows_of(processes)}
    args = [start]
    if values.get("file"):
        from walaa.tools import files

        args.append(str(files.resolve(values["file"])))
    try:
        if start.endswith(".exe") and not os.path.isabs(start):
            subprocess.Popen(args, close_fds=True)  # noqa: S603 - an app you allowed
        else:
            os.startfile(start, arguments=subprocess.list2cmdline(args[1:]))  # noqa: S606
    except OSError as e:
        raise ToolError(f"{name} didn't start: is it installed on this computer? ({e.strerror or e})") from e
    end = time.monotonic() + WAIT_S
    while time.monotonic() < end:
        new = [w for w in windows_of(processes) if w.handle not in before]
        if new:
            return {"app": name, "window": new[0].window_text()}
        time.sleep(0.3)
    got = windows_of(processes)
    if got:
        return {"app": name, "window": got[0].window_text()}
    raise ToolError(f"{name} started but no window showed up in {WAIT_S} seconds")


def list_windows(values: dict) -> list[dict]:
    out = []
    names = [str(values["app"]).lower()] if values.get("app") else list(apps())
    for name in names:
        _, (_, processes) = app_of({"app": name})
        out += [{"app": name, "window": w.window_text()} for w in windows_of(processes)]
    return out


def read(values: dict) -> dict:
    w = window(values)
    parts, size = [], 0
    for c in controls(w):
        t = text_of(c).strip()
        if t and (not parts or parts[-1] != t):
            parts.append(t)
            size += len(t)
            if size > MAX_READ:
                break
    fields = [c.window_text() for c in controls(w) if kind(c) in ("Edit", "Document") and c.window_text()]
    return {"window": w.window_text(), "text": "\n".join(parts)[:MAX_READ], "fields": fields[:50]}


def find_control(w, name: str, kinds: tuple):
    name = name.strip().lower()
    hits = [c for c in controls(w) if kind(c) in kinds]
    for match in (lambda t: t == name, lambda t: t.startswith(name), lambda t: name in t):
        for c in hits:
            try:
                if match(c.window_text().strip().lower()):
                    return c
            except Exception:  # noqa: BLE001
                continue
    return None


LABELS = ("Button", "MenuItem", "TabItem", "CheckBox", "RadioButton", "SplitButton", "Edit", "Document", "ComboBox")
PICKED: dict = {}  # (app window, name asked, kinds) -> the name the AI chose, so it is asked once
PICK_SYSTEM = """A desktop task wants to use a control in an app window by its name, and no control has exactly that name.
You get the name it asked for and the names of the controls of that kind in the window.
Choose the one the person meant: the same thing in another language, a renamed or longer label, a different case.
Answer "" when none is clearly the same thing. Never choose a control that does something else, and never a different
action (Delete is not Save, Send is not Save draft)."""


def pick_by_ai(w, name: str, kinds: tuple):
    """When no control has the name a step asked for (Windows in another language, a renamed
    button), the AI chosen in Settings picks among the names in that window: text only, never the
    screen. None when there's no AI or nothing fits. A risky pick still asks you (see click)."""
    from walaa.ai.core import AIUnavailable, ask_json

    kinds = tuple(k for k in kinds if k in LABELS)  # labels only: list and tree items can hold your content
    hits, names = {}, []
    for c in controls(w):
        if kind(c) not in kinds:
            continue
        try:
            label = c.window_text().strip()
        except Exception:  # noqa: BLE001
            continue
        if label and label not in hits and len(hits) < 300:
            hits[label] = c
            names.append(label)
    if not names:
        return None
    key = (w.window_text(), name.strip().lower(), kinds)
    if key not in PICKED:
        try:
            got = ask_json(
                PICK_SYSTEM,
                {
                    "type": "object",
                    "properties": {"choice": {"type": "string"}},
                    "required": ["choice"],
                    "additionalProperties": False,
                },
                f"Window: {w.window_text()}\nAsked for: {name}\nControls:\n" + "\n".join(names),
                max_tokens=200,
            )
        except AIUnavailable:
            return None
        except Exception:  # noqa: BLE001 - the AI is a help here, never a reason to fail differently
            return None
        PICKED[key] = str(got.get("choice") or "").strip()
    return hits.get(PICKED[key])


def type_text(values: dict) -> dict:
    w = window(values)
    text = str(values.get("text") if values.get("text") is not None else "")
    field = str(values.get("field") or "").strip()
    target = find_control(w, field, ("Edit", "Document", "ComboBox")) if field else None
    if target is None and field:
        target = pick_by_ai(w, field, ("Edit", "Document", "ComboBox"))
    if target is None and not field:
        target = next((c for c in controls(w) if kind(c) in ("Document", "Edit")), None)
        if target is None:
            return type_as_keys(w, text)  # Calculator: no field, the window takes the keys itself
    if target is None:
        raise ToolError(f"I couldn't find {f'the field “{field}”' if field else 'a place to type'} in {w.window_text()}")
    if is_password(target):
        raise ToolError("that's a password field: Walaa never types passwords. Type it yourself.")
    mode = str(values.get("mode") or "add").lower()
    try:
        old = text_of(target) if mode == "add" else ""
        new = (old + ("\n" if old and not old.endswith("\n") else "") + text) if mode == "add" else text
        try:
            target.iface_value.SetValue(new)
        except Exception:  # noqa: BLE001 - no value pattern: type it, key by key
            target.set_focus()
            if mode != "add":
                target.type_keys("^a{BACKSPACE}", pause=0)
            target.type_keys(escape_keys(text), with_spaces=True, with_newlines=True, with_tabs=True, pause=0)
    except ToolError:
        raise
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"I couldn't type there: {type(e).__name__}") from e
    return {"window": w.window_text(), "typed": len(text)}


def escape_keys(text: str) -> str:
    return re.sub(r"([{}+^%~()\[\]])", r"{\1}", text)


def type_as_keys(w, text: str) -> dict:
    """A window with no text field (Calculator): its characters as keys, never Enter, Tab or a
    shortcut (each special sign is typed as itself), so it can do no more than typing could."""
    if re.search(r"[\r\n\t]", text):
        raise ToolError(
            f"{w.window_text()} has no text field, and this text has a new line or a tab: "
            "use desktop.keys for {enter} or {tab} (it asks you first)"
        )
    try:
        w.set_focus()
        w.type_keys(escape_keys(text), with_spaces=True, pause=0.02)
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"I couldn't type in {w.window_text()}: {type(e).__name__}") from e
    return {"window": w.window_text(), "typed": len(text), "as": "keys (this window has no text field)"}


KEY_NAMES = {"escape": "ESC", "return": "ENTER", "del": "DELETE", "ins": "INSERT", "pageup": "PGUP", "pagedown": "PGDN"}


def pywinauto_keys(keys: str) -> str:
    """Keys as you write them ({esc}, {enter}, {tab 2}) in the capitals pywinauto knows ({ESC}…).
    A sign in braces ({+}, {%}) or one letter ({a}) stays as it is: it is that character."""

    def name(m):
        word = m.group(1)
        return "{" + KEY_NAMES.get(word.lower(), word.upper()) + (m.group(2) or "") + "}"

    return re.sub(r"\{([A-Za-z][A-Za-z0-9]+)(\s+\d+)?\}", name, keys)


def click_question(values: dict) -> str:
    return f"Press “{values.get('button')}” in {values.get('app')}?"


def _toggle_on(c) -> bool:
    """A tool button (Paint's Pencil): turn it on, never off again if it already is. False: it
    isn't one."""
    try:
        if c.get_toggle_state() == 0:
            c.toggle()
        return True
    except Exception:  # noqa: BLE001
        return False


def click(values: dict) -> dict:
    w = window(values)
    name = str(values.get("button") or "").strip()
    c = find_control(w, name, CLICKABLE)
    by_ai = False
    if c is None:
        c, by_ai = pick_by_ai(w, name, CLICKABLE), True
    if c is None:
        raise ToolError(f"there's no “{name}” to press in {w.window_text()}")
    actual = c.window_text()
    if RISKY.search(actual) and not RISKY.search(name):
        raise ToolError(f"the closest match is “{actual}”, which needs your OK: ask for it by that name")
    try:
        try:
            c.invoke()
        except Exception:  # noqa: BLE001 - tool buttons toggle, menus and tabs select instead
            if not _toggle_on(c):
                try:
                    c.select()
                except Exception:  # noqa: BLE001
                    c.click_input()  # the control's own centre, found by its name
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"“{actual}” didn't press: {type(e).__name__}") from e
    out = {"window": w.window_text(), "pressed": actual}
    if by_ai:
        out["note"] = f"there was no “{name}”: the AI chose “{actual}”"
    return out


def keys_question(values: dict) -> str:
    return f"Press the keys {values.get('keys')} in {values.get('app')}?"


def press_keys(values: dict) -> dict:
    w = window(values)
    keys = str(values.get("keys") or "")
    if not keys:
        raise ToolError("which keys? like ^s (Ctrl+S) or {tab}")
    try:
        w.set_focus()
        w.type_keys(pywinauto_keys(keys), pause=0.02)
    except RuntimeError as e:
        if "Unknown code" in str(e):
            raise ToolError(
                f"{str(e).split(':', 1)[-1].strip()} isn't a key Walaa knows: use names like {{enter}}, {{tab}}, {{esc}}, {{f5}}"
            ) from e
        raise ToolError(f"those keys didn't work: {type(e).__name__}") from e
    except Exception as e:  # noqa: BLE001
        raise ToolError(f"those keys didn't work: {type(e).__name__}") from e
    return {"window": w.window_text(), "pressed": keys}


# --- small whole tasks, for Telegram's /tool use calc "10 + 4" and /tool use notepad "…" ---

SIGNS = str.maketrans({"×": "*", "x": "*", "X": "*", "÷": "/", ":": "/", "−": "-", ",": ".", "٫": "."})
SUM_RE = re.compile(r"^[\d\s.+\-*/%()]+$")
SHOWS = re.compile(r"^(?:display is|العرض هو|l'affichage est)\s*", re.IGNORECASE)


def sum_of(text: str) -> str:
    """10 + 4 = ? -> 10+4. Only numbers and + - × ÷ ( ) %: Calculator can't be made to do more."""
    s = str(text or "").translate(SIGNS).strip().rstrip("?؟ ").rstrip("= ").strip()
    s = s.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))  # Arabic digits
    if not s or not SUM_RE.match(s):
        raise ToolError("Calculator takes numbers and + - × ÷ ( ) % only, like 10 + 4")
    return re.sub(r"\s+", "", s)


def shown_in(w) -> str:
    """What Calculator's display shows ("Display is 14" -> 14)."""
    for c in controls(w):
        name = c.window_text() or ""
        auto = getattr(getattr(c, "element_info", None), "automation_id", "") or ""
        if auto == "CalculatorResults" or SHOWS.match(name):
            return SHOWS.sub("", name).strip()
    raise ToolError("I typed the sum but couldn't read Calculator's answer")


def calculate(values: dict) -> dict:
    s = sum_of(values.get("sum"))
    try:
        w = window({"app": "calculator"})
    except ToolError:  # not open yet (or not allowed: then open_app says so)
        open_app({"app": "calculator"})
        w = window({"app": "calculator"})
    w.type_keys("{ESC}", pause=0.02)  # start from 0
    type_as_keys(w, s + "=")
    time.sleep(0.3)
    return {"sum": s, "answer": shown_in(w)}


def write_note(values: dict) -> dict:
    """A new Notepad with your text in it. It's added, never typed over what's there; you save it."""
    text = str(values.get("text") or "")
    if not text.strip():
        raise ToolError('what should I write? like: /tool use notepad "buy milk"')
    opened = open_app({"app": "notepad"})
    got = type_text({"app": "notepad", "text": text, "window": opened.get("window") or ""})
    return {"window": got["window"], "typed": got["typed"], "saved": False}


APP = "an app you allowed: notepad, word, excel…"
WINDOW = "words in its window's title (optional: the first window)"

register(
    Tool(
        "desktop",
        "Desktop apps",
        "Open the apps you allowed on this Windows PC, read them, type in them and press their buttons by name.",
        ready,
        choices=choices,
        choice_params=("app", "button", "field", "keys", "window"),
    )
    .add(
        Action(
            "open",
            "open an app, or a file of your folders in it",
            {"app": APP, "file": "a file to open in it (optional), like docs/report.docx"},
            open_app,
            required=("app",),
        )
    )
    .add(
        Action(
            "calc",
            "work out a sum in Calculator and say the answer",
            {"sum": "like 10 + 4, or 12 × 3"},
            calculate,
            required=("sum",),
            alias="calc",
        )
    )
    .add(
        Action(
            "write",
            "open a new Notepad and write your text in it (you save it)",
            {"text": "what to write"},
            write_note,
            required=("text",),
            alias="notepad",
        )
    )
    .add(Action("windows", "the open windows of your allowed apps", {"app": "only this app (optional)"}, list_windows))
    .add(
        Action("read", "the text a window shows (never password fields)", {"app": APP, "window": WINDOW}, read, required=("app",))
    )
    .add(
        Action(
            "type",
            "type text in a window (into a field by its label, or its main text area)",
            {
                "app": APP,
                "text": "what to type",
                "field": "the field's label (optional)",
                "mode": "add (default) or replace",
                "window": WINDOW,
            },
            type_text,
            required=("app", "text"),
        )
    )
    .add(
        Action(
            "click",
            "press a button, menu item or tab by its name",
            {"app": APP, "button": "its name, like Save or Bold", "window": WINDOW},
            click,
            required=("app", "button"),
            needs_ok=lambda v: bool(RISKY.search(str(v.get("button") or ""))),
            question=click_question,
        )
    )
    .add(
        Action(
            "keys",
            "press keys: ^s is Ctrl+S, %f Alt+F, {tab}, {enter}… (everyday ones don't ask)",
            {"app": APP, "keys": "the keys", "window": WINDOW},
            press_keys,
            required=("app", "keys"),
            needs_ok=lambda v: str(v.get("keys") or "").strip().lower() not in SAFE_KEYS,
            question=keys_question,
        )
    )
)
