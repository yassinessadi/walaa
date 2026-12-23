"""Find by picture, live: describe (never people), candidates, a card at a time, then finish."""

import base64
import io

import pytest
from fastapi.testclient import TestClient

from tests.test_bypicture import (
    BLUE,
    PINK,
    RED,
    Image,
    here,  # noqa: F401 (fixture)
    png,
)
from walaa.find import bypicture, livepicture
from walaa.find import websearch as ws
from walaa.tools import pictures
from walaa.tools.registry import ToolError


@pytest.fixture
def live(here, monkeypatch):  # noqa: F811
    livepicture.SESSIONS.clear()
    monkeypatch.setattr(pictures, "lookers", lambda: ["local", "claude"])
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    thumbs = {f"https://img.test/{n}.png": png(c) for n, c in (("red", RED), ("pink", PINK), ("blue", BLUE))}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    return bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]


def test_describe_writes_searches_and_never_searches_for_people(live, monkeypatch):
    asked = []

    def look(model, p, task, schema, max_tokens=900, client=None):
        asked.append((model, task))
        return {
            "kind": "product",
            "summary": "A red leather bag.",
            "searches": ["red leather bag", "red leather bag", "sac rouge"],
        }

    monkeypatch.setattr(pictures, "look_with", look)
    got = livepicture.describe(live, "local", "auto", "zorro")
    assert got == {"kind": "product", "summary": "A red leather bag.", "searches": ["zorro", "red leather bag", "sac rouge"]}
    livepicture.describe(live, "local", "place")
    assert "It is a place." in asked[-1][1]
    monkeypatch.setattr(pictures, "look_with", lambda *a, **k: {"kind": "person", "summary": "", "searches": ["x"]})
    with pytest.raises(ToolError, match="doesn't search the web for people"):
        livepicture.describe(live, "local")
    with pytest.raises(ToolError, match="the kind is one of"):
        livepicture.describe(live, "local", "people")
    with pytest.raises(ToolError, match="choose a model that thinks"):
        livepicture.describe(live, "gemini")


def test_cards_are_checked_one_by_one_then_finished_with_a_map(live, monkeypatch):
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [
            {"title": "No picture", "url": "https://n.test/1", "image": ""},
            {"title": "Red bag", "url": "https://a.test/1", "image": "https://img.test/red.png"},
            {"title": "Blue bag", "url": "https://b.test/1", "image": "https://img.test/blue.png"},
        ],
    )
    got = livepicture.candidates(["red bag"], 10)
    assert [r["title"] for r in got] == ["Red bag", "Blue bag", "No picture"]  # with a picture first
    monkeypatch.setattr(bypicture, "_seer", lambda want: ("onnx", lambda data: [{"label": "handbag", "box": [0, 0, 1, 1]}]))
    red = livepicture.check(live, got[0], see="onnx")
    blue = livepicture.check(live, got[1], see="onnx")
    none = livepicture.check(live, got[2], see="onnx")
    assert red["score"] > blue["score"] and red["objects"][0]["label"] == "handbag"
    assert red["image"] == "https://img.test/red.png" and none["score"] is None and none["why"]
    # the page's real photo (read by your Chrome) comes before the search's picture
    page = {
        "photo": "https://img.test/pink.png",
        "price": "1 250,00",
        "currency": "mad",
        "stock": "InStock",
        "landed": got[1]["url"],
    }
    real = livepicture.check(live, {**got[1], "page": page}, see="")
    assert real["image"] == "https://img.test/pink.png" and real["score"] > blue["score"]
    assert real["page"] == {"photo": "https://img.test/pink.png", "price": 1250.0, "currency": "MAD", "stock": "in stock"}
    sneaky = livepicture.check(live, {**got[1], "page": {"photo": "http://192.168.1.1/x.png"}}, see="")
    assert sneaky["image"] == "https://img.test/blue.png"  # not https: the search's picture is used
    items = [{**got[0], **red}, {**got[1], **blue, "price": 99.0, "read": True}]
    found = livepicture.finish(live, {"searches": ["red bag"], "close": 83, "tries": 3}, items)
    assert [r["title"] for r in found["results"]] == ["Red bag", "Blue bag"] and found["live"]
    assert len(found["map"]["nodes"]) == 3 and bypicture.get(live)["request"]["tries"] == 3


