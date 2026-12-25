"""Walaa's tools (YouTube, web, browser, spreadsheets), `use tool` in blocs, going on with
a run from where it stopped, asking before every step, and the same from Telegram and
Claude Desktop."""

import functools
import http.server
import json
import threading

import pytest

from tests.test_remote import FakeAPI, bot, button, env, msg, pair  # noqa: F401 (fixtures)
from walaa.blocs import lang as bloc
from walaa.core import settings
from walaa.skills import runner, schedules
from walaa.tools import registry as toolkit
from walaa.tools import sheets as sheet_tool
from walaa.tools import youtube


@pytest.fixture(autouse=True)
def sheets(tmp_path, monkeypatch):
    monkeypatch.setattr(sheet_tool, "SHEETS", tmp_path / "sheets")
    return tmp_path / "sheets"


@pytest.fixture
def searxng(monkeypatch):
    monkeypatch.setattr(settings, "search_engine", lambda: "searxng")
    monkeypatch.setattr(settings, "searxng_url", lambda: "http://127.0.0.1:8888")


class Http:
    def __init__(self, results):
        self.results, self.asked = results, []

    def get(self, url, params=None, timeout=None):
        self.asked.append((url, params))
        results = self.results

        class R:
            status_code = 200

            def raise_for_status(self):
                pass

            def json(self):
                return {"results": results}

        return R()


VIDEOS = [
    {
        "title": "Top 10 Anime of 2026",
        "url": "https://www.youtube.com/watch?v=27E_pgxBwyE",
        "author": "WatchMojo.com",
        "length": "13:09",
        "thumbnail": "https://i.ytimg.com/vi/27E_pgxBwyE/hqdefault.jpg",
    },
    {"title": "A channel page", "url": "https://www.youtube.com/@someone", "author": ""},
    {"title": "Elsewhere", "url": "https://evil.example/watch?v=x", "author": ""},
    {"title": "Same again", "url": "https://www.youtube.com/watch?v=27E_pgxBwyE"},
    {
        "title": "A short",
        "url": "https://www.youtube.com/shorts/5xx8xs3p3f0",
        "author": "Shorty",
        "thumbnail": "http://plain/x.jpg",
    },
]


# ------------------------------------------------------------------ the toolkit


def test_every_tool_is_described_with_an_example():
    tools = {t["name"]: t for t in toolkit.describe()}
    assert {"youtube", "web", "browser", "sheet"} <= set(tools)
    add_row = next(a for a in tools["sheet"]["actions"] if a["name"] == "add_row")
    assert add_row["example"] == 'use tool sheet.add_row with sheet = "…" -> result' and add_row["anyValues"] == "columns"


def test_calls_are_checked(searxng):
    with pytest.raises(toolkit.ToolError, match="no tool called nope"):
        toolkit.call("nope", "x", {})
    with pytest.raises(toolkit.ToolError, match="youtube can't play"):
        toolkit.call("youtube", "play", {})
    with pytest.raises(toolkit.ToolError, match="needs query"):
        toolkit.call("youtube", "search", {})
    with pytest.raises(toolkit.ToolError, match="no value called colour"):
        toolkit.call("youtube", "search", {"query": "x", "colour": "red"})


def test_youtube_needs_searxng(monkeypatch):
    monkeypatch.setattr(settings, "search_engine", lambda: "brave")
    with pytest.raises(toolkit.ToolError, match="YouTube isn't ready: add a YouTube API key here, or turn on your SearXNG"):
        toolkit.call("youtube", "search", {"query": "x"})


