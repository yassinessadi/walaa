"""Skills v6: “result #n of a list” instead of last time's item, “read” steps that bring
text back, the AI finding a step on a changed page, and what a run brings back."""

import json
from pathlib import Path

import pytest

from walaa.ai import core as ai
from walaa.blocs import lang as bloc
from walaa.skills import build as sk
from walaa.skills import runner, schedules

HOST = "shop.test"
CONTENT_JS = (Path(__file__).parent.parent / "extension" / "content.js").read_text(encoding="utf-8")


def click(label, index=1, role="link", tag="a", items="css=#results > li", inner="css=a"):
    return {
        "action": "click",
        "host": HOST,
        "url": f"https://{HOST}/search?q=x",
        "text": label,
        "target": {
            "tag": tag,
            "role": role,
            "label": label,
            "selectors": [f'role={role}[name="{label}"]'],
            "list": {"items": items, "inner": inner, "index": index, "size": 10},
        },
    }


def recording(*steps):
    return {
        "task": "Open the first result",
        "allowedHosts": [HOST],
        "steps": [{"action": "goto", "url": f"https://{HOST}/", "host": HOST}, *steps],
    }


# ------------------------------------------------------------------ building


def test_a_long_title_in_a_list_becomes_result_n():
    s = sk.build_skill([recording(click("Top 10 Underrated Isekai Anime 2026 | Hidden Gems", index=2))], "x")
    step = s["steps"][1]
    assert step["pick"] == {"items": "css=#results > li", "inner": "css=a", "index": 2}
    assert step["description"].startswith("Open result #2 in the list (last time: “Top 10")
    assert s["version"] == sk.SKILL_VERSION == 7


@pytest.mark.parametrize(
    "label, role",
    [("Next", "link"), ("Delete this order and everything in it", "button"), ("Send it to the whole team now", "link")],
)
def test_menus_and_risky_buttons_stay_exact(label, role):
    s = sk.build_skill([recording(click(label, role=role, tag="a" if role == "link" else "button"))], "x")
    assert "pick" not in s["steps"][1]


def test_two_recordings_decide_it():
    changed = sk.build_skill([recording(click("Blue shirt")), recording(click("Red hat"))], "x")
    assert changed["steps"][1]["pick"]["index"] == 1 and not changed["warnings"]
    same = sk.build_skill(
        [
            recording(click("A long title that was the same both times")),
            recording(click("A long title that was the same both times")),
        ],
        "x",
    )
    assert "pick" not in same["steps"][1]


def test_old_recordings_without_list_info_still_work():
    st = click("A long title of a video somewhere")
    del st["target"]["list"]
    assert "pick" not in sk.build_skill([recording(st)], "x")["steps"][1]


def read(name, label="Price"):
    return {
        "action": "read",
        "host": HOST,
        "url": f"https://{HOST}/p/1",
        "name": name,
        "text": "3 900 DH",
        "target": {"tag": "span", "label": label, "selectors": ["css=#price"]},
    }


def test_read_steps_have_a_name_and_never_ask():
    s = sk.build_skill([recording(read("Price"), read("Price"), read("حالة الطلب"))], "x")
    reads = [st for st in s["steps"] if st["action"] == "read"]
    assert [r["name"] for r in reads] == ["price", "price_2", "value"]
    assert reads[0]["description"] == "Read “Price”" and reads[2]["label"] == "حالة الطلب"
    assert sk.harmless_for_ai(reads[0])
    with pytest.raises(ValueError, match="only reads"):
        sk.set_approvals(s, {2: True})
    md = sk.to_markdown(s)
    assert "## What it brings back" in md and "- `price`: Price" in md and "{result.NAME}" in md


def test_the_ai_cannot_rename_result_n_after_last_times_item():
    s = sk.build_skill([recording(click("Top 10 Underrated Isekai Anime 2026", index=1))], "x")
    sent = ai.payload(s)["steps"][1]
    assert sent["opens"].startswith("result #1 of a list")
    out = ai.apply_review(
        s, {"variables": [], "steps": [{"n": 2, "description": "Click the Isekai video"}], "approvals": [], "summary": ""}
    )
    assert out["steps"][1]["description"].startswith("Open result #1")


def test_task_names_are_cut_between_words():
    long = "Search YouTube for new anime episodes and open the first result, then like the video please"
    cut = ai.clip_words(long, 80)
    assert len(cut) <= 80 and cut.endswith("…") and "res…" not in cut and cut.startswith("Search YouTube")
    assert ai.clip_words("short", 80) == "short"


