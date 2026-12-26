"""Browser engines: where a skill runs and how a page is read, behind one interface.

Two engines today:
- "background": Walaa's own browser (Playwright), on screen or hidden. It works with nobody at the
  computer and on a server, and it reads pages in a fresh profile (no cookies, no sign-ins).
- "chrome": your own Chrome, through the Walaa extension (skills/chrome.py), with your own sessions.
  It only runs skills: reading a public page needs no browser of yours.

Each engine only says what it can do and calls the code that does it; picking an engine never
changes what a run does. A public page is read with plain HTTP first (read_public): a browser
opens only when that gives no text (a page that is drawn by script, or that refuses the request).
"""

from __future__ import annotations

import importlib.util
import re

from walaa import __version__

READ_TIMEOUT_S = 12.0
MAX_HTML = 3_000_000  # bytes of a page read with HTTP (more is cut)
ENOUGH_TEXT = 200  # characters: less means the page needs a browser to show its text
MAX_REDIRECTS = 5
# Says honestly what it is. A site that refuses it (Wikipedia asks for a contact link) is read in
# the browser instead; never pretend to be a person's browser.
USER_AGENT = f"Walaa/{__version__} (a personal assistant reading one page its user asked for)"
SKIP_FILES = re.compile(r".*\.(png|jpe?g|gif|webp|svg|mp4|webm|woff2?|ttf)(\?.*)?$")


class EngineError(Exception):
    """An engine can't do this here (not installed, Chrome closed…), said plainly."""


class Engine:
    name = ""
    label = ""
    reads_pages = False

    def available(self) -> tuple[bool, str]:
        """(can it work now, why not)."""
        raise NotImplementedError

    def run_skill(self, name: str, overrides: dict, **opts) -> str:
        """Run a skill: done / stopped / failed / waiting."""
        raise NotImplementedError

    def read(self, url: str, timeout_ms: int) -> tuple[str, str, str]:
        """(title, visible text, the address it ended on) of one public page."""
        raise EngineError(f"{self.label} doesn't read pages")

    def read_many(self, urls: list, timeout_ms: int) -> list:
        """[(title, text, address) or None when that page didn't open], one browser for all."""
        out = []
        for u in urls:
            try:
                out.append(self.read(u, timeout_ms))
            except EngineError:
                out.append(None)
        return out


class Background(Engine):
    """Walaa's own browser (Playwright)."""

    name = "background"
    label = "Background browser"
    reads_pages = True

    def available(self) -> tuple[bool, str]:
        if importlib.util.find_spec("playwright") is None:
            return False, "The background browser isn't installed"
        return True, ""

    def run_skill(self, name: str, overrides: dict, **opts) -> str:
        from walaa.skills.runner import run_skill

        return run_skill(
            name,
            overrides,
            opts.get("headless", False),
            opts.get("dry_run", False),
            opts.get("use_chromium", False),
            wait_approvals_s=opts.get("wait_approvals_s", 0),
            source=opts.get("source", "cli"),
            log_id=opts.get("log_id"),
            start_at=opts.get("start_at", 1),
            start_url=opts.get("start_url"),
            ask_each=opts.get("ask_each", False),
            teach_after=opts.get("teach_after"),
            test=opts.get("test", False),
            show_step=opts.get("show_step"),
        )

    def _open(self, pw):
        browser = pw.chromium.launch(headless=True)
        context = browser.new_context()  # a fresh, empty profile: no cookies, no sign-ins
        # Pages are only read: skip images, video and fonts so it's quick on a laptop.
        context.route(SKIP_FILES, lambda route: route.abort())
        return browser, context.new_page()

    def read(self, url: str, timeout_ms: int) -> tuple[str, str, str]:
        return self.read_many([url], timeout_ms, settle_ms=1200, raise_errors=True)[0]

    def read_many(self, urls: list, timeout_ms: int, settle_ms: int = 600, raise_errors: bool = False) -> list:
        from playwright.sync_api import Error as PlaywrightError
        from playwright.sync_api import sync_playwright

        out = []
        with sync_playwright() as pw:
            browser, page = self._open(pw)
            try:
                for u in urls:
                    try:
                        page.goto(u, wait_until="domcontentloaded", timeout=timeout_ms)
                        page.wait_for_timeout(settle_ms)  # let a little script-made text appear
                        text = page.evaluate("document.body ? document.body.innerText : ''")
                        out.append((page.title(), text, page.url))
                    except PlaywrightError as err:
                        if raise_errors:
                            raise EngineError(f"the page didn't open: {str(err).splitlines()[0][:120]}") from err
                        out.append(None)
            finally:
                browser.close()
        return out


