"""Word and Excel documents in your folders, and desktop apps driven by the names of their buttons."""

import sys

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.tools import desktop, files
from walaa.tools import registry as toolkit


@pytest.fixture
def docs(tmp_path):
    (tmp_path / "Docs").mkdir()
    files.add_folder("docs", str(tmp_path / "Docs"))
    return tmp_path / "Docs"


def test_word_documents_round_trip(docs):
    text = "# Weekly report\n\nSales went **up** this week.\n\n- PS5: 3\n- Xbox: 1\n\n1. call Sara\n2. مرحبا"
    made = toolkit.call(
        "docs", "word", {"path": "docs/reports", "title": "Report", "text": text, "rows": [{"item": "PS5", "sold": 3}]}
    )
    assert made["path"] == "docs/reports/Report.docx" and made["made"] == "word"
    again = toolkit.call("docs", "word", {"path": "docs/reports/Report.docx", "text": "v2"})
    assert again["path"] == "docs/reports/Report (2).docx"  # never replaces a document
    got = toolkit.call("docs", "read", {"path": "docs/reports/Report.docx"})
    assert "# Weekly report" in got["text"] and "- PS5: 3" in got["text"] and "مرحبا" in got["text"]
    assert got["tables"] == [[{"item": "PS5", "sold": "3"}]]
    with pytest.raises(toolkit.ToolError, match="ends with .docx"):
        toolkit.call("docs", "word", {"path": "docs/x.txt", "text": "x"})


def test_excel_keeps_formulas_as_text(docs):
    rows = [{"title": "PS5", "price": 300}, {"title": "=HYPERLINK(1)", "price": 280, "shop": "جميا"}]
    made = toolkit.call("docs", "excel", {"path": "docs/deals.xlsx", "rows": rows})
    assert made["rows"] == 2 and made["path"] == "docs/deals.xlsx"
    got = toolkit.call("docs", "read", {"path": "docs/deals.xlsx"})
    assert got["columns"] == ["title", "price", "shop"] and got["rows"][1]["title"] == "=HYPERLINK(1)"
    from openpyxl import load_workbook

    cell = load_workbook(docs / "deals.xlsx").active["A3"]
    assert cell.data_type == "s"  # text, not a formula
    with pytest.raises(toolkit.ToolError, match="read Word"):
        (docs / "a.txt").write_text("x")
        toolkit.call("docs", "read", {"path": "docs/a.txt"})


# --- desktop, with a pretend window ---


class Info:
    def __init__(self, kind, password=False):
        self.control_type = kind
        self.element = type("E", (), {"CurrentIsPassword": password})()


class Control:
    def __init__(self, kind, text, password=False):
        self.element_info, self.text, self.pressed, self.value = Info(kind, password), text, 0, text
        self.iface_value = self

    def window_text(self):
        return self.text

    @property
    def CurrentValue(self):  # noqa: N802 - UI Automation's name
        return self.value

    def SetValue(self, v):  # noqa: N802
        self.value = v

    def invoke(self):
        self.pressed += 1


class Window:
    def __init__(self, title, controls, pid=1):
        self.title, self.kids, self.handle, self.keys, self.pid = title, controls, id(self), [], pid

    def process_id(self):
        return self.pid

    def window_text(self):
        return self.title

    def is_minimized(self):
        return False

    def set_focus(self):
        pass

    def descendants(self):
        return self.kids

    def type_keys(self, keys, **kw):
        self.keys.append(keys)


@pytest.fixture
def notepad(monkeypatch):
    body = Control("Document", "hello")
    save, send = Control("Button", "Save"), Control("Button", "Send now")
    pw = Control("Edit", "secret", password=True)
    w = Window("notes.txt - Notepad", [Control("MenuItem", "File"), body, pw, save, send])
    monkeypatch.setattr(desktop, "top_windows", lambda: [w, Window("Inbox - Outlook", [], pid=2)])
    monkeypatch.setattr(desktop, "process_name", lambda pid: {1: "notepad.exe", 2: "outlook.exe"}[pid])
    monkeypatch.setattr(sys, "platform", "win32")
    desktop.set_apps(["notepad"])
    return {"w": w, "body": body, "save": save, "send": send, "pw": pw}