def test_v5_skills_are_upgraded():
    assert sk.migrate({"version": 5, "steps": [], "warnings": []})["version"] == 7


# ------------------------------------------------------------------ in a real browser

LIST_PAGE = """<!doctype html><meta charset="utf-8"><input id="q" aria-label="Search">
<ul id="results">{items}</ul><p>Order status: <b id="status">{status}</b></p>
<button id="del" onclick="window.deleted = true">Delete everything</button>"""


def page_with(titles, status="Shipped"):
    items = "".join(
        f'<li><img alt=""><a href="#{i}" onclick="window.opened = this.textContent">{t}</a></li>' for i, t in enumerate(titles)
    )
    return LIST_PAGE.format(items=items, status=status)


@pytest.fixture(scope="module")
def browser():
    sync = pytest.importorskip("playwright.sync_api")
    with sync.sync_playwright() as p:
        try:
            b = p.chromium.launch(headless=True)
        except Exception as err:  # no browser installed for Playwright here
            pytest.skip(f"no Chromium: {err}")
        yield b
        b.close()


@pytest.fixture
def page(browser):
    pg = browser.new_page()
    yield pg
    pg.close()


def recorded_click(page, titles, n):
    """Click item n with the real recorder (content.js) listening, and return the step it sent."""
    page.add_init_script(
        "window.__sent = []; window.chrome = { runtime: { sendMessage: (m) => window.__sent.push(m), onMessage: { addListener() {} } } };"
    )
    page.goto("about:blank")
    page.set_content(page_with(titles))
    page.add_script_tag(content=CONTENT_JS)
    page.locator("#results a").nth(n - 1).click()
    return page.evaluate("window.__sent")[-1]["step"]


def test_the_recorder_notes_the_place_in_the_list(page):
    step = recorded_click(page, ["Alpha video about cats", "Beta video about dogs", "Gamma video about birds"], 2)
    assert step["target"]["list"] == {"items": "css=#results > li", "inner": "css=a", "index": 2, "size": 3}


def test_result_n_is_found_in_a_new_list(page):
    step = recorded_click(page, ["Alpha video about cats", "Beta video about dogs", "Gamma video about birds"], 2)
    built = sk.build_skill([recording(step | {"host": HOST})], "x")["steps"][1]
    page.set_content(page_with(["Other one", "Brand new second result", "Third", "Fourth"]))
    loc, how = runner.pick_item(page, built["pick"], timeout_s=2)
    assert "result #2" in how
    loc.click()
    assert page.evaluate("window.opened") == "Brand new second result"


def test_result_n_missing_gives_up(page):
    page.set_content(page_with(["Only one"]))
    assert runner.pick_item(page, {"items": "css=#results > li", "inner": "css=a", "index": 3}, timeout_s=0.6) == (None, None)


def test_read_text_of_an_element_and_a_box(page):
    page.set_content(page_with(["a"], status="  Out   for delivery "))
    assert runner.read_text(page.locator("#status")) == "Out for delivery"
    page.fill("#q", "ps5")
    assert runner.read_text(page.locator("#q")) == "ps5"


def test_the_ai_finds_a_moved_step_by_its_words(page):
    page.set_content(page_with(["Shoes", "Hats", "Bags"]))
    seen = {}

    def ask(system, schema, content, max_tokens=None):
        seen["menu"] = content
        number = next(int(line.split(".")[0]) for line in content.splitlines() if line[:1].isdigit() and "“Hats”" in line)
        return {"number": number, "why": "same words"}

    loc, how = runner.ai_find(page, {"action": "click", "description": "Click “Hats”", "label": "Hats"}, ask=ask)
    assert how == "found by the AI: link “Hats”"
    assert "Delete everything" not in seen["menu"]  # it is never offered a risky button
    loc.click()
    assert page.evaluate("window.opened") == "Hats"


def test_the_ai_is_never_used_on_risky_steps_or_with_a_bad_answer(page):
    page.set_content(page_with(["Shoes"]))

    def never(*a, **k):
        raise AssertionError("the AI must not be asked")

    for s in ({"risky": True}, {"needsApproval": True}, {"secret": True}):
        assert runner.ai_find(page, {"action": "click", "description": "x", **s}, ask=never) == (None, None)
    for answer in ({"number": -1, "why": ""}, {"number": 999, "why": ""}, {"oops": 1}):
        assert runner.ai_find(page, {"action": "click", "description": "x"}, ask=lambda *a, answer=answer, **k: answer) == (
            None,
            None,
        )
    # typing steps only see fields; clicks never see fields
    typing = {}

    def ask_typing(system, schema, content, max_tokens=None):
        typing["menu"] = content
        return {"number": 0, "why": ""}

    loc, how = runner.ai_find(page, {"action": "fill", "description": "Type the search"}, ask=ask_typing)
    assert "Search" in how and "Shoes" not in typing["menu"]