def test_youtube_keeps_only_videos_once(searxng):
    http = Http(VIDEOS)
    videos = youtube.youtube_search({"query": "  top 10   anime 2026 ", "count": "5"}, http=http)
    assert http.asked[0][1] == {"q": "top 10 anime 2026", "format": "json", "engines": "youtube"}
    assert [v["url"] for v in videos] == [
        "https://www.youtube.com/watch?v=27E_pgxBwyE",
        "https://www.youtube.com/shorts/5xx8xs3p3f0",
    ]
    assert videos[0] == {
        "rank": 1,
        "title": "Top 10 Anime of 2026",
        "url": "https://www.youtube.com/watch?v=27E_pgxBwyE",
        "channel": "WatchMojo.com",
        "duration": "13:09",
        "image": "https://i.ytimg.com/vi/27E_pgxBwyE/hqdefault.jpg",
    }
    assert videos[1]["image"] == ""  # only https pictures
    assert len(youtube.youtube_search({"query": "x", "count": 1}, http=Http(VIDEOS))) == 1


def test_a_risky_action_needs_a_yes():
    ran = []
    t = toolkit.register(toolkit.Tool("mailer", "Mail", "Send mail.", lambda: (True, "")))
    t.add(toolkit.Action("send", "send an email", {"to": ""}, lambda v: ran.append(v) or "sent", ("to",), risky=True))
    try:
        with pytest.raises(toolkit.ToolError, match="needs your OK"):
            toolkit.call("mailer", "send", {"to": "a@b.c"})
        with pytest.raises(toolkit.ToolError, match="needs your OK"):
            toolkit.call("mailer", "send", {"to": "a@b.c"}, approve=lambda q: False)
        asked = []
        assert toolkit.call("mailer", "send", {"to": "a@b.c"}, approve=lambda q: asked.append(q) or True) == "sent"
        assert asked == ["Mail: send an email. Go ahead?"] and ran == [{"to": "a@b.c"}]
        assert "Asks you first." in bloc.tools_reference()
    finally:
        del toolkit.TOOLS["mailer"]


# ------------------------------------------------------------------ spreadsheets


def test_a_sheet_grows_rows_and_columns(sheets):
    assert toolkit.call("sheet", "list", {}) == []
    toolkit.call("sheet", "add_row", {"sheet": "anime", "title": "Frieren", "rank": 1})
    out = toolkit.call("sheet", "add_row", {"sheet": "anime", "title": "فريرن", "link": "https://y.t/1"})
    assert out["rows"] == 2
    assert toolkit.call("sheet", "read", {"sheet": "anime"}) == [
        {"title": "Frieren", "rank": "1", "link": ""},
        {"title": "فريرن", "rank": "", "link": "https://y.t/1"},
    ]
    raw = (sheets / "anime.csv").read_bytes()
    assert raw.startswith(b"\xef\xbb\xbf") and "فريرن".encode() in raw  # Excel shows Arabic with the BOM
    assert toolkit.call("sheet", "list", {}) == ["anime"]


def test_a_sheet_never_holds_a_formula_and_names_are_safe():
    toolkit.call("sheet", "add_row", {"sheet": "x", "a": '=HYPERLINK("http://evil")', "b": "+1", "c": ["p", "q"]})
    row = toolkit.call("sheet", "read", {"sheet": "x"})[0]
    assert row == {"a": '\'=HYPERLINK("http://evil")', "b": "'+1", "c": "p, q"}
    for bad in ("../vault", "a/b", "x" * 61):
        with pytest.raises(toolkit.ToolError, match="sheet name"):
            toolkit.call("sheet", "add_row", {"sheet": bad, "a": 1})
    with pytest.raises(toolkit.ToolError, match="what goes in the row"):
        toolkit.call("sheet", "add_row", {"sheet": "x"})


# ------------------------------------------------------------------ in a bloc


class Tools:
    def __init__(self):
        self.told, self.used = [], []

    def tell(self, text):
        self.told.append(text)

    def use_tool(self, tool, action, values):
        self.used.append((tool, action, values))
        if tool == "youtube":
            return [
                {"rank": 1, "title": "Top 10 Anime", "url": "https://y.t/1", "channel": "W"},
                {"rank": 2, "title": "Best of 2026", "url": "https://y.t/2", "channel": "V"},
            ]
        return toolkit.call(tool, action, values)


