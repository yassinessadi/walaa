"""Find by picture: the picture you give, the part you pick, look-alikes in your folders, on the
web (re-ranked by how they look) and, only when asked, with Google; and the similarity map."""

import base64
import io

import pytest
from fastapi.testclient import TestClient

from walaa.find import bypicture, jobs
from walaa.find import websearch as ws
from walaa.tools import files, images, pictures
from walaa.tools.registry import ToolError

np = pytest.importorskip("numpy")  # they come with the picture engines, not with Walaa itself
Image = pytest.importorskip("PIL.Image")

RED, PINK, BLUE = (220, 20, 20), (230, 60, 60), (20, 20, 220)


def png(color, size=(40, 30)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def colour(p):
    """A stand-in for CLIP: the picture's mean colour, as a unit vector."""
    with Image.open(p) as im:
        v = np.asarray(im.convert("RGB"), dtype=np.float32).reshape(-1, 3).mean(0)
    return v / np.linalg.norm(v)


@pytest.fixture
def here(tmp_path, monkeypatch):
    monkeypatch.setattr(bypicture, "PICS", tmp_path / "finds" / "pictures")
    bypicture.VECTORS.clear()
    root = tmp_path / "Shop"
    root.mkdir()
    for name, c in (("red-bag.png", RED), ("pink-bag.png", PINK), ("blue-bag.png", BLUE)):
        (root / name).write_bytes(png(c))
    files.add_folder("shop", str(root))
    monkeypatch.setattr(bypicture, "_vectors", lambda engine: ("onnx", colour))
    monkeypatch.setattr(pictures, "clip_words", lambda text: np.zeros(3, dtype=np.float32))
    monkeypatch.setattr(bypicture, "engines", lambda: {"naming": False, "objects": ["onnx"], "vectors": ["onnx"]})
    return root


def test_take_a_picture_three_ways(here):
    got = bypicture.take(upload="data:image/png;base64," + base64.b64encode(png(RED)).decode(), name="bag.png")
    assert got["width"] == 40 and got["from"] == "upload" and bypicture.source_of(got["id"]).suffix == ".png"
    assert bypicture.take(path="shop/blue-bag.png")["from"] == "folder"
    with pytest.raises(ToolError, match="isn't a picture"):
        bypicture.take(upload=base64.b64encode(b"<script>not a picture</script>").decode())
    with pytest.raises(ToolError, match="couldn't get a picture"):
        bypicture.take(url="http://192.168.1.1/cam.jpg")  # never the home network
    with pytest.raises(ToolError, match="give a picture"):
        bypicture.take()
    with pytest.raises(ToolError, match="no such"):
        bypicture.source_of("../../secrets")


def test_look_alikes_in_your_folders_come_first_and_link_up(here):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    found = bypicture.search(pid, {"folders": ["shop"], "web": False})
    names = [r["title"] for r in found["results"]]
    assert names[:2] == ["red-bag.png", "pink-bag.png"] and names[-1] == "blue-bag.png"
    assert found["results"][0]["image"].startswith("/files/picture?path=shop")
    assert all("_v" not in r for r in found["results"])
    graph = found["map"]
    assert graph["nodes"][0]["kind"] == "you"
    by_title = {n["title"]: n for n in graph["nodes"]}
    assert by_title["red-bag.png"]["group"] == by_title["pink-bag.png"]["group"] == graph["nodes"][0]["group"]
    assert by_title["blue-bag.png"]["group"] != graph["nodes"][0]["group"]
    assert bypicture.get(pid)["id"] == pid and bypicture.list_searches()[0]["count"] == 3


def test_the_part_you_pick_is_what_is_looked_for(here):
    pic = Image.new("RGB", (100, 100), BLUE)
    pic.paste(Image.new("RGB", (50, 100), RED), (0, 0))  # left half red, right half blue
    out = io.BytesIO()
    pic.save(out, "PNG")
    pid = bypicture.take(upload=base64.b64encode(out.getvalue()).decode())["id"]
    found = bypicture.search(pid, {"folders": ["shop"], "web": False, "box": [0.5, 0, 1, 1]})
    assert found["results"][0]["title"] == "blue-bag.png"
    assert found["picture"]["image"].endswith("/part")
    with pytest.raises(ToolError, match="too small"):
        bypicture.search(pid, {"box": [0.1, 0.1, 0.105, 0.105]})


def test_web_results_are_sorted_by_how_they_look(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    asked = []

    def results(q, http=None, category="", limit=8):
        asked.append((q, category))
        return [
            {"title": "Blue bag", "url": "https://shop.test/blue", "image": "https://img.test/blue.png", "snippet": ""},
            {"title": "Red bag", "url": "https://shop.test/red", "image": "https://img.test/red.png", "snippet": ""},
        ]

    monkeypatch.setattr(ws, "engine_results", results)
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    thumbs = {"https://img.test/blue.png": png(BLUE), "https://img.test/red.png": png(RED)}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    found = bypicture.search(pid, {"words": "leather bag", "web": True})
    assert asked == [("leather bag", "")]  # no local model: your words are the search
    assert [r["title"] for r in found["results"]] == ["Red bag", "Blue bag"]
    assert found["results"][0]["score"] > found["results"][1]["score"]


def test_google_only_when_asked(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    sent = []

    def detect(image, count=20):
        sent.append(image)
        return {"guess": "red handbag", "results": [{"kind": "same", "title": "x", "url": "https://g.test/1", "image": ""}]}

    monkeypatch.setattr(images, "web_detection", detect)
    bypicture.search(pid, {"web": False})
    assert not sent
    found = bypicture.search(pid, {"web": False, "google": True})
    assert len(sent) == 1 and found["summary"] == "red handbag" and found["results"][0]["match"] == "same"


def test_objects_become_fractions(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED, (200, 100))).decode())["id"]
    monkeypatch.setattr(pictures, "onnx_detect", lambda p: [{"label": "bag", "confidence": 0.9, "box": [50, 25, 150, 75]}])
    assert bypicture.objects(pid) == [{"label": "bag", "confidence": 0.9, "box": [0.25, 0.25, 0.75, 0.75]}]


def test_routes(here, monkeypatch):
    from walaa.web import server

    c = TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))
    got = c.post("/finds/picture/take", json={"upload": base64.b64encode(png(RED)).decode(), "name": "bag.png"})
    assert got.status_code == 200, got.text
    pid = got.json()["id"]
    assert c.get(f"/finds/picture/{pid}/image").headers["content-type"] == "image/png"
    assert c.get(f"/finds/picture/{pid}/other").status_code == 404
    assert c.post("/finds/picture/take", json={"upload": "bm90IGEgcGljdHVyZQ=="}).status_code == 400
    assert c.get(f"/finds/picture/{pid}").status_code == 404  # not searched yet
    job = c.post(f"/finds/picture/{pid}/start", json={"folders": ["shop"], "web": False}).json()
    for _ in range(100):
        if jobs.get(job["id"])["status"] != "running":
            break
        import time

        time.sleep(0.05)
    assert jobs.get(job["id"])["status"] == "done", jobs.get(job["id"])
    assert c.get(f"/finds/picture/{pid}").json()["results"][0]["title"] == "red-bag.png"
    assert c.post("/finds/picture/nope/start", json={}).status_code == 400
    assert c.delete(f"/finds/picture/{pid}").json() == {"deleted": pid}
    assert c.get(f"/finds/picture/{pid}/image").status_code == 404


