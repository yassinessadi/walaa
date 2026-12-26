"""Web search for a local model.

A local model can't browse, so Walaa does it: it asks a search engine that offers
programmatic access (your own SearXNG, or the Brave Search API with your key), then
reads the first few result pages: with plain HTTP first, and in a hidden browser (the
background engine, see engines.py) only for a page that gives no text that way. The model gets those results as data and writes the answer, using
only links found here.

Privacy: this is off until you turn it on in Settings. When on, your search words go to
the search engine you chose and the pages it finds are opened, in a fresh browser with no
cookies and not your Walaa browser profile (so no sign-ins). Nothing else of yours is sent.
"""

import re
from urllib.parse import urlsplit

import httpx

from walaa.core import settings, vault
from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses

ENGINES = {"searxng": "SearXNG (your own)", "brave": "Brave Search API"}
MAX_RESULTS = 8  # search results kept
PAGES_TO_READ = 3  # of those, how many pages are opened and read
PAGE_CHARS = 1500  # text kept per page (local models have small context windows)
PAGE_TIMEOUT_MS = 12_000


class SearchError(Exception):
    pass


def http_url(url: str) -> str | None:
    url = (url or "").strip()
    parts = urlsplit(url)
    return url if parts.scheme in ("http", "https") and parts.netloc else None


def engine_results(query: str, http=None, category: str = "", limit: int = MAX_RESULTS) -> list[dict]:
    """[{title, url, snippet, image?}] from the engine chosen in Settings. category "images" asks
    SearXNG for its picture results (Brave's web results already carry thumbnails)."""
    engine = settings.search_engine()
    client = http or httpx
    try:
        if engine == "searxng":
            base = settings.searxng_url()
            r = client.get(
                f"{base}/search",
                params={"q": query, "format": "json", **({"categories": category} if category else {})},
                timeout=20.0,
            )
            if r.status_code == 403:
                raise SearchError("SearXNG refused JSON answers: add “json” under search → formats in its settings.yml")
            r.raise_for_status()
            raw = [
                (x.get("title"), x.get("url"), x.get("content"), x.get("thumbnail") or x.get("img_src"))
                for x in r.json().get("results", [])
                if isinstance(x, dict)
            ]
        elif engine == "brave":
            key = vault.get(settings.BRAVE_KEY)
            if not key:
                raise SearchError("add your Brave Search API key in Settings → AI → web search")
            r = client.get(
                address("search.brave"),
                params={"q": query, "count": MAX_RESULTS},
                headers={"X-Subscription-Token": key, "Accept": "application/json"},
                timeout=20.0,
            )
            if r.status_code in (401, 403):
                raise SearchError("Brave didn't accept the key. Check it in Settings.")
            if r.status_code == 429:
                raise SearchError("Brave says too many searches for now. Try again later.")
            r.raise_for_status()
            raw = [
                (x.get("title"), x.get("url"), x.get("description"), (x.get("thumbnail") or {}).get("src"))
                for x in (r.json().get("web") or {}).get("results", [])
                if isinstance(x, dict)
            ]
        else:
            raise SearchError("choose a search engine for the local model in Settings → AI")
    except httpx.HTTPError as err:
        where = settings.searxng_url() if engine == "searxng" else "Brave"
        raise SearchError(f"couldn't reach {where}. Is it running, and is the internet on?") from err
    except ValueError as err:
        raise SearchError("the search engine's answer wasn't readable") from err
    out, seen = [], set()
    for title, url, snippet, image in raw:
        url = http_url(url)
        if url and url not in seen:
            seen.add(url)
            found = {
                "title": tidy(title, 200),
                "url": url,
                "snippet": tidy(re.sub(r"<[^>]+>", "", snippet or ""), 300),
                "text": "",
            }
            image = http_url(image) if isinstance(image, str) else None
            if image and image.startswith("https://"):
                found["image"] = image
            out.append(found)
        if len(out) >= limit:
            break
    return out


def tidy(text: str, limit: int) -> str:
    text = re.sub(r"[ \t\r\f\v]+", " ", text or "")
    text = re.sub(r"\n\s*\n+", "\n", text).strip()
    return text[:limit]


def search(query: str, read: int = PAGES_TO_READ, http=None, reader=None) -> list[dict]:
    """[{title, url, snippet, text}], best first; `text` is filled for the first `read` results.

    Raises SearchError with a plain reason.
    """
    query = " ".join(str(query or "").split())[:300]
    if not query:
        raise SearchError("there's nothing to search for")
    results = engine_results(query, http=http)
    if not results:
        raise SearchError("the search found nothing. Try other words.")
    (reader or read_pages)(results[:read])
    return results


def read_pages(results: list[dict], http=None, browser=None):
    """Keep each page's visible text: plain HTTP first, then one fresh hidden browser (no cookies,
    no sign-ins) for the pages that gave no text that way. A page that fails keeps its snippet."""
    from walaa import engines

    missing = []
    for r in results:
        url = public_url(r["url"])
        got = None
        if url:
            try:
                got = engines.read_http(url, public_url, http=http)
            except engines.EngineError:
                url = None  # it sends you to this computer or the home network: not read at all
        if got:
            r["text"] = tidy(got[1], PAGE_CHARS)
        else:
            r["text"] = ""
            if url:
                missing.append((r, url))
    if not missing:
        return
    reader = browser or engines.page_reader()
    for (r, _), got in zip(missing, reader.read_many([u for _, u in missing], PAGE_TIMEOUT_MS), strict=True):
        if got and public_url(got[2]):
            r["text"] = tidy(got[1], PAGE_CHARS)


READ_CHARS = 20_000  # "read page" in a bloc keeps more: you asked for that one page


def public_url(url: str) -> str | None:
    """An http(s) address on the internet: never this computer or the home network
    (a bloc must not reach Walaa itself, the router or other devices)."""
    import ipaddress
    import socket

    url = http_url(url)
    if not url:
        return None
    host = (urlsplit(url).hostname or "").lower()
    if not host or host == "localhost" or host.endswith((".localhost", ".local", ".lan", ".internal", ".home")):
        return None
    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(host, None)}
    except (socket.gaierror, UnicodeError):
        return url  # can't resolve here: the browser will say the page didn't open
    for a in addresses:
        ip = ipaddress.ip_address(a.split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return None
    return url


def read_page(url: str, opener=None, http=None, browser=None) -> str:
    """One page's title, address and visible text: plain HTTP first, a fresh hidden browser (no
    cookies, no sign-ins) only when that gives no text. opener(url) -> (title, text) replaces both."""
    from walaa import engines

    clean = public_url(url)
    if not clean:
        raise SearchError(
            f"“{(url or '')[:80]}” isn't a public web address (it must start with https:// and not be this computer or your home network)"
        )
    if opener and http is None:
        title, text = opener(clean)
    else:
        try:
            got = engines.read_http(clean, public_url, http=http)
            if not got:
                if opener:
                    got = (*opener(clean), clean)
                else:
                    got = (browser or engines.page_reader()).read(clean, PAGE_TIMEOUT_MS * 2)
                    if not public_url(got[2]):
                        raise SearchError("the page sent me to an address on this computer or your home network")
        except engines.EngineError as err:
            raise SearchError(str(err)) from err
        title, text = got[0], got[1]
    return f"{(title or '').strip()}\n{clean}\n\n{tidy(text or '', READ_CHARS)}"
