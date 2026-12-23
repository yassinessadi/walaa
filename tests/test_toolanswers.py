"""Answers from your tools on the Search page ("weather Rabat"), and search in blocs (web.search, web.answer)."""

import json

import pytest
from fastapi.testclient import TestClient

from walaa.find import searchengine, toolanswers
from walaa.tools import connectors, registry
from walaa.tools.registry import ToolError
from walaa.web import server

PLACES = {
    "version": 2,
    "name": "places",
    "title": "Places",
    "base": "https://geo.example.com/v1",
    "actions": [{"name": "find", "method": "GET", "path": "/search", "params": {"name": "", "count": ""}, "required": ["name"]}],
}
WEATHER = {
    "version": 2,
    "name": "weather",
    "title": "Weather",
    "base": "https://wx.example.com/v1",
    "actions": [
        {
            "name": "now",
            "method": "GET",
            "path": "/forecast",
            "params": {"latitude": "", "longitude": ""},
            "required": ["latitude", "longitude"],
            "search": {
                "words": ["weather", "طقس"],
                "first": {
                    "use": "places.find",
                    "with": {"name": "{q}", "count": "1"},
                    "take": {"latitude": "results.0.latitude", "longitude": "results.0.longitude", "place": "results.0.name"},
                },
                "show": {"title": "Weather in {place}", "facts": {"Now": "{current.t} °C", "Rain": "{current.rain} mm"}},
            },
        }
    ],
}
WIKI = {
    "version": 2,
    "name": "wiki",
    "title": "Wiki",
    "base": "https://wiki.example.com",
    "actions": [
        {
            "name": "summary",
            "method": "GET",
            "path": "/page/{title}",
            "params": {"title": ""},
            "search": {
                "words": ["wiki"],
                "value": "title",
                "titlecase": True,
                "show": {"title": "{title}", "text": "{extract}", "image": "{img}", "url": "{page}"},
            },
        }
    ],
}


def client():
    return TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))


@pytest.fixture
def installed():
    for spec in (PLACES, WEATHER, WIKI):
        connectors.save(spec)
    yield
    for name in ("places", "weather", "wiki"):
        connectors.delete(name)


def fake_call(answers: dict, asked: list):
    def call(tool, action, values, approve=None):
        asked.append((f"{tool}.{action}", dict(values)))
        got = answers.get(f"{tool}.{action}")
        got = got(values) if callable(got) else got
        if got is None:
            raise ToolError("not found")
        return got

    return call


def test_a_connector_keeps_its_search_and_only_a_read_may_have_one():
    clean = connectors.check(WEATHER)
    assert clean["actions"][0]["search"]["words"] == ["weather", "طقس"]
    assert clean["actions"][0]["search"]["first"]["use"] == "places.find"
    post = {**WIKI, "actions": [{**WIKI["actions"][0], "method": "POST"}]}
    with pytest.raises(connectors.ConnectorError, match="only an action that reads"):
        connectors.check(post)
    wrong_value = {**WIKI, "actions": [{**WIKI["actions"][0], "search": {**WIKI["actions"][0]["search"], "value": "nope"}}]}
    with pytest.raises(connectors.ConnectorError, match="value is one of its values"):
        connectors.check(wrong_value)
    nothing_shown = {**WIKI, "actions": [{**WIKI["actions"][0], "search": {"words": ["wiki"], "show": {}}}]}
    with pytest.raises(connectors.ConnectorError, match="at least a title"):
        connectors.check(nothing_shown)


def test_the_rest_of_the_search_is_the_value():
    assert toolanswers.match("weather in Rabat", ["weather"]) == "Rabat"
    assert toolanswers.match("Rabat weather?", ["weather"]) == "Rabat"
    assert toolanswers.match("طقس الرباط", ["طقس"]) == "الرباط"
    assert toolanswers.match("public holidays MA", ["holidays", "public holidays"]) == "MA"
    assert toolanswers.match("weatherproof jacket", ["weather"]) is None  # a whole word only
    assert toolanswers.match("eiffel tower", ["wiki"]) is None


def test_lines_with_a_missing_part_are_left_out():
    data = {"results": [{"name": "Rabat", "lat": 34.0209}], "t": 13.50}
    assert toolanswers.pick(data, "results.0.name") == "Rabat"
    assert toolanswers.pick(data, "results.3.name") is None
    assert toolanswers.fill("{results.0.name}: {t} °C", {}, data) == "Rabat: 13.5 °C"
    assert toolanswers.fill("{nope}", {}, data) is None
    assert toolanswers.fill("{q}", {"q": "x"}, data) == "x"


def test_weather_asks_places_first_then_shows_a_card(installed):
    asked = []
    call = fake_call(
        {
            "places.find": {"results": [{"name": "Rabat", "latitude": 34.02, "longitude": -6.83}]},
            "weather.now": {"current": {"t": 13.5}},
        },
        asked,
    )
    got = toolanswers.answers("weather in Rabat", call=call)
    assert asked[0] == ("places.find", {"name": "Rabat", "count": "1"})
    assert asked[1] == ("weather.now", {"latitude": 34.02, "longitude": -6.83})
    [card] = got["answers"]
    assert card["title"] == "Weather in Rabat"
    assert card["facts"] == [{"label": "Now", "value": "13.5 °C"}]  # no rain in the answer: that line isn't shown
    assert card["from"] == "Weather"
    assert {t["tool"] for t in got["tools"]} == {"weather", "wiki"}


