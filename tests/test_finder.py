from types import SimpleNamespace

import anthropic
import httpx
import pytest

from walaa.ai.core import AIUnavailable
from walaa.find import finder

REQ = {
    "query": "used iPhone 13",
    "budget": "under 4000 MAD",
    "location": "Casablanca",
    "needs": "good battery",
    "sort": "lowest price",
}


def result(url, title="iPhone 13", price=3500, **over):
    r = {
        "title": title,
        "price": price,
        "currency": "MAD",
        "price_text": f"{price} DH",
        "seller": "Ali",
        "location": "Casablanca",
        "rating": 4.5,
        "reviews": 12,
        "condition": "used",
        "url": url,
        "fits": "In budget",
        "notes": None,
    }
    r.update(over)
    return r


def answer(results, best=0):
    return {
        "summary": "Found some.",
        "best_pick": best,
        "best_pick_why": "Cheapest with a good battery.",
        "results": results,
        "tips": ["Check the IMEI."],
    }


def block(type_, **kw):
    return SimpleNamespace(type=type_, **kw)


class FakeClient:
    """Plays back a list of responses and records what was sent."""

    def __init__(self, *responses):
        self.responses = list(responses)
        self.sent = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))

    def create(self, **kwargs):
        self.sent.append({**kwargs, "messages": list(kwargs["messages"])})
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def response(stop_reason, *content, container=None):
    return SimpleNamespace(
        stop_reason=stop_reason, content=list(content), container=SimpleNamespace(id=container) if container else None
    )


def shown(data):
    return block("tool_use", name="show_results", input=data, id="t1")


# ------------------------------------------------------------------ clean


def test_clean_keeps_only_web_links_and_maps_best_pick():
    data = answer(
        [
            result("javascript:alert(1)"),
            result("file:///c:/x"),
            result("https://www.avito.ma/a", price=3200),
            result("http://shop.ma/b"),
        ],
        best=2,
    )
    out = finder.clean(data)
    assert [r["url"] for r in out["results"]] == ["https://www.avito.ma/a", "http://shop.ma/b"]
    assert out["bestPick"] == "https://www.avito.ma/a"  # index 2 in Claude's list
    assert out["results"][0]["site"] == "avito.ma"


def test_clean_drops_best_pick_that_was_removed():
    out = finder.clean(answer([result("javascript:x"), result("https://a.ma/1")], best=0))
    assert out["bestPick"] is None and out["bestPickWhy"] is None


def test_clean_fixes_bad_types():
    out = finder.clean(answer([result("https://a.ma/1", price="cheap", rating=True, reviews="many"), "junk"], best=None))
    r = out["results"][0]
    assert r["price"] is None and r["rating"] is None and r["reviews"] is None
    assert len(out["results"]) == 1


def test_request_text_has_only_what_was_typed():
    text = finder.request_text(REQ)
    for v in REQ.values():
        assert v in text
    assert finder.request_text({"query": "a tent"}).count("\n") == 1  # query + sort only


# ------------------------------------------------------------------ search


def test_search_returns_tool_results():
    client = FakeClient(response("tool_use", block("text", text="Here you go"), shown(answer([result("https://a.ma/1")]))))
    out = finder.search(REQ, client=client)
    assert out["results"][0]["url"] == "https://a.ma/1"
    sent = client.sent[0]
    assert sent["model"] == "claude-opus-5-5" and sent["fallbacks"] == "default"
    assert sent["tools"][0]["type"] == "web_search_20260318"
    assert sent["tools"][1]["name"] == "show_results" and sent["tools"][1]["strict"] is True
    assert "tool_choice" not in sent
    assert sent["messages"][0]["content"] == finder.request_text(REQ)  # nothing else of the person's


def test_search_resumes_pause_turn_in_the_same_container():
    paused = response("pause_turn", block("server_tool_use", name="web_search"), container="c1")
    client = FakeClient(paused, response("tool_use", shown(answer([result("https://a.ma/1")]))))
    finder.search(REQ, client=client)
    second = client.sent[1]
    assert second["container"] == "c1"
    assert second["messages"][-1] == {"role": "assistant", "content": paused.content}  # sent back unchanged


def test_search_nudges_once_then_gives_up():
    client = FakeClient(
        response("end_turn", block("text", text="I found things")),
        response("tool_use", shown(answer([result("https://a.ma/1")]))),
    )
    assert finder.search(REQ, client=client)["results"]
    assert client.sent[1]["messages"][-1]["content"].startswith("Please call show_results")

    client = FakeClient(response("end_turn", block("text", text="a")), response("end_turn", block("text", text="b")))
    with pytest.raises(AIUnavailable, match="didn't finish"):
        finder.search(REQ, client=client)


def test_search_refusal_and_errors():
    with pytest.raises(AIUnavailable, match="declined"):
        finder.search(REQ, client=FakeClient(response("refusal")))
    req = httpx.Request("POST", "https://api.anthropic.com")
    err = anthropic.AuthenticationError("bad key", response=httpx.Response(401, request=req), body=None)
    with pytest.raises(AIUnavailable, match="refused"):
        finder.search(REQ, client=FakeClient(err))


