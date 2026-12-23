"""Walaa Images: pictures for a search, from the sources you choose, for Find by picture's live
search (the page shows them as a small browser card and checks them one by one).

- walaa: your own search engine of Settings → AI: SearXNG's picture results, or Brave's Image
  Search API with your key. Only your words are sent.
- google: Google Cloud Vision's Web Detection with your key (Tools → Image search). Your picture
  goes to Google, so the page asks first. Never google.com itself.

Each picture: {image (https), thumb?, url (its page), title, host, query, source, width?, height?}.
A picture already given (the same address) isn't given twice."""

import base64
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import httpx

from walaa.core import settings, vault
from walaa.core.addresses import url as address
from walaa.tools.registry import ToolError

SOURCES = {
    "walaa": "Walaa search (your search engine)",
    "google": "Google Cloud Vision (your key: the picture goes to Google)",
}
MAX_SEARCHES = 6
MAX_PER_SEARCH = 40
TIMEOUT = 20.0


def sources() -> list[str]:
    """The sources ready now."""
    from walaa.tools import images

    out = ["walaa"] if settings.search_ready() else []
    if images._key():
        out.append("google")
    return out


def _https(u) -> str:
    u = str(u or "").strip()
    return u if u.startswith("https://") and len(u) < 2000 else ""


def _host(u: str) -> str:
    return (urlsplit(u).hostname or "").removeprefix("www.")


def _size(text) -> tuple[int, int] | None:
    m = re.match(r"\s*(\d{2,5})\s*[x×]\s*(\d{2,5})", str(text or ""))
    return (int(m[1]), int(m[2])) if m else None


def _row(query, source, image, thumb, page, title, size=None) -> dict | None:
    image, thumb = _https(image), _https(thumb)
    if not image and not thumb:
        return None
    page = str(page or "").strip()
    page = page if page.startswith(("http://", "https://")) else image or thumb
    row = {
        "image": image or thumb,
        "url": page,
        "title": " ".join(re.sub(r"<[^>]+>", "", str(title or "")).split())[:200],
        "host": _host(page),
        "query": query,
        "source": source,
    }
    if thumb and thumb != row["image"]:
        row["thumb"] = thumb
    if size:
        row["width"], row["height"] = size
    return row


def walaa(query: str, count: int = 20, http=None) -> list[dict]:
    """Pictures for one search from your search engine."""
    from walaa.find.websearch import SearchError

    engine = settings.search_engine()
    client = http or httpx
    count = max(1, min(count, MAX_PER_SEARCH))
    try:
        if engine == "searxng":
            r = client.get(
                f"{settings.searxng_url()}/search",
                params={"q": query, "format": "json", "categories": "images"},
                timeout=TIMEOUT,
            )
            if r.status_code == 403:
                raise SearchError("SearXNG refused JSON answers: add “json” under search → formats in its settings.yml")
            r.raise_for_status()
            raw = [
                _row(
                    query,
                    "walaa",
                    x.get("img_src"),
                    x.get("thumbnail_src") or x.get("thumbnail"),
                    x.get("url"),
                    x.get("title"),
                    _size(x.get("resolution")),
                )
                for x in r.json().get("results", [])
                if isinstance(x, dict)
            ]
        elif engine == "brave":
            key = vault.get(settings.BRAVE_KEY)
            if not key:
                raise SearchError("add your Brave Search API key in Settings → AI → web search")
            r = client.get(
                address("search.brave.images"),
                params={"q": query, "count": min(count * 2, 100)},
                headers={"X-Subscription-Token": key, "Accept": "application/json"},
                timeout=TIMEOUT,
            )
            if r.status_code in (401, 403):
                raise SearchError("Brave didn't accept the key for pictures. Check it in Settings.")
            if r.status_code == 429:
                raise SearchError("Brave says too many searches for now. Try again later.")
            r.raise_for_status()
            raw = []
            for x in r.json().get("results", []):
                if not isinstance(x, dict):
                    continue
                props, thumb = x.get("properties") or {}, x.get("thumbnail") or {}
                w, h = props.get("width"), props.get("height")
                size = (int(w), int(h)) if isinstance(w, int) and isinstance(h, int) else None
                raw.append(_row(query, "walaa", props.get("url"), thumb.get("src"), x.get("url"), x.get("title"), size))
        else:
            raise SearchError("choose a search engine in Settings → AI")
    except httpx.HTTPError as err:
        raise ToolError("couldn't reach your search engine. Is it running, and is the internet on?") from err
    except ValueError as err:
        raise ToolError("the search engine's answer wasn't readable") from err
    except SearchError as err:
        raise ToolError(str(err)) from err
    return [x for x in raw if x][:count]


def google(picture_bytes: bytes, count: int = 20) -> list[dict]:
    """Pictures Google Cloud Vision finds for your picture: the same, parts of it, look-alikes."""
    from walaa.tools import images

    got = images.web_detection({"content": base64.b64encode(picture_bytes).decode("ascii")}, min(max(count, 1), 50))
    label = got.get("guess") or "Google Cloud Vision"
    rows = [_row(label, "google", r.get("image"), "", r.get("url"), r.get("title")) for r in got.get("results", [])]
    return [x for x in rows if x][:count]


def search(queries: list[str], want: list[str], per_search: int, picture: bytes | None = None, http=None) -> list[dict]:
    """[{query, source, images: [...], error?}]: a group per search (and one for Google), all at
    once, in the order asked; a picture is in the first group that found it only."""
    ready = sources()
    want = [s for s in dict.fromkeys(want) if s in SOURCES]
    if not want:
        raise ToolError("choose where to look for pictures: Walaa search or Google")
    for s in want:
        if s not in ready:
            raise ToolError(
                "choose a search engine in Settings → AI first"
                if s == "walaa"
                else "add your Google Cloud Vision key first, in Tools → Image search"
            )
    queries = [q.strip()[:120] for q in queries if isinstance(q, str) and q.strip()][:MAX_SEARCHES]
    jobs: list[tuple[str, str]] = [("walaa", q) for q in queries] if "walaa" in want else []
    if "google" in want:
        if picture is None:
            raise ToolError("Google needs the picture")
        jobs.insert(0, ("google", ""))
    if not jobs:
        raise ToolError("add at least one search")

    def run(job):
        source, q = job
        try:
            rows = google(picture, per_search) if source == "google" else walaa(q, per_search, http)
            return {"query": q or (rows[0]["query"] if rows else "Google"), "source": source, "images": rows}
        except ToolError as e:
            return {"query": q or "Google", "source": source, "images": [], "error": str(e)}

    with ThreadPoolExecutor(max_workers=min(6, len(jobs))) as pool:
        groups = list(pool.map(run, jobs))
    seen: set[str] = set()
    for g in groups:
        kept = []
        for r in g["images"]:
            if r["image"] not in seen:
                seen.add(r["image"])
                kept.append(r)
        g["images"] = kept
    return groups