def test_routes_ask_before_sending_the_picture(live, monkeypatch):
    from walaa.web import server

    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    monkeypatch.setattr(pictures, "look_with", lambda *a, **k: {"kind": "thing", "summary": "s", "searches": ["a cup"]})
    r = c.post(f"/finds/picture/{live}/describe", json={"think": "claude"})
    assert r.status_code == 400 and "say yes" in r.json()["detail"]
    assert c.post(f"/finds/picture/{live}/describe", json={"think": "claude", "send": True}).json()["searches"] == ["a cup"]
    assert set(c.get("/finds/picture/models").json()) >= {"think", "see", "compare", "kinds"}
    assert c.post(f"/finds/picture/{live}/check", json={"see": "people"}).status_code == 422


def test_the_part_you_picked_is_what_is_described_and_compared(here, monkeypatch):  # noqa: F811
    livepicture.SESSIONS.clear()
    monkeypatch.setattr(pictures, "lookers", lambda: ["local"])
    # your picture: red on the left, blue on the right; you pick the blue half
    im = Image.new("RGB", (40, 20), RED)
    im.paste(BLUE, (20, 0, 40, 20))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    pid = bypicture.take(upload=base64.b64encode(buf.getvalue()).decode())["id"]
    seen = []

    def look(model, p, task, schema, max_tokens=900, client=None):
        with Image.open(p) as got:
            seen.append(got.convert("RGB").getpixel((1, 1)))
        return {"kind": "product", "summary": "A blue bag.", "searches": ["blue bag"]}

    monkeypatch.setattr(pictures, "look_with", look)
    livepicture.describe(pid, "local", box=[0.5, 0, 1, 1])
    livepicture.describe(pid, "local")
    assert seen[0] == BLUE and seen[1] == RED  # the part, then the whole picture
    thumbs = {"https://img.test/red.png": png(RED), "https://img.test/blue.png": png(BLUE)}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    red, blue = (
        {"url": "https://r.test/", "image": "https://img.test/red.png"},
        {"url": "https://b.test/", "image": "https://img.test/blue.png"},
    )
    part = [0.5, 0, 1, 1]
    assert livepicture.check(pid, blue, box=part)["score"] > livepicture.check(pid, red, box=part)["score"]
    livepicture.check(pid, red)  # the whole picture: a session of its own
    assert len(livepicture.SESSIONS) == 2
    with pytest.raises(ToolError, match="too small"):
        livepicture.describe(pid, "local", box=[0.5, 0.5, 0.51, 0.6])


def test_a_portrait_is_refused_but_what_a_person_wears_is_searched(live, monkeypatch):
    asked = []

    def look(model, p, task, schema, max_tokens=900, client=None):
        asked.append(task)
        return {"kind": "person", "summary": "", "searches": ["x"]}

    monkeypatch.setattr(pictures, "look_with", look)
    with pytest.raises(ToolError, match="Draw a box around it"):
        livepicture.describe(live, "local")
    assert "never who they are" in asked[0] and "what they wear or hold" in asked[0]
    assert livepicture.describe(live, "local", "product")["kind"] == "product"  # you said what it is


def test_another_round_learns_from_the_kept_pictures(live, monkeypatch):
    monkeypatch.setattr(
        pictures,
        "look_with",
        lambda *a, **k: {"learned": "These are Kickmaster balls.", "searches": ["red bag", "kickmaster ball 8.5"]},
    )
    got = livepicture.learn(live, "local", ["Kickmaster ball red", "Kickmaster ball"], ["red bag"])
    assert got == {"learned": "These are Kickmaster balls.", "searches": ["kickmaster ball 8.5"]}  # not done before
    # without a model: the words the kept pictures share
    got = livepicture.learn(live, "", ["Kickmaster playground ball", "Kickmaster ball pink"], [])
    assert got["searches"] and "kickmaster" in got["searches"][0]
    assert livepicture.learn(live, "local", [], []) == {"learned": "", "searches": []}
    from walaa.web import server

    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    r = c.post(f"/finds/picture/{live}/learn", json={"think": "claude", "titles": ["a"]})
    assert r.status_code == 400 and "say yes" in r.json()["detail"]
    assert c.post(f"/finds/picture/{live}/describe", json={"box": [0, 0, 1]}).status_code == 422
