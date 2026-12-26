"""The visual editor: a bloc as nodes and back, with nothing lost, and its endpoints."""

import re
from pathlib import Path

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import graph
from walaa.blocs import lang as bloc

BLOCS_JS = Path(bloc.__file__).parent.parent.parent / "frontend" / "src" / "editor" / "examples.ts"
EXAMPLES = re.findall(r"`(bloc \"[^`]*)`", BLOCS_JS.read_text(encoding="utf-8"))

SAMPLE = """# watches prices
bloc "Price watch"
about "Tells me when it's cheaper"
input limit = 300
when daily at 09:00

try 2 times:
  find "PS5 slim price" -> found
if it fails:
  stop "no results"
for each offer in found:
  if offer.price < limit:  # a good one
    tell me "Cheap: {offer.title}"
  else if offer.price < limit + 50:
    tell me "Close: {offer.title}"
  else:
    next
agent "helper" -> answer:
  goal "Find reviews of {found}"
  can find, read page, use tool web.search
  max steps 4
use tool sheet.add_row with sheet = "prices", title = answer -> row

define double(x):
  return x * 2
# the end
"""


def program(text):
    """What a bloc does, without line numbers (they move when comments are rewritten)."""

    def strip(x):
        if isinstance(x, dict):
            return {k: strip(v) for k, v in x.items() if k != "line"}
        if isinstance(x, (list, tuple)):
            return [strip(v) for v in x]
        return x

    return strip(bloc.parse(text))


def by_text(g, start):
    return next(n for n in g["nodes"] if (n.get("text") or "").startswith(start))


def out(g, node, handle):
    return next((e["target"] for e in g["edges"] if e["source"] == node["id"] and e["sourceHandle"] == handle), None)


@pytest.mark.parametrize("text", EXAMPLES + [SAMPLE], ids=lambda t: t.split("\n")[0][:30])
def test_every_bloc_comes_back_the_same(text):
    code = graph.code_of(graph.graph_of(text))
    assert program(code) == program(text)
    assert graph.code_of(graph.graph_of(code)) == code  # and stays that way


def test_the_graph_has_the_shape_of_the_bloc():
    g = graph.graph_of(SAMPLE)
    start = g["nodes"][0]
    assert start["fields"] == {
        "name": "Price watch",
        "about": "Tells me when it's cheaper",
        "when": "daily at 09:00",
        "inputs": [["limit", "300"]],
    }
    assert start["note"] == ["# watches prices"]
    try_, fails, each = by_text(g, "try"), by_text(g, "if it fails"), by_text(g, "for each")
    assert out(g, start, "next") == try_["id"] and out(g, try_, "fails") == fails["id"] and out(g, try_, "next") == each["id"]
    if_, elif_, else_ = by_text(g, "if offer"), by_text(g, "else if"), by_text(g, "else:")
    assert out(g, each, "body") == if_["id"] and out(g, if_, "else") == elif_["id"] and out(g, elif_, "else") == else_["id"]
    assert if_["note"] == [] and if_["after"].strip() == "# a good one"  # stays at the end of its line
    agent = next(n for n in g["nodes"] if n["kind"] == "agent")
    assert agent["fields"] == {
        "name": "helper",
        "into": "answer",
        "goal": "Find reviews of {found}",
        "can": ["find", "read page", "use tool web.search"],
        "max": "4",
        "model": "",
    }
    tool = next(n for n in g["nodes"] if n["kind"] == "use tool")
    assert tool["fields"] == {
        "tool": "sheet",
        "action": "add_row",
        "values": [["sheet", '"prices"'], ["title", "answer"]],
        "into": "row",
    }
    define = next(n for n in g["nodes"] if n["kind"] == "define")
    assert not any(e["target"] == define["id"] for e in g["edges"])  # a chain of its own
    assert g["endNote"] == ["# the end"]


def test_forms_write_the_lines():
    g = graph.graph_of(SAMPLE)
    tool = next(n for n in g["nodes"] if n["kind"] == "use tool")
    tool["fields"]["values"] = [["sheet", '"prix"'], ["title", "answer"], ["", ""], ["note", '"عربي"']]
    agent = next(n for n in g["nodes"] if n["kind"] == "agent")
    agent["fields"].update(goal='Say "hi"', can=["find", "find", "use bloc other"], max="12")
    g["nodes"][0]["fields"].update(name="Prix", when="", inputs=[["limit", "250"], ["", ""]])
    code = graph.code_of(g)
    assert 'use tool sheet.add_row with sheet = "prix", title = answer, note = "عربي" -> row' in code
    assert 'agent "helper" -> answer:\n  goal "Say \'hi\'"\n  can find, use bloc other\n  max steps 12' in code
    assert code.startswith('# watches prices\nbloc "Prix"\nabout "Tells me when it\'s cheaper"\ninput limit = 250\n\ntry')
    assert "\nwhen " not in code


