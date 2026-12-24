"""Tools that work today, kept working: the gallery connectors (GitHub, weather, Wikipedia) and
web.read, each answered by a fake service on this computer (no internet, no keys)."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from walaa.tools import connectors
from walaa.tools import registry as toolkit

ANSWERS = {
    "/repos/microsoft/vscode/releases/latest": {
        "tag_name": "1.99.0",
        "name": "March 2026",
        "published_at": "2026-04-01T10:00:00Z",
        "html_url": "https://github.com/microsoft/vscode/releases/tag/1.99.0",
        "prerelease": False,
        "body": "notes " * 10,
        "assets": [{"name": "big.zip", "size": 1} for _ in range(50)],
        "author": {"login": "someone", "avatar_url": "https://x/a.png"},
    },
    "/forecast": {
        "latitude": 34.0,
        "current": {"temperature_2m": 18.2, "relative_humidity_2m": 60, "wind_speed_10m": 9.1, "weather_code": 61},
    },
    "/page/summary/Casablanca": {
        "title": "Casablanca",
        "description": "city in Morocco",
        "extract": "Casablanca is the largest city of Morocco. الدار البيضاء",
        "content_urls": {"desktop": {"page": "https://en.wikipedia.org/wiki/Casablanca"}},
        "thumbnail": {"source": "https://upload/x.jpg"},
        "revision": "123",
    },
}


class Fake(BaseHTTPRequestHandler):
    seen: list = []

    def do_GET(self):
        path = self.path.split("?")[0]
        self.seen.append(self.path)
        body = json.dumps(ANSWERS.get(path, {"message": "Not Found"}), ensure_ascii=False).encode()
        self.send_response(200 if path in ANSWERS else 404)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture
def gallery(env):
    """The real gallery connectors, sent to the fake service instead of the internet."""
    Fake.seen = []
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    for name in ("github", "weather", "wikipedia"):
        spec = json.loads((connectors.GALLERY / f"{name}.json").read_text(encoding="utf-8"))
        connectors.save({**spec, "base": base})
    yield env["client"]
    srv.shutdown()


from tests.test_remote import env  # noqa: E402, F401 (fixture)


def test_github_latest_release(gallery):
    full = toolkit.call("github", "latest_release", {"owner": "microsoft", "repo": "vscode"})
    assert full["tag_name"] == "1.99.0" and len(full["assets"]) == 50  # blocs see it all
    short = gallery.post("/tools/github/latest_release", json={"values": {"owner": "microsoft", "repo": "vscode"}, "raw": False})
    assert short.json()["result"] == {
        "tag": "1.99.0",
        "name": "March 2026",
        "published": "2026-04-01T10:00:00Z",
        "url": "https://github.com/microsoft/vscode/releases/tag/1.99.0",
        "prerelease": False,
        "notes": "notes " * 10,
    }
    missing = gallery.post("/tools/github/latest_release", json={"values": {"owner": "nobody", "repo": "none"}})
    assert missing.status_code >= 400


def test_weather_now_has_its_words(gallery):
    got = toolkit.call("weather", "now", {"latitude": "34.02", "longitude": "-6.83"})
    assert got["current"]["temperature_2m"] == 18.2 and got["current"]["weather"] == "light rain"
    asked = next(p for p in Fake.seen if p.startswith("/forecast"))
    assert "latitude=34.02" in asked and "weather_code" in asked


def test_wikipedia_summary_keeps_arabic(gallery):
    got = gallery.post("/tools/wikipedia/summary", json={"values": {"title": "Casablanca"}, "raw": False}).json()["result"]
    assert got["url"].endswith("/Casablanca") and "الدار البيضاء" in got["extract"] and "revision" not in got


def test_web_read_gives_the_page_and_says_why_it_failed(monkeypatch):
    from walaa.find import websearch

    # web is “ready” only once a search engine is chosen, even for read (reported, not changed)
    monkeypatch.setattr(toolkit.TOOLS["web"], "status", lambda: (True, ""))
    monkeypatch.setattr(websearch, "read_page", lambda url: f"Title: A page\n{url}\nمرحبا")
    assert "مرحبا" in toolkit.call("web", "read", {"url": "https://example.org/a"})

    def broken(url):
        raise OSError("the site took too long")

    monkeypatch.setattr(websearch, "read_page", broken)
    with pytest.raises(toolkit.ToolError, match="couldn't read that page: the site took too long"):
        toolkit.call("web", "read", {"url": "https://example.org/a"})