def test_results_stream_live_while_searching(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    seen = []
    monkeypatch.setattr(jobs, "live", lambda data: seen.append(data))
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [
            {"title": "Blue", "url": "https://s.test/b", "image": "https://i.test/b.png"},
            {"title": "Red", "url": "https://s.test/r", "image": "https://i.test/r.png"},
        ],
    )
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    thumbs = {"https://i.test/b.png": png(BLUE), "https://i.test/r.png": png(RED)}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    bypicture.search(pid, {"folders": ["shop"], "words": "bag", "web": True})
    assert seen[0]["count"] == 3 and seen[0]["results"][0]["title"] == "red-bag.png"  # your folder first
    assert seen[1]["query"] == "bag" and seen[1]["count"] == 5  # then the web, not compared yet
    assert all("_v" not in r for snap in seen for r in snap["results"])
    assert any(s.get("comparing") for s in seen[2:])  # and again as pictures are compared


def _shop(results_by_query):
    """A stand-in search engine: each search gives its own results."""
    asked = []

    def results(q, http=None, category="", limit=8):
        asked.append(q)
        return [
            {"title": t, "url": f"https://{host}/{t.replace(' ', '-')}", "image": f"https://img.test/{c}.png", "snippet": ""}
            for t, host, c in results_by_query.get(q, [])
        ]

    return asked, results