@pytest.mark.parametrize(
    "breaks, message",
    [
        (lambda g: g.update(edges=[e for e in g["edges"] if e["source"] != "start"]), "isn't connected"),
        (
            lambda g: add_tell(g) or g["edges"].append({"id": "x", "source": "start", "sourceHandle": "body", "target": "z"}),
            "has no “body”",
        ),
        (
            lambda g: g["edges"].append({"id": "x", "source": by_id(g, "if offer"), "sourceHandle": "next", "target": "n2"}),
            "two arrows",
        ),
        (
            lambda g: [e for e in g["edges"] if e["sourceHandle"] == "body"][0].update(sourceHandle="next"),
            "one connection goes out",
        ),
        (lambda g: g["nodes"].append({"id": "z", "kind": "tell me", "text": "tell me 1", "note": []}), "isn't connected"),
        (lambda g: g["nodes"].append({"id": "z", "kind": "tell me", "text": "  ", "note": []}) or link(g, "z"), "empty"),
        (
            lambda g: next(n for n in g["nodes"] if n["kind"] == "use tool")["fields"]["values"].append(["bad name", "1"]),
            "name and what",
        ),
        (lambda g: next(n for n in g["nodes"] if n["kind"] == "agent")["fields"].update(name=""), "name"),
    ],
)
def test_a_graph_that_isnt_a_program_says_where(breaks, message):
    g = graph.graph_of(SAMPLE)
    breaks(g)
    result = graph.check_graph(g)
    assert not result["ok"] and result["code"] is None and message in result["error"] and result["node"]


def add_tell(g):
    g["nodes"].append({"id": "z", "kind": "tell me", "text": "tell me 1", "note": []})


def by_id(g, start):
    return by_text(g, start)["id"]


def link(g, target):
    last = [n for n in g["nodes"] if n["kind"] == "use tool"][0]
    g["edges"].append({"id": "y", "source": last["id"], "sourceHandle": "next", "target": target})


def test_circles_and_empty_blocks_are_caught():
    g = graph.graph_of('tell me "a"\ntell me "b"\n')
    a, b = g["nodes"][1], g["nodes"][2]
    g["edges"].append({"id": "c", "source": b["id"], "sourceHandle": "next", "target": a["id"]})
    g["edges"] = [e for e in g["edges"] if e["source"] != "start"]
    assert "isn't connected" in graph.check_graph(g)["error"] or "circle" in graph.check_graph(g)["error"]
    g = graph.graph_of("repeat 2 times:\n  tell me 1\n")
    g["edges"] = [e for e in g["edges"] if e["sourceHandle"] != "body"]
    g["nodes"] = g["nodes"][:2]
    assert "at least one step inside" in graph.check_graph(g)["error"]


def test_a_mistake_in_a_line_points_at_its_node_and_kinds_follow_the_text():
    g = graph.graph_of('bloc "x"\ntell me "a"\ntell me "b"\n')
    g["nodes"][2]["text"] = "tell me {nope}"
    result = graph.check_graph(g)
    assert not result["ok"] and result["node"] == g["nodes"][2]["id"] and "nope" in result["check"]["errors"][0]["message"]
    g["nodes"][2]["text"] = "wait 5 seconds"
    result = graph.check_graph(g)
    assert result["ok"] and result["kinds"][g["nodes"][2]["id"]] == "wait"


# ------------------------------------------------------------------ endpoints


