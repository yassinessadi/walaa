"""Browser engines (engines.py): one interface, and public pages read with plain HTTP first."""

import httpx
import pytest

from walaa import engines
from walaa.find import websearch

ARTICLE = "<p>" + "Le prix est de 1200 dirhams, en stock à Rabat. " * 8 + "</p>"
PAGE = (
    "<html><head><title>Bureau en bois</title><style>p{color:red}</style>"
    "<script>var secret = 'not text';</script></head>"
    f"<body><nav>Menu</nav>{ARTICLE}<p>مكتب خشبي متوفر</p></body></html>"
)


class FakeBrowser(engines.Engine):
    name, label, reads_pages = "fake", "Fake browser", True

    def __init__(self, final=None):
        self.opened, self.final = [], final

    def available(self):
        return True, ""

    def read(self, url, timeout_ms):
        self.opened.append(url)
        return "From the browser", "Text drawn by script " * 20, self.final or url

    def read_many(self, urls, timeout_ms):
        return [self.read(u, timeout_ms) for u in urls]


def client(routes: dict):
    def handle(request: httpx.Request):
        got = routes.get(str(request.url))
        if got is None:
            return httpx.Response(404, text="not found")
        return got

    return httpx.Client(transport=httpx.MockTransport(handle), follow_redirects=False)


def html(body: str, charset: str | None = "utf-8") -> httpx.Response:
    kind = "text/html" + (f"; charset={charset}" if charset else "")
    data = body.encode(charset or "utf-8")
    return httpx.Response(200, content=data, headers={"content-type": kind})


SHOP = "https://93.184.215.14/item"


def test_a_page_with_text_is_read_without_a_browser():
    browser = FakeBrowser()
    out = websearch.read_page(SHOP, http=client({SHOP: html(PAGE)}), browser=browser)
    title, address, _, text = out.split("\n", 3)
    assert (title, address) == ("Bureau en bois", SHOP)
    assert "1200 dirhams" in text and "مكتب خشبي متوفر" in text  # Arabic kept
    assert "secret" not in text and "color:red" not in text  # scripts and styles aren't text
    assert browser.opened == []


def test_a_page_drawn_by_script_opens_the_browser():
    browser = FakeBrowser()
    empty = '<html><head><title>App</title></head><body><div id="root"></div><noscript>Enable JavaScript</noscript></body></html>'
    out = websearch.read_page(SHOP, http=client({SHOP: html(empty)}), browser=browser)
    assert out.startswith("From the browser\n") and browser.opened == [SHOP]


@pytest.mark.parametrize(
    "answer", [httpx.Response(403, text="no"), httpx.Response(200, content=b"%PDF", headers={"content-type": "application/pdf"})]
)
def test_a_refused_request_or_a_file_opens_the_browser(answer):
    browser = FakeBrowser()
    websearch.read_page(SHOP, http=client({SHOP: answer}), browser=browser)
    assert browser.opened == [SHOP]


def test_a_redirect_to_this_computer_is_refused_before_any_request():
    seen = []

    def handle(request):
        seen.append(str(request.url))
        return httpx.Response(302, headers={"location": "http://127.0.0.1:4317/settings"})

    http = httpx.Client(transport=httpx.MockTransport(handle), follow_redirects=False)
    browser = FakeBrowser()
    with pytest.raises(websearch.SearchError, match="this computer or your home network"):
        websearch.read_page(SHOP, http=http, browser=browser)
    assert seen == [SHOP] and browser.opened == []


def test_a_public_redirect_is_followed():
    other = "https://93.184.215.14/new-item"
    routes = {SHOP: httpx.Response(301, headers={"location": "/new-item"}), other: html(PAGE)}
    out = websearch.read_page(SHOP, http=client(routes), browser=FakeBrowser())
    assert out.startswith("Bureau en bois\n")


def test_the_charset_in_a_meta_tag_is_used():
    body = f'<html><head><meta charset="windows-1256"><title>متجر</title></head><body>{ARTICLE}<p>مكتب</p></body></html>'
    answer = httpx.Response(200, content=body.encode("windows-1256"), headers={"content-type": "text/html"})
    out = websearch.read_page(SHOP, http=client({SHOP: answer}), browser=FakeBrowser())
    assert out.startswith("متجر\n") and "مكتب" in out


def test_the_browser_landing_on_this_computer_is_refused():
    browser = FakeBrowser(final="http://192.168.1.1/")
    with pytest.raises(websearch.SearchError, match="home network"):
        websearch.read_page(SHOP, http=client({}), browser=browser)


def test_search_results_open_the_browser_only_for_pages_without_text():
    a, b = "https://93.184.215.14/a", "https://93.184.215.14/b"
    results = [{"url": a, "snippet": "A"}, {"url": b, "snippet": "B"}, {"url": "http://localhost/x", "snippet": "C"}]
    browser = FakeBrowser()
    websearch.read_pages(results, http=client({a: html(PAGE)}), browser=browser)
    assert "1200 dirhams" in results[0]["text"]
    assert results[1]["text"].startswith("Text drawn by script")
    assert results[2]["text"] == ""  # never this computer
    assert browser.opened == [b]


def test_two_engines_and_how_a_run_picks_one():
    assert set(engines.ENGINES) == {"background", "chrome"}
    assert engines.for_run(False).name == "background" and engines.for_run(True).name == "chrome"
    assert engines.page_reader().name == "background"
    with pytest.raises(engines.EngineError):
        engines.get("firefox")


def test_each_engine_calls_the_same_code_as_before(monkeypatch):
    from walaa.skills import chrome, runner

    seen = {}
    monkeypatch.setattr(runner, "run_skill", lambda *a, **kw: seen.setdefault("background", (a, kw)) and "done")
    monkeypatch.setattr(chrome, "run_in_chrome", lambda *a, **kw: seen.setdefault("chrome", (a, kw)) and "done")
    engines.get("background").run_skill("s", {"x": "1"}, headless=True, start_at=3, wait_approvals_s=60)
    engines.get("chrome").run_skill("s", {"x": "1"}, wait_approvals_s=60, source="schedule:1", teach_after=2)
    a, kw = seen["background"]
    assert a == ("s", {"x": "1"}, True, False, False) and kw["start_at"] == 3 and kw["wait_approvals_s"] == 60
    a, kw = seen["chrome"]
    assert a == ("s", {"x": "1"}) and kw == {"wait_approvals_s": 60, "source": "schedule:1", "log_id": None, "teach_after": 2}


def test_my_chrome_says_when_it_can_not_run(monkeypatch):
    from walaa.core import extension

    monkeypatch.setattr(extension, "status", lambda: {"installed": None, "connected": False})
    assert engines.get("chrome").available() == (False, "The Walaa extension isn't in your Chrome yet")
    monkeypatch.setattr(extension, "status", lambda: {"installed": "0.12.6", "connected": False})
    assert not engines.get("chrome").available()[0]
    monkeypatch.setattr(extension, "status", lambda: {"installed": "0.12.6", "connected": True})
    assert engines.get("chrome").available() == (True, "")
