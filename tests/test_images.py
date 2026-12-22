"""Searching by a picture with Google Cloud Vision: a local picture asks first, results are rows to review."""

import httpx
import pytest

from walaa.core import vault
from walaa.find import websearch
from walaa.tools import files, images  # noqa: F401 (registers the tool)
from walaa.tools import registry as toolkit

ANSWER = {
    "responses": [
        {
            "webDetection": {
                "bestGuessLabels": [{"label": "tabby cat"}],
                "webEntities": [{"description": "Cat"}, {"score": 1}],
                "fullMatchingImages": [{"url": "https://img.example.com/cat.png"}],
                "partialMatchingImages": [{"url": "https://img.example.com/cat-crop.png"}],
                "pagesWithMatchingImages": [
                    {
                        "url": "https://blog.example.com/cats",
                        "pageTitle": "My <b>cat</b>",
                        "fullMatchingImages": [{"url": "https://img.example.com/cat.png"}],
                    }
                ],
                "visuallySimilarImages": [
                    {"url": "https://img.example.com/other.jpg"},
                    {"url": "https://img.example.com/cat.png"},
                ],
            }
        }
    ]
}


class Reply:
    def __init__(self, code, data):
        self.status_code, self.data = code, data

    def json(self):
        return self.data


@pytest.fixture
def vision(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(httpx, "post", lambda url, **kw: calls.append(kw) or Reply(200, ANSWER))
    monkeypatch.setattr(websearch, "public_url", lambda u: u)
    (tmp_path / "Pics").mkdir()
    (tmp_path / "Pics" / "cat.png").write_bytes(b"PNG")
    files.add_folder("pictures", str(tmp_path / "Pics"))
    return calls


def test_search_by_picture(vision):
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("images", "similar", {"url": "https://img.example.com/cat.png"})
    vault.put(images.KEY, "AIza-test-key-123456")
    got = toolkit.call("images", "similar", {"url": "https://img.example.com/cat.png", "count": 5})
    assert got["guess"] == "tabby cat" and got["words"] == ["Cat"]
    assert [(r["kind"], r["url"]) for r in got["results"]] == [
        ("same", "https://img.example.com/cat.png"),
        ("part", "https://img.example.com/cat-crop.png"),
        ("page", "https://blog.example.com/cats"),
        ("like", "https://img.example.com/other.jpg"),
    ]
    assert got["results"][2]["title"] == "My cat" and got["results"][2]["image"] == "https://img.example.com/cat.png"
    assert vision[0]["json"]["requests"][0]["image"] == {"source": {"imageUri": "https://img.example.com/cat.png"}}
    assert vision[0]["params"] == {"key": "AIza-test-key-123456"}


def test_a_local_picture_asks_before_it_goes_to_google(vision):
    vault.put(images.KEY, "AIza-test-key-123456")
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("images", "similar", {"path": "pictures/cat.png"})
    assert not vision
    toolkit.call("images", "similar", {"path": "pictures/cat.png"}, lambda q, owner_only=False: True)
    assert vision[0]["json"]["requests"][0]["image"] == {"content": "UE5H"}
    for values, why in [({"path": "pictures/../x.png"}, "outside"), ({"url": "http://x.example.com/a.png"}, "https")]:
        with pytest.raises(toolkit.ToolError, match=why):
            toolkit.call("images", "similar", values, lambda q, owner_only=False: True)