def test_editor_endpoints_open_check_and_save(env, tmp_path):
    c = env["client"]
    assert c.put("/blocs/price-watch", json={"text": SAMPLE}).status_code == 200
    g = c.get("/blocs/price-watch/graph").json()["graph"]
    assert g["check"]["ok"] and "position" not in g["nodes"][1]
    for i, n in enumerate(g["nodes"]):
        n["position"] = {"x": 10 * i, "y": 20 * i}
    g["nodes"][0]["fields"]["name"] = "Price watch 2"
    g.pop("check")
    r = c.put("/blocs/price-watch/graph", json=g)
    assert r.status_code == 200 and r.json()["check"]["ok"]
    saved = c.get("/blocs/price-watch").json()["text"]
    assert saved.startswith('# watches prices\nbloc "Price watch 2"') and saved == r.json()["code"]
    again = c.get("/blocs/price-watch/graph").json()["graph"]
    assert again["nodes"][3]["position"] == {"x": 30, "y": 60}  # where they were left
    # changed by hand: the ids may have moved, so the positions are dropped
    c.put("/blocs/price-watch", json={"text": "tell me 1\n" + saved})
    assert "position" not in c.get("/blocs/price-watch/graph").json()["graph"]["nodes"][1]
    assert c.post("/blocs/code", json=g).json()["ok"]
    assert c.post("/blocs/graph", json={"text": 'tell me "hi"'}).json()["graph"]["nodes"][1]["kind"] == "tell me"
    g["edges"] = g["edges"][1:]
    bad = c.put("/blocs/price-watch/graph", json=g)
    assert bad.status_code == 400 and bad.json()["detail"]["node"]
    assert c.get("/blocs/nothing/graph").status_code == 404
    assert c.delete("/blocs/price-watch").status_code == 200
    assert not (bloc.BLOCS / "price-watch.layout.json").exists()


