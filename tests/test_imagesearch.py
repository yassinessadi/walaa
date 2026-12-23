"""Walaa Images: pictures from your search engine (SearXNG or Brave) and, with your yes, Google;
and the live check comparing each thing in a photo, not only the whole photo."""

import io

import pytest
from fastapi.testclient import TestClient

from walaa.core import settings, vault
from walaa.find import imagesearch
from walaa.tools import images
from walaa.tools.registry import ToolError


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
        return Answer(self.data(params) if callable(self.data) else self.data, self.status)


@pytest.fixture
def engine(monkeypatch):
    def use(name, key=""):
        monkeypatch.setattr(settings, "search_engine", lambda: name)
        monkeypatch.setattr(settings, "search_ready", lambda: bool(name))
        monkeypatch.setattr(settings, "searxng_url", lambda: "http://localhost:8888")
        monkeypatch.setattr(vault, "get", lambda k: key if k == settings.BRAVE_KEY else None)
        monkeypatch.setattr(images, "_key", lambda: "")

    return use


SEARX = {
    "results": [
        {
            "title": "Red <b>bag</b>",
            "url": "https://shop.test/bag",
            "img_src": "https://cdn.test/bag.jpg",
            "thumbnail_src": "https://cdn.test/bag_s.jpg",
            "resolution": "800 x 600",
        },
        {"title": "Only http", "url": "https://x.test/", "img_src": "http://cdn.test/a.jpg"},  # not https: left out
        {"title": "Proxied", "url": "https://y.test/", "img_src": "", "thumbnail_src": "https://cdn.test/y.jpg"},
    ]
}


def test_searxng_pictures_are_asked_for_and_tidied(engine):
    engine("searxng")
    http = Http(SEARX)
    got = imagesearch.walaa("red bag", 10, http)
    assert http.asked[0][1] == {"q": "red bag", "format": "json", "categories": "images"}
    assert got[0] == {
        "image": "https://cdn.test/bag.jpg",
        "thumb": "https://cdn.test/bag_s.jpg",
        "url": "https://shop.test/bag",
        "title": "Red bag",
        "host": "shop.test",
        "query": "red bag",
        "source": "walaa",
        "width": 800,
        "height": 600,
    }
    assert [r["image"] for r in got] == ["https://cdn.test/bag.jpg", "https://cdn.test/y.jpg"]


def test_brave_pictures_need_the_key_and_use_the_image_api(engine):
    engine("brave")
    with pytest.raises(ToolError, match="Brave Search API key"):
        imagesearch.walaa("bag", 5, Http({}))
    engine("brave", key="k")
    http = Http(
        {
            "results": [
                {
                    "title": "Bag",
                    "url": "https://b.test/p",
                    "thumbnail": {"src": "https://imgs.search.brave.com/t.jpg"},
                    "properties": {"url": "https://b.test/full.jpg", "width": 640, "height": 480},
                }
            ]
        }
    )
    got = imagesearch.walaa("bag", 5, http)
    assert "images/search" in http.asked[0][0] and http.asked[0][2]["X-Subscription-Token"] == "k"
    assert got[0]["image"] == "https://b.test/full.jpg" and got[0]["thumb"].endswith("t.jpg") and got[0]["width"] == 640


def test_groups_are_in_order_without_the_same_picture_twice(engine, monkeypatch):
    engine("searxng")
    same = {"results": [{"title": "A", "url": "https://a.test/", "img_src": "https://cdn.test/same.jpg"}]}
    groups = imagesearch.search(["one", "two"], ["walaa"], 10, http=Http(same))
    assert [g["query"] for g in groups] == ["one", "two"]
    assert len(groups[0]["images"]) == 1 and groups[1]["images"] == []  # given once only
    with pytest.raises(ToolError, match="Google Cloud Vision key"):
        imagesearch.search(["one"], ["google"], 10, picture=b"x")
    with pytest.raises(ToolError, match="choose where to look"):
        imagesearch.search(["one"], ["bing"], 10)
    # Google with its key: a group of its own, first
    monkeypatch.setattr(images, "_key", lambda: "g")
    monkeypatch.setattr(
        images,
        "web_detection",
        lambda image, count=20: {
            "guess": "red handbag",
            "results": [{"kind": "like", "url": "https://g.test/1.jpg", "image": "https://g.test/1.jpg", "title": ""}],
        },
    )
    groups = imagesearch.search(["one"], ["walaa", "google"], 10, picture=b"x", http=Http(same))
    assert [(g["source"], g["query"]) for g in groups] == [("google", "red handbag"), ("walaa", "one")]


def test_a_search_that_fails_says_so_in_its_group(engine):
    engine("searxng")
    groups = imagesearch.search(["one"], ["walaa"], 10, http=Http({}, status=403))
    assert groups[0]["images"] == [] and "json" in groups[0]["error"]


def test_the_route_asks_before_google_gets_the_picture(engine, monkeypatch):
    from walaa.web import server

    engine("searxng")
    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    asked = []
    monkeypatch.setattr(
        imagesearch, "search", lambda *a, **k: asked.append(a) or [{"query": "q", "source": "walaa", "images": []}]
    )
    r = c.post("/finds/picture/abc/images", json={"searches": ["q"], "sources": ["google"]})
    assert r.status_code == 400 and "say yes" in r.json()["detail"] and not asked
    r = c.post("/finds/picture/abc/images", json={"searches": ["q"]})
    assert r.status_code == 200 and r.json()[0]["source"] == "walaa" and asked[0][2] == 16
    assert c.post("/finds/picture/abc/images", json={"searches": ["q"], "perSearch": 99}).status_code == 422


def test_each_thing_in_a_photo_is_compared_too(monkeypatch, tmp_path):
    np = pytest.importorskip("numpy")
    Image = pytest.importorskip("PIL.Image")
    from walaa.find import bypicture, livepicture

    # a photo: red on the left, blue on the right; your picture is red
    im = Image.new("RGB", (40, 20), (20, 20, 220))
    im.paste((220, 20, 20), (0, 0, 20, 20))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    photo = buf.getvalue()

    def vector(path):  # how red the picture is, as a unit vector
        with Image.open(path) as p:
            r, g, b = (float(x) for x in np.asarray(p.convert("RGB")).reshape(-1, 3).mean(axis=0))
        v = np.array([r, b, 1.0])
        return v / np.linalg.norm(v)

    q = np.array([220.0, 20.0, 1.0])
    q = q / np.linalg.norm(q)
    livepicture.SESSIONS.clear()
    livepicture.SESSIONS["p"] = {"q": q, "engine": "onnx", "vector": vector, "v": {}, "at": 1e12}
    monkeypatch.setattr(bypicture, "source_of", lambda pid: tmp_path)
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: photo)
    monkeypatch.setattr(
        bypicture,
        "_seer",
        lambda want: (
            "onnx",
            lambda data: [{"label": "bag", "box": [0, 0, 0.5, 1]}, {"label": "tiny", "box": [0.9, 0.9, 0.95, 0.95]}],
        ),
    )
    item = {"url": "https://s.test/", "image": "https://s.test/p.png"}
    got = livepicture.check("p", item, see="onnx")
    assert got["best"] == 0 and got["score"] > got["whole"]  # the red thing is closer than the whole photo
    assert got["objects"][0]["score"] == got["score"] and "score" not in got["objects"][1]  # too small
    flat = livepicture.check("p", item, see="onnx", parts=False)
    assert "best" not in flat and flat["score"] == got["whole"]
