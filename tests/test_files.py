"""Files and folders: only inside the folders you allowed, nothing deleted, risky moves ask."""

import httpx
import pytest

from tests.test_remote import bot, env  # noqa: F401 (fixtures)
from walaa.tools import files
from walaa.tools import registry as toolkit


def yes(question, owner_only=False):
    return True


@pytest.fixture
def pics(tmp_path):
    root = tmp_path / "Pictures"
    (root / "2026").mkdir(parents=True)
    (root / "2026" / "cat.png").write_bytes(b"\x89PNG cat")
    (root / "2026" / "dog.jpg").write_bytes(b"jpg dog")
    (root / "notes.txt").write_text("مرحبا، the PS5 list", encoding="utf-8")
    (root / ".hidden").write_text("x")
    (tmp_path / "secret.txt").write_text("outside")
    files.add_folder("pictures", str(root))
    return root


def test_nothing_until_you_allow_a_folder(tmp_path):
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("files", "list", {"folder": "pictures"})
    for path, why in [("relative/path", "full path"), (str(tmp_path / "nope"), "no folder"), (tmp_path.anchor, "whole drive")]:
        with pytest.raises(toolkit.ToolError, match=why):
            files.add_folder("x", path)
    with pytest.raises(toolkit.ToolError, match="short word"):
        files.add_folder("Bad Name", str(tmp_path))


def test_list_find_and_read_stay_inside(pics, tmp_path):
    listed = toolkit.call("files", "list", {"folder": "pictures"})
    assert [f["name"] for f in listed] == ["2026", "notes.txt"]  # folders first, no hidden files
    found = toolkit.call("files", "find", {"folder": "pictures", "kind": "image"})
    assert [f["path"] for f in found] == ["pictures/2026/cat.png", "pictures/2026/dog.jpg"]
    assert toolkit.call("files", "find", {"folder": "pictures", "name": "cat*"})[0]["kind"] == "image"
    assert [f["name"] for f in toolkit.call("files", "find", {"folder": "pictures", "text": "ps5"})] == ["notes.txt"]
    assert toolkit.call("files", "read", {"path": "pictures/notes.txt"})["text"].startswith("مرحبا")
    full = str(pics / "notes.txt")
    assert toolkit.call("files", "read", {"path": full})["path"] == "pictures/notes.txt"  # a full path inside is fine
    for path, why in [
        ("pictures/../secret.txt", "outside"),
        (str(tmp_path / "secret.txt"), "isn't one of your folders"),
        ("documents/x.txt", "isn't one of your folders"),
        ("pictures/2026/cat.png", "text files"),
    ]:
        with pytest.raises(toolkit.ToolError, match=why):
            toolkit.call("files", "read", {"path": path})


def test_write_copy_and_move(pics):
    w = toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "# one"})
    again = toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "# two"})
    assert w["path"] == "pictures/out/list.md" and again["path"] == "pictures/out/list (2).md"  # never replaces
    toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "more", "mode": "add"})
    assert (pics / "out" / "list.md").read_text(encoding="utf-8") == "# one\nmore"
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "x", "mode": "replace"})
    toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "new", "mode": "replace"}, yes)
    assert (pics / "out" / "list.md").read_text(encoding="utf-8") == "new"
    # any other mode wrote over the file without asking: now it asks, and is refused
    for mode in ("overwrite", " replace", "REPLACE ", "x"):
        with pytest.raises(toolkit.ToolError, match="needs your OK"):
            toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "gone", "mode": mode})
    with pytest.raises(toolkit.ToolError, match="mode is new, add or replace"):
        toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "gone", "mode": "overwrite"}, yes)
    assert (pics / "out" / "list.md").read_text(encoding="utf-8") == "new"
    toolkit.call("files", "write", {"path": "pictures/out/list.md", "text": "+", "mode": " Add "})
    assert (pics / "out" / "list.md").read_text(encoding="utf-8") == "new\n+"
    c1 = toolkit.call("files", "copy", {"path": "pictures/2026/cat.png", "to": "pictures/kept"})
    c2 = toolkit.call("files", "copy", {"path": "pictures/2026/cat.png", "to": "pictures/kept"})
    assert (c1["path"], c2["path"]) == ("pictures/kept/cat.png", "pictures/kept/cat (2).png")
    with pytest.raises(toolkit.ToolError, match="can't have"):
        toolkit.call("files", "copy", {"path": "pictures/2026/cat.png", "to": "pictures/kept", "name": "../../x.png"})
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("files", "move", {"path": "pictures/2026/dog.jpg", "to": "pictures/kept"})
    moved = toolkit.call("files", "move", {"path": "pictures/2026/dog.jpg", "to": "pictures/kept"}, yes)
    assert moved["path"] == "pictures/kept/dog.jpg" and not (pics / "2026" / "dog.jpg").exists()
    with pytest.raises(toolkit.ToolError, match="programs"):
        (pics / "run.bat").write_text("echo")
        toolkit.call("files", "open", {"path": "pictures/run.bat"})


