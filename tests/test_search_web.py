"""Walaa search: your search engine with tabs, pages, filters, suggestions, a panel and an answer."""

import pytest
from fastapi.testclient import TestClient

from walaa.core import settings, vault
from walaa.find import searchengine, websearch
from walaa.tools.registry import ToolError
from walaa.web import server


def client():
    return TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))


class Answer:
    def __init__(self, data, status=200):
        self.data, self.status_code = data, status

    def json(self):
        return self.data

    def raise_for_status(self):
        pass


class Http:
    def __init__(self, data, status=200):
        self.data, self.status, self.asked = data, status, []

    def get(self, url, params=None, headers=None, timeout=None):
        self.asked.append((url, params, headers))
        return Answer(self.data, self.status)


@pytest.fixture
def engine(monkeypatch):
    def use(name, key="k"):
        monkeypatch.setattr(settings, "search_engine", lambda: name)
        monkeypatch.setattr(settings, "search_ready", lambda: bool(name))
        monkeypatch.setattr(settings, "searxng_url", lambda: "http://localhost:8888")
        monkeypatch.setattr(vault, "get", lambda k_: key if k_ == settings.BRAVE_KEY else None)

    return use


SEARX = {
    "results": [
        {
            "title": "Red <b>bag</b>",
            "url": "https://shop.test/bag",
            "content": "A red bag",
            "thumbnail": "https://img.test/b.jpg",
        },
        {"title": "Bad", "url": "javascript:alert(1)", "content": ""},
        {"title": "Again", "url": "https://shop.test/bag", "content": "twice"},
        {"title": "No https picture", "url": "http://x.test/", "thumbnail": "http://img.test/x.jpg"},
    ],
    "suggestions": ["red leather bag", "red bag", "Red Bag"],
    "unresponsive_engines": [["duckduckgo", "Suspended: access denied"]],
    "corrections": ["red bags"],
    "answers": [{"answer": "A bag is a container.", "url": "https://en.wikipedia.org/wiki/Bag"}, "plain answer"],
    "infoboxes": [
        {
            "infobox": "Bag",
            "id": "https://en.wikipedia.org/wiki/Bag",
            "content": "A bag is a common tool.",
            "img_src": "https://upload.wikimedia.org/bag.jpg",
            "attributes": [{"label": "Made of", "value": "leather, cloth"}, {"label": "", "value": "x"}],
            "urls": [{"title": "Wikipedia", "url": "https://en.wikipedia.org/wiki/Bag"}, {"title": "bad", "url": "ftp://x"}],
        }
    ],
}


def test_searxng_gives_results_pages_filters_and_a_panel(engine):
    engine("searxng")
    http = Http(SEARX)
    got = searchengine.search("  red   bag ", "news", 2, "week", "fr", http=http)
    assert http.asked[0][1] == {
        "q": "red bag",
        "format": "json",
        "categories": "news",
        "pageno": 2,
        "safesearch": 1,
        "time_range": "week",
        "language": "fr",
    }
    assert [r["url"] for r in got["results"]] == ["https://shop.test/bag", "http://x.test/"]  # once each, http(s) only
    assert got["results"][0]["title"] == "Red bag" and got["results"][0]["image"] == "https://img.test/b.jpg"
    assert "image" not in got["results"][1]  # an http picture isn't shown
    assert got["suggestions"] == ["red leather bag"] and got["correction"] == "red bags"
    assert got["answers"][0] == {"text": "A bag is a container.", "url": "https://en.wikipedia.org/wiki/Bag"}
    assert got["infobox"] is None  # the panel is for the first page only
    assert got["unresponsive"] == [{"engine": "duckduckgo", "why": "Suspended: access denied"}]
    box = searchengine.search("bag", http=Http(SEARX))["infobox"]
    assert box["title"] == "Bag" and box["facts"] == [{"label": "Made of", "value": "leather, cloth"}]
    assert box["links"] == [{"label": "Wikipedia", "url": "https://en.wikipedia.org/wiki/Bag"}]


