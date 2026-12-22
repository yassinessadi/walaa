"""Addresses: every web address and model file of the built-in tools, in one list you can change."""

import json

import httpx

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import accounts, addresses
from walaa.tools import pictures


def test_every_address_in_the_list_is_used_and_safe():
    rows = addresses.listing()["addresses"]
    assert len(rows) == len(addresses.defaults()) and all(r["url"].startswith("https://") for r in rows)
    code = "".join(p.read_text(encoding="utf-8") for p in (addresses.ROOT / "walaa").rglob("*.py"))
    unused = [r["name"] for r in rows if f'"{r["name"]}"' not in code and f"'{r['name']}'" not in code]
    assert unused == []
    for name, spec in pictures.ENGINES.items():
        assert all(a in addresses.defaults() for a, _ in spec["files"]), name


def test_change_one_reset_it_and_stay_safe(env):  # noqa: F811
    c = env["client"]
    assert c.put("/addresses/google.vision", json={"url": "https://vision.example.org/v2/annotate"}).status_code == 200
    assert addresses.url("google.vision") == "https://vision.example.org/v2/annotate"
    row = next(r for r in c.get("/addresses").json()["addresses"] if r["name"] == "google.vision")
    assert row["changed"] and row["sendsKey"] and row["default"] == "https://vision.googleapis.com/v1/images:annotate"
    for name, bad, why in [
        ("google.vision", "http://evil.example/x", "https://"),
        ("google.vision", "https://u:p@x.example/a", "without a password"),
        ("ai.gemini", "https://g.example/models/x:go", "keep {model}"),
        ("nope", "https://x.example", "no address called"),
    ]:
        got = c.put(f"/addresses/{name}", json={"url": bad})
        assert got.status_code == 400 and why in got.json()["detail"], (name, got.json())
    assert c.put("/addresses/ai.openai", json={"url": "http://localhost:8080/v1/responses"}).status_code == 200
    assert c.delete("/addresses/google.vision").status_code == 200
    assert addresses.url("google.vision") == "https://vision.googleapis.com/v1/images:annotate"
    saved = json.loads(addresses.mine_file().read_text(encoding="utf-8"))
    assert saved == {"version": 1, "addresses": {"ai.openai": "http://localhost:8080/v1/responses"}}
    c.delete("/addresses/ai.openai")
    assert accounts.allowed("member", "PUT", "/addresses/ai.openai") and accounts.allowed("member", "DELETE", "/addresses/x")


def test_a_tool_uses_the_changed_address(env, monkeypatch):  # noqa: F811
    from walaa.core import vault
    from walaa.tools import registry as toolkit

    seen = []

    def post(url, **kw):
        seen.append(url)
        return httpx.Response(200, json={"responses": [{"webDetection": {}}]}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "post", post)
    vault.put("vision_key", "k-123")
    addresses.set_url("google.vision", "https://vision.example.org/v9/annotate")
    toolkit.call("images", "similar", {"url": "https://example.org/cat.png"})
    assert seen == ["https://vision.example.org/v9/annotate"]
    addresses.reset("google.vision")


def test_a_new_model_address_still_checks_hugging_face_hashes(monkeypatch):
    monkeypatch.setattr(
        addresses, "mine", lambda: {"models.yolov10n": "https://huggingface.co/acme/yolo12n/resolve/v2/onnx/model.onnx"}
    )
    assert pictures.hf_file(addresses.url("models.yolov10n")) == ("acme/yolo12n", "onnx/model.onnx")
    assert pictures.hf_file("https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt") is None
