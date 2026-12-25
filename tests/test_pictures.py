"""Pictures on this PC: free local engines, only your folders, installs only the fixed list."""

import hashlib
import sys

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import accounts
from walaa.tools import files, pictures
from walaa.tools import registry as toolkit


def _tiny_png() -> bytes:
    import struct
    import zlib

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    head = struct.pack(">IIBBBBB", 2, 2, 8, 2, 0, 0, 0)  # 2×2, RGB
    rows = b"".join(b"\x00" + b"\xdc\x14\x14" * 2 for _ in range(2))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


@pytest.fixture
def pics(tmp_path, monkeypatch):
    root = tmp_path / "Pictures"
    root.mkdir()
    for n in ("cat.png", "dog.jpg", "car.webp"):
        (root / n).write_bytes(b"\x89PNG " + n.encode())
    (root / "notes.txt").write_text("not a picture", encoding="utf-8")
    files.add_folder("pictures", str(root))
    monkeypatch.setattr(pictures, "models_dir", lambda: tmp_path / "models")
    monkeypatch.setattr(pictures, "vision_models", lambda http=None: ["qwen3.5:4b"])
    pictures.JOBS.clear()
    return root


def test_not_ready_without_a_folder_or_an_engine(tmp_path, monkeypatch):
    monkeypatch.setattr(pictures, "vision_models", lambda http=None: [])
    with pytest.raises(toolkit.ToolError, match="allow a folder"):
        toolkit.call("pictures", "describe", {"path": "pictures/cat.png"})
    files.add_folder("pictures", str(tmp_path))
    monkeypatch.setattr(pictures, "models_dir", lambda: tmp_path / "models")
    with pytest.raises(toolkit.ToolError, match="get an engine ready"):
        toolkit.call("pictures", "describe", {"path": "pictures/cat.png"})


def test_ollama_describes_finds_and_searches(pics, monkeypatch):
    asked = []

    def look(p, task, schema, model="", http=None, max_tokens=700):
        asked.append((p.name, task))
        if "match" in schema["properties"]:
            return {"match": p.name != "car.webp", "why": "an animal"}
        if "query" in schema["properties"]:
            return {"query": "tabby cat", "summary": "A cat."}
        return {"summary": "A cat on a sofa.", "things": ["cat"], "text": "مرحبا"}

    monkeypatch.setattr(pictures, "ask_picture", look)
    got = toolkit.call("pictures", "describe", {"path": "pictures/cat.png"})
    assert got["summary"] == "A cat on a sofa." and got["text"] == "مرحبا" and got["path"] == "pictures/cat.png"
    found = toolkit.call("pictures", "find", {"folder": "pictures", "what": "an animal"})
    assert [r["name"] for r in found] == ["cat.png", "dog.jpg"]  # notes.txt is never looked at
    import walaa.find.websearch as ws
    from walaa.find import bypicture

    monkeypatch.setattr(bypicture, "PICS", pics.parent / "finds")
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(bypicture, "engines", lambda: {"naming": True, "objects": [], "vectors": []})
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: [{"title": f"{q} page", "url": "https://x.test/1"}],
    )
    (pics / "cat.png").write_bytes(_tiny_png())  # a real picture: the search checks it is one
    web = toolkit.call("pictures", "web", {"path": "pictures/cat.png", "deep": "no"})
    assert web["query"] == "tabby cat" and web["results"][0]["title"] == "tabby cat page"
    assert web["link"].startswith("/app/find?by=picture&picture=")  # the same search as the app's, saved
    with pytest.raises(toolkit.ToolError, match="isn't one of your folders"):
        toolkit.call("pictures", "describe", {"path": "secret/x.png"})
    with pytest.raises(toolkit.ToolError, match="isn't a picture"):
        toolkit.call("pictures", "describe", {"path": "pictures/notes.txt"})


def test_each_action_uses_an_engine_that_can(pics, monkeypatch):
    with pytest.raises(toolkit.ToolError, match="can't segment"):
        pictures.pick_engine({"engine": "ollama"}, "segment")
    with pytest.raises(toolkit.ToolError, match="isn't ready: press Install"):
        pictures.pick_engine({"engine": "onnx"}, "detect")
    with pytest.raises(toolkit.ToolError, match="get one of these ready"):
        pictures.pick_engine({}, "similar")  # nobody installed onnx or ultralytics
    assert pictures.pick_engine({}, "detect") == "ollama"
    monkeypatch.setattr(pictures, "engine_ready", lambda n, http=None: (n != "ollama", ""))
    assert pictures.pick_engine({}, "detect") == "onnx" and pictures.pick_engine({}, "segment") == "ultralytics"
    pictures.choose("ultralytics")
    assert pictures.pick_engine({}, "detect") == "ultralytics"
    monkeypatch.setattr(pictures, "yolo_detect", lambda p, t: [{"label": "cat", "confidence": 0.9, "box": [1, 2, 3, 4]}] * 2)
    got = toolkit.call("pictures", "detect", {"path": "pictures/cat.png"})
    assert got["summary"] == "I see 2 cat" and got["engine"] == "ultralytics"


