import json
import threading

import pytest

from walaa.blocs import lang as bloc

FOUND = {
    "summary": "Two offers.",
    "bestPick": "https://a.ma",
    "results": [
        {"title": "PS5 slim", "price": 4200, "currency": "MAD", "url": "https://a.ma", "seller": "Ali"},
        {"title": "PS5 used", "price": 3500, "currency": "MAD", "url": "https://b.ma"},
    ],
}


class FakeTools:
    def __init__(self, answers=None, ai=None, blocs=None):
        self.told, self.asked, self.found, self.skills, self.made = [], [], [], [], []
        self.answers = list(answers or [])
        self.ai = ai or (lambda prompt: f"AI:{prompt[:20]}")
        self.blocs = blocs or {}

    def tell(self, text):
        self.told.append(text)

    def ask_me(self, q):
        self.asked.append(q)
        return self.answers.pop(0) if self.answers else "approve"

    def ask_ai(self, prompt):
        return self.ai(prompt)

    def find(self, q):
        self.found.append(q)
        return FOUND

    def run_skill(self, name, values):
        self.skills.append((name, values))
        return "done"

    def teach(self, d):
        return d[:20]

    def schedule(self, name, cron):
        return {"cron": cron}

    def load_bloc(self, name):
        return self.blocs.get(name)

    def make(self, kind, description, file=None):
        self.made.append((kind, description, file))
        return {"where": f"made/{kind}"}


def run(text, tools=None, inputs=None, **kw):
    tools = tools or FakeTools()
    r = bloc.Run(text, "test", inputs, tools=tools, **kw)
    status, result = r.start()
    return status, result, r, tools


# ------------------------------------------------------------------ parsing


def test_header_inputs_and_trigger():
    info = bloc.check('''bloc "Morning deals"
about "Checks prices"
when weekdays at 9:30
input item = "PS5"
input budget = 4000
tell me "hi"''')
    assert info["ok"] and info["name"] == "Morning deals" and info["cron"] == "30 9 * * 1-5"
    assert info["inputs"] == {"item": "PS5", "budget": 4000}


@pytest.mark.parametrize(
    "text, line, words",
    [
        ('tell me "hi', 1, "quote"),
        ('print "hi"', 1, "Did you mean “tell me”"),
        ('if {a} is 1:\ntell me "x"', 1, "indented"),
        ('tell me "a"\n  tell me "b"', 2, "indented more"),
        ('else:\n  tell me "x"', 1, "needs an “if”"),
        ("when sometimes at 9", 1, "weekdays at 09:00"),
        ("wait 2 hours", 1, "1 hour"),
        ('make file "x.exe" from ai "y"', 1, ".md"),
        ('agent "a":\n  can find', 1, "goal"),
        ('agent "a":\n  goal "g"\n  can delete everything', 3, "can use"),
        ("schedule skill x sometimes at 9:00", 1, "weekdays at 09:00"),
    ],
)
def test_errors_point_at_the_line(text, line, words):
    info = bloc.check(text)
    assert not info["ok"]
    assert info["errors"][0]["line"] == line and words in info["errors"][0]["message"]


def test_comments_and_hashes_in_text():
    status, _, r, t = run('tell me "#1 deal" # a comment\n# whole line')
    assert t.told == ["#1 deal"]


# ------------------------------------------------------------------ running


def test_values_and_interpolation():
    status, result, r, t = run("""input item = "PS5"
set n = 3
set msg = "{n} x {item}"
tell me "{msg}!"
return {n}""")
    assert t.told == ["3 x PS5!"] and status == "done" and result == 3


def test_inputs_can_be_overridden_and_unknown_inputs_refused():
    _, _, _, t = run('input item = "PS5"\ntell me "{item}"', inputs={"item": "Xbox"})
    assert t.told == ["Xbox"]
    with pytest.raises(bloc.BlocError, match="isn't an input"):
        run('input item = "PS5"', inputs={"colour": "red"})


def test_unknown_value_is_a_clear_error():
    with pytest.raises(bloc.BlocError, match=r"line 1: I don't know \{price\}"):
        run('tell me "{price}"')


@pytest.mark.parametrize(
    "cond, expected",
    [
        ("{n} > 2", True),
        ("{n} < 2", False),
        ("{n} >= 3", True),
        ("{n} is 3", True),
        ("{n} is not 3", False),
        ('{word} contains "ell"', True),
        ('{word} is "HELLO"', True),
        ("{empty} is empty", True),
        ("{word} is not empty", True),
        ("{n} > 2 and {word} is hello", True),
        ("{n} > 5 or {word} is hello", True),
        ("not {n} > 5", True),
        ("{flag}", False),
    ],
)
def test_conditions(cond, expected):
    text = f'set n = 3\nset word = "hello"\nset empty = ""\nset flag = no\nif {cond}:\n  tell me "yes"\nelse:\n  tell me "no"'
    assert run(text)[3].told == ["yes" if expected else "no"]


