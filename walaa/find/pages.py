"""Pages you gave Walaa: "Read this page for Walaa" in the Chrome extension.

You open a page yourself (a Google search, a shop's list of offers…) and press the
button. The extension sends that one page's visible text and its links to Walaa on
this computer. Nothing is read without that press, and nothing is opened for you.
Find for me can then pick offers from the page, with any AI, using only its links.

Saved in data/pages/ (the last MAX_KEPT); delete them from the Find page.
"""

import json
import re
import secrets
import time
from urllib.parse import parse_qs, urlsplit

from walaa import DATA
from walaa.core.store import read_json

PAGES = DATA / "pages"
MAX_KEPT = 30
TEXT_CHARS = 20_000  # kept per page
LINKS_KEPT = 120
ID_RE = r"^[0-9]{13}-[0-9a-f]{6}$"
# What reaches the model: small local models have ~4096 tokens of room, so links go
# as numbered lines without their (long) URLs; Walaa puts the real link back.
PROMPT_TEXT = 800
PROMPT_LINKS = 30
ADS = ("doubleclick.net", "googleadservices.com", "googlesyndication.com", "adservice.google.")


def http_url(url) -> str | None:
    url = str(url or "").strip()
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    # A Google result link can be a redirect (/url?q=…): keep where it goes.
    if parts.netloc.split(":")[0].endswith(("google.com", "google.co.ma")) or ".google." in parts.netloc:
        if parts.path == "/url":
            target = (parse_qs(parts.query).get("q") or parse_qs(parts.query).get("url") or [""])[0]
            return http_url(target) if target and "google." not in urlsplit(target).netloc else None
    return url[:2000]


def is_google_own(url: str) -> bool:
    host = urlsplit(url).netloc.lower()
    return host.startswith(
        ("google.", "www.google.", "accounts.google.", "support.google.", "maps.google.", "policies.google.")
    ) or host.endswith((".gstatic.com", "webcache.googleusercontent.com"))


def tidy(text, n) -> str:
    return " ".join(str(text or "").split())[:n]


def save(page: dict) -> dict:
    """Keep a page the extension sent. Returns its summary."""
    url = http_url(page.get("url"))
    if not url:
        raise ValueError("Only web pages (http or https) can be read.")
    on_google = ".google." in urlsplit(url).netloc or urlsplit(url).netloc.startswith("google.")
    links, seen = [], {url}
    for link in page.get("links") or []:
        if not isinstance(link, dict):
            continue
        href, text = http_url(link.get("url")), tidy(link.get("text"), 160)
        if not href or href in seen or len(text) < 3 or (on_google and is_google_own(href)):
            continue
        seen.add(href)
        image = http_url(link.get("image"))
        links.append({"text": text, "url": href, **({"image": image} if image else {})})
        if len(links) >= LINKS_KEPT:
            break
    text = "\n".join(" ".join(line.split()) for line in str(page.get("text") or "").splitlines() if line.strip())[:TEXT_CHARS]
    if not text and not links:
        raise ValueError("This page has no text Walaa can read.")
    PAGES.mkdir(parents=True, exist_ok=True)
    at = int(time.time() * 1000)
    item = {
        "id": f"{at}-{secrets.token_hex(3)}",
        "url": url,
        "title": tidy(page.get("title"), 200) or url,
        "at": at,
        "text": text,
        "links": links,
    }
    image = http_url(page.get("image"))
    if image:
        item["image"] = image
    (PAGES / f"{item['id']}.json").write_text(json.dumps(item, ensure_ascii=False, indent=1), encoding="utf-8")
    for old in sorted(PAGES.glob("*.json"))[:-MAX_KEPT]:
        old.unlink(missing_ok=True)
    return summary(item)


def summary(item: dict) -> dict:
    return {
        "id": item["id"],
        "url": item["url"],
        "title": item["title"],
        "at": item["at"],
        "links": len(item.get("links") or []),
        "chars": len(item.get("text") or ""),
    }


def list_pages() -> list:
    if not PAGES.is_dir():
        return []
    out = [read_json(f) for f in sorted(PAGES.glob("*.json"), reverse=True)]
    return [summary(p) for p in out if isinstance(p, dict) and p.get("id")]


def get(page_id: str) -> dict | None:
    import re

    if not re.match(ID_RE, page_id or ""):
        return None
    f = PAGES / f"{page_id}.json"
    return read_json(f) if f.is_file() else None


def delete(page_id: str) -> bool:
    item = get(page_id)
    if item is None:
        return False
    from walaa.core.store import to_trash

    to_trash(PAGES / f"{page_id}.json", "page", str(item.get("title") or page_id)[:80])
    return True