def test_only_allowed_apps_and_never_passwords(notepad):
    with pytest.raises(toolkit.ToolError, match="isn't an app"):
        desktop.set_apps(["cmd.exe"])
    with pytest.raises(toolkit.ToolError, match="isn't one of the apps you allowed"):
        toolkit.call("desktop", "read", {"app": "outlook"})
    got = toolkit.call("desktop", "read", {"app": "notepad"})
    assert "hello" in got["text"] and "secret" not in got["text"]
    toolkit.call("desktop", "type", {"app": "notepad", "text": "world"})
    assert notepad["body"].value == "hello\nworld"
    toolkit.call("desktop", "type", {"app": "notepad", "text": "new", "mode": "replace"})
    assert notepad["body"].value == "new"
    with pytest.raises(toolkit.ToolError, match="password"):
        notepad["pw"].text = "PIN"
        toolkit.call("desktop", "type", {"app": "notepad", "text": "1234", "field": "PIN"})
    assert notepad["pw"].value == "secret"


def test_buttons_by_name_and_risky_ones_ask(notepad):
    assert toolkit.call("desktop", "click", {"app": "notepad", "button": "save"})["pressed"] == "Save"
    assert notepad["save"].pressed == 1
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("desktop", "click", {"app": "notepad", "button": "Send now"})
    with pytest.raises(toolkit.ToolError, match="closest match is “Send now”"):
        toolkit.call("desktop", "click", {"app": "notepad", "button": "now"})  # a harmless name can't reach it
    assert notepad["send"].pressed == 0
    toolkit.call("desktop", "click", {"app": "notepad", "button": "Send now"}, lambda q, owner_only=False: True)
    assert notepad["send"].pressed == 1
    toolkit.call("desktop", "keys", {"app": "notepad", "keys": "^s"})
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("desktop", "keys", {"app": "notepad", "keys": "{enter}"})
    assert notepad["w"].keys == ["^s"]
    assert toolkit.call("desktop", "windows", {}) == [{"app": "notepad", "window": "notes.txt - Notepad"}]


def test_desktop_apps_from_the_app(env):
    c = env["client"]
    assert c.put("/desktop/apps", json={"apps": ["powershell.exe"]}).status_code == 400
    got = c.put("/desktop/apps", json={"apps": ["notepad", "Photoshop.exe"]}).json()
    assert got["apps"] == ["notepad", "photoshop.exe"] and "word" in got["known"]


def test_calculator_works_out_a_sum_and_says_the_answer(monkeypatch):
    w = Window("Calculator", [Control("Text", "Display is 14")])
    monkeypatch.setattr(desktop, "top_windows", lambda: [w])
    monkeypatch.setattr(desktop, "process_name", lambda pid: "calculatorapp.exe")
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(desktop.time, "sleep", lambda s: None)
    desktop.set_apps(["calculator"])
    assert toolkit.call("desktop", "calc", {"sum": "10 + 4 = ?"}) == {"sum": "10+4", "answer": "14"}
    assert w.keys[0] == "{ESC}" and w.keys[1] == "10{+}4="  # + is a key name in pywinauto, so it's escaped
    assert desktop.sum_of("١٢ × 3 ÷ 2") == "12*3/2"  # Arabic digits and the signs people write
    for bad in ("rm -rf", "10 + 4 {enter}", "^s", ""):
        with pytest.raises(toolkit.ToolError, match="numbers"):
            desktop.sum_of(bad)
    desktop.set_apps(["notepad"])  # Calculator not allowed: it isn't opened
    with pytest.raises(toolkit.ToolError, match="isn't one of the apps you allowed"):
        toolkit.call("desktop", "calc", {"sum": "1+1"})


def test_notepad_gets_a_new_window_and_the_text_is_added(notepad, monkeypatch):
    opened = []
    monkeypatch.setattr(desktop, "open_app", lambda v: opened.append(v) or {"app": "notepad", "window": "notes.txt"})
    got = toolkit.call("desktop", "write", {"text": "buy milk\nحليب"})
    assert opened == [{"app": "notepad"}] and got == {"window": "notes.txt - Notepad", "typed": 13, "saved": False}
    assert notepad["body"].value == "hello\nbuy milk\nحليب"  # added, never typed over
    assert toolkit.aliases()["calc"] == "desktop.calc" and toolkit.aliases()["notepad"] == "desktop.write"