def test_no_place_no_card_and_a_lone_word_asks_nothing(installed):
    asked = []
    call = fake_call({"places.find": {"results": []}}, asked)
    assert toolanswers.answers("weather Nowhere", call=call)["answers"] == []
    asked.clear()
    assert toolanswers.answers("weather", call=call)["answers"] == []
    assert toolanswers.answers("cheap flights", call=call)["answers"] == []
    assert asked == []  # no tool was asked for a search without its words


def test_wiki_tries_capital_letters_and_keeps_links_safe(installed):
    asked = []

    def summary(values):
        if values["title"] != "Eiffel Tower":
            return None
        return {"title": "Eiffel Tower", "extract": "A tower.", "img": "http://insecure/p.png", "page": "https://wiki/e"}

    got = toolanswers.answers("wiki eiffel tower", call=fake_call({"wiki.summary": summary}, asked))
    assert [v["title"] for _, v in asked] == ["eiffel tower", "Eiffel Tower"]
    [card] = got["answers"]
    assert card["title"] == "Eiffel Tower" and card["url"] == "https://wiki/e"
    assert "image" not in card  # pictures only over https


def test_a_switched_off_action_or_a_risky_first_never_answers(installed, monkeypatch):
    monkeypatch.setattr(registry, "off", lambda: {"wiki.summary"})
    assert "wiki" not in {t["tool"] for t in toolanswers.hints()}
    monkeypatch.setattr(registry, "off", lambda: set())
    registry.TOOLS["places"].actions["find"].risky = True
    try:
        asked = []
        call = fake_call({"places.find": {"results": [{"name": "R", "latitude": 1, "longitude": 2}]}}, asked)
        assert toolanswers.answers("weather Rabat", call=call)["answers"] == []
        assert asked == []
    finally:
        connectors.reload()


def test_a_connector_from_the_store_gets_the_store_search(monkeypatch, tmp_path):
    gallery = tmp_path / "gallery"
    gallery.mkdir()
    (gallery / "wiki.json").write_text(json.dumps(WIKI), encoding="utf-8")
    monkeypatch.setattr(connectors, "GALLERY", gallery)
    old = {**WIKI, "from": "gallery", "actions": [{k: v for k, v in WIKI["actions"][0].items() if k != "search"}]}
    connectors.save(old)
    try:
        assert registry.TOOLS["wiki"].actions["summary"].search["words"] == ["wiki"]
        saved = json.loads(connectors.path_of("wiki").read_text(encoding="utf-8"))
        assert "search" not in saved["actions"][0]  # your file stays as it was
    finally:
        connectors.delete("wiki")


def test_the_store_files_still_load():
    names = {c["name"]: c for c in connectors.gallery()}
    assert names["weather"]["actions"][0]["search"]["first"]["use"] == "places.find"
    assert names["wikipedia"]["actions"][0]["search"]["value"] == "title"
    assert any(a.get("search") for a in names["holidays"]["actions"])


def test_the_search_page_asks_for_cards(installed, monkeypatch):
    monkeypatch.setattr(toolanswers, "answers", lambda q: {"answers": [{"tool": "wiki", "title": q}], "tools": []})
    got = client().get("/search/tools", params={"q": "wiki x"}).json()
    assert got["answers"][0]["title"] == "wiki x"


def test_blocs_search_with_tabs_and_pages_and_get_an_answer(monkeypatch):
    import walaa.tools  # noqa: F401 - the built-in tools

    seen = {}

    def search(q, tab="all", page=1, time="", lang="", http=None):
        seen.update(q=q, tab=tab, page=page, time=time, lang=lang)
        return {
            "page": page,
            "results": [{"title": "A", "url": "https://a", "snippet": "s", "image": "https://a/p.png", "host": "a"}],
        }

    monkeypatch.setattr(searchengine, "search", search)
    monkeypatch.setattr(registry.TOOLS["web"], "status", lambda: (True, ""))
    rows = registry.call("web", "search", {"query": "cats", "tab": "images", "page": "2", "time": "week"})
    assert seen == {"q": "cats", "tab": "images", "page": 2, "time": "week", "lang": ""}
    assert rows == [{"rank": 21, "title": "A", "url": "https://a", "snippet": "s", "image": "https://a/p.png"}]
    with pytest.raises(ToolError, match="page is a number"):
        registry.call("web", "search", {"query": "cats", "page": "two"})

    monkeypatch.setattr(
        searchengine, "answer", lambda q, results, read=True: {"answer": f"{q} {len(results)} {read}", "sources": []}
    )
    assert registry.call("web", "answer", {"query": "why", "read": "no"})["answer"] == "why 1 False"
    assert registry.kind_of(registry.TOOLS["web"].actions["answer"]) == "read"
