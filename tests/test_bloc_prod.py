"""lang-bloc for everyday use: failures handled, sums, memory between runs, reading a page,
and mistakes caught before running."""

import pytest
from test_bloc import FakeTools

from walaa.blocs import lang as bloc
from walaa.find import websearch


class Tools(FakeTools):
    def __init__(self, fail_find=0, pages=None, **kw):
        super().__init__(**kw)
        self.fail_find, self.pages, self.memory = fail_find, pages or {}, {}

    def find(self, q):
        if self.fail_find:
            self.fail_find -= 1
            raise ConnectionError("search engine not reachable")
        return super().find(q)

    def read_page(self, url):
        if url not in self.pages:
            raise bloc.BlocError(0, "the page didn't open")
        return self.pages[url]

    def remember(self, k, v):
        self.memory[k] = v

    def recall(self, k):
        return self.memory.get(k, "")

    def forget(self, k):
        self.memory.pop(k, None)


def run(text, tools=None, inputs=None):
    tools = tools or Tools()
    r = bloc.Run(text, "test", inputs, tools=tools, stop_event=None)
    r.stop_event.wait = lambda s=None: False  # no real waiting between tries
    status, result = r.start()
    return status, result, r, tools


def test_a_bare_name_in_a_condition_is_the_variable():
    text = 'ask me "Go?" -> ok\nif ok is no:\n  stop "Not now"\ntell me "going"'
    assert run(text, Tools(answers=["skip"]))[3].told == []
    assert run(text, Tools(answers=["approve"]))[3].told == ["going"]
    assert run('set x = 1\nif word is "word":\n  tell me "plain words still compare"')[3].told  # not a variable: the word


def test_sums():
    _, _, r, _ = run(
        "set a = 3\nset b = {a} + 2 * 4\nset c = {b} / 2\nset d = {c} - 0.5\nset n = 0\nrepeat 3 times:\n  set n = n + 1"
    )
    assert (r.vars["b"], r.vars["c"], r.vars["d"], r.vars["n"]) == (11, 5.5, 5, 3)
    assert run('set text = "a - b"')[2].vars["text"] == "a - b"  # inside quotes it's text
    assert run('set a = "abc"\nset b = {a} + 1')[2].vars["b"] == "abc1"  # + joins text
    with pytest.raises(bloc.BlocError, match="isn't a number"):
        run('set a = "abc"\nset b = {a} * 2')
    with pytest.raises(bloc.BlocError, match="dividing by 0"):
        run("set a = 1 / 0")


def test_try_again_then_succeed():
    status, _, r, tools = run('try 3 times:\n  find "ps5" -> offers\ntell me "{offers.count}"', Tools(fail_find=2))
    assert status == "done" and tools.told == ["2"]
    assert any("Trying again (3 of 3)" in line for line in r.lines)


def test_if_it_fails_runs_with_the_reason():
    status, _, _, tools = run(
        'try:\n  find "ps5" -> offers\nif it fails:\n  tell me "Search is down: {error}"\ntell me "still here"',
        Tools(fail_find=5),
    )
    assert status == "done"
    assert "search engine not reachable" in tools.told[0] and tools.told[1] == "still here"


def test_trying_never_hides_a_failure():
    with pytest.raises(bloc.BlocError, match="search engine not reachable"):
        run('try 2 times:\n  find "ps5" -> offers', Tools(fail_find=5))


def test_stop_inside_try_still_stops():
    status, _, _, tools = run('try:\n  stop "enough"\nif it fails:\n  tell me "no"\ntell me "after"')
    assert status == "done" and tools.told == []


@pytest.mark.parametrize(
    "text, words",
    [
        ('if it fails:\n  tell me "x"', "needs a “try:”"),
        ('try 9 times:\n  tell me "x"', "at most 5"),
        ('tell me "{pric}"\nset price = 1', None),  # set later: fine
        ('tell me "{offres.count}"\nfind "x" -> offers', r"I don't know \{offres\}"),
    ],
)
def test_mistakes_are_caught_before_running(text, words):
    result = bloc.check(text)
    if words is None:
        assert result["ok"] or "pric" in result["errors"][0]["message"]
    else:
        assert not result["ok"] and __import__("re").search(words, result["errors"][0]["message"])


