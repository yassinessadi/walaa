"""YouTube: find videos through your SearXNG (its YouTube engine), never by opening YouTube."""

import re

from walaa.tools.registry import Action, Tool, ToolError, number, register


def searxng_ready() -> tuple[bool, str]:
    from walaa.core import settings

    if settings.search_engine() != "searxng":
        return False, "turn on your SearXNG in Settings → AI → web search (YouTube search goes through it)"
    return True, ""


YOUTUBE_VIDEO = re.compile(r"^https://(www\.|m\.)?(youtube\.com/(watch\?v=|shorts/)|youtu\.be/)[\w-]{6,}")


def youtube_search(values: dict, http=None) -> list:
    """Videos for the words, from YouTube through your SearXNG (no YouTube page is opened)."""
    import httpx

    from walaa.core import settings

    count = number(values.get("count"), 10, 1, 30)
    query = " ".join(str(values.get("query") or "").split())[:200]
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
    Tool("youtube", "YouTube", "Find videos on YouTube (through your SearXNG).", searxng_ready).add(
        Action(
            "search",
            "find videos: title, link, channel and length of each",
            {"query": "what to look for", "count": "how many (1–30, 10 if left out)"},
            lambda v: youtube_search(v),
            required=("query",),
            live=True,
        )
    )
)
