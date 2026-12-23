"""The server builds the app by itself when its code changed (and only then)."""

import os
import time

import pytest

from walaa.web import appbuild


@pytest.fixture
def front(tmp_path, monkeypatch):
    f = tmp_path / "frontend"
    (f / "src").mkdir(parents=True)
    (f / "src" / "main.tsx").write_text("x", encoding="utf-8")
    (f / "package.json").write_text("{}", encoding="utf-8")
    (f / "package-lock.json").write_text("{}", encoding="utf-8")
    monkeypatch.setattr(appbuild, "FRONT", f)
    monkeypatch.setattr(appbuild, "DIST", f / "dist")
    monkeypatch.delenv("WALAA_AUTOBUILD", raising=False)
    ran = []

    def run(cmd, say):
        ran.append([os.path.basename(str(c)) for c in cmd[1:]])
        if "ci" in cmd:
            (f / "node_modules").mkdir(exist_ok=True)
            (f / "node_modules" / ".package-lock.json").write_text("{}", encoding="utf-8")
        else:
            (f / "dist").mkdir(exist_ok=True)
            (f / "dist" / "index.html").write_text("<html>", encoding="utf-8")
        return True

    monkeypatch.setattr(appbuild, "_run", run)
    monkeypatch.setattr(appbuild.shutil, "which", lambda name: f"/usr/bin/{name}")
    return {"dir": f, "ran": ran}


def touch_later(path):
    later = time.time() + 5
    os.utime(path, (later, later))


def test_built_when_missing_then_only_when_the_code_changed(front):
    said = []
    assert appbuild.ensure_built(said.append) == "built"
    assert front["ran"] == [["ci", "--no-audit", "--no-fund"], ["vite.js", "build"]]
    assert appbuild.ensure_built(said.append) == "fresh" and len(front["ran"]) == 2
    touch_later(front["dir"] / "src" / "main.tsx")
    assert appbuild.ensure_built(said.append) == "built"
    assert front["ran"][-1] == ["vite.js", "build"] and len(front["ran"]) == 3  # packages are there already
    touch_later(front["dir"] / "package-lock.json")
    os.utime(front["dir"] / "dist" / "index.html")  # built just now, but the packages changed later
    assert appbuild.ensure_built(said.append) == "built" and front["ran"][-2][0] == "ci"


def test_no_node_off_and_docker(front, monkeypatch):
    said = []
    monkeypatch.setattr(appbuild.shutil, "which", lambda name: None)
    assert appbuild.ensure_built(said.append) == "no-node" and "Node.js" in said[-1] and "missing" in said[-1]
    monkeypatch.setenv("WALAA_AUTOBUILD", "0")
    assert appbuild.ensure_built(said.append) == "off"
    monkeypatch.delenv("WALAA_AUTOBUILD")
    (front["dir"] / "src" / "main.tsx").unlink()
    (front["dir"] / "src").rmdir()
    assert appbuild.ensure_built(said.append) == "docker" and front["ran"] == []


def test_a_build_that_fails_keeps_the_last_one(front, monkeypatch):
    (front["dir"] / "dist").mkdir()
    (front["dir"] / "dist" / "index.html").write_text("old", encoding="utf-8")
    touch_later(front["dir"] / "src" / "main.tsx")
    (front["dir"] / "node_modules").mkdir()
    (front["dir"] / "node_modules" / ".package-lock.json").write_text("{}", encoding="utf-8")
    touch_later(front["dir"] / "node_modules" / ".package-lock.json")
    monkeypatch.setattr(appbuild, "_run", lambda cmd, say: False)
    said = []
    assert appbuild.ensure_built(said.append) == "failed" and said[-1].endswith("the last build is used.")
    assert (front["dir"] / "dist" / "index.html").read_text(encoding="utf-8") == "old"


def test_the_app_opens_once_the_server_answers(monkeypatch):
    import threading
    import urllib.request
    import webbrowser

    from walaa.web import server

    tries, opened, done = [], [], threading.Event()

    class Answer:
        def close(self):
            pass

    def urlopen(url, timeout=0):
        tries.append(url)
        if len(tries) < 3:
            raise OSError("not yet")
        return Answer()

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(webbrowser, "open", lambda url: (opened.append(url), done.set()))
    monkeypatch.setattr(time, "sleep", lambda s: None)
    server.open_when_ready(4317, wait_s=5)
    assert done.wait(5)
    assert tries[-1] == "http://127.0.0.1:4317/health" and opened == ["http://localhost:4317/app/"]
