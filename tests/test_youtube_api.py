"""YouTube with the official Data API key; SearXNG without one."""

import pytest

from walaa.core import vault
from walaa.tools import registry as toolkit
from walaa.tools import youtube


class Resp:
    def __init__(self, data, status=200):
        self.data, self.status_code = data, status

    def json(self):
        return self.data

    def raise_for_status(self):
        pass


class FakeYouTube:
    def __init__(self, status=200, reason=""):
        self.calls, self.status, self.reason = [], status, reason

    def get(self, url, params=None, timeout=None):
        self.calls.append((url, dict(params or {})))
        if self.status != 200:
            return Resp({"error": {"errors": [{"reason": self.reason}]}}, self.status)
        if url.endswith("/search"):
            return Resp(
                {
                    "items": [
                        {
                            "id": {"videoId": "abc123def45"},
                            "snippet": {"title": "Top 10  anime", "channelTitle": "Ani", "publishedAt": "2026-03-01T10:00:00Z"},
                        },
                        {"id": {"kind": "youtube#channel"}, "snippet": {"title": "a channel"}},
                    ]
                }
            )
        return Resp(
            {
                "items": [
                    {
                        "id": "abc123def45",
                        "snippet": {
                            "title": "Top 10  anime",
                            "channelTitle": "Ani",
                            "description": "the list",
                            "tags": ["anime"],
                        },
                        "contentDetails": {"duration": "PT1H2M3S"},
                        "statistics": {"viewCount": "1200", "likeCount": "45"},
                    }
                ]
            }
        )


def test_durations_and_ids():
    assert youtube.duration_of("PT1H2M3S") == "1:02:03"
    assert youtube.duration_of("PT4M5S") == "4:05"
    assert youtube.duration_of("P1DT1M") == "24:01:00"
    assert youtube.duration_of("nope") == ""
    assert youtube.video_id("https://www.youtube.com/watch?v=abc123def45&t=3") == "abc123def45"
    assert youtube.video_id("https://youtu.be/abc123def45") == "abc123def45"
    with pytest.raises(toolkit.ToolError):
        youtube.video_id("https://example.com")


def test_search_uses_the_api_when_there_is_a_key(monkeypatch):
    monkeypatch.setattr(youtube, "api_key", lambda: "KEY")
    http = FakeYouTube()
    out = youtube.youtube_search({"query": "top anime", "count": 5, "order": "viewCount"}, http)
    assert out == [
        {
            "rank": 1,
            "title": "Top 10 anime",
            "url": "https://www.youtube.com/watch?v=abc123def45",
            "channel": "Ani",
            "duration": "1:02:03",
            "image": "",
            "published": "2026-03-01",
            "views": 1200,
            "likes": 45,
        }
    ]
    search = http.calls[0][1]
    assert search["order"] == "viewCount" and search["maxResults"] == 5 and search["key"] == "KEY" and search["type"] == "video"
    assert http.calls[1][1]["id"] == "abc123def45"  # one request for the details of all


def test_without_a_key_it_still_uses_searxng(monkeypatch):
    monkeypatch.setattr(youtube, "api_key", lambda: "")
    http = FakeYouTube()
    http.get = lambda url, params=None, timeout=None: Resp(
        {"results": [{"url": "https://www.youtube.com/watch?v=zzzzzz1", "title": "x"}]}
    )
    assert youtube.youtube_search({"query": "x"}, http)[0]["url"] == "https://www.youtube.com/watch?v=zzzzzz1"
    with pytest.raises(toolkit.ToolError, match="needs a YouTube Data API key"):
        youtube.youtube_search({"query": "x", "via": "api"}, http)


def test_quota_and_refused_keys_are_said_plainly(monkeypatch):
    monkeypatch.setattr(youtube, "api_key", lambda: "KEY")
    with pytest.raises(toolkit.ToolError, match="quota"):
        youtube.youtube_search({"query": "x"}, FakeYouTube(403, "quotaExceeded"))
    with pytest.raises(toolkit.ToolError, match="refused the key"):
        youtube.youtube_search({"query": "x"}, FakeYouTube(400, "keyInvalid"))


def test_video_details(monkeypatch):
    monkeypatch.setattr(youtube, "api_key", lambda: "KEY")
    v = youtube.video_info({"video": "https://youtu.be/abc123def45"}, FakeYouTube())
    assert v["views"] == 1200 and v["description"] == "the list" and v["tags"] == "anime" and "rank" not in v


def test_the_key_is_a_tool_key_and_reads_from_env(monkeypatch):
    assert toolkit.TOOLS["youtube"].key["name"] == "youtube_key"
    assert vault.env_name("youtube_key") == "YOUTUBE_API_KEY"
    monkeypatch.setenv("YOUTUBE_API_KEY", "from-env")
    assert youtube.api_key() == "from-env"
    assert toolkit.TOOLS["youtube"].status() == (True, "")
