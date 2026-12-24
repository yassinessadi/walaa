"""YouTube: find videos, never by opening YouTube.

Two ways, chosen by itself: with a YouTube Data API key (Tools → YouTube, or YOUTUBE_API_KEY in
.env) it asks YouTube's official API, which also gives views and likes; without one it asks your
SearXNG's YouTube engine. `via = "api"` or `via = "searxng"` picks one."""

import re

from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, number, register

YOUTUBE_KEY = "youtube_key"


def api_key() -> str:
    from walaa.core import vault

    return vault.get(YOUTUBE_KEY) or ""


def searxng_ready() -> tuple[bool, str]:
    from walaa.core import settings

    if api_key():
        return True, ""
    if settings.search_engine() != "searxng":
        return False, "add a YouTube API key here, or turn on your SearXNG in Settings → AI → web search"
    return True, ""


def duration_of(iso: str) -> str:
    """PT1H2M3S → 1:02:03, PT4M5S → 4:05."""
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return ""
    d, h, mi, s = (int(x or 0) for x in m.groups())
    h += d * 24
    return f"{h}:{mi:02}:{s:02}" if h else f"{mi}:{s:02}"


def video_id(text: str) -> str:
    """The id of a video from its link (or the id itself)."""
    text = str(text or "").strip()
    m = re.search(r"(?:v=|youtu\.be/|shorts/)([\w-]{6,20})", text)
    if m:
        return m.group(1)
    if re.fullmatch(r"[\w-]{6,20}", text):
        return text
    raise ToolError("give a YouTube link (https://www.youtube.com/watch?v=…) or a video id")


def api_get(path: str, params: dict, http=None) -> dict:
    import httpx

    key = api_key()
    if not key:
        raise ToolError("this needs a YouTube Data API key: add one in Tools → YouTube (free, from Google Cloud)")
    try:
        r = (http or httpx).get(f"{address('google.youtube')}/{path}", params={**params, "key": key}, timeout=20.0)
    except Exception as err:
        raise ToolError(f"couldn't reach YouTube ({type(err).__name__})") from err
    if r.status_code in (400, 403):
        reason = ""
        try:
            reason = r.json()["error"]["errors"][0]["reason"]
        except Exception:
            pass
        raise ToolError(
            "YouTube's daily quota is used up; it comes back tomorrow"
            if reason in ("quotaExceeded", "dailyLimitExceeded")
            else f"YouTube refused the key ({reason or r.status_code}): check it in Tools → YouTube"
        )
    if r.status_code != 200:
        raise ToolError(f"YouTube answered {r.status_code}")
    return r.json()


def details(ids: list[str], http=None) -> dict:
    """Length, views and likes of videos, by id (one request for up to 50)."""
    if not ids:
        return {}
    data = api_get("videos", {"part": "contentDetails,statistics,snippet", "id": ",".join(ids[:50])}, http)
    return {v["id"]: v for v in data.get("items", [])}


def row(rank: int, vid: str, snippet: dict, more: dict | None) -> dict:
    more = more or {}
    stats = more.get("statistics") or {}
    thumbs = snippet.get("thumbnails") or {}
    image = (thumbs.get("high") or thumbs.get("medium") or thumbs.get("default") or {}).get("url", "")
    return {
        "rank": rank,
        "title": " ".join(str(snippet.get("title") or "").split())[:200],
        "url": f"https://www.youtube.com/watch?v={vid}",
        "channel": " ".join(str(snippet.get("channelTitle") or "").split())[:100],
        "duration": duration_of((more.get("contentDetails") or {}).get("duration", "")),
        "image": image if image.startswith("https://") else "",
        "published": str(snippet.get("publishedAt") or "")[:10],
        "views": int(stats["viewCount"]) if str(stats.get("viewCount", "")).isdigit() else None,
        "likes": int(stats["likeCount"]) if str(stats.get("likeCount", "")).isdigit() else None,
    }