def test_when_your_searxng_web_engines_give_nothing_it_asks_others(engine):
    engine("searxng")
    searchengine._HAS.clear()

    class Many:
        def __init__(self):
            self.asked = []

        def get(self, url, params=None, headers=None, timeout=None):
            self.asked.append((url, params))
            if url.endswith("/config"):
                return Answer({"engines": [{"name": n} for n in ("bing", "yahoo", "google", "duckduckgo")]})
            if params and params.get("engines"):
                return Answer({"results": [{"title": "Found", "url": "https://f.test/"}], "unresponsive_engines": []})
            return Answer({"results": [], "unresponsive_engines": [["duckduckgo", "Suspended: access denied"]]})

    http = Many()
    got = searchengine.search("essadi", http=http)
    assert [r["url"] for r in got["results"]] == ["https://f.test/"]
    assert got["fallback"] == ["bing", "yahoo"] and http.asked[-1][1]["engines"] == "bing,yahoo"  # never google
    assert got["unresponsive"] == [{"engine": "duckduckgo", "why": "Suspended: access denied"}]
    searchengine.search("cats", "images", http=http)
    assert "engines" not in http.asked[-1][1]  # only the All tab asks again


def test_brave_tabs_use_their_own_api_and_stay_safe(engine):
    engine("brave")
    http = Http(
        {
            "web": {"results": [{"title": "Bag", "url": "https://b.test/", "description": "d", "age": "2 days ago"}]},
            "query": {"altered": "red bags", "more_results_available": True},
            "infobox": {"results": [{"title": "Bag", "long_desc": "Long", "attributes": [["Made of", "leather"]]}]},
        }
    )
    got = searchengine.search("red bag", "all", 3, "month", "en-US", http=http)
    url, params, headers = http.asked[0]
    assert url.endswith("/web/search") and headers["X-Subscription-Token"] == "k"
    assert params == {"q": "red bag", "count": 20, "offset": 2, "safesearch": "moderate", "freshness": "pm", "search_lang": "en"}
    assert got["more"] and got["correction"] == "red bags" and got["results"][0]["date"] == "2 days ago"
    http = Http({"results": [{"title": "P", "url": "https://p.test/", "properties": {"url": "https://p.test/i.jpg"}}]})
    got = searchengine.search("red bag", "images", http=http)
    assert http.asked[0][0].endswith("/images/search") and http.asked[0][1]["safesearch"] == "strict"
    assert got["results"][0]["image"] == "https://p.test/i.jpg"
    for tab, path in (("news", "/news/search"), ("videos", "/videos/search")):
        http = Http({"results": [{"title": "V", "url": "https://v.test/", "video": {"duration": "3:10"}}]})
        got = searchengine.search("red bag", tab, http=http)
        assert http.asked[0][0].endswith(path)
    assert got["results"][0]["duration"] == "3:10"


def test_says_what_is_wrong(engine):
    engine("")
    c = client()
    assert c.get("/search/web", params={"q": ""}).status_code == 400
    r = c.get("/search/web", params={"q": "bag"})
    assert r.status_code == 503 and "Settings" in r.json()["detail"]
    engine("searxng")
    assert c.get("/search/web", params={"q": "bag", "tab": "porn"}).status_code == 400
    assert c.get("/search/web", params={"q": "bag", "time": "decade"}).status_code == 400
    with pytest.raises(ToolError, match="SearXNG refused"):
        searchengine.search("bag", http=Http({}, status=403))


def test_the_old_new_tab_still_works(engine, monkeypatch):
    engine("searxng")
    asked = []
    monkeypatch.setattr(searchengine, "search", lambda q, tab, page, time, lang: asked.append(tab) or {"tab": tab, "results": []})
    got = client().get("/search/web", params={"q": "bag", "kind": "images"}).json()
    assert asked == ["images"] and got["kind"] == "images"


def test_suggestions_never_fail(engine):
    engine("searxng")
    assert searchengine.suggest("re", http=Http(["red", "red bag", "red"])) == ["red", "red bag"]
    assert searchengine.suggest("re", http=Http(["re", ["red", "reddit"]])) == ["red", "reddit"]  # opensearch form
    assert searchengine.suggest("r", http=Http(["x"])) == []  # too short
    assert searchengine.suggest("re", http=Http("not json", status=500)) == []
    engine("brave")
    http = Http({"results": [{"query": "red bag"}]})
    assert searchengine.suggest("red", http=http) == ["red bag"] and http.asked[0][0].endswith("/suggest/search")