def test_deep_search_plans_learns_and_stops(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "engines", lambda: {"naming": True, "objects": [], "vectors": ["onnx"]})
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    thumbs = {f"https://img.test/{n}.png": png(c) for n, c in (("red", RED), ("pink", PINK), ("blue", BLUE))}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    asked, results = _shop(
        {
            "red handbag": [("Acme Rosa red bag", "a.test", "pink"), ("Blue tote", "b.test", "blue")],
            "sac rouge": [("Sac Acme Rosa", "c.test", "pink")],
            "acme rosa bag": [("Acme Rosa original red", "d.test", "red")],
        }
    )
    monkeypatch.setattr(ws, "engine_results", results)
    prompts = []

    def model(p, task, schema, model="", http=None, max_tokens=700):
        prompts.append(task)
        if "learned" in schema["properties"]:
            if len(prompts) == 2:
                assert "Acme Rosa red bag" in task and "Blue tote" not in task  # only the closest teach it
                return {"learned": "It is the Acme Rosa bag.", "queries": ["acme rosa bag", "red handbag"]}
            return {"learned": "Nothing new.", "queries": ["acme rosa bag"]}  # already done
        return {"what": "a red handbag", "kind": "product", "colour": "red", "queries": ["red handbag", "sac rouge"]}

    monkeypatch.setattr(pictures, "ask_picture", model)
    found = bypicture.search(pid, {"web": True, "deep": True, "rounds": 3})
    assert asked == ["red handbag", "sac rouge", "acme rosa bag"]  # never the same search twice
    r1, r2, r3 = found["rounds"]
    assert r1["saw"]["what"] == "a red handbag" and r1["queries"] == {"red handbag": 2, "sac rouge": 1}
    assert r2["learned"] == "It is the Acme Rosa bag." and r2["queries"] == {"acme rosa bag": 1} and r2["better"]
    assert r3["stop"].startswith("Nothing new")
    assert found["summary"] == "a red handbag" and found["results"][0]["title"] == "Acme Rosa original red"
    assert found["results"][0]["round"] == 2 and found["results"][0]["query"] == "acme rosa bag"


def test_deep_search_without_a_model_uses_shared_words(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    thumbs = {f"https://img.test/{n}.png": png(c) for n, c in (("red", RED), ("pink", PINK))}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    many = [(f"Zorro Velvet clutch {i}", f"s{i}.test", "pink") for i in range(5)]
    asked, results = _shop({"bag": many, "zorro velvet clutch bag": [("Zorro velvet clutch red", "z.test", "red")]})
    monkeypatch.setattr(ws, "engine_results", results)
    found = bypicture.search(pid, {"words": "bag", "web": True, "deep": True, "rounds": 2})
    assert asked == ["bag", "zorro velvet clutch bag"]
    assert found["rounds"][1]["learned"].startswith("The closest results share")


def test_one_site_does_not_fill_the_list(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: None)
    asked, results = _shop({"bag": [(f"Bag {i}", "www.big.test", "red") for i in range(6)] + [("Other", "o.test", "red")]})
    monkeypatch.setattr(ws, "engine_results", results)
    found = bypicture.search(pid, {"words": "bag", "web": True})
    assert [r["title"] for r in found["results"]] == ["Bag 0", "Bag 1", "Bag 2", "Other"]


def test_reading_pages_adds_price_stock_and_the_real_photo(here, monkeypatch):
    from walaa.find import productpage

    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(ws, "public_url", lambda url: url)
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [
            {"title": "Bag A", "url": "https://a.test/bag", "image": "https://img.test/blue.png"},
            {"title": "Bag B", "url": "https://b.test/bag", "image": "https://img.test/pink.png"},
        ],
    )
    pics = {
        "https://img.test/blue.png": png(BLUE),
        "https://img.test/pink.png": png(PINK),
        "https://a.test/real.jpg": png(RED),  # the page's real photo is the same red bag
    }
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: pics.get(url))
    read = []

    def reader(urls, each=None, show=False, look=None):
        read.append(list(urls))
        pages = {
            "https://a.test/bag": {"photo": "https://a.test/real.jpg", "price": 450.0, "currency": "MAD", "stock": "in stock"},
            "https://b.test/bag": {"price": 300.0, "currency": "MAD", "stock": "out of stock"},
        }
        for u in urls:
            each(u, pages[u])
        return pages

    monkeypatch.setattr(productpage, "read", reader)
    found = bypicture.search(pid, {"words": "bag", "web": True, "read": True, "readCount": 5})
    assert read == [["https://b.test/bag", "https://a.test/bag"]]  # the closest first (pink before blue)
    a = next(r for r in found["results"] if r["title"] == "Bag A")
    assert a["photoChecked"] and a["image"] == "https://a.test/real.jpg" and a["price"] == 450.0 and a["stock"] == "in stock"
    assert found["results"][0]["title"] == "Bag A"  # its real photo made it the closest
    b = next(r for r in found["results"] if r["title"] == "Bag B")
    assert b["stock"] == "out of stock" and not b.get("photoChecked")
    assert found["request"]["read"] is True