def api_search(query: str, count: int, order: str = "relevance", http=None) -> list:
    data = api_get(
        "search",
        {"part": "snippet", "type": "video", "q": query, "maxResults": count, "order": order, "safeSearch": "moderate"},
        http,
    )
    items = [i for i in data.get("items", []) if (i.get("id") or {}).get("videoId")]
    more = details([i["id"]["videoId"] for i in items], http)
    return [row(n, i["id"]["videoId"], i.get("snippet") or {}, more.get(i["id"]["videoId"])) for n, i in enumerate(items, 1)]


def video_info(values: dict, http=None) -> dict:
    """One video's details (official API only)."""
    vid = video_id(values.get("video"))
    found = details([vid], http).get(vid)
    if not found:
        raise ToolError("YouTube has no video with that id (or it is private)")
    out = row(1, vid, found.get("snippet") or {}, found)
    out.pop("rank")
    out["description"] = str((found.get("snippet") or {}).get("description") or "")[:2000]
    out["tags"] = ", ".join((found.get("snippet") or {}).get("tags") or [])[:500]
    return out


YOUTUBE_VIDEO = re.compile(r"^https://(www\.|m\.)?(youtube\.com/(watch\?v=|shorts/)|youtu\.be/)[\w-]{6,}")


def youtube_search(values: dict, http=None) -> list:
    """Videos for the words, from YouTube through your SearXNG (no YouTube page is opened)."""
    import httpx

    from walaa.core import settings

    count = number(values.get("count"), 10, 1, 30)
    query = " ".join(str(values.get("query") or "").split())[:200]
    via = str(values.get("via") or "").strip().lower()
    if via not in ("", "api", "searxng"):
        raise ToolError('via is "api" or "searxng" (or leave it out)')
    if via == "api" or (not via and api_key()):
        order = str(values.get("order") or "relevance").strip().lower()
        if order not in ("relevance", "date", "viewcount", "rating"):
            raise ToolError("order is relevance, date, viewCount or rating")
        return api_search(query, count, {"viewcount": "viewCount"}.get(order, order), http)
    try:
        r = (http or httpx).get(
            f"{settings.searxng_url()}/search", params={"q": query, "format": "json", "engines": "youtube"}, timeout=20.0
        )
        r.raise_for_status()
        raw = r.json().get("results", [])
    except Exception as err:
        raise ToolError(f"couldn't search YouTube through SearXNG ({type(err).__name__}). Is it running?") from err
    out, seen = [], set()
    for x in raw:
        url = str(x.get("url") or "") if isinstance(x, dict) else ""
        if not YOUTUBE_VIDEO.match(url) or url in seen:
            continue
        seen.add(url)
        image = str(x.get("thumbnail") or "")
        out.append(
            {
                "rank": len(out) + 1,
                "title": " ".join(str(x.get("title") or "").split())[:200],
                "url": url,
                "channel": " ".join(str(x.get("author") or "").split())[:100],
                "duration": str(x.get("length") or "")[:12],
                "image": image if image.startswith("https://") else "",
            }
        )
        if len(out) >= count:
            break
    return out


register(
    Tool(
        "youtube",
        "YouTube",
        "Find videos on YouTube: with its official API when you add a key (views, likes), else through your SearXNG.",
        searxng_ready,
        key={
            "name": YOUTUBE_KEY,
            "label": "YouTube Data API key (optional: views, likes, sort by date)",
            "help": "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
            "optional": True,
        },
        partly=lambda: (
            None
            if api_key()
            else {
                "why": "it searches through your SearXNG: views, likes and sorting by date need the YouTube API key",
                "works": ["search", "video"],
                "needsKey": ["order", "views", "likes"],
            }
        ),
    )
    .add(
        Action(
            "search",
            "find videos: title, link, channel and length of each (with a key: also views, likes, date)",
            {
                "query": "what to look for",
                "count": "how many (1–30, 10 if left out)",
                "order": "with a key: relevance, date, viewCount or rating",
                "via": "api or searxng (picked by itself if left out)",
            },
            lambda v: youtube_search(v),
            required=("query",),
            live=True,
        )
    )
    .add(
        Action(
            "video",
            "one video's details: title, channel, length, views, likes, date, description (needs the API key)",
            {"video": "its link or id"},
            lambda v: video_info(v),
            required=("video",),
            live=True,
        )
    )
)