class MyChrome(Engine):
    """Your own Chrome, through the Walaa extension (skills/chrome.py)."""

    name = "chrome"
    label = "My Chrome"

    def available(self) -> tuple[bool, str]:
        from walaa.core import extension

        st = extension.status()
        if not st.get("installed"):
            return False, "The Walaa extension isn't in your Chrome yet"
        if not st.get("connected"):
            return False, "Chrome is closed, or the Walaa extension can't reach Walaa"
        return True, ""

    def run_skill(self, name: str, overrides: dict, **opts) -> str:
        from walaa.skills.chrome import run_in_chrome

        return run_in_chrome(
            name,
            overrides,
            wait_approvals_s=opts.get("wait_approvals_s", 30 * 60),
            source=opts.get("source", "cli"),
            log_id=opts.get("log_id"),
            teach_after=opts.get("teach_after"),
            test=opts.get("test", False),
            show_step=opts.get("show_step"),
            ask_each=opts.get("ask_each", False),
        )


ENGINES: dict[str, Engine] = {e.name: e for e in (Background(), MyChrome())}


def get(name: str) -> Engine:
    if name not in ENGINES:
        raise EngineError(f"There's no engine called {name}: {', '.join(ENGINES)}")
    return ENGINES[name]


def for_run(in_chrome: bool) -> Engine:
    """The engine a run asked for: today a run says "in my Chrome" or not."""
    return get("chrome" if in_chrome else "background")


CHOICES = ("auto", "chrome", "background")


def engine_of(skill: dict) -> str:
    """A skill's engine: auto, chrome or background. Skills made before engines existed say none,
    and keep running where they always did: the background browser."""
    e = skill.get("engine")
    return e if e in CHOICES else "background"


def needs_account(skill: dict) -> bool:
    """Does the skill use your account on its site? You say so on the skill's page; without that, a
    step only you type (a password, a code) means yes."""
    if isinstance(skill.get("needsAccount"), bool):
        return skill["needsAccount"]
    return any(s.get("secret") for s in skill.get("steps", []))


def choose(skill: dict, asked: str | None = None, resume: bool = False) -> tuple[Engine, str]:
    """(the engine for this run, a line that says why when it isn't the obvious one).

    asked: what this run asked for (Run in my Chrome…); else the skill's engine. Auto prefers your
    Chrome; when Chrome is closed it uses the background browser and says so, but never for a skill
    that uses your account: then it stops and says why. Raises EngineError with a plain reason."""
    want = asked if asked in CHOICES else engine_of(skill)
    chrome, background = get("chrome"), get("background")
    if want == "background":
        ok, why = background.available()
        if not ok:
            raise EngineError(f"{why}. Run it in your Chrome instead, or install it (setup).")
        return background, ""
    if want == "chrome":
        if resume:
            raise EngineError("Going on from a step only works in the background browser for now.")
        ok, why = chrome.available()
        if not ok and asked != "chrome":  # a run you start now waits for Chrome to pick it up
            raise EngineError(f"{why}. Open Chrome, then run it again.")
        return chrome, ""
    # auto
    if resume:
        ok, why = background.available()
        if ok:
            return background, "Going on from a step: in the background browser."
        raise EngineError(f"{why}: I can't go on from a step without it.")
    ok, why = chrome.available()
    if ok:
        return chrome, ""
    if needs_account(skill):
        raise EngineError(
            f"{why}. This task uses your account on {', '.join(skill.get('allowedHosts') or ['its site'])}, "
            "so I didn't switch to the background browser. Open Chrome, then run it again."
        )
    ok2, why2 = background.available()
    if not ok2:
        raise EngineError(f"{why}, and {why2[0].lower() + why2[1:]}.")
    return background, f"{why}: running it in the background browser instead."


def page_reader() -> Engine:
    """The engine that opens a page when plain HTTP isn't enough."""
    return get("background")


# ------------------------------------------------------------------ plain HTTP first