def test_no_browser_keeps_the_results(here, monkeypatch):
    from walaa.find import productpage

    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(ws, "public_url", lambda url: url)
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [{"title": "Bag", "url": "https://a.test/b", "image": ""}],
    )

    def broken(urls, each=None, show=False, look=None):
        raise RuntimeError("no chromium")

    monkeypatch.setattr(productpage, "read", broken)
    found = bypicture.search(pid, {"words": "bag", "web": True, "read": True})
    assert [r["title"] for r in found["results"]] == ["Bag"]


def test_the_ai_reads_pages_without_product_data(here, monkeypatch):
    from walaa.core import settings
    from walaa.find import productpage

    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: None)
    monkeypatch.setattr(ws, "public_url", lambda url: url)
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [
            {"title": "Plain", "url": "https://p.test/bag", "image": ""},
            {"title": "Shop", "url": "https://s.test/bag", "image": ""},
        ],
    )
    pages = {"https://p.test/bag": {"text": "Red bag, 450 DH, in stock"}, "https://s.test/bag": {"price": 300.0}}

    def reader(urls, each=None, show=False, look=None):
        for u in urls:
            each(u, pages[u])
        return pages

    asked = []
    monkeypatch.setattr(productpage, "read", reader)
    monkeypatch.setattr(settings, "ai_ready", lambda p=None: True)
    monkeypatch.setattr(
        productpage, "ai_read", lambda url, text: asked.append(url) or {"price": 450.0, "currency": "MAD", "byAI": True}
    )
    found = bypicture.search(pid, {"words": "bag", "web": True, "read": True})
    assert asked == ["https://p.test/bag"]  # only the page without product data
    plain = next(r for r in found["results"] if r["title"] == "Plain")
    assert plain["price"] == 450.0 and plain["priceByAI"] and "text" not in plain
    shop = next(r for r in found["results"] if r["title"] == "Shop")
    assert shop["price"] == 300.0 and not shop.get("priceByAI")

    monkeypatch.setattr(settings, "ai_ready", lambda p=None: False)  # no AI: nothing asked, results stay
    asked.clear()
    bypicture.search(pid, {"words": "bag", "web": True, "read": True})
    assert asked == []


def test_boxes_from_a_language_model():
    assert pictures.box_of([100, 200, 600, 900]) == [0.1, 0.2, 0.6, 0.9]  # thousandths
    assert pictures.box_of([0.6, 0.9, 0.1, 0.2]) == [0.1, 0.2, 0.6, 0.9]  # fractions, corners swapped
    assert pictures.box_of([0, 0, 1500, 1200]) == [0.0, 0.0, 1.0, 1.0]  # past the edge: the edge
    for bad in ([1, 2, 3], ["a", 1, 2, 3], [-5, 0, 10, 10], [100, 100, 110, 110], None):
        assert pictures.box_of(bad) is None


