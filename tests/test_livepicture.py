"""Find by picture, live: describe (never people), candidates, a card at a time, then finish."""

import base64

import pytest
from fastapi.testclient import TestClient

from tests.test_bypicture import (
    BLUE,
    PINK,
    RED,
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
