"""Open a site, or a search on it, in the person's own browser on this computer.

    open youtube lofi music      -> youtube.com/results?search_query=lofi+music
    open google weather rabat    -> google.com/search?q=weather+rabat
    open maps café near me       -> Google Maps search
    open https://example.com     -> that page

Used by Telegram (/open), blocs (`open "youtube lofi"`) and Ask Walaa. Walaa only opens the
page in your normal browser, as if you had typed it: it never reads, clicks or scrapes it."""

import re
import webbrowser
from urllib.parse import quote_plus, urlsplit

SITES = {
    "google": ("https://www.google.com/", "https://www.google.com/search?q={q}"),
    "youtube": ("https://www.youtube.com/", "https://www.youtube.com/results?search_query={q}"),
    "maps": ("https://www.google.com/maps", "https://www.google.com/maps/search/?api=1&query={q}"),
    "gmail": ("https://mail.google.com/", "https://mail.google.com/mail/u/0/#search/{q}"),
    "wikipedia": ("https://www.wikipedia.org/", "https://en.wikipedia.org/w/index.php?search={q}"),
    "github": ("https://github.com/", "https://github.com/search?q={q}"),
    "jumia": ("https://www.jumia.ma/", "https://www.jumia.ma/catalog/?q={q}"),
    "avito": ("https://www.avito.ma/", None),
    "amazon": ("https://www.amazon.com/", "https://www.amazon.com/s?k={q}"),
    "netflix": ("https://www.netflix.com/", "https://www.netflix.com/search?q={q}"),
    "spotify": ("https://open.spotify.com/", "https://open.spotify.com/search/{q}"),
    "whatsapp": ("https://web.whatsapp.com/", None),
    "facebook": ("https://www.facebook.com/", None),
    "instagram": ("https://www.instagram.com/", None),
    "x": ("https://x.com/", None),
    "linkedin": ("https://www.linkedin.com/", None),
    "claude": ("https://claude.ai/", None),
    "chatgpt": ("https://chatgpt.com/", None),
    "translate": ("https://translate.google.com/", "https://translate.google.com/?sl=auto&tl=en&text={q}"),
    "walaa": ("http://localhost:4317/", None),
}
ALIASES = {
    "يوتيوب": "youtube",
    "يوتوب": "youtube",
    "yt": "youtube",
    "جوجل": "google",
    "غوغل": "google",
    "قوقل": "google",
    "خرائط": "maps",
    "map": "maps",
    "google maps": "maps",
    "ويكيبيديا": "wikipedia",
    "wiki": "wikipedia",
    "جيميل": "gmail",
    "mail": "gmail",
    "twitter": "x",
    "فيسبوك": "facebook",
    "انستغرام": "instagram",
    "واتساب": "whatsapp",
    "ترجمة": "translate",
    "dashboard": "walaa",
    "ولاء": "walaa",
}
OPEN_WORDS = re.compile(r"^\s*(?:please\s+)?(?:open|go to|launch|show me|افتح|إفتح|افتحي|ouvre|ouvrir)\s+(.+)$", re.IGNORECASE)


def site_of(word: str) -> str | None:
    w = (word or "").strip().lower()
    w = ALIASES.get(w, w)
    return w if w in SITES else None


def resolve(text: str) -> str | None:
    """What to open for “youtube lofi music”, “https://…”, “github.com/x”… None if it isn't clear."""
    text = " ".join((text or "").split()).strip(" \"'")
    if not text:
        return None
    if re.match(r"https?://", text, re.IGNORECASE):
        return text if " " not in text and urlsplit(text).netloc else None
    words = text.split(" ")
    for n in (2, 1):  # "google maps x" before "google x"
        site = site_of(" ".join(words[:n]))
        if site:
            home, search = SITES[site]
            q = " ".join(words[n:]).strip()
            if q.lower().startswith(("for ", "search ")):
                q = q.split(" ", 1)[1] if " " in q else ""
            return search.format(q=quote_plus(q)) if q and search else home
    if len(words) == 1 and re.fullmatch(r"[\w-]+(\.[\w-]+)+(/\S*)?", text):  # example.com or example.com/page
        return f"https://{text}"
    return None


def wants_open(message: str) -> str | None:
    """A plain message like “open youtube lofi” or “افتح يوتيوب”: the address to open, or None."""
    m = OPEN_WORDS.match(message or "")
    return resolve(m.group(1)) if m else None


def open_url(url: str, opener=None) -> str:
    """Open an http(s) address in the default browser here. Returns it; raises ValueError otherwise."""
    parts = urlsplit(url or "")
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ValueError("only http(s) addresses can be opened")
    (opener or (lambda u: webbrowser.open(u, new=2)))(url)
    return url