def test_install_runs_only_the_fixed_list_and_checks_hashes(pics, monkeypatch):
    ran, fetched = [], []
    monkeypatch.setattr(pictures, "_hf_hashes", lambda repo: {"onnx/model.onnx": hashlib.sha256(b"good").hexdigest()})

    class Done:
        returncode, stdout, stderr = 0, "ok", ""

    def fetch(url, target, sha):
        fetched.append((url, sha != ""))
        target.write_bytes(b"x")

    pictures.install("onnx", background=False, runner=lambda cmd, **kw: ran.append(cmd) or Done(), downloader=fetch)
    assert ran == [[sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *pictures.ENGINES["onnx"]["packages"]]]
    assert all(u.startswith("https://huggingface.co/") for u, _ in fetched) and fetched[0][1]
    assert pictures.JOBS["onnx"]["state"] == "done"
    with pytest.raises(toolkit.ToolError, match="nothing to install"):
        pictures.install("ollama")
    with pytest.raises(toolkit.ToolError, match="nothing to install"):
        pictures.install("evil; rm -rf /")

    class Failed:
        returncode, stdout, stderr = 1, "", "no wheel"

    pictures.install("ultralytics", background=False, runner=lambda cmd, **kw: Failed())
    assert pictures.JOBS["ultralytics"]["state"] == "failed" and "no wheel" in pictures.JOBS["ultralytics"]["log"]


def test_a_download_that_doesnt_match_is_not_kept(tmp_path, monkeypatch):
    import httpx

    def handler(request):
        return httpx.Response(200, content=b"tampered")

    monkeypatch.setattr(httpx, "stream", lambda method, url, **kw: _fake(handler, method, url))
    target = tmp_path / "m.onnx"
    with pytest.raises(toolkit.ToolError, match="didn't match"):
        pictures._download("https://huggingface.co/x", target, hashlib.sha256(b"good").hexdigest())
    assert not target.exists() and not list(tmp_path.glob("*.part"))


def _fake(handler, method, url):
    import httpx

    return httpx.Client(transport=httpx.MockTransport(handler)).stream(method, url)


def test_only_the_owner_installs_or_chooses(env, pics):  # noqa: F811
    for method, path in [("POST", "/pictures/engines/onnx/install"), ("PUT", "/pictures/engines")]:
        assert accounts.allowed("member", method, path)
    assert accounts.allowed("member", "GET", "/pictures/engines") is None
    c = env["client"]
    got = c.get("/pictures/engines").json()
    assert [e["name"] for e in got["engines"]] == ["ollama", "onnx", "ultralytics"] and got["model"] == "qwen3.5:4b"
    assert c.put("/pictures/engines", json={"engine": "onnx"}).json()["engine"] == "onnx"
    assert c.put("/pictures/engines", json={"engine": "nope"}).status_code == 400


def test_review_thumbnails_only_from_your_folders(env, pics, tmp_path):  # noqa: F811
    c = env["client"]
    got = c.get("/files/picture", params={"path": "pictures/cat.png"})
    assert got.status_code == 200 and got.content.startswith(b"\x89PNG")
    (tmp_path / "secret.png").write_bytes(b"x")
    for path in ["pictures/notes.txt", "pictures/../secret.png", str(tmp_path / "secret.png"), "nope/x.png"]:
        assert c.get("/files/picture", params={"path": path}).status_code == 404
    assert accounts.allowed("member", "GET", "/files/picture")


