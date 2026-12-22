"""Review (you check and change what Walaa found before it goes on), lists and notes."""

import threading
import time

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.core import approvals, lists, review
from walaa.tools import registry as toolkit

TOP = [
    {"rank": 1, "title": "Frieren", "score": 9.1, "url": "https://anilist.co/1"},
    {"rank": 2, "title": "Dandadan", "score": 8.7, "url": "https://anilist.co/2"},
    {"rank": 3, "title": "Boring show", "score": 6.0, "url": "https://anilist.co/3"},
]


def answer(decision, edited=None, times=1):
    """Answer the next pending question(s) like a person in the dashboard would."""

    def go():
        for _ in range(times):
            for _ in range(200):
                pending = approvals.list_all("pending")
                if pending:
                    approvals.decide(pending[0]["id"], decision, by="test", edited=edited)
                    break
                time.sleep(0.02)

    t = threading.Thread(target=go, daemon=True)
    t.start()
    return t


def test_prepare_and_clean_keep_what_you_did_not_change():
    shown = review.prepare("Top", TOP)
    assert shown["kind"] == "table" and shown["columns"] == ["rank", "title", "score", "url"]
    assert shown["data"][1] == {"_row": 1, "rank": 2, "title": "Dandadan", "score": 8.7, "url": "https://anilist.co/2"}
    # untick the third row, rename the second; numbers you didn't touch stay numbers
    kept = review.clean(TOP, [{"_row": 0, "rank": "1", "title": "Frieren"}, {"_row": 1, "title": "Dandadan S2", "score": "8.7"}])
    assert kept == [TOP[0], {**TOP[1], "title": "Dandadan S2"}]
    assert review.clean(["a", 2, "c"], ["2", "a", "new"]) == [2, "a", "new"]
    assert review.clean({"name": "Sara", "age": 30}, {"name": "Sara B"}) == {"name": "Sara B", "age": 30}
    assert review.clean("draft", "final") == "final"
    for original, bad, says in [
        (TOP, {"x": 1}, "wrong shape"),
        (TOP, [{"_row": 0, "password": "x"}], "no column"),
        (TOP, [{"_row": 0, "title": {"nested": 1}}], "plain text"),
        ({"name": "a"}, {"email": "x"}, "no value called"),
        ("t", ["x"], "wrong shape"),
        (["a"], ["x" * 3000], "2000"),
    ]:
        with pytest.raises(review.ReviewError, match=says):
            review.clean(original, bad)
    assert review.empty(TOP) == [] and review.empty({"a": 1}) == {} and review.empty("x") == ""
    assert review.summary(shown) == "Top (3 rows)"


def test_a_bloc_waits_for_your_review_and_goes_on_with_what_you_left():
    text = """input year = 2026
input top = ""
review "Best anime of {year}" with top -> picked
use tool lists.add with list = "my-anime", items = picked, statuses = "to watch, watching, watched" -> r
return picked
"""
    t = answer("approve", [{"_row": 0, "title": "Frieren"}, {"_row": 1, "title": "Dandadan"}])
    run = bloc.Run(text, "anime", {"top": TOP})
    status, result = run.start()
    t.join(2)
    assert status == "done" and [r["title"] for r in result] == ["Frieren", "Dandadan"] and result[0]["score"] == 9.1
    a = approvals.list_all("approved")[0]
    assert a["description"] == "Review: Best anime of 2026 (3 rows)" and a["review"]["kind"] == "table"
    assert any("you kept 2 of 3" in line for line in run.lines)
    saved = lists.load("my-anime")
    assert [i["title"] for i in saved["items"]] == ["Frieren", "Dandadan"]
    assert saved["statuses"] == ["to watch", "watching", "watched"] and saved["items"][0]["status"] == "to watch"


def test_skip_gives_nothing_and_stop_ends_the_bloc():
    t = answer("skip")
    status, result = bloc.Run('review "Check" with ["a", "b"] -> kept\nreturn len(kept)\n').start()
    t.join(2)
    assert (status, result) == ("done", 0)
    t = answer("stop")
    status, _ = bloc.Run('review "Check" with "hello" -> kept\ntell me "never"\n').start()
    t.join(2)
    assert status == "stopped"
    with pytest.raises(bloc.BlocError):
        bloc.parse("review with x -> y")


