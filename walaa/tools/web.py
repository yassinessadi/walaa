"""The web (search, read a public page) and your browser (open a site)."""

from walaa.tools.registry import Action, Tool, ToolError, register


def search_ready() -> tuple[bool, str]:
    from walaa.core import settings

    if settings.search_engine() not in ("searxng", "brave"):
        return False, "choose a search engine in Settings → AI → web search"
    return True, ""


def web_search(values: dict) -> list:
    from walaa.find.websearch import SearchError, engine_results

    try:
        found = engine_results(" ".join(str(values.get("query") or "").split())[:300])
    except SearchError as err:
        raise ToolError(str(err)) from err
    return [{"rank": i, "title": r["title"], "url": r["url"], "snippet": r["snippet"]} for i, r in enumerate(found, 1)]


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
            "search the web: title, link and a line of each result",
            {"query": "what to look for"},
            web_search,
            ("query",),
            live=True,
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