# ------------------------------------------------------------------ what a run brings back


def test_a_run_result_is_still_its_status(tmp_path, monkeypatch):
    monkeypatch.setattr(schedules, "RUNS", tmp_path)
    (tmp_path / "x-1797793608673.json").write_text(
        json.dumps({"read": {"price": "3 900 DH"}, "page": {"title": "PS5", "url": "https://shop.test/p"}}), encoding="utf-8"
    )
    r = schedules.results_of("x-1797793608673", "done")
    assert r == "done" and r.data["price"] == "3 900 DH" and r.data["read"] == {"price": "3 900 DH"} and r.data["title"] == "PS5"
    assert json.dumps({"s": r}) == '{"s": "done"}'
    assert schedules.results_of("missing-1797793608673", "failed").data == {"status": "failed"}


class SkillTools:
    def __init__(self, result):
        self.result, self.told = result, []

    def tell(self, text):
        self.told.append(text)

    def run_skill(self, name, values):
        return self.result


def test_a_bloc_uses_what_the_skill_read():
    result = schedules.RunResult("done", {"price": "3 900 DH", "read": {"price": "3 900 DH"}, "title": "PS5", "url": "u"})
    tools = SkillTools(result)
    r = bloc.Run(
        'run skill ps5 -> r\nif r is "done":\n  tell me "Price: {r.price} on {r.title}"', "t", {}, tools=tools, stop_event=None
    )
    status, _ = r.start()
    assert status == "done" and tools.told == ["Price: 3 900 DH on PS5"]
    tools = SkillTools(result)
    with pytest.raises(bloc.BlocError, match="brought back no “colour”"):
        bloc.Run('run skill ps5 -> r\ntell me "{r.colour}"', "t", {}, tools=tools, stop_event=None).start()


def test_right_click_read_this_records_a_read_step(page):
    page.add_init_script(
        "window.__sent = []; window.__listen = [];"
        "window.chrome = { runtime: { sendMessage: (m) => window.__sent.push(m), onMessage: { addListener: (f) => window.__listen.push(f) } } };"
        "window.prompt = (q, guess) => 'order status';"
    )
    page.goto("about:blank")
    page.set_content(page_with(["a"], status="Shipped") + '<input id="pw" type="password" value="secret">')
    page.add_script_tag(content=CONTENT_JS)
    page.click("#status", button="right")
    page.evaluate("window.__listen.forEach((f) => f({ kind: 'walaa-read-here' }))")
    step = page.evaluate("window.__sent")[-1]["step"]
    assert step["action"] == "read" and step["name"] == "order status" and step["text"] == "Shipped"
    page.click("#pw", button="right")  # never a password
    before = len(page.evaluate("window.__sent"))
    page.evaluate("window.__listen.forEach((f) => f({ kind: 'walaa-read-here' }))")
    assert len(page.evaluate("window.__sent")) == before


def test_history_shows_what_a_run_read_and_where_it_ended(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from walaa.web import server

    monkeypatch.setattr(server, "RUNS", tmp_path)
    log = {
        "skill": "ps5",
        "status": "done",
        "startedAt": "2026-12-21T10:00:00+00:00",
        "read": {"price": "6 499 DH"},
        "page": {"title": "PS5 Pro", "url": "https://shop.test/p2"},
        "endShot": "ps5-1797900000000-end.png",
        "steps": [{"n": 1, "description": "Click the offer", "result": "done", "foundBy": "found by the AI: link “PS5 Pro”"}],
    }
    (tmp_path / "ps5-1797900000000.json").write_text(json.dumps(log), encoding="utf-8")
    (tmp_path / "ps5-1797900000000-end.png").write_bytes(b"\x89PNG")
    c = TestClient(server.app, base_url="http://localhost:4317")
    run = c.get("/runs").json()[0]
    assert run["read"] == {"price": "6 499 DH"} and run["page"]["title"] == "PS5 Pro" and run["endShot"].endswith("-end.png")
    assert run["foundByAi"] == [{"n": 1, "description": "Click the offer", "how": "found by the AI: link “PS5 Pro”"}]
    assert c.get("/runs/shots/ps5-1797900000000-end.png").status_code == 200
    assert c.get("/runs/shots/..%2Fvault.json").status_code == 404
    assert c.delete("/runs/ps5-1797900000000").status_code == 200
    assert list(tmp_path.iterdir()) == []  # the picture went with the log