def test_lists_never_add_the_same_title_twice_and_keep_statuses():
    r = lists.add("watch-later", [{"title": "Frieren", "year": 2023}, "Dandadan", {"title": " frieren "}])
    assert (r["added"], r["skipped"], r["count"]) == (2, 1, 2)
    assert lists.load("watch-later")["title"] == "Watch-later" or lists.load("watch-later")["title"]
    lists.change("watch-later", "Dandadan", {"status": "doing", "episode": 3})
    assert [i["title"] for i in lists.items("watch-later", "doing")] == ["Dandadan"]
    assert lists.items("watch-later", "doing")[0]["episode"] == 3
    with pytest.raises(lists.ListError, match="statuses"):
        lists.change("watch-later", "Dandadan", {"status": "flying"})
    with pytest.raises(lists.ListError, match="no item"):
        lists.remove("watch-later", "Nope")
    with pytest.raises(lists.ListError, match="lowercase"):
        lists.add("../x", "a")
    assert lists.remove("watch-later", "Frieren") and lists.items("watch-later")[0]["title"] == "Dandadan"
    assert lists.delete("watch-later") and not lists.load("watch-later")


def test_notes_and_the_tools():
    toolkit.call("notes", "write", {"note": "Anime ideas", "text": "Watch Frieren"})
    toolkit.call("notes", "write", {"note": "anime-ideas", "text": "Then Dandadan"})
    text = toolkit.call("notes", "read", {"note": "anime ideas"})
    assert "Watch Frieren" in text and "Then Dandadan" in text and text.count("## ") == 2
    toolkit.call("notes", "write", {"note": "anime-ideas", "text": "Only this", "mode": "replace"})
    assert toolkit.call("notes", "read", {"note": "anime-ideas"}) == "Only this\n"
    assert toolkit.call("lists", "add", {"list": "Groceries", "title": "Milk", "qty": "2"})["added"] == 1
    assert toolkit.call("lists", "read", {"list": "groceries"})[0]["qty"] == "2"
    assert toolkit.call("lists", "mark", {"list": "groceries", "item": "milk", "status": "done"})["status"] == "done"
    with pytest.raises(toolkit.ToolError, match="no list"):
        toolkit.call("lists", "read", {"list": "nope"})
    assert {"lists", "notes"} <= {t["name"] for t in toolkit.describe()}


def test_the_endpoints(env):
    c = env["client"]
    made = c.post("/lists", json={"title": "My anime", "statuses": ["to watch", "watching", "watched"]}).json()
    assert made["name"] == "my-anime" and c.post("/lists", json={"title": "My anime"}).status_code == 409
    added = c.post("/lists/my-anime/items", json={"items": [{"title": "Frieren"}, {"title": "Dandadan"}]}).json()
    assert added["added"] == 2
    item = c.get("/lists/my-anime").json()["items"][0]
    assert c.patch(f"/lists/my-anime/items/{item['id']}", json={"values": {"status": "watching"}}).json()["status"] == "watching"
    assert c.delete(f"/lists/my-anime/items/{item['id']}").status_code == 200
    assert c.put("/notes/plans", json={"text": "Hello"}).status_code == 200
    overview = c.get("/lists").json()
    assert overview["lists"][0]["count"] == 1 and overview["notes"][0]["name"] == "plans"
    assert c.get("/notes/plans").json()["text"] == "Hello\n"
    assert c.get("/lists/nope").status_code == 404 and c.get("/lists/..%2Fx").status_code in (400, 404)
    assert c.delete("/notes/plans").status_code == 200 and c.delete("/lists/my-anime").status_code == 200
    assert c.get("/notes/plans").status_code == 404
    # a review answered from the dashboard: the original never reaches the page, the edit is checked
    a = approvals.create("bloc: t", 1, 0, "Review: x", review=("x", {"to": "sara@example.com", "subject": "Hi"}))
    listed = c.get("/approvals").json()[0]
    assert "original" not in listed and listed["review"]["kind"] == "fields"
    assert c.post(f"/approvals/{a['id']}", json={"decision": "approve", "edited": {"bcc": "x"}}).status_code == 400
    r = c.post(f"/approvals/{a['id']}", json={"decision": "approve", "edited": {"subject": "Hello"}})
    assert r.status_code == 200 and approvals.outcome(a["id"]) == {"to": "sara@example.com", "subject": "Hello"}


