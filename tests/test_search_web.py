"""GET /search/web: your search engine, for the extension's new tab (Walaa search)."""

from fastapi.testclient import TestClient

from walaa.find import websearch as ws
from walaa.find.websearch import SearchError
from walaa.web import server


def client():
    return TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))


def test_searches_with_your_engine_and_keeps_only_web_links(monkeypatch):
    asked = []

    def results(q, http=None, category="", limit=8):
        asked.append((q, category))
        return [
            {"title": "Red bag", "url": "https://shop.test/bag", "snippet": "A bag", "image": "https://img.test/b.jpg"},
            {"title": "Bad", "url": "javascript:alert(1)", "snippet": ""},
            {"title": "No picture", "url": "http://x.test/", "image": "data:image/png;base64,AAA"},
        ]

    monkeypatch.setattr(ws, "engine_results", results)
    got = client().get("/search/web", params={"q": "  red   bag ", "kind": "images"}).json()
    assert asked == [("red bag", "images")]
    assert [r["url"] for r in got["results"]] == ["https://shop.test/bag", "http://x.test/"]
    assert got["results"][1]["image"] == ""


def test_says_what_is_wrong(monkeypatch):
    def broken(q, http=None, category="", limit=8):
        raise SearchError("choose a search engine in Settings → AI")

    monkeypatch.setattr(ws, "engine_results", broken)
    c = client()
    assert c.get("/search/web", params={"q": ""}).status_code == 400
    r = c.get("/search/web", params={"q": "bag"})
    assert r.status_code == 503 and "Settings" in r.json()["detail"]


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