def test_else_if_chain():
    text = '''set n = {x}
if {n} > 10:
  tell me "big"
else if {n} > 5:
  tell me "medium"
else if {n} > 0:
  tell me "small"
else:
  tell me "none"'''
    for x, word in [(20, "big"), (7, "medium"), (1, "small"), (0, "none")]:
        assert run("input x = 0\n" + text, inputs={"x": x})[3].told == [word]


def test_comparing_text_with_a_number_is_explained():
    with pytest.raises(bloc.BlocError, match="aren't both numbers"):
        run('set a = "cheap"\nif {a} > 3:\n  stop')


def test_loops_and_find_results():
    text = '''find "used PS5" -> offers
tell me "{offers.count} offers, first {offers.first.title}"
for each o in {offers}:
  tell me "{o.title}: {o.price}"
repeat 2 times:
  tell me "again"'''
    status, _, _, t = run(text)
    assert t.told == ["2 offers, first PS5 slim", "PS5 slim: 4200", "PS5 used: 3500", "again", "again"]


def test_endless_loop_is_stopped():
    text = "repeat 200 times:\n  repeat 200 times:\n    set x = 1"
    with pytest.raises(bloc.BlocError, match="loop that never ends"):
        run(text)


def test_ask_me_yes_no_and_stop():
    text = 'ask me "Order it?" -> ok\nif {ok}:\n  tell me "ordering"\nelse:\n  tell me "skipped"'
    assert run(text, FakeTools(answers=["approve"]))[3].told == ["ordering"]
    assert run(text, FakeTools(answers=["skip"]))[3].told == ["skipped"]
    status, _, _, t = run(text, FakeTools(answers=["stop"]))
    assert status == "stopped" and t.told == []
    assert run(text, FakeTools(answers=["expired"]))[0] == "waiting"


def test_stop_and_user_cancel():
    status, _, r, t = run('tell me "a"\nstop "enough"\ntell me "b"')
    assert t.told == ["a"] and status == "done" and r.lines[-1] == "■ enough"
    ev = threading.Event()
    ev.set()
    assert run('tell me "a"', stop_event=ev)[0] == "stopped"


def test_run_skill_and_ai():
    text = '''input show = "naruto"
run skill find-anime with search = "{show} new", lang = en -> st
ask ai "summarize {show}" -> s
tell me "{st} {s}"'''
    _, _, _, t = run(text)
    assert t.skills == [("find-anime", {"search": "naruto new", "lang": "en"})]
    assert t.told == ["done AI:summarize naruto"]


def test_use_bloc_as_a_tool():
    helper = 'input x = 1\nreturn "double {x}"'
    t = FakeTools(blocs={"helper": helper})
    _, _, r, _ = run('use bloc helper with x = 5 -> r\ntell me "{r}"', t)
    assert t.told == ["double 5"]
    with pytest.raises(bloc.BlocError, match="No bloc called “nothere” yet"):
        run("use bloc nothere")


def test_blocs_calling_themselves_stop():
    t = FakeTools(blocs={"loop": "use bloc loop"})
    with pytest.raises(bloc.BlocError, match="deep"):
        run("use bloc loop", t)


def test_make_and_teach():
    _, _, _, t = run(
        'make page "a tip calculator" -> p\nmake file "list.md" from ai "a list"\nteach "send invoices"\ntell me "{p.where}"'
    )
    assert t.made == [("page", "a tip calculator", None), ("file", "a list", "list.md")]
    assert t.told == ["made/page"]


# ------------------------------------------------------------------ the agent


def test_agent_uses_only_its_tools(monkeypatch):
    turns = iter(
        [
            {"thought": "search", "action": "find", "input": "PS5 Rabat", "values": []},
            {"thought": "try something else", "action": "run_skill_delete-all", "input": "", "values": []},
            {"thought": "tell", "action": "tell_me", "input": "cheapest is 3500", "values": []},
            {"thought": "done", "action": "finish", "input": "PS5 used, 3500 MAD", "values": []},
        ]
    )
    seen = []

    def fake_ask_json(system, schema, content, client=None, **kw):
        seen.append((schema["properties"]["action"]["enum"], content))
        return next(turns)

    import walaa.ai.core

    monkeypatch.setattr(walaa.ai.core, "ask_json", fake_ask_json)
    text = '''agent "deal hunter" -> best:
  goal "cheapest PS5 in Rabat"
  can find, tell me
  max steps 5
tell me "Best: {best}"'''
    status, _, r, t = run(text)
    assert seen[0][0] == ["find", "tell_me", "finish"]
    assert t.found == ["PS5 Rabat"] and t.skills == []  # the skill it wasn't given never ran
    assert "not allowed" in seen[2][1]
    assert t.told == ["cheapest is 3500", "Best: PS5 used, 3500 MAD"]


def test_agent_step_limit(monkeypatch):
    import walaa.ai.core

    monkeypatch.setattr(
        walaa.ai.core, "ask_json", lambda *a, **k: {"thought": "", "action": "tell_me", "input": "hi", "values": []}
    )
    _, _, r, t = run('agent "talker":\n  goal "chat"\n  can tell me\n  max steps 3')
    assert len(t.told) == 3 and "used its 3 steps" in r.lines[-1]