def test_arabic_list_titles_get_their_own_names():
    from walaa.core import lists

    a, b = lists.slug("قائمة الأنمي"), lists.slug("أفلام للمشاهدة")
    assert a != b and a.startswith("list-") and lists.NAME_RE.match(a)
    assert lists.slug("قائمة الأنمي") == a  # the same title, the same name
    assert lists.slug("My Anime") == "my-anime"
    made = lists.make(a, "قائمة الأنمي")
    assert made["title"] == "قائمة الأنمي"


def test_a_list_made_by_a_bloc_gets_a_readable_title():
    from walaa.core import lists
    from walaa.tools import keep

    keep.add({"list": "my-anime", "items": ["Frieren"], "statuses": "to watch, watching, watched"})
    keep.add({"list": "Kdrama to see", "items": ["Moving"]})
    assert lists.load("my-anime")["title"] == "My anime"
    assert lists.load("kdrama-to-see")["title"] == "Kdrama to see"


def research_desk() -> str:
    """The "Research desk" example, as the app gets it from examples.ts."""
    import re
    from pathlib import Path

    block = (Path(__file__).parent.parent / "frontend" / "src" / "editor" / "examples.ts").read_text(encoding="utf-8")
    raw = dict(re.findall(r'\[\s*"([^"]+)",\s*"[^"]*",\s*`(.*?)`,?\s*\]', block, re.S))["Research desk"]
    return re.sub(r"\\(.)", lambda m: {"n": "\n"}.get(m.group(1), m.group(1)), raw)


def test_the_research_desk_example_runs_from_search_to_note(env, monkeypatch):
    """The biggest example, end to end: web and YouTube (faked), the budget function, an agent,
    your review, then a real list, sheet and note, and what is new the second time."""
    from walaa.find import finder

    found = {
        "results": [
            {"title": "Laptop A 16GB", "price": 6500, "url": "https://shop.ma/a"},
            {"title": "Laptop B gaming", "price": 9900, "url": "https://shop.ma/b"},  # over the budget
            {"title": "Laptop C", "price": None, "url": "https://shop.ma/c"},  # no price: kept to check
            {"title": "Laptop D", "price": 5200, "url": "https://shop.ma/d"},
        ]
    }
    monkeypatch.setattr("walaa.core.settings.can_search", lambda: True)
    monkeypatch.setattr(finder, "search", lambda req: found)
    monkeypatch.setattr(finder, "save", lambda req, result: result)
    monkeypatch.setattr(bloc.Tools, "read_page", lambda self, url: "Laptop A: great screen, 10 h battery.")
    real_use = bloc.Tools.use_tool

    def use_tool(self, tool, action, values):
        if tool == "youtube":
            return [{"title": "Best laptops under 7000", "url": "https://y.t/1"}]
        return real_use(self, tool, action, values)

    monkeypatch.setattr(bloc.Tools, "use_tool", use_tool)
    turns = []

    def think(system, schema, content, client=None, **kw):
        turns.append(content)
        if len(turns) % 2:
            return {"thought": "Open the best one", "action": "read_page", "input": "https://shop.ma/a", "values": []}
        return {"thought": "Done", "action": "finish", "input": "Best: Laptop A https://shop.ma/a", "values": []}

    monkeypatch.setattr("walaa.ai.core.ask_json", think)

    text = research_desk()
    t = answer("approve", [{"_row": 0, "title": "Laptop A 16GB"}, {"_row": 2, "title": "Laptop D"}])
    run = bloc.Run(text, "research-desk", {})
    status, _ = run.start()
    t.join(2)
    assert status == "done", run.lines
    assert "Laptop A 16GB (6500) https://shop.ma/a" in turns[0] and "Laptop B" not in turns[0]  # the budget function
    assert "Best laptops under 7000" in turns[0]  # what YouTube found, for the agent
    told = [line for line in run.lines if "kept 2 (2 new since last time)" in line]
    assert told and "Best: Laptop A" in told[0]
    assert [i["title"] for i in lists.load("shopping")["items"]] == ["Laptop A 16GB", "Laptop D"]
    assert len(toolkit.call("sheet", "read", {"sheet": "research best budget laptop 2026"})) == 2
    note = lists.read_note("research-desk")
    assert "# best budget laptop 2026" in note and "Best: Laptop A" in note and "https://y.t/1" in note

    # The second time, nothing is new and nothing is added twice.
    t = answer("approve", [{"_row": 0, "title": "Laptop A 16GB"}])
    run = bloc.Run(text, "research-desk", {})
    assert run.start()[0] == "done"
    t.join(2)
    assert any("kept 1 (0 new since last time), 0 added" in line for line in run.lines)