def test_objects_with_the_local_model(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED, (200, 100))).decode())["id"]
    monkeypatch.setattr(bypicture, "engines", lambda: {"naming": True, "objects": ["ollama"], "vectors": []})
    monkeypatch.setattr(
        pictures,
        "ask_picture",
        lambda p, task, schema, max_tokens=700: {
            "objects": [
                {"label": "Cup", "name": "white ceramic cup", "box": [600, 100, 900, 500]},
                {"label": "Bag", "name": "red leather handbag", "box": [0, 0, 500, 1000]},
                {"label": "dot", "name": "", "box": [10, 10, 12, 12]},  # too small: left out
            ]
        },
    )
    assert bypicture.objects(pid) == [
        {"label": "bag", "name": "red leather handbag", "box": [0.0, 0.0, 0.5, 1.0]},
        {"label": "cup", "name": "white ceramic cup", "box": [0.6, 0.1, 0.9, 0.5]},
    ]

    def asked_again(*a, **k):
        raise AssertionError("asked the model again")

    monkeypatch.setattr(pictures, "ask_picture", asked_again)
    assert [o["label"] for o in bypicture.objects(pid)] == ["bag", "cup"]  # kept with the picture


def test_every_thing_at_once(here, monkeypatch):
    """A red bag on the left, a blue cup on the right: one search each, compared with its own thing."""
    pic = Image.new("RGB", (100, 100), (250, 250, 250))
    pic.paste(Image.new("RGB", (40, 80), RED), (5, 10))
    pic.paste(Image.new("RGB", (30, 40), BLUE), (60, 30))
    out = io.BytesIO()
    pic.save(out, "PNG")
    pid = bypicture.take(upload=base64.b64encode(out.getvalue()).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(
        bypicture,
        "objects",
        lambda pid, engine="auto": [
            {"label": "bag", "name": "red handbag", "box": [0.05, 0.1, 0.45, 0.9]},
            {"label": "cup", "name": "blue cup", "box": [0.6, 0.3, 0.9, 0.7]},
        ],
    )
    thumbs = {f"https://img.test/{n}.png": png(c) for n, c in (("red", RED), ("pink", PINK), ("blue", BLUE))}
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: thumbs.get(url))
    asked, results = _shop(
        {
            "red handbag": [("Red bag", "a.test", "red"), ("Blue bag", "b.test", "blue")],
            "blue cup": [("Blue cup", "c.test", "blue"), ("Pink cup", "d.test", "pink")],
        }
    )
    monkeypatch.setattr(ws, "engine_results", results)
    found = bypicture.search(pid, {"web": True, "deep": True, "everything": True})
    assert asked == ["red handbag", "blue cup"]  # one search per thing, no whole-picture rounds
    assert [t["label"] for t in found["things"]] == ["bag", "cup"]
    assert found["things"][1]["image"] == f"/finds/picture/{pid}/thing1"
    assert bypicture.image_file(pid, "thing1").name == "thing1.png"
    score = {r["title"]: (r["thing"], r["score"]) for r in found["results"]}
    assert score["Red bag"][0] == 0 and score["Blue cup"][0] == 1
    assert score["Red bag"][1] > score["Blue bag"][1]  # the bag's results: compared with the bag
    assert score["Blue cup"][1] > score["Pink cup"][1]  # the cup's results: compared with the cup
    assert found["request"]["everything"] is True


def test_every_thing_falls_back_to_the_whole_picture(here, monkeypatch):
    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: None)

    def none(pid, engine="auto"):
        raise ToolError("no engine")

    monkeypatch.setattr(bypicture, "objects", none)
    asked, results = _shop({"bag": [("Bag", "a.test", "red")]})
    monkeypatch.setattr(ws, "engine_results", results)
    found = bypicture.search(pid, {"words": "bag", "web": True, "everything": True})
    assert asked == ["bag"] and found["things"] == []


def test_the_live_view_shows_each_page_its_photo_and_how_alike(here, monkeypatch):
    from walaa.find import productpage

    pid = bypicture.take(upload=base64.b64encode(png(RED)).decode())["id"]
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(ws, "public_url", lambda url: url)
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [
            {"title": f"Bag {i}", "url": f"https://s{i}.test/bag", "image": ""} for i in range(6)
        ],
    )
    monkeypatch.setattr(bypicture, "_fetch", lambda url, limit, http=None: png(RED) if url.endswith(".jpg") else None)
    seers = []

    def seer(want):
        seers.append(want)
        return "onnx", lambda data: [{"label": "handbag", "box": [0.1, 0.1, 0.9, 0.9]}]

    monkeypatch.setattr(bypicture, "_seer", seer)
    sent, how = [], {}

    def reader(urls, each=None, show=False, look=None):
        how.update(show=show, look=look is not None)
        for u in urls:
            look(u, b"\xff\xd8 a page", [0.1, 0.2, 0.5, 0.8])
            each(u, {"photo": u + "/photo.jpg", "price": 99.0, "currency": "MAD"})
        return {}

    monkeypatch.setattr(productpage, "read", reader)
    monkeypatch.setattr(jobs, "live", lambda data: sent.append(data))
    found = bypicture.search(pid, {"words": "bag", "web": True, "read": True, "readCount": 6, "watch": True, "seeWith": "ollama"})
    assert seers == ["ollama"]
    assert how == {"show": False, "look": True}  # in the app; a window only when asked
    screens = [d["screens"] for d in sent if d.get("screens")][-1]
    assert len(screens) == 6 and all(s["state"] == "done" for s in screens)  # a card per page, each finished
    s = screens[0]
    assert s["shot"].startswith("data:image/jpeg;base64,") and s["rect"] == [0.1, 0.2, 0.5, 0.8]
    assert s["photoScore"] > 0.85 and s["objects"][0]["label"] == "handbag" and s["price"] == 99.0
    assert "screens" not in found and found["request"]["watch"] is True  # pictures of pages aren't saved


