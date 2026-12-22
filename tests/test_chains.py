"""Whole chains, as the editor's examples write them: each step passes its result on to the next.

Real tools (files, docs, images, gmail) with only Google and the network faked: find a picture
in a folder, search the web by it, you pick, download what you kept; and write a report, you
check it, it becomes a Word document that goes by Gmail with your yes."""

import re
from pathlib import Path

import httpx
import pytest

from tests.test_images import ANSWER
from walaa.blocs import lang as bloc
from walaa.core import settings, vault
from walaa.find import websearch
from walaa.tools import files, gsheets, images, openwith

EXAMPLES = Path(__file__).parent.parent / "frontend" / "src" / "editor" / "examples.ts"


def example(label: str) -> str:
    block = EXAMPLES.read_text(encoding="utf-8")
    raw = dict(re.findall(r'\[\s*"([^"]+)",\s*"[^"]*",\s*`(.*?)`,?\s*\]', block, re.S))[label]
    return re.sub(r"\\(.)", lambda m: {"n": "\n"}.get(m.group(1), m.group(1)), raw)


class You(bloc.Tools):
    """You, at the dashboard: say yes to every question, keep the first rows of every review."""

    def __init__(self, keep=2):
        self.keep, self.told, self.asked, self.reviewed = keep, [], [], []

    def tell(self, text):
        self.told.append(text)

    def ask_me(self, question, owner_only=False):
        self.asked.append(question)
        return "approve"

    def review(self, title, value):
        self.reviewed.append((title, value))
        return "approve", value[: self.keep] if isinstance(value, list) else value

    def ask_ai(self, prompt):
        return "# Sales\n\n- PS5: 3 sold\n- Xbox: 1 sold"


def run(text, you, inputs=None):
    r = bloc.Run(text, "test", inputs, tools=you)
    you.run = r
    return r.start(), r


@pytest.fixture
def folders(tmp_path):
    for name in ("Pictures", "Docs"):
        (tmp_path / name).mkdir()
    (tmp_path / "Pictures" / "my cat.png").write_bytes(b"PNG")
    files.add_folder("pictures", str(tmp_path / "Pictures"))
    files.add_folder("docs", str(tmp_path / "Docs"))
    return tmp_path


class Stream:
    def __init__(self, body):
        self.status_code, self.headers, self.body, self.is_redirect = 200, {"content-type": "image/png"}, body, False

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def iter_bytes(self):
        yield self.body


def test_picture_search_from_folder_to_kept_pictures(folders, monkeypatch):
    monkeypatch.setattr(websearch, "public_url", lambda u: u)
    monkeypatch.setattr(httpx, "post", lambda url, **kw: type("R", (), {"status_code": 200, "json": lambda s: ANSWER})())
    monkeypatch.setattr(httpx, "stream", lambda method, url, **kw: Stream(url.encode()))
    vault.put(images.KEY, "AIza-test-key-123456")
    you = You(keep=2)
    (status, _), r = run(example("Picture search"), you)
    assert status == "done", r.lines
    assert you.reviewed[0][0] == "Pick the pictures to keep" and len(you.reviewed[0][1]) == 4
    kept = sorted(p.name for p in (folders / "Pictures" / "found").iterdir())
    assert kept == ["cat-crop.png", "cat.png"]  # the two rows you kept: the same picture and its crop
    assert you.told == ["Kept 2 pictures in pictures/found"]
    asked = " ".join(you.asked)
    assert "Send the picture pictures/my cat.png to Google" in asked and asked.count("Download") == 2
    assert "  ✓ len(found) > 0" in r.lines


def test_report_from_ai_to_word_to_gmail(folders, monkeypatch):
    sent = []

    def post(url, data=None, json=None, **kw):
        if "gmail" in url:
            sent.append(json)
            return type("R", (), {"status_code": 200, "json": lambda s: {"id": "m1"}})()
        return type("R", (), {"status_code": 200, "json": lambda s: {"access_token": "at", "expires_in": 3600}})()

    monkeypatch.setattr(httpx, "post", post)
    opened = []
    monkeypatch.setattr(openwith, "open_with", lambda path, app=None: opened.append(path.name) or "default")
    vault.put(gsheets.CLIENT_ID, "1-a.apps.googleusercontent.com")
    vault.put(gsheets.CLIENT_SECRET, "GOCSPX-secret")
    vault.put(gsheets.REFRESH, "rt-1234567890")
    settings.update("google", scopes=list(gsheets.SCOPES))
    gsheets._token.update(value="", until=0.0)
    you = You()
    (status, _), r = run(example("Word, check, email"), you, {"to": "sara@example.com"})
    assert status == "done", r.lines
    doc = folders / "Docs" / "reports" / "This week's sales.docx"
    assert doc.exists() and len(sent) == 1 and opened == [doc.name]
    assert any("To: sara@example.com" in q and "reports/This week's sales.docx" in q for q in you.asked)
    assert you.told == ["Done: This week's sales.docx sent to sara@example.com"]
    you = You()
    you.review = lambda title, value: ("approve", "")  # you emptied it: it stops before writing anything
    with pytest.raises(bloc.BlocError, match="You skipped it"):
        run(example("Word, check, email"), you)
    assert len(sent) == 1  # nothing more went out