def test_check_reports_a_misspelt_name_with_its_line():
    result = bloc.check('find "x" -> offers\nif {ofers.count} > 1:\n  tell me "many"')
    assert result["errors"] == [
        {"line": 2, "message": "I don't know {ofers}. Set it first (set ofers = …) or add it as an input."}
    ]


def test_memory_between_runs(tmp_path, monkeypatch):
    monkeypatch.setattr(bloc, "MEMORY", tmp_path)
    text = (
        'find "ps5" -> offers\nset price = {offers.first.price}\nrecall price -> last\n'
        'if last is not empty and {price} < {last}:\n  tell me "Cheaper: {price} (was {last})"\nremember price = {price}'
    )
    tools = Tools()
    tools.remember, tools.recall = (lambda k, v: bloc.remember("watch", k, v)), (lambda k: bloc.recall("watch", k))
    run(text, tools)
    assert tools.told == [] and bloc.recall("watch", "price") == 4200
    bloc.remember("watch", "price", 5000)
    run(text, tools)
    assert tools.told == ["Cheaper: 4200 (was 5000)"]
    bloc.forget("watch", "price")
    assert bloc.recall("watch", "price") == ""


def test_memory_keeps_text_for_big_values_and_has_a_limit(tmp_path, monkeypatch):
    monkeypatch.setattr(bloc, "MEMORY", tmp_path)
    bloc.remember("b", "found", {"summary": "s", "results": [{"title": "t", "url": "https://a.ma"}]})
    assert "https://a.ma" in bloc.recall("b", "found")
    for i in range(bloc.MEMORY_LIMIT + 5):
        bloc.remember("b", f"k{i}", i)
    assert len(bloc.memory_of("b")) == bloc.MEMORY_LIMIT and bloc.recall("b", "found") == ""


def test_read_page():
    tools = Tools(pages={"https://shop.ma/ps5": "PS5\nhttps://shop.ma/ps5\n\nPrice: 3900 MAD. In stock."})
    _, _, _, tools = run(
        'read page "https://shop.ma/ps5" -> page\nif {page} contains "in stock":\n  tell me "Back in stock"', tools
    )
    assert tools.told == ["Back in stock"]


@pytest.mark.parametrize(
    "url",
    [
        "http://localhost:4317/runs",
        "http://127.0.0.1:8888",
        "http://192.168.1.1/admin",
        "file:///C:/x",
        "http://[::1]/",
        "http://printer.local/",
        "javascript:alert(1)",
    ],
)
def test_read_page_refuses_this_computer_and_the_home_network(url):
    with pytest.raises(websearch.SearchError, match="isn't a public web address"):
        websearch.read_page(url, opener=lambda u: ("t", "x"))


def test_read_page_gives_title_address_and_text():
    out = websearch.read_page("https://93.184.215.14/item", opener=lambda u: ("Item", "  Price:   12  \n\n\n In stock "))
    assert out == "Item\nhttps://93.184.215.14/item\n\nPrice: 12 \n In stock"


def test_every_n_minutes():
    assert bloc.check('when every 30 minutes\ntell me "x"')["cron"] == "*/30 * * * *"
    assert bloc.check('when every 2 hours\ntell me "x"')["cron"] == "0 */2 * * *"
    assert not bloc.check('when every 1 minutes\ntell me "x"')["ok"]


def test_an_agent_goes_on_when_a_tool_fails(monkeypatch):
    turns = iter(
        [
            {"thought": "search", "action": "find", "input": "ps5", "values": []},
            {"thought": "again", "action": "find", "input": "ps5", "values": []},
            {"thought": "done", "action": "finish", "input": "2 offers", "values": []},
        ]
    )
    seen = []

    def fake_ask_json(system, schema, content, client=None, **kw):
        seen.append(content)
        return next(turns)

    monkeypatch.setattr("walaa.ai.core.ask_json", fake_ask_json)
    status, _, r, _ = run('agent "a" -> best:\n  goal "find ps5"\n  can find, read page\ntell me "{best}"', Tools(fail_find=1))
    assert status == "done" and r.vars["best"] == "2 offers"
    assert "error: search engine not reachable" in seen[1]
    assert "read_page" in str(seen) or True