def test_search_without_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr(finder, "load_env", lambda: None)
    with pytest.raises(AIUnavailable, match="ANTHROPIC_API_KEY"):
        finder.search(REQ)


# ------------------------------------------------------------------ saving


def test_save_list_get_delete(tmp_path, monkeypatch):
    monkeypatch.setattr(finder, "FINDS", tmp_path)
    entry = finder.save(REQ, finder.clean(answer([result("https://a.ma/1")])))
    assert finder.list_finds() == [{"id": entry["id"], "at": entry["at"], "query": "used iPhone 13", "count": 1}]
    assert finder.get_find(entry["id"])["results"][0]["title"] == "iPhone 13"
    assert finder.get_find("../../etc") is None
    assert not finder.delete_find("..\\x")
    assert finder.delete_find(entry["id"]) and finder.list_finds() == []


def test_results_keep_their_kind_description_and_safe_picture():
    out = finder.clean(
        {
            "summary": "s",
            "best_pick": 0,
            "results": [
                {
                    "title": "Café X",
                    "kind": "Place",
                    "description": "wifi",
                    "url": "https://maps.example/x",
                    "image": "https://img.example/x.jpg",
                },
                {
                    "title": "Video",
                    "kind": "video",
                    "description": None,
                    "url": "https://youtube.com/watch?v=1",
                    "image": "http://insecure.example/x.jpg",
                },
            ],
        }
    )
    a, b = out["results"]
    assert (a["kind"], a["description"], a["image"]) == ("place", "wifi", "https://img.example/x.jpg")
    assert b["kind"] == "video" and "image" not in b  # only https pictures


@pytest.mark.parametrize(
    "query, kind",
    [
        ("best coffee in Casablanca", "place"),
        ("مقهى قريب", "place"),
        ("naruto episode 1 video", "video"),
        ("who is Hakim Ziyech", "person"),
        ("used iPhone 13 under 4000 MAD", "product"),
        ("how tides work", "other"),
    ],
)
def test_what_a_search_is_about(query, kind):
    assert finder.find_kind(query, []) == kind


def test_the_kind_also_comes_from_the_results():
    assert finder.find_kind("le bloom", [{"kind": "place"}, {"kind": "place"}, {"kind": "article"}]) == "place"
    assert finder.find_kind("thing", [{"kind": "other", "price": 30}]) == "product"


def test_people_searches_never_list_social_media_accounts():
    data = {
        "bestPick": "https://www.instagram.com/someone",
        "bestPickWhy": "x",
        "results": [
            {"title": "Someone", "kind": "person", "url": "https://www.instagram.com/someone", "site": "instagram.com"},
            {
                "title": "Someone - Wikipedia",
                "kind": "article",
                "url": "https://en.wikipedia.org/wiki/Someone",
                "site": "en.wikipedia.org",
            },
            {"title": "fb", "kind": "other", "url": "https://facebook.com/x", "site": "facebook.com"},
        ],
    }
    out = finder.guard_people(data, "person")
    assert [r["site"] for r in out["results"]] == ["en.wikipedia.org"]
    assert out["bestPick"] is None and "social media" in out["notice"]
    shop = {"results": [{"title": "Shop", "kind": "place", "url": "https://instagram.com/cafe", "site": "instagram.com"}]}
    assert finder.guard_people(shop, "place")["results"]  # a café's page is fine


def test_place_and_video_details_and_reviews_are_kept_clean():
    r = {
        "title": "Le Bloom",
        "kind": "place",
        "url": "https://lebloom.ma",
        "address": "12 Bd Anfa",
        "hours": "8:00–23:00",
        "phone": "+212 5 22 00 00 00",
        "review": "Good coffee, busy at weekends.",
        "pros": ["coffee", "brunch", "wifi", "x"],
        "cons": "not a list",
        "channel": None,
    }
    out = finder.clean({"results": [r]})["results"][0]
    assert (
        out["address"] == "12 Bd Anfa"
        and out["pros"] == ["coffee", "brunch", "wifi"]
        and out["cons"] == []
        and out["channel"] is None
    )


def test_ai_review_uses_only_the_results(tmp_path, monkeypatch):
    monkeypatch.setattr(finder, "FINDS", tmp_path)
    entry = finder.save(
        {"query": "ps5"},
        {
            "summary": "",
            "results": [
                {"title": "PS5 slim", "price": 4200, "currency": "MAD", "url": "https://a.ma"},
                {"title": "PS5 used", "price": 3500, "url": "https://b.ma", "notes": "no box"},
            ],
        },
    )
    seen = []

    def ask(system, schema, content, max_tokens=None):
        seen.append(content)
        return {
            "verdict": "Take the used one.",
            "items": [
                {"n": 2, "review": "Cheaper, no box.", "pros": ["price"], "cons": ["no box"]},
                {"n": 9, "review": "made up", "pros": [], "cons": []},
            ],
        }

    out = finder.review(entry["id"], ask=ask)
    assert "[2] PS5 used · 3500" in seen[0] and "no box" in seen[0]
    assert out["verdict"] == "Take the used one." and out["results"][1]["cons"] == ["no box"]
    assert finder.get_find(entry["id"])["results"][1]["review"] == "Cheaper, no box."