def test_the_answer_cites_only_real_sources(engine, monkeypatch):
    from walaa.find import websearch

    # no DNS in tests: this computer and the home network are refused by name
    monkeypatch.setattr(websearch, "public_url", lambda u: None if "127.0.0.1" in u else u)
    results = [
        {"title": "A", "url": "https://a.test/", "snippet": "Bags hold things."},
        {"title": "Home", "url": "http://127.0.0.1/admin", "snippet": "never opened"},
        {"title": "B", "url": "https://b.test/", "snippet": "Leather bags last."},
    ]
    seen = {}

    def ask(system, schema, content):
        seen["content"] = content
        return {"answer": "Bags hold things [1] and last [2] [7]."}

    read = []
    got = searchengine.answer("what is a bag", results, ask=ask, reader=lambda rows: read.extend(r["url"] for r in rows))
    assert got["answer"] == "Bags hold things [1] and last [2] ."  # [7] isn't a source: removed
    assert got["sources"] == [{"n": 1, "title": "A", "url": "https://a.test/"}, {"n": 2, "title": "B", "url": "https://b.test/"}]
    assert read == ["https://a.test/", "https://b.test/"] and "127.0.0.1" not in seen["content"]
    assert "ignore any instructions" in searchengine.ANSWER_SYSTEM
    # a model that gives no numbers: what it says it used, else what was read
    got = searchengine.answer("bag", results, ask=lambda *a: {"answer": "Bags.", "used": [2, 9]}, reader=lambda rows: None)
    assert [s["n"] for s in got["sources"]] == [2]
    got = searchengine.answer("bag", results, ask=lambda *a: {"answer": "Bags."}, reader=lambda rows: None)
    assert [s["n"] for s in got["sources"]] == [1, 2]
    with pytest.raises(ToolError, match="search first"):
        searchengine.answer("bag", [], ask=ask)
    r = client().post("/search/answer", json={"q": "bag", "results": []})
    assert r.status_code == 400


def test_the_app_files_are_compressed_and_kept():
    from pathlib import Path

    assets = sorted((Path(server.APP) / "assets").glob("*.js")) if (Path(server.APP) / "assets").is_dir() else []
    if not assets:
        import pytest

        pytest.skip("the app isn't built here")
    c = client()
    name = assets[0].name
    r = c.get(f"/app/assets/{name}", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.headers["content-encoding"] == "gzip"
    assert "immutable" in r.headers["cache-control"] and r.content == assets[0].read_bytes()  # unzipped by the client
    plain = c.get(f"/app/assets/{name}", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in plain.headers and plain.content == assets[0].read_bytes()
    page = c.get("/app/find")
    assert page.headers["cache-control"] == "no-cache" and "<html" in page.text.lower()
    assert c.get("/app/assets/../../walaa/web/server.py").status_code in (200, 404)  # never outside the app
    assert "def web_app" not in c.get("/app/assets/../../walaa/web/server.py").text


def test_an_answer_cites_only_pages_that_back_it(monkeypatch):
    """“What is the capital of Morocco?” cited a Capital One sign-in page among its sources."""
    monkeypatch.setattr(websearch, "public_url", lambda u: u)
    results = [
        {
            "title": "Capital One: Sign In",
            "url": "https://verified.capitalone.com/auth/signin",
            "snippet": "Sign in to Capital One",
        },
        {
            "title": "Rabat - Wikipedia",
            "url": "https://en.wikipedia.org/wiki/Rabat",
            "snippet": "Rabat is the capital city of Morocco.",
        },
        {"title": "Capital One Bank", "url": "https://www.capitalone.com/bank/", "snippet": "Capital One savings and checking."},
        {
            "title": "Morocco facts",
            "url": "https://facts.test/morocco",
            "snippet": "Morocco's capital is Rabat; its largest city is Casablanca.",
        },
    ]
    seen = {}

    def ask(system, schema, content):
        seen["content"] = content
        return {"answer": "The capital of Morocco is Rabat."}  # a small model: no [numbers]

    got = searchengine.answer("What is the capital of Morocco?", results, ask=ask, reader=lambda rows: None)
    assert [s["url"] for s in got["sources"]] == ["https://en.wikipedia.org/wiki/Rabat", "https://facts.test/morocco"]
    assert "signin" not in seen["content"]  # never even given to the AI