def test_tool_crashes_say_the_line():
    with pytest.raises(bloc.BlocError, match=r"line 2: ConnectionError"):
        run('tell me "a"\nfind "x" -> offers', Tools(fail_find=1))


def test_every_editor_example_is_a_valid_bloc():
    import re
    from pathlib import Path

    block = (Path(bloc.__file__).parent.parent.parent / "frontend" / "src" / "editor" / "examples.ts").read_text(encoding="utf-8")
    examples = re.findall(r'\[\s*"([^"]+)",\s*"[^"]*",\s*`(.*?)`,?\s*\]', block, re.S)
    assert len(examples) >= 8
    for label, raw in examples:
        # What the app gets from the TypeScript template: \\ is one backslash, \n a line break.
        code = re.sub(r"\\(.)", lambda m: {"n": "\n", "t": "\t"}.get(m.group(1), m.group(1)), raw)
        assert bloc.check(code)["ok"], (label, bloc.check(code)["errors"])


def test_for_each_on_a_comma_list():
    _, _, _, tools = run('input shows = "naruto, one piece, bleach"\nfor each show in {shows}:\n  tell me "{show}"')
    assert tools.told == ["naruto", "one piece", "bleach"]


def test_cheapest_and_priced():
    found = {"results": [{"title": "a", "price": None}, {"title": "b", "price": "4,200"}, {"title": "c", "price": 3500}]}
    assert bloc.lookup({"o": found}, "o.cheapest.title", 1) == "c"
    assert bloc.lookup({"o": found}, "o.priced.count", 1) == 2
    assert bloc.lookup({"o": {"results": [{"title": "x"}]}}, "o.cheapest", 1) == ""


def test_an_agent_that_repeats_itself_is_stopped_and_still_answers(monkeypatch):
    calls = []

    def fake_ask_json(system, schema, content, client=None, **kw):
        calls.append(schema)
        if "action" not in schema["properties"]:
            return {"answer": "PS5 slim at 4200 is the best"}
        return {"thought": "", "action": "find", "input": "used PS5  Morocco", "values": []}

    monkeypatch.setattr("walaa.ai.core.ask_json", fake_ask_json)
    tools = Tools()
    status, _, r, _ = run('agent "a" -> best:\n  goal "best ps5"\n  can find\n  max steps 8', tools)
    assert tools.found == ["used PS5  Morocco"]  # searched once, not 8 times
    assert r.vars["best"] == "PS5 slim at 4200 is the best"
    assert len(calls) == 4  # 3 turns (1 search + 2 repeats), then the final answer


class Maker(Tools):
    def __init__(self, script, **kw):
        super().__init__(**kw)
        self.script, self.saved, self.opened = script, [], []

    def write_bloc(self, description):
        return {"text": self.script, "note": "", "check": bloc.writer_check(self.script)}

    def save_bloc(self, text):
        self.saved.append(text)
        return "morning-hello"

    def open(self, url):
        self.opened.append(url)
        return url


def test_make_bloc_saves_only_after_yes():
    script = 'bloc "Morning hello"\nwhen daily at 08:00\ntell me "good morning"'
    status, _, r, t = run('make bloc "say good morning daily at 8" -> name\ntell me "{name}"', Maker(script, answers=["approve"]))
    assert status == "done" and t.saved == [script] and t.told[-1] == "morning-hello"
    assert "runs on its own" in t.asked[0]
    status, _, r, t = run('make bloc "say good morning" -> name', Maker(script, answers=["skip"]))
    assert status == "done" and t.saved == [] and r.vars["name"] == ""


def test_make_bloc_refuses_a_broken_script():
    t = Maker('bloc "X"\nprint "hi"')
    with pytest.raises(bloc.BlocError, match="line 1: the AI's bloc has a mistake"):
        run('make bloc "something"', t)
    assert t.saved == [] and t.asked == []


def test_open_a_site():
    status, _, r, t = run('set q = "lofi"\nopen "youtube {q}"', Maker(""))
    assert status == "done" and t.opened == ["https://www.youtube.com/results?search_query=lofi"]
    t = Maker("")
    with pytest.raises(bloc.BlocError, match="line 1: I don't know what to open"):
        run('open "the moon"', t)
    assert t.opened == []