def test_agent_out_of_steps_gives_what_it_told_you(monkeypatch):
    import walaa.ai.core

    turns = iter(
        [{"thought": "", "action": "tell_me", "input": "milk, eggs", "values": []}]
        + [{"thought": "", "action": "find", "input": "x", "values": []}] * 3
    )
    systems = []
    monkeypatch.setattr(walaa.ai.core, "ask_json", lambda system, *a, **k: systems.append(system) or next(turns))
    status, result, r, t = run('agent "planner" -> plan:\n  goal "list"\n  can tell me\n  max steps 3\nreturn {plan}')
    assert result == "milk, eggs"
    assert "- tell_me:" in systems[0] and "find" not in systems[0]  # only allowed actions are described


# ------------------------------------------------------------------ storage, making, writing


@pytest.fixture
def blocs_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(bloc, "BLOCS", tmp_path / "blocs")
    monkeypatch.setattr(bloc, "BLOC_RUNS", tmp_path / "blocs" / "runs")
    monkeypatch.setattr(bloc, "MADE", tmp_path / "blocs" / "made")
    return tmp_path


def test_save_list_execute_delete(blocs_dir):
    bloc.save_text("hello", 'bloc "Hello"\nwhen daily at 08:00\ninput who = "Yasin"\nset result = "hi {who}"')
    items = bloc.list_blocs()
    assert items[0]["name"] == "hello" and items[0]["cron"] == "0 8 * * *" and items[0]["inputs"] == {"who": "Yasin"}
    record = bloc.execute("hello", {"who": "Sara"})
    assert record["status"] == "done" and record["result"] == "hi Sara"
    assert bloc.list_blocs()[0]["lastRun"]["status"] == "done"
    bad = bloc.execute("hello", text='tell me "{nope}"')
    assert bad["status"] == "failed" and "nope" in bad["error"]
    assert bloc.delete("hello") and bloc.list_blocs() == []
    with pytest.raises(bloc.BlocError):
        bloc.path_of("../evil")


def test_make_page_extension_and_file(blocs_dir):
    page = bloc.make("page", "a timer", None, "b", ask=lambda s, sc, c: {"title": "Timer", "html": "<html><body>t</body></html>"})
    assert page["url"].startswith("http://localhost:4317/made/timer-")
    files = [
        {"path": "manifest.json", "content": json.dumps({"manifest_version": 3, "name": "x", "permissions": ["storage"]})},
        {"path": "content.js", "content": "1"},
        {"path": "../../evil.js", "content": "x"},
        {"path": "run.exe", "content": "x"},
    ]
    ext = bloc.make("extension", "hide shorts", None, "b", ask=lambda s, sc, c: {"name": "Hide Shorts", "files": files})
    made = {m["id"]: m for m in bloc.list_made()}
    entry = next(m for m in made.values() if m["kind"] == "extension")
    assert sorted(entry["files"]) == ["MADE-BY-WALAA.txt", "content.js", "manifest.json"]
    assert "storage" in ext["permissions"]
    with pytest.raises(bloc.BlocError, match="Manifest V3"):
        bloc.make("extension", "x", None, "b", ask=lambda s, sc, c: {"name": "x", "files": [{"path": "a.js", "content": ""}]})
    f = bloc.make("file", "a list", "list.md", "b", ask=lambda s, sc, c: {"content": "- tent"})
    assert open(f["path"], encoding="utf-8").read() == "- tent"


def test_write_for_me_fixes_its_own_error():
    answers = iter([{"bloc": 'print "hi"', "note": "x"}, {"bloc": 'bloc "Hi"\ntell me "hi"', "note": "Says hi."}])
    calls = []

    def ask(system, schema, content):
        calls.append(content)
        return next(answers)

    out = bloc.write_for_me("say hi", [{"name": "find-anime", "task": "Find anime", "variables": {"search": {}}}], ask=ask)
    assert out["check"]["ok"] and out["note"] == "Says hi."
    assert "find-anime" in calls[0] and "error on line 1" in calls[1]


def test_the_writers_example_is_a_valid_bloc():
    # Small local models copy this example, so it has to stay correct.
    example = bloc.WRITER_SYSTEM.split("Answer:\n", 1)[1]
    assert bloc.check(json.loads(example)["bloc"])["ok"]


def test_writer_asks_again_when_the_script_does_nothing():
    answers = iter([{"bloc": 'bloc "Tip"', "note": ""}, {"bloc": 'bloc "Tip"\ntell me "hi"', "note": "ok"}])
    prompts = []
    out = bloc.write_for_me("tell me hi", [], ask=lambda s, sc, c: prompts.append(c) or next(answers))
    assert out["check"]["ok"] and "no steps" in prompts[1]


def test_writer_can_change_the_current_bloc():
    seen = []
    out = bloc.write_for_me(
        "say bye too",
        [],
        ask=lambda s, sc, c: seen.append(c) or {"bloc": 'tell me "hi"\ntell me "bye"', "note": ""},
        current='tell me "hi"',
    )
    assert out["check"]["ok"] and "Change this script" in seen[0] and 'tell me "hi"' in seen[0]