def _visible_text(html: str) -> tuple[str, str]:
    """(title, visible text) of an HTML page, with the standard library only."""
    from html.parser import HTMLParser

    hidden = {"script", "style", "noscript", "template", "svg", "head", "iframe", "object"}
    blocks = {
        "p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article",
        "header", "footer", "nav", "main", "aside", "ul", "ol", "table", "form", "blockquote", "pre", "dd", "dt",
    }  # fmt: skip

    class Reader(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.depth, self.in_title, self.title, self.parts = 0, False, [], []

        def handle_starttag(self, tag, attrs):
            if tag == "title":
                self.in_title = True
            elif tag in hidden:
                self.depth += 1
            elif tag in blocks:
                self.parts.append("\n")

        def handle_endtag(self, tag):
            if tag == "title":
                self.in_title = False
            elif tag in hidden:
                self.depth = max(0, self.depth - 1)
            elif tag in blocks:
                self.parts.append("\n")

        def handle_data(self, data):
            if self.in_title:
                self.title.append(data)
            elif not self.depth:
                self.parts.append(data)

    r = Reader()
    try:
        r.feed(html)
        r.close()
    except Exception:  # noqa: BLE001 - a broken page: keep what was read
        pass
    return " ".join("".join(r.title).split()), "".join(r.parts)


def _charset(r, body: bytes) -> str:
    """The page's encoding: the header's, else its <meta charset>, else UTF-8."""
    import codecs

    found = r.charset_encoding
    if not found:
        m = re.search(rb"""<meta[^>]+charset=["']?([\w-]+)""", body[:4096], re.I)
        found = m.group(1).decode("ascii") if m else "utf-8"
    try:
        return codecs.lookup(found).name
    except LookupError:
        return "utf-8"


def read_http(url: str, is_public, http=None, timeout_s: float = READ_TIMEOUT_S) -> tuple[str, str, str] | None:
    """(title, visible text, final address) with a plain HTTP request, or None when a browser is
    needed: the request failed or was refused, it isn't a web page, or it has (almost) no text.

    Every redirect is checked with is_public first, so it never reaches this computer or the home
    network. Raises EngineError only when a redirect points there."""
    import httpx

    client = http or httpx.Client(timeout=timeout_s, follow_redirects=False, headers={"User-Agent": USER_AGENT})
    try:
        current = url
        for _ in range(MAX_REDIRECTS + 1):
            with client.stream("GET", current) as r:
                if r.is_redirect:
                    nxt = is_public(str(r.url.join(r.headers.get("location", ""))))
                    if not nxt:
                        raise EngineError("the page sent me to an address on this computer or your home network")
                    current = nxt
                    continue
                kind = r.headers.get("content-type", "").lower()
                if r.status_code != 200 or not ("html" in kind or kind.startswith("text/plain")):
                    return None
                body = b""
                for chunk in r.iter_bytes():
                    body += chunk
                    if len(body) > MAX_HTML:
                        break
                text = body.decode(_charset(r, body), errors="replace")
                title, visible = _visible_text(text) if "html" in kind else ("", text)
                if len(" ".join(visible.split())) < ENOUGH_TEXT:
                    return None
                return title, visible, current
        return None  # too many redirects: let the browser try
    except httpx.HTTPError:
        return None
    finally:
        if http is None:
            client.close()


def refused(skill: dict, log_id: str | None, source: str, reason: str, test: bool = False) -> None:
    """A run that couldn't start (no engine for it): its log says why, in History, like any run."""
    import json
    import time
    from datetime import UTC, datetime

    from walaa import RUNS

    if not (log_id and re.fullmatch(rf"{re.escape(skill['name'])}-\d{{10,16}}", log_id)):
        log_id = f"{skill['name']}-{int(time.time() * 1000)}"
    now = datetime.now(UTC).isoformat()
    log = {"skill": skill["name"], "source": source, "startedAt": now, "endedAt": now, "steps": [], "status": "failed"}
    log.update(error=reason, score={"done": 0, "total": sum(1 for x in skill.get("steps", []) if not x.get("skip"))})
    if test:  # the Try page shows why the test couldn't start
        from walaa.skills import testrun

        testrun.summary(skill, log, {})
    RUNS.mkdir(parents=True, exist_ok=True)
    (RUNS / f"{log_id}.json").write_text(json.dumps(log, indent=2, ensure_ascii=False), encoding="utf-8")