def test_the_app_pages(env, tmp_path, monkeypatch):
    from walaa.web import server

    c = env["client"]
    monkeypatch.setattr(server, "APP", tmp_path / "missing")
    assert "isn't built yet" in c.get("/app/editor").text
    assert c.get("/", follow_redirects=False).headers["location"] == "/app/"  # which says how to build it
    built = tmp_path / "app"
    (built / "assets").mkdir(parents=True)
    (built / "index.html").write_text("<div id=root></div>", encoding="utf-8")
    (built / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("no", encoding="utf-8")
    monkeypatch.setattr(server, "APP", built)
    assert c.get("/", follow_redirects=False).headers["location"] == "/app/"
    assert c.get("/app/").text == "<div id=root></div>"
    assert c.get("/app/assets/app.js").text == "console.log(1)"
    assert c.get("/app/editor").text == "<div id=root></div>"  # the app's own routes
    assert "no" != c.get("/app/..%2Fsecret.txt").text
    assert c.get("/classic", follow_redirects=False).headers["location"] == "/app/"  # the old dashboard's address
    old = c.get("/editor?bloc=price-watch", follow_redirects=False)
    assert old.status_code == 307 and old.headers["location"] == "/app/editor?bloc=price-watch"


# ------------------------------------------------------------------ running from the editor


def test_each_line_knows_its_node():
    g = graph.graph_of('bloc "x"\n\n# hi\nagent "a":\n  goal "g"\n  can find\ntell me 1\n')
    agent, tell = g["nodes"][1]["id"], g["nodes"][2]["id"]
    assert g["lineNodes"] == {"1": "start", "4": agent, "5": agent, "6": agent, "7": tell}
    result = graph.check_graph(g)
    # the blank line and the comment are notes on the agent: the same 7 lines come back
    assert result["lineNodes"] == ["start", agent, agent, agent, agent, agent, tell]


def test_following_a_run_and_answering_it(env):
    import time

    c = env["client"]
    text = 'bloc "Ask"\ntell me "one"\nask me "Go on" -> ok\nif ok:\n  tell me "yes"\nelse:\n  tell me "no"\n'
    sent = graph.graph_of(text)
    saved = c.put("/blocs/ask/graph", json=sent)
    assert saved.status_code == 200
    line_nodes, code = saved.json()["lineNodes"], saved.json()["code"].splitlines()

    def line(start):
        return next(i for i, x in enumerate(code, 1) if x.strip().startswith(start))

    ask_node = next(n["id"] for n in sent["nodes"] if n.get("kind") == "ask me")
    started = c.post("/blocs/ask/run", json={}).json()
    run_id = started["id"]
    deadline, state = time.time() + 10, None
    while time.time() < deadline:
        state = c.get(f"/blocs/runs/{run_id}").json()
        if state.get("waiting"):
            break
        time.sleep(0.1)
    assert state["status"] == "running" and state["waiting"]["question"] == "Go on"
    assert state["line"] == line("ask me") and line_nodes[state["line"] - 1] == ask_node  # the editor lights this node
    assert line('tell me "one"') in state["visited"] and line('tell me "yes"') not in state["visited"]
    assert c.post(f"/approvals/{state['waiting']['id']}", json={"decision": "approve"}).status_code == 200
    while time.time() < deadline:
        state = c.get(f"/blocs/runs/{run_id}").json()
        if state["status"] != "running":
            break
        time.sleep(0.1)
    assert state["status"] == "done" and state["waiting"] is None
    assert (
        "💬 yes" in state["lines"] and line('tell me "yes"') in state["visited"] and line('tell me "no"') not in state["visited"]
    )
    assert c.get("/blocs/runs/nope").status_code == 404


def test_a_question_without_a_run_keeps_the_old_file_format():
    from walaa.core import approvals

    a = approvals.create("skill", 1, 2, "Pay?")
    assert "run" not in a and approvals.create("bloc: x", 3, 0, "Go?", run="ab12")["run"] == "ab12"


# ------------------------------------------------------------------ the value picker


def test_shape_of_says_what_a_value_holds():
    found = {"summary": "2 offers", "results": [{"title": "PS5", "price": 300}, {"title": "PS5 slim", "price": 280}]}
    s = bloc.shape_of(found)
    assert s["kind"] == "found" and s["count"] == 2 and "cheapest" in s["fields"] and s["item"] == ["title", "price"]
    assert bloc.shape_of([{"a": 1}])["item"] == ["a"]
    assert bloc.shape_of({"x": 1, "y": 2})["fields"] == ["x", "y"]
    assert bloc.shape_of(3)["kind"] == "number" and bloc.shape_of(True)["kind"] == "yes/no"
    assert len(bloc.shape_of("مرحبا " * 200)["preview"]) == 160  # short, Arabic kept
    shapes = bloc.shapes_of({"a": 1, "_hidden": 2, "f": len})
    assert list(shapes) == ["a"]


def test_a_run_keeps_its_value_shapes_for_the_editor(env):
    c = env["client"]
    assert c.get("/blocs/shapes/values").json() == {"run": None, "at": None, "values": {}}
    text = 'bloc "Shapes"\ninput who = "Sara"\nset nums = [1, 2, 3]\nset result = "hi {who}"'
    assert c.put("/blocs/shapes", json={"text": text}).status_code == 200
    record = bloc.execute("shapes")
    assert record["status"] == "done"
    got = c.get("/blocs/shapes/values").json()
    assert got["run"] == record["id"]
    assert got["values"]["who"]["kind"] == "text" and got["values"]["who"]["preview"] == "Sara"
    assert got["values"]["nums"]["kind"] == "list" and got["values"]["nums"]["count"] == 3


# ------------------------------------------------------------------ what a bloc needs but isn't there


def test_missing_lists_skills_blocs_and_agents_that_dont_exist_yet():
    text = (
        'bloc "x"\nrun skill find-anime with search = "naruto" -> st\nrun skill find-anime\n'
        'use bloc helpr\nask agent writer "hi" -> a\nagent "r" -> b:\n  goal "g"\n  can find, run skill other-one\n'
    )
    have = {"skill": ["find-animes"], "bloc": ["helper"], "agent": ["writer"]}
    got = bloc.missing(text, have)
    assert [(m["kind"], m["name"], m["line"]) for m in got] == [
        ("skill", "find-anime", 2),  # once, on the line it is first used
        ("bloc", "helpr", 4),
        ("skill", "other-one", 6),
    ]
    assert got[0]["values"] == ["search"] and got[0]["close"] == ["find-animes"] and got[1]["close"] == ["helper"]
    assert bloc.missing("tell me {nope}", have) == []  # a bloc with a mistake: the mistake comes first


def test_the_check_and_the_run_say_how_to_make_a_missing_skill(env):
    c = env["client"]
    r = c.post("/blocs/check", json={"text": 'bloc "x"\nrun skill new-ordr with customer = "Sara"'}).json()
    assert r["ok"] and r["missing"] == [
        {"line": 2, "kind": "skill", "name": "new-ordr", "values": ["customer"], "close": ["new-order"]}
    ]
    assert c.post("/blocs/check", json={"text": 'bloc "x"\nrun skill new-order'}).json()["missing"] == []
    assert c.put("/blocs/needs", json={"text": 'bloc "Needs"\nrun skill find-anime'}).status_code == 200
    record = bloc.execute("needs")
    assert record["status"] == "failed"
    assert "No skill called “find-anime” yet" in record["error"] and "Teach a task" in record["error"]