class _Claude:
    """A stand-in Claude client: keeps what it was sent, answers with boxes."""

    def __init__(self, answer):
        import json
        from types import SimpleNamespace

        self.sent = []
        reply = SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=json.dumps(answer))])
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=lambda **kw: self.sent.append(kw) or reply))


def test_claude_finds_the_things_when_chosen(here, monkeypatch):
    import anthropic  # noqa: F401 - make_client needs the package

    pid = bypicture.take(upload=base64.b64encode(png(RED, (200, 100))).decode())["id"]
    fake = _Claude({"objects": [{"label": "Handbag", "name": "red leather handbag", "box": [100, 0, 600, 1000]}]})
    monkeypatch.setattr(pictures, "claude_boxes", lambda p, limit=8, real=pictures.claude_boxes: real(p, limit, client=fake))
    monkeypatch.setattr(bypicture, "engines", lambda: {"naming": True, "objects": ["ollama", "claude"], "vectors": ["onnx"]})
    monkeypatch.setattr(pictures, "ollama_boxes", lambda p, limit=8: [{"label": "bag", "name": "", "box": [0, 0, 1, 1]}])
    assert bypicture.objects(pid)[0]["label"] == "bag" and fake.sent == []  # auto: never Claude
    got = bypicture.objects(pid, "claude")
    assert got == [{"label": "handbag", "name": "red leather handbag", "box": [0.1, 0.0, 0.6, 1.0]}]
    blocks = fake.sent[0]["messages"][0]["content"]
    assert blocks[0]["type"] == "image" and blocks[0]["source"]["type"] == "base64" and blocks[1]["type"] == "text"


def test_a_rounds_searches_run_together_in_order(monkeypatch):
    import time

    monkeypatch.setattr(bypicture, "_searxng", lambda: True)  # a web and a picture search for each

    def slow(q, http=None, category="", limit=8):
        time.sleep(0.3)
        return [{"title": f"{q} {category or 'web'}", "url": f"https://{q}.test/{category}"}]

    monkeypatch.setattr(ws, "engine_results", slow)
    rows: list = []
    t = time.monotonic()
    got = bypicture._web_round(["a", "b", "c"], rows, set(), {}, 1, 8)
    assert time.monotonic() - t < 1.2  # six searches of 0.3 s: together, not 1.8 s one by one
    assert got == {"a": 2, "b": 2, "c": 2}
    assert [r["title"] for r in rows] == ["a web", "a images", "b web", "b images", "c web", "c images"]


def test_live_view_engines_and_close_threshold(here, monkeypatch):
    monkeypatch.setattr(bypicture, "engines", lambda: {"objects": ["ollama", "claude"], "naming": True, "vectors": []})
    assert bypicture._seer("auto") is None  # auto: only quick engines on this PC, never the local model or Claude
    assert bypicture._seer("claude")[0] == "claude" and bypicture._seer("onnx") is None  # not ready
    monkeypatch.setattr(bypicture, "engines", lambda: {"objects": ["onnx", "ollama"], "naming": True, "vectors": []})
    assert bypicture._seer("auto")[0] == "onnx"
    assert bypicture._close({}) == 0.7 and bypicture._close({"close": 83}) == 0.83
    assert bypicture._close({"close": 10}) == 0.5 and bypicture._close({"close": "x"}) == 0.7
