import json

import httpx
import pytest
from fastapi.testclient import TestClient

from walaa.core import settings
from walaa.find import finder, pages
from walaa.web import server

GOOGLE = {
    "url": "https://www.google.com/search?q=ps5+rabat",
    "title": "ps5 rabat - Google Search",
    "text": "PS5 slim Rabat\n\n  3000 DH · Avito\nPS5 used - Jumia  4200 DH",
    "links": [
        {
            "text": "PS5 slim Rabat Avito 3000 DH",
            "url": "https://www.avito.ma/fr/rabat/ps5-1.htm",
            "image": "https://content.avito.ma/ps5.jpg",
        },
        {"text": "PS5 Jumia", "url": "https://www.google.com/url?q=https://www.jumia.ma/ps5/&sa=U"},
        {"text": "Images", "url": "https://www.google.com/search?q=ps5&tbm=isch"},
        {"text": "Sign in", "url": "https://accounts.google.com/ServiceLogin"},
        {"text": "x", "url": "https://short.example/"},
        {"text": "Run me", "url": "javascript:alert(1)"},
        {"text": "PS5 slim Rabat Avito again", "url": "https://www.avito.ma/fr/rabat/ps5-1.htm"},
    ],
}


def test_a_given_page_keeps_only_real_outside_links():
    s = pages.save(GOOGLE)
    item = pages.get(s["id"])
    assert [l["url"] for l in item["links"]] == ["https://www.avito.ma/fr/rabat/ps5-1.htm", "https://www.jumia.ma/ps5/"]
    assert item["text"].splitlines() == ["PS5 slim Rabat", "3000 DH · Avito", "PS5 used - Jumia 4200 DH"]
    assert s["links"] == 2 and pages.list_pages()[0]["id"] == s["id"]
    assert item["links"][0]["image"] == "https://content.avito.ma/ps5.jpg" and "image" not in item["links"][1]
    # offers (words and a number) come first; the prompt has numbers, not the long links
    assert [l["text"] for l in pages.offers(item)] == ["PS5 slim Rabat Avito 3000 DH", "PS5 Jumia"]
    text = pages.prompt_text(item, pages.offers(item))
    assert "[1] PS5 slim Rabat Avito 3000 DH" in text and "jumia.ma/ps5" not in text


def test_shop_pages_keep_their_own_links_and_bad_pages_are_refused():
    s = pages.save(
        {
            "url": "https://www.avito.ma/fr/rabat/ps5",
            "title": "PS5 Rabat",
            "text": "offers",
            "links": [{"text": "PS5 slim 3000 DH", "url": "https://www.avito.ma/fr/rabat/ps5-1.htm"}],
        }
    )
    assert s["links"] == 1
    with pytest.raises(ValueError):
        pages.save({"url": "chrome://settings", "text": "x"})
    with pytest.raises(ValueError):
        pages.save({"url": "https://a.ma/", "text": "  ", "links": []})
    assert pages.get("../../vault") is None and not pages.delete("nope")


def test_only_the_last_pages_are_kept(monkeypatch):
    monkeypatch.setattr(pages, "MAX_KEPT", 2)
    clock = iter([1000.0, 1000.5, 1001.0])
    monkeypatch.setattr(pages.time, "time", lambda: next(clock))
    ids = [pages.save({"url": f"https://a.ma/{i}", "text": "t"})["id"] for i in range(3)]
    assert [p["id"] for p in pages.list_pages()] == ids[:0:-1]


