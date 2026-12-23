"""The web (search, read a public page) and your browser (open a site)."""

from walaa.tools.registry import Action, Tool, ToolError, register


def search_ready() -> tuple[bool, str]:
    from walaa.core import settings

    if settings.search_engine() not in ("searxng", "brave"):
        return False, "choose a search engine in Settings → AI → web search"
    return True, ""


EXTRA = ("image", "thumb", "date", "source", "duration")  # what some results also have (pictures, news, videos)


def _page(values: dict) -> int:
    try:
        return int(str(values.get("page") or 1))
    except ValueError:
        raise ToolError("the page is a number, 1 to 10") from None


def web_search(values: dict) -> list:
    """The Search page's results: rank, title, url, snippet (and image, date, source… when they have one)."""
    from walaa.find import searchengine

    found = searchengine.search(
        str(values.get("query") or ""),
        str(values.get("tab") or "all").lower(),
        _page(values),
        str(values.get("time") or "").lower(),
        str(values.get("lang") or ""),
    )
    return [
        {"rank": i, "title": r["title"], "url": r["url"], "snippet": r.get("snippet", ""), **{k: r[k] for k in EXTRA if r.get(k)}}
        for i, r in enumerate(found["results"], (found["page"] - 1) * 20 + 1)
    ]


def web_answer(values: dict) -> dict:
    """A short answer with numbered sources, written by the AI from the first results."""
    from walaa.find import searchengine

    q = str(values.get("query") or "")
    found = searchengine.search(q, "all", 1, str(values.get("time") or "").lower(), str(values.get("lang") or ""))
    read = str(values.get("read") or "yes").strip().lower() not in ("no", "false", "0", "off")
    return searchengine.answer(q, found["results"], read=read)


def tool_cards(values: dict) -> list:
    """What your tools answer for these words, like the cards on the Search page ("weather Rabat")."""
    from walaa.find import toolanswers

    q = " ".join(str(values.get("query") or "").split())[:300]
    if not q:
        raise ToolError("say what to search for")
    return toolanswers.answers(q)["answers"]


def web_read(values: dict) -> str:
    from walaa.find.websearch import read_page

    try:
        return read_page(str(values.get("url") or ""))
    except Exception as err:
        raise ToolError(f"couldn't read that page: {err}") from err


def where_to(values: dict) -> str | None:
    """The address browser.open would open, without opening it."""
    from walaa.tools import opener

    return opener.resolve(str(values.get("site") or ""))


def browser_open(values: dict) -> str:
    from walaa.tools import opener

    url = opener.resolve(str(values.get("site") or ""))
    if not url:
        raise ToolError("say a site (youtube lofi, maps café Rabat…) or an https:// address")
    return opener.open_url(url)


register(
    Tool("web", "Web", "Search the web and read public pages.", search_ready)
    .add(
        Action(
            "search",
            "search the web: title, link and a line of each result (or pictures, news, videos)",
            {
                "query": "what to look for",
                "tab": "all (the default), images, news or videos",
                "page": "which page of results, 1 to 10",
                "time": "only recent ones: day, week, month or year",
                "lang": "a language code, e.g. en, ar, fr",
            },
            web_search,
            ("query",),
            live=True,
            options={"tab": ["all", "images", "news", "videos"], "time": ["day", "week", "month", "year"]},
        )
    )
    .add(
        Action(
            "answer",
            "a short answer from the first results, with its numbered sources (the AI chosen in Settings)",
            {
                "query": "the question",
                "read": "yes (the default): also read the first pages; no: only their lines",
                "time": "only recent ones: day, week, month or year",
                "lang": "a language code, e.g. en, ar, fr",
            },
            web_answer,
            ("query",),
            kind="read",
            options={"read": ["yes", "no"], "time": ["day", "week", "month", "year"]},
        )
    )
    .add(
        Action(
            "ask_tools",
            "what your tools answer for these words (weather Rabat, wiki Casablanca), as on the Search page",
            {"query": "the words, e.g. weather Rabat"},
            tool_cards,
            ("query",),
            kind="read",
        )
    )
    .add(
        Action(
            "read",
            "read one public page: its title, address and text",
            {"url": "the https:// address"},
            web_read,
            ("url",),
            preview=lambda v: v.get("url") if str(v.get("url", "")).startswith(("http://", "https://")) else None,
        )
    )
)
register(
    Tool("browser", "Browser", "Open a site in your browser on this computer.", lambda: (True, "")).add(
        Action(
            "open",
            "open a site, or a search on it",
            {"site": "youtube lofi, maps café Rabat, https://…"},
            browser_open,
            ("site",),
            preview=where_to,
        )
    )
)