class Stream:
    def __init__(self, code, headers, body=b"", url="https://img.example.com/a"):
        self.status_code, self.headers, self.body = code, headers, body
        self.url = httpx.URL(url)
        self.is_redirect = code in (301, 302, 303, 307, 308)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def iter_bytes(self):
        yield self.body


def test_download_asks_and_stays_public(pics, monkeypatch):
    from walaa.find import websearch

    monkeypatch.setattr(websearch, "public_url", lambda u: None if "192.168" in u else u)
    replies = [Stream(302, {"location": "https://cdn.example.com/cat"}), Stream(200, {"content-type": "image/png"}, b"PNG")]
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: replies.pop(0))
    values = {"url": "https://img.example.com/a", "to": "pictures/kept"}
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("files", "download", values)
    got = toolkit.call("files", "download", {**values, "name": "cat"}, yes)
    assert got["path"] == "pictures/kept/cat.png" and (pics / "kept" / "cat.png").read_bytes() == b"PNG"
    monkeypatch.setattr(httpx, "stream", lambda *a, **kw: Stream(302, {"location": "https://192.168.1.1/x"}))
    with pytest.raises(toolkit.ToolError, match="isn't a public"):
        toolkit.call("files", "download", values, yes)
    for url, why in [("http://img.example.com/a", "https"), ("https://img.example.com/setup.exe", "programs")]:
        with pytest.raises(toolkit.ToolError, match=why):
            toolkit.call("files", "download", {**values, "url": url}, yes)


def test_folders_from_the_app(env, tmp_path):
    c = env["client"]
    (tmp_path / "Docs").mkdir()
    assert c.put("/files/folders/docs", json={"path": str(tmp_path / "nope")}).status_code == 400
    got = c.put("/files/folders/docs", json={"path": str(tmp_path / "Docs")}).json()["folders"]
    assert got == [{"name": "docs", "path": str((tmp_path / "Docs").resolve()), "exists": True, "fromEnv": False}]
    assert c.delete("/files/folders/docs").json() == {"folders": []}


# ------------------------------------------------------------------ which app opens a file


@pytest.fixture
def started(monkeypatch):
    import os
    import subprocess
    import sys

    from walaa.tools import openwith

    got = []
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(subprocess, "Popen", lambda args, **kw: got.append(("app", args)))
    monkeypatch.setattr(os, "startfile", lambda p, *a, **kw: got.append(("default", p)), raising=False)
    monkeypatch.setattr(openwith, "program", lambda app: None if app == "word" else f"C:/Apps/{app}.exe")
    return got


def test_open_with_your_choice_per_kind_of_file(pics, started):
    from walaa.tools import openwith

    assert toolkit.call("files", "open", {"path": "pictures/notes.txt"})["app"] == "default"
    assert started[-1] == ("default", str(pics / "notes.txt"))
    assert openwith.set_choice("txt", "VS Code") == {".txt": "vscode"}
    assert toolkit.call("files", "open", {"path": "pictures/notes.txt"})["app"] == "vscode"
    assert started[-1] == ("app", ["C:/Apps/vscode.exe", str(pics / "notes.txt")])
    toolkit.call("files", "open", {"path": "pictures/notes.txt", "app": "notepad"})  # one step's own choice
    assert started[-1][1][0] == "C:/Apps/notepad.exe"
    with pytest.raises(toolkit.ToolError, match="Word isn't installed"):
        toolkit.call("files", "open", {"path": "pictures/notes.txt", "app": "word"})
    with pytest.raises(toolkit.ToolError, match="I can open files with"):
        toolkit.call("files", "open", {"path": "pictures/notes.txt", "app": "cmd"})
    assert openwith.set_choice(".txt", "default") == {}
    with pytest.raises(toolkit.ToolError, match="ending"):
        openwith.set_choice("not a kind!", "word")


def test_open_with_from_the_app_and_telegram(env, bot, started):
    from tests.test_remote import msg, pair

    c = env["client"]
    assert c.put("/files/open-with/docx", json={"app": "cmd"}).status_code == 400
    got = c.put("/files/open-with/docx", json={"app": "word"}).json()
    assert got["choices"] == {".docx": "word"} and {"name": "vscode", "label": "VS Code", "found": True} in got["apps"]
    pair(bot)
    bot.handle(msg("/openwith", mid=2))
    assert ".docx → Word" in bot.api.last() and "vscode" in bot.api.last()
    bot.handle(msg("/openwith txt vs code", mid=3))
    assert ".txt → VS Code" in bot.api.last()
    bot.handle(msg("/openwith txt photoshop", mid=4))
    assert "I can't" in bot.api.last()