def test_find_in_a_page_uses_only_its_links_with_a_local_model():
    data = settings.load()
    data["ai"]["provider"] = "local"
    data["ai"]["models"]["local"] = "qwen2.5:1.5b"
    settings.save(data)
    page = pages.save(GOOGLE)
    prompts = []

    def handler(req):
        prompts.append(json.loads(req.content)["messages"])
        answer = {
            "summary": "1 offer",
            "tips": [],
            "picks": [{"item": 9, "why": "not on the page"}, {"item": 1, "why": "cheapest"}, {"item": 1, "why": "same again"}],
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer)}}]})

    from walaa.ai import providers

    real = providers.local_request
    providers_local = lambda system, content, schema=None, http=None, max_tokens=None: real(
        system, content, schema, max_tokens=max_tokens, http=httpx.Client(transport=httpx.MockTransport(handler))
    )
    import unittest.mock as um

    with um.patch.object(providers, "local_request", providers_local):
        out = finder.search({"query": "ps5", "page": page["id"], "sort": "best fit", "budget": "under 3500 DH"})
    assert not settings.can_search()  # no web search needed for a page
    assert (
        [r["title"] for r in out["results"]] == ["PS5 slim Rabat Avito", "PS5 Jumia"]
        and out["results"][1]["picked"] is False
        and out["bestPick"] == "https://www.avito.ma/fr/rabat/ps5-1.htm"
    )
    assert out["results"][0]["image"] == "https://content.avito.ma/ps5.jpg"
    r = out["results"][0]
    assert (r["price"], r["currency"]) == (3000.0, "MAD") and r["fits"] == "cheapest"
    assert "[1] PS5 slim" in prompts[0][1]["content"]
    system, user = prompts[0][0]["content"], prompts[0][1]["content"]
    assert "gave it to you" in system and "[1] PS5 slim Rabat Avito" in user and "accounts.google" not in user


def test_pages_over_http():
    c = TestClient(server.app, base_url="http://localhost:4317")
    origin = {"Origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop"}
    r = c.post("/pages", json=GOOGLE, headers=origin)
    assert r.status_code == 200 and r.json()["links"] == 2
    assert c.post("/pages", json={"url": "file:///c:/x", "text": "x"}, headers=origin).status_code == 400
    assert c.post("/pages", json=GOOGLE, headers={"Origin": "https://evil.example"}).status_code == 403
    pid = c.get("/pages").json()[0]["id"]
    assert c.post("/finds", json={"query": "ps5", "page": "../x"}).status_code == 422
    assert c.post("/finds", json={"query": "ps5", "page": pid}).status_code == 503  # no AI connected
    assert c.delete(f"/pages/{pid}").status_code == 200 and c.get("/pages").json() == []


def test_prices_and_budgets_are_read_from_the_page_text():
    assert pages.price_in("Quartier Rachad 128 GB Bon état 3 700 DH Casablanca") == (3700.0, "MAD")
    assert pages.price_in("iPhone 13 Pro Max 128 GB 4 000 DH") == (4000.0, "MAD")
    assert pages.price_in("phone 1.299,00 € new") == (1299.0, "EUR")
    assert pages.price_in("Demander le prix") is None
    assert (
        pages.budget_of("under 3500 DH") == 3500 and pages.budget_of("3 000 - 3 500 DH") == 3500 and pages.budget_of("") is None
    )


def test_a_list_of_offers_shows_only_the_listings():
    item = {
        "links": [{"text": "Accueil", "url": "https://a.ma/"}, {"text": "peugeot 208", "url": "https://a.ma/208"}]
        + [{"text": f"iPhone 13 n{i} 128 GB {3000 + i} DH Casablanca", "url": f"https://a.ma/{i}"} for i in range(4)]
    }
    assert [l["url"] for l in pages.offers(item)] == [f"https://a.ma/{i}" for i in range(4)]
    assert pages.listing_title("iPhone 13 n1 128 GB 3 001 DH Casablanca") == "iPhone 13 n1 128 GB"