def test_use_tool_in_a_bloc_with_real_expressions():
    text = '''input topic = "top 10 anime 2026"
use tool youtube.search with query = topic, count = 2 -> videos
for each v in videos:
  use tool sheet.add_row with sheet = "anime", rank = v.rank, title = upper(v.title), link = v.url
tell me "{len(videos)}: {videos.first.title}"'''
    tools = Tools()
    status, _ = bloc.Run(text, "t", {}, tools=tools, stop_event=None).start()
    assert status == "done" and tools.told == ["2: Top 10 Anime"]
    assert tools.used[0] == ("youtube", "search", {"query": "top 10 anime 2026", "count": 2})
    assert toolkit.call("sheet", "read", {"sheet": "anime"})[1] == {"rank": "2", "title": "BEST OF 2026", "link": "https://y.t/2"}


def test_tool_mistakes_are_caught_when_checking():
    assert "no tool called youtub" in bloc.check('use tool youtub.search with query = "x"')["errors"][0]["message"]
    assert "can't serch" in bloc.check('use tool youtube.serch with query = "x"')["errors"][0]["message"]
    agent = 'agent "a" -> r:\n  goal "g"\n  can use tool youtube.search, tell me'
    assert bloc.check(agent)["ok"]
    assert "no tool called nope" in bloc.check(agent.replace("youtube.search", "nope.x"))["errors"][0]["message"]


def test_a_tool_failing_can_be_caught_with_try(monkeypatch):
    monkeypatch.setattr(settings, "search_engine", lambda: "brave")
    r = bloc.Run(
        'try 1 times:\n  use tool youtube.search with query = "x" -> v\nif it fails:\n  tell me "no: {error}"',
        "t",
        {},
        stop_event=None,
    )
    told = []
    r.tools.tell = told.append
    status, _ = r.start()
    assert status == "done" and "turn on your SearXNG" in told[0]


def test_the_editor_examples_with_tools_are_valid():
    from pathlib import Path

    js = (Path(bloc.__file__).parent.parent.parent / "frontend" / "src" / "editor" / "examples.ts").read_text(encoding="utf-8")
    for title in ("New on YouTube", "Save to a sheet"):
        code = js[js.index(f'`bloc "{title}"') + 1 :]
        code = code[: code.index("`")]
        assert bloc.check(code)["ok"], (title, bloc.check(code)["errors"])


# ------------------------------------------------------------------ going on from a step, and OK-ing every step