def test_onnx_that_cannot_load_is_not_ready(tmp_path, monkeypatch):
    """Installed is not enough: without Microsoft's C++ runtime onnxruntime can't load on Windows."""
    import importlib

    monkeypatch.setattr(pictures, "models_dir", lambda: tmp_path)
    for *_, f in pictures.ENGINES["onnx"]["files"]:
        (tmp_path / f).write_bytes(b"x")
    monkeypatch.setattr(pictures, "_has", lambda m: True)
    monkeypatch.setattr(pictures, "_LOADED", set())

    real_import = importlib.import_module

    def broken(name, *a):
        if name == "onnxruntime":
            raise ImportError("DLL load failed while importing onnxruntime_pybind11_state")
        return real_import(name, *a)

    monkeypatch.setattr(importlib, "import_module", broken)
    ok, why = pictures.engine_ready("onnx")
    assert not ok and "Visual C++ Redistributable" in why
    monkeypatch.setattr(pictures, "ollama_model", lambda http=None: "")
    onnx = next(e for e in pictures.status()["engines"] if e["name"] == "onnx")
    assert onnx["needs"] == "vcredist"  # the page shows Microsoft's runtime, not Install again
    with pytest.raises(toolkit.ToolError, match="Visual C"):
        pictures._onnx("clip-vision.onnx")
    monkeypatch.setattr(importlib, "import_module", lambda name: None)
    assert pictures.engine_ready("onnx") == (True, "")


def test_clip_words_works_with_tokenizers_0_and_1(tmp_path, monkeypatch):
    import types

    np = pytest.importorskip("numpy")

    class Encoded:
        ids = [49406, 320, 49407]

    class Compiled:
        def encode(self, text):
            return Encoded()

    class New:  # tokenizers 1.x: no encode until compiled
        @staticmethod
        def from_file(path):
            return New()

        def compile(self):
            return Compiled()

    class Old(Compiled):  # tokenizers 0.x
        @staticmethod
        def from_file(path):
            return Old()

    class Session:
        def get_inputs(self):
            return [types.SimpleNamespace(name="input_ids"), types.SimpleNamespace(name="attention_mask")]

        def get_outputs(self):
            return [types.SimpleNamespace(name="text_embeds")]

        def run(self, _, feed):
            assert feed["input_ids"].tolist() == [Encoded.ids]
            return [np.array([[3.0, 4.0]])]

    monkeypatch.setattr(pictures, "_onnx", lambda name: Session())
    for kind in (New, Old):
        monkeypatch.setitem(sys.modules, "tokenizers", types.SimpleNamespace(Tokenizer=kind))
        pictures._MODELS.pop("clip-tokenizer", None)
        assert pictures.clip_words("a red ball").tolist() == pytest.approx([0.6, 0.8])
    pictures._MODELS.pop("clip-tokenizer", None)


def test_the_web_search_by_picture_can_use_onnx_and_no_local_model(pics, monkeypatch):
    import walaa.find.websearch as ws
    from walaa.find import bypicture

    monkeypatch.setattr(pictures, "engine_ready", lambda n, http=None: (n == "onnx", ""))
    monkeypatch.setattr(pictures, "ask_picture", lambda *a, **k: pytest.fail("ONNX needs no local model"))
    monkeypatch.setattr(
        pictures,
        "onnx_detect",
        lambda p, threshold=0.35: [{"label": "cat", "confidence": 0.9}, {"label": "couch", "confidence": 0.5}],
    )
    monkeypatch.setattr(bypicture, "PICS", pics.parent / "finds")
    monkeypatch.setattr(bypicture, "_searxng", lambda: False)
    monkeypatch.setattr(bypicture, "_vectors", lambda engine: ("onnx", None))
    searched = []
    monkeypatch.setattr(
        ws,
        "engine_results",
        lambda q, http=None, category="", limit=8: searched.append(q) or [{"title": f"{q} page", "url": "https://x.test/1"}],
    )
    (pics / "cat.png").write_bytes(_tiny_png())
    web = toolkit.call("pictures", "web", {"path": "pictures/cat.png", "hint": "orange", "engine": "onnx"})
    assert web["query"] == "orange cat couch" and web["summary"] == "ONNX sees: cat, couch"
    assert web["results"][0]["title"] == "orange cat couch page" and searched
    pictures.choose("onnx")  # chosen in Tools: a bloc without engine = … uses it too
    assert toolkit.call("pictures", "web", {"path": "pictures/cat.png"})["query"] == "cat couch"
    monkeypatch.setattr(pictures, "onnx_detect", lambda p, threshold=0.35: [{"label": "person", "confidence": 0.9}])
    before = len(searched)
    with pytest.raises(toolkit.ToolError, match="doesn't look for people"):  # no people search, words or not
        toolkit.call("pictures", "web", {"path": "pictures/cat.png", "hint": "who is this", "engine": "onnx"})
    assert len(searched) == before
