"""The bloc checker tells what will go wrong: errors stop it, warnings say what to fix, with lines.

Each case is one of the blocs that checked “ok, no errors” on 24 December 2026 and yet did
nothing useful (or ended as done) when it ran."""

from walaa.blocs import lang as bloc
from walaa.tools import registry

registry.load_built_in()


def warnings(text):
    info = bloc.check(text)
    assert info["ok"], info["errors"]
    return [(w["line"], w["message"]) for w in info["warnings"]]


def test_a_skill_that_isnt_there_is_a_warning(monkeypatch):
    monkeypatch.setattr(bloc, "known_parts", lambda: {"skill": ["find-anime-2"], "bloc": [], "agent": []})
    text = 'bloc "x"\nrun skill find-anime with search = "naruto" -> status\ntell me "{status}"'
    (line, message), *_ = warnings(text)
    assert line == 2 and "No skill called “find-anime”" in message and "find-anime-2" in message


def test_a_run_whose_skill_is_missing_fails_before_its_first_step(monkeypatch, tmp_path):
    monkeypatch.setattr(bloc, "known_parts", lambda: {"skill": [], "bloc": [], "agent": []})
    monkeypatch.setattr(bloc, "BLOC_RUNS", tmp_path)
    text = 'bloc "x"\ntell me "first"\nrun skill e-anime -> status\ntell me "e-anime finished"'
    record = bloc.execute("x", text=text)
    assert record["status"] == "failed" and record["line"] == 3
    assert "No skill called “e-anime”" in record["error"]
    assert not any("first" in line for line in record["lines"])  # stopped before doing anything


def test_an_unquoted_question_and_an_unused_answer():
    found = warnings('bloc "top kdrama"\nask ai result-> prices')
    assert found[0][0] == 2 and "“result” isn't in quotes" in found[0][1]
    assert any("nothing uses it" in m and "prices" in m for _, m in found)
    assert warnings('bloc "x"\nask ai "Top 3 kdramas?" -> top\ntell me "{top}"') == []


def test_a_message_partly_in_quotes_and_a_name_for_two_things():
    text = (
        'bloc "Ask Researcher"\ninput task = "find prices"\n'
        'ask agent researcher "{task}" -> answer\ntell me "{answer}"\n'
        'ask me "Go ahead?" -> answer\ntell me answer as list "Done: {answer}"'
    )
    found = dict(warnings(text))
    assert "holds two different things (lines 3, 5)" in found[5]
    assert "Only part of this is in quotes" in found[6]


def test_single_quotes_work_like_double_quotes():
    info = bloc.check("bloc \"Picture search\"\ninput look_for = 'CAT'\ninput keep_in = 'my pictures'\ntell me 'hi {look_for}'")
    assert info["ok"] and info["inputs"] == {"look_for": "CAT", "keep_in": "my pictures"}
    assert info["warnings"] == []
    assert bloc.check("bloc \"x\"\ninput a = 'it's'")["inputs"]["a"] == "'it's'"  # a ' inside: as before


def test_a_missing_required_value_is_an_error_with_its_line():
    info = bloc.check('bloc "x"\n\nuse tool youtube.search with count = 3 -> found')
    assert not info["ok"] and info["errors"][0]["line"] == 3
    assert "youtube.search needs query" in info["errors"][0]["message"]


def test_a_tool_that_isnt_ready_and_a_placeholder_input(monkeypatch):
    monkeypatch.setitem(registry.TOOLS, "youtube", registry.TOOLS["youtube"])
    monkeypatch.setattr(registry.TOOLS["youtube"], "status", lambda: (False, "add a YouTube API key in Tools"))
    text = 'bloc "x"\ninput url = "https://example.com/product"\nuse tool youtube.search with query = url -> v\ntell me "{v}"'
    found = dict(warnings(text))
    assert "example value" in found[2] and "YouTube isn't ready yet: add a YouTube API key" in found[3]


def test_warnings_never_stop_a_good_bloc(monkeypatch):
    monkeypatch.setattr(bloc, "warnings_of", lambda text, p: 1 / 0)
    info = bloc.check('bloc "x"\ntell me "hi"')
    assert info["ok"] and info["warnings"][0]["message"].startswith("Walaa couldn't look for warnings")