def test_listings_over_the_budget_never_reach_the_model():
    from walaa.ai import providers

    item = {
        "title": "t",
        "url": "https://a.ma/",
        "text": "",
        "links": [
            {"text": f"iPhone 13 n{i} 128 GB {p} DH", "url": f"https://a.ma/{i}"} for i, p in enumerate((2500, 3000, 4300, 5000))
        ],
    }
    seen = []

    def fake(system, schema, content, http=None, max_tokens=None):
        seen.append(content)
        return {"summary": "s", "picks": [{"item": 2, "why": "fits"}], "tips": []}

    import unittest.mock as um

    with um.patch.object(providers, "json_call", fake):
        out = providers.page_find("s", "c", item, budget=3500)
        assert "4 300" not in seen[0] and out["results"][0]["url"] == "https://a.ma/1"
        assert providers.page_find("s", "c", item, budget=1000)["summary"].startswith("Nothing on this page")


def test_a_reason_copied_from_another_item_points_to_that_item_and_odd_prices_are_flagged():
    from walaa.ai import providers

    texts = [
        "iPhone 13 mini 128 GB 2 000 DH",
        "iPhone 13 Pro 128 GB 3 000 DH",
        "iPhone 13 normal 128 GB 2 800 DH",
        "Solyman 23 128 GB 100 DH",
    ]
    item = {
        "title": "t",
        "url": "https://a.ma/",
        "text": "",
        "links": [{"text": t, "url": f"https://a.ma/{i}"} for i, t in enumerate(texts)],
    }
    answer = {
        "summary": "s",
        "tips": [],
        "picks": [
            {"item": 1, "why": "iPhone 13 Pro 128 GB 3 000 DH"},  # number 1, text of item 2
            {"item": 3, "why": "cheap and 128 GB"},
            {"item": 4, "why": "cheapest"},
        ],
    }
    import unittest.mock as um

    with um.patch.object(providers, "json_call", lambda *a, **k: answer):
        out = providers.page_find("s", "c", item)
    assert [r["url"] for r in out["results"]] == [
        "https://a.ma/1",
        "https://a.ma/2",
        "https://a.ma/3",
        "https://a.ma/0",
    ]  # then the rest
    assert out["results"][0]["fits"] == "" and out["results"][1]["fits"] == "cheap and 128 GB"
    assert out["results"][2]["notes"].startswith("Much cheaper") and out["results"][0]["notes"] is None


def test_a_product_page_is_an_offer_itself_and_only_matching_items_are_kept():
    links = [
        {"text": "Apple AirPods Pro 2 – Prix 2066 DHs", "url": "https://shop.ma/airpods"},
        {"text": "Câble USB-C 1m – Prix 153 DHs", "url": "https://shop.ma/cable"},
        {"text": "Apple iPhone 13 256Go 7200 DHs", "url": "https://shop.ma/iphone-256"},
    ]
    item = {
        "title": "Apple iPhone 13 128Go | PRIX",
        "url": "https://shop.ma/iphone-13",
        "text": "Etat: NEUF\nPrix\n6261 DHs\n",
        "links": links,
        "image": "https://shop.ma/i13.jpg",
    }
    out = pages.offers(item, "iphone 13 in good condition")
    assert [l["url"] for l in out] == ["https://shop.ma/iphone-13", "https://shop.ma/iphone-256"]  # no AirPods, no cable
    assert out[0]["text"].endswith("6261 DHs") and out[0]["image"] == "https://shop.ma/i13.jpg"
    google = {**item, "url": "https://www.google.com/search?q=iphone+13", "text": "result 3,500 MAD"}
    assert pages.own_offer(google, []) is None
    a_list = {**item, "text": "Apple AirPods Pro 2 – Prix 2066 DHs ..."}  # its first price is a link's: a list, not a product
    assert pages.own_offer(a_list, links) is None
    assert len(pages.offers(item, "ايفون")) == 4  # nothing named in Arabic matches: everything stays for the AI


def test_nothing_under_the_budget_says_the_cheapest():
    from walaa.ai import providers

    item = {"title": "Apple iPhone 13 128Go", "url": "https://shop.ma/iphone-13", "text": "Prix 6261 DHs", "links": []}
    out = providers.page_find("s", "c", item, budget=3500, query="iphone 13")
    assert out["results"] == [] and "cheapest is 6,261" in out["summary"]