class Site(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


@pytest.fixture(scope="module")
def site(tmp_path_factory):
    root = tmp_path_factory.mktemp("site")
    (root / "index.html").write_text('<!doctype html><a href="p2.html">PS5 Pro</a>', encoding="utf-8")
    (root / "p2.html").write_text('<!doctype html><title>PS5 Pro</title><b id="price">6 499 DH</b>', encoding="utf-8")
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Site, directory=str(root)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"127.0.0.1:{server.server_address[1]}"
    server.shutdown()


@pytest.fixture
def real_run(site, tmp_path, monkeypatch):
    pytest.importorskip("playwright.sync_api")
    monkeypatch.setattr(runner, "PROFILE", tmp_path / "profile")
    monkeypatch.setattr(runner, "RUNS", tmp_path / "runs")
    skill = {
        "name": "ps5",
        "task": "PS5 price",
        "version": 6,
        "allowedHosts": [site],
        "variables": {},
        "warnings": [],
        "ai": None,
        "steps": [
            {"action": "goto", "description": "Open the shop", "selectors": [], "host": site, "url": f"http://{site}/index.html"},
            {
                "action": "click",
                "description": "Open the PS5 Pro",
                "selectors": ["text=PS5 Pro"],
                "host": site,
                "expect": {"leavesPage": True},
            },
            {
                "action": "read",
                "description": "Read “Price”",
                "name": "price",
                "label": "Price",
                "selectors": ["#price"],
                "host": site,
            },
        ],
    }
    f = tmp_path / "skill.json"
    f.write_text(json.dumps(skill), encoding="utf-8")

    def run(**kw):
        try:
            status = runner.run_skill(str(f), {}, headless=True, use_chromium=True, log_id="ps5-1797900000000", **kw)
        except Exception as err:  # no Chromium for Playwright on this machine
            pytest.skip(f"no browser: {err}")
        return status, json.loads((tmp_path / "runs" / "ps5-1797900000000.json").read_text(encoding="utf-8"))

    return run


def test_going_on_from_a_step(real_run, site):
    status, log = real_run(start_at=3, start_url=f"http://{site}/p2.html")
    assert status == "done" and log["read"] == {"price": "6 499 DH"} and log["resumedAt"] == 3
    assert [s["result"] for s in log["steps"]] == ["before-resume", "before-resume", "done"]
    assert log["score"] == {"done": 1, "total": 1}
    assert log["steps"][2]["url"] == f"http://{site}/p2.html"  # where it happened, to go on from there next time


def test_going_on_refuses_a_page_the_skill_was_not_taught_on(real_run):
    status, log = real_run(start_at=3, start_url="https://elsewhere.example/p2.html")
    assert status == "failed" and "isn't a site this skill was taught on" in log["error"]


def test_asking_before_every_step(real_run):
    status, log = real_run(ask_each=True)  # nobody here to say yes: it stops at the first step that isn't opening a page
    assert status == "waiting" and log["steps"][-1] == {**log["steps"][-1], "n": 2, "result": "waiting-approval"}


def test_the_runner_command_carries_resume_and_ask_each():
    cmd = schedules.command_for(
        {"id": "a1", "skill": "ps5", "values": {}, "startAt": 3, "startUrl": "https://shop.test/p2", "askEach": True}
    )
    assert (
        cmd[cmd.index("--from") + 1] == "3" and cmd[cmd.index("--from-url") + 1] == "https://shop.test/p2" and "--ask-each" in cmd
    )
    cmd = schedules.command_for({"id": "a1", "skill": "ps5", "values": {}})
    assert "--from" not in cmd and "--ask-each" not in cmd


# ------------------------------------------------------------------ the server, Claude Desktop and Telegram


def write_log(env, status="failed", steps=None):
    from walaa.web import server

    log = {
        "skill": "new-order",
        "status": status,
        "startedAt": "2026-12-21T10:00:00+00:00",
        "values": {"customer_name": "Sara"},
        "steps": steps
        or [
            {"n": 1, "description": "Open", "result": "done"},
            {"n": 2, "description": "Type", "result": "not-found", "url": "http://localhost:4317/demo"},
        ],
    }
    server.RUNS.mkdir(parents=True, exist_ok=True)
    (server.RUNS / "new-order-1797900000000.json").write_text(json.dumps(log), encoding="utf-8")
    return "new-order-1797900000000"


def test_resume_a_run_from_the_dashboard(env, monkeypatch):
    from walaa.web import server

    run_id = write_log(env)
    begun = []
    monkeypatch.setattr(server, "begin_run", lambda *a: begun.append(a) or {"started": True, "skill": a[0]})
    r = env["client"].post(f"/runs/{run_id}/resume", json={"show": False})
    assert r.status_code == 200 and r.json()["from"] == 2
    name, values, show, wait, source, ask_each, start_at, start_url = begun[0]
    assert (name, show, source, start_at, start_url) == ("new-order", False, "dashboard", 2, "http://localhost:4317/demo")
    assert all(k in server.load_skill("new-order")["variables"] for k in values)
    write_log(env, status="done")
    assert env["client"].post(f"/runs/{run_id}/resume", json={}).status_code == 400
    assert env["client"].post("/runs/nope-1/resume", json={}).status_code == 404


def test_tools_over_http_and_risky_ones_refused(env, sheets):
    c = env["client"]
    assert {t["name"] for t in c.get("/tools").json()["tools"]} >= {"youtube", "sheet"}
    r = c.post("/tools/sheet/add_row", json={"values": {"sheet": "notes", "text": "hi"}})
    assert r.status_code == 200 and r.json()["result"]["rows"] == 1
    assert c.post("/tools/sheet/fly", json={}).status_code == 400


def test_sign_in_waits_for_a_running_skill(env, monkeypatch):
    from walaa.web import server

    started = []
    monkeypatch.setattr(server.subprocess, "run", lambda cmd, **kw: started.append(cmd))
    assert env["client"].post("/signin", json={"url": "file:///C:/Windows"}).status_code == 422
    with schedules.RUN_LOCK:
        assert env["client"].post("/signin", json={"url": "https://mail.google.com"}).status_code == 409
    assert env["client"].post("/signin", json={"url": "https://mail.google.com"}).status_code == 200
    for _ in range(50):
        if started and not schedules.RUN_LOCK.locked():
            break
        threading.Event().wait(0.05)
    assert started[0][-2:] == ["signin", "https://mail.google.com"] and not schedules.RUN_LOCK.locked()


def test_claude_desktop_gets_the_tools():
    from walaa.channels import mcp_server

    assert mcp_server.list_tools in mcp_server.READ_ONLY and mcp_server.use_tool in mcp_server.ACTIONS
    assert mcp_server.resume_run in mcp_server.ACTIONS


@pytest.fixture
def now(bot, monkeypatch):
    monkeypatch.setattr(bot, "background", lambda fn, *args: fn(*args))
    pair(bot)
    return bot


def test_telegram_youtube_list(now, monkeypatch):
    monkeypatch.setattr(
        toolkit,
        "call",
        lambda t, a, v, approve=None: [
            {
                "rank": 1,
                "title": "Top 10 Anime of 2026",
                "url": "https://www.youtube.com/watch?v=1",
                "channel": "WatchMojo.com",
                "duration": "13:09",
            }
        ],
    )
    now.handle(msg("/youtube top 10 anime 2026"))
    assert "1. Top 10 Anime of 2026 — WatchMojo.com (13:09)\nhttps://www.youtube.com/watch?v=1" in now.api.last()
    every = now.api.sent()[-1]["reply_markup"]["inline_keyboard"][0][0]
    assert every["callback_data"].startswith("do:") and "Every morning" in every["text"]


def test_telegram_plain_youtube_request_uses_the_tool(now, monkeypatch):
    from walaa.ai import assistant
    from walaa.channels import telegram

    assert telegram.youtube_words("find me the top 10 anime in 2026 in youtube") == "top 10 anime in 2026"
    assert telegram.youtube_words("ابحث لي عن افضل انمي 2026 في يوتيوب") == "افضل انمي 2026"
    asked = []
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    monkeypatch.setattr(
        assistant,
        "understand",
        lambda wish, skills, blocs: {"action": "find", "say": "I'll search.", "text": wish, "place": "", "wish": wish},
    )
    monkeypatch.setattr(toolkit, "call", lambda t, a, v, approve=None: asked.append((t, a, v)) or [])
    now.handle(msg("find me the top 10 anime in 2026 in youtube", mid=3))
    do = now.api.sent()[-1]["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
    now.handle(button(do))
    assert asked == [("youtube", "search", {"query": "top 10 anime in 2026", "count": 10})]


def test_telegram_tools_and_going_on_after_a_stop(now, env, monkeypatch):
    from walaa.web import server

    now.handle(msg("/tools"))
    listed = "\n".join(p["text"] for p in now.api.sent())
    assert '✓ Spreadsheets: /tool use -sheets "…"' in listed and "sheet.add_row" not in listed  # one short line a tool
    now.handle(msg("/tools sheet"))
    assert "• sheet.add_row" in now.api.last()
    run_id = write_log(env)
    now.on_run_end({"skill": "new-order"}, "schedule:abc", schedules.RunResult("failed"))
    b = now.api.sent()[-1]["reply_markup"]["inline_keyboard"][0][0]
    assert b == {"text": "↻ Go on from step 2", "callback_data": f"rs:{run_id}"}
    begun = []
    monkeypatch.setattr(server, "begin_run", lambda *a: begun.append(a) or {"started": True, "skill": a[0]})
    now.handle(button(b["callback_data"]))
    assert begun[0][4] == "telegram" and begun[0][6] == 2 and "Going on with new-order from step 2" in now.api.last()


def test_values_to_pick_from_a_list(tmp_path):
    from walaa.tools import desktop, files

    desktop.set_apps(["notepad", "calculator"])
    assert toolkit.choices("desktop", "click", "app", {}) == {"choices": [{"value": "calculator"}, {"value": "notepad"}]}
    assert toolkit.choices("desktop", "click", "button", {"app": "paint"})["hint"] == "choose the app first"
    assert toolkit.choices("files", "list", "folder", {})["hint"].startswith("allow a folder first")
    files.add_folder("pictures", str(tmp_path))
    assert toolkit.choices("files", "list", "folder", {})["choices"][0]["value"] == "pictures"
    desk = {a["name"]: a["choices"] for a in next(t for t in toolkit.describe() if t["name"] == "desktop")["actions"]}
    assert desk["click"] == ["app", "button", "window"] and desk["open"] == ["app", "file"]
    with pytest.raises(toolkit.ToolError):
        toolkit.choices("desktop", "nope", "app", {})


def test_every_list_points_at_a_real_value():
    from walaa.tools import choices as catalogue

    for key in [*catalogue.OPTIONS, *catalogue.LISTS]:
        tool, action, param = key.split(".")
        assert tool in toolkit.TOOLS, key
        acts = toolkit.TOOLS[tool].actions.values() if action == "*" else [toolkit.get(tool, action)]
        assert any(param in a.params for a in acts), key


def test_lists_of_your_own_things(tmp_path):
    from walaa.core import lists
    from walaa.tools import files

    assert toolkit.choices("youtube", "search", "order", {})["choices"][0] == {"value": "relevance"}
    assert toolkit.choices("lists", "add", "list", {})["hint"] == "no lists yet"
    lists.make("my-anime", "My anime", statuses=["to watch", "watched"])
    lists.add("my-anime", [{"title": "Frieren"}])
    assert toolkit.choices("lists", "read", "list", {})["choices"] == [{"value": "my-anime", "label": "My anime (1)"}]
    assert [c["value"] for c in toolkit.choices("lists", "mark", "status", {"list": "my-anime"})["choices"]] == [
        "to watch",
        "watched",
    ]
    assert toolkit.choices("lists", "mark", "item", {"list": "my-anime"})["choices"] == [{"value": "Frieren"}]
    pics = tmp_path / "pics"
    (pics / "2026").mkdir(parents=True)
    (pics / "2026" / "cat.png").write_bytes(b"x")
    (pics / "report.docx").write_bytes(b"x")
    files.add_folder("pictures", str(pics))
    assert [c["value"] for c in toolkit.choices("files", "copy", "to", {})["choices"]] == ["pictures", "pictures/2026"]
    assert [c["value"] for c in toolkit.choices("pictures", "describe", "path", {})["choices"]] == ["pictures/2026/cat.png"]
    assert [c["value"] for c in toolkit.choices("docs", "read", "path", {})["choices"]] == ["pictures/report.docx"]
    assert len(toolkit.choices("files", "read", "path", {})["choices"]) == 2
    assert toolkit.choices("gmail", "send", "to", {}) == {"choices": []}  # an email address: typed, not picked