# Words that say nothing about WHICH product ("good condition", "pas cher", "مستعمل").
STOP = set(
    """a an the in on of for to and or with without good great best cheap cheapest cheaper used new under over
less than buy price near me my à a au aux de des du le la les en et ou pour avec sans bon bonne état etat pas cher neuf
occasion prix moins dans sur un une في من على عن مع مستعمل جديد رخيص ارخص بسعر اقل""".split()
)


def query_words(query: str) -> set[str]:
    return {w for w in re.findall(r"\w+", (query or "").lower()) if w not in STOP and (len(w) > 1 or w.isdigit())}


def own_offer(item: dict, links: list[dict]) -> dict | None:
    """A product page sells something itself: its title and its first price, as an item.
    Not when that price belongs to one of its links (then it's a list of offers)."""
    parts = urlsplit(item.get("url", ""))
    if parts.path.rstrip("/").endswith("/search") or re.search(
        r"(^|\.)(google|bing|duckduckgo|yahoo|yandex|ecosia|qwant)\.", parts.netloc
    ):
        return None  # a search page sells nothing itself
    m = PRICE_RE.search(item.get("text", "")[:4000])
    if not m:
        return None
    norm = lambda t: re.sub(r"[\s\u202f]", "", t).lower()
    if any(norm(m.group(0)) in norm(l["text"]) for l in links):
        return None
    out = {"text": f"{item['title']} {m.group(0)}", "url": item["url"]}
    if item.get("image"):
        out["image"] = item["image"]
    return out


def offers(item: dict, query: str = "") -> list[dict]:
    """What the AI chooses from, in page order: the page's own product (on a product page),
    then the links that look like offers (some words and a number, like a price); menus and
    ads left out. When some of them name what was asked for ("iphone", "13"), only those."""
    usable = [l for l in item.get("links") or [] if len(l["text"]) >= 5 and not any(a in l["url"] for a in ADS)]
    priced = [l for l in usable if price_in(l["text"])]
    if len(priced) >= 3:  # a list of offers: only the listings, no menus
        found = priced
    else:
        likely = [l for l in usable if any(c.isdigit() for c in l["text"])]
        found = likely + [l for l in usable if l not in likely]
    own = own_offer(item, usable)
    if own:
        found = [own] + found
    wanted = query_words(query)
    if wanted:
        score = lambda l: len(wanted & set(re.findall(r"\w+", l["text"].lower())))
        best = max((score(l) for l in found), default=0)
        if best:
            found = [l for l in found if score(l) >= max(1, best - 1)]
    return found[:PROMPT_LINKS]


def overlap(said: str, text: str) -> float:
    """How much of `said` comes from `text` (0 to 1), word by word."""
    a = set(re.findall(r"\w+", (said or "").lower()))
    return len(a & set(re.findall(r"\w+", (text or "").lower()))) / len(a) if a else 0.0


def listing_title(text: str) -> str:
    """A listing's own title: its text before the price."""
    m = PRICE_RE.search(text or "")
    return (text[: m.start()] if m and m.start() > 3 else text).strip(" -·|")[:140]


PRICE_RE = re.compile(r"(\d{1,3}(?:[\s\u202f.,]\d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(DH|DHS|MAD|€|EUR|\$|USD|£)(?![A-Za-z])", re.I)
CURRENCY = {"dh": "MAD", "dhs": "MAD", "mad": "MAD", "€": "EUR", "eur": "EUR", "$": "USD", "usd": "USD", "£": "GBP"}


def price_in(text: str) -> tuple[float, str] | None:
    """The first price written in a listing's text ("3 700 DH", "1.299,00 €"), so the
    price shown is the page's, not the AI's guess."""
    m = PRICE_RE.search(text or "")
    if not m:
        return None
    whole = re.sub(r"[\s\u202f.,]", "", m.group(1))
    value = float(whole) + (float(f"0.{m.group(2)}") if m.group(2) else 0)
    return value, CURRENCY[m.group(3).lower()]


def budget_of(text: str) -> float | None:
    """The highest number in "under 3500 DH" / "3000-3500", or None."""
    nums = [float(re.sub(r"[\s.,]", "", n)) for n in re.findall(r"\d{1,3}(?:[\s.,]\d{3})+|\d+", text or "")]
    return max(nums) if nums else None


def prompt_text(item: dict, items: list[dict]) -> str:
    lines = [
        f"Page: {item['title']} ({item['url']})",
        f"Page text (start): {item['text'][:PROMPT_TEXT]}",
        "",
        "Items on the page:",
    ]
    lines += [f"[{i}] {l['text']}" for i, l in enumerate(items, 1)]
    return "\n".join(lines)
