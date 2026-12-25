"""lang-bloc as a real little language: expressions everywhere, inline {expressions} in text,
lists, built-in functions, while / until, leave loop / next, and your own functions."""

import pytest
from test_bloc import FakeTools

from walaa.blocs import lang as bloc


def run(text, inputs=None):
    tools = FakeTools()
    r = bloc.Run(text, "test", inputs, tools=tools)
    status, result = r.start()
    return result, r, tools.told


def told(text):
    return run(text)[2]


def errors(text):
    return bloc.check(text)["errors"]


# ------------------------------------------------------------------ expressions


@pytest.mark.parametrize(
    "expr, expected",
    [
        ("1 + 2 * 3", 7),
        ("(1 + 2) * 3", 9),
        ("10 / 4", 2.5),
        ("10 % 3", 1),
        ("-2 * -3", 6),
        ("2 * (3 + (4 - 1))", 12),
        ("price * 0.9", 90),
        ("price + shipping", 130),
        ('"Hello " + name', "Hello Sara"),
        ("[1, 2] + [3]", [1, 2, 3]),
        ("len(name)", 4),
        ("upper(name)", "SARA"),
        ('replace("a-b-c", "-", " ")', "a b c"),
        ("round(10 / 3, 2)", 3.33),
        ("max(3, 9, 4)", 9),
        ("min([5, 2, 8])", 2),
        ("sum([1, 2, 3])", 6),
        ("average([2, 4])", 3),
        ("abs(-4)", 4),
        ("range(1, 4)", [1, 2, 3, 4]),
        ("range(3)", [1, 2, 3]),
        ("range(0, 10, 5)", [0, 5, 10]),
        ('split("a, b ,c")', ["a", "b", "c"]),
        ('join(["a", "b"], " + ")', "a + b"),
        ("first([4, 5])", 4),
        ("last([4, 5])", 5),
        ("sort([3, 1, 2])", [1, 2, 3]),
        ('sort(["b", "A", "c"])', ["A", "b", "c"]),
        ("reverse([1, 2])", [2, 1]),
        ('unique(["a", "A", "b"])', ["a", "b"]),
        ("take([1, 2, 3], 2)", [1, 2]),
        ("skip([1, 2, 3], 2)", [3]),
        ('number("1,250")', 1250),
        ('price("PS5 slim – 3 900 DH")', 3900),
        ('short("hello world", 6)', "hello…"),
        ('starts("Hello", "he")', True),
        ("[10, 20, 30][2]", 20),
        ("[10, 20, 30][-1]", 30),
        ("[10][5]", ""),
        ("price > 50 and not sold", True),
        ("price > 500 or sold", False),
        ("3 in [1, 2, 3]", True),
        ('"x" not in ["a"]', True),
        ("[1, 2] contains 2", True),
        ('name is "sara"', True),
        ('name != "Bob"', True),
        ("price >= 100", True),
        ('"" is empty', True),
        ("[] is not empty", False),
        ("nothing is empty", True),
        ("yes and true", True),
    ],
)
def test_expressions(expr, expected):
    result, _, _ = run(f'set price = 100\nset shipping = 30\nset name = "Sara"\nset sold = no\nreturn {expr}')
    assert result == expected


def test_inline_expressions_in_text():
    assert told(
        'set price = 3900\nset name = "sara"\n'
        'tell me "Hi {upper(name)}: {price} now, {price * 0.9} with 10% off, {round(price / 3)} a month"'
    ) == ["Hi SARA: 3900 now, 3510 with 10% off, 1300 a month"]
    assert told('set n = 2\ntell me "{n + 1} items, {len(["a", "b"])} words"') == ["3 items, 2 words"]


def test_json_and_css_in_text_stay_as_they_are():
    assert told('tell me "Reply with {\\"ok\\": true} and use {color: red}"') == ['Reply with {"ok": true} and use {color: red}']


def test_find_results_in_expressions():
    result, _, _ = run(
        'find "ps5" -> offers\nreturn [len(offers), offers[2].title, min(pick(offers, "price")), '
        'len(where(offers, "title", "slim")), offers.cheapest.price, sort(offers, "price")[1].title]'
    )
    assert result == [2, "PS5 used", 3500, 1, 3500, "PS5 used"]


def test_dates():
    result, _, _ = run("return [len(today()), len(now()), hour() >= 0, len(weekday()) > 3]")
    assert result == [10, 5, True, True]


# ------------------------------------------------------------------ lists and loops


def test_lists_add_remove_and_loop_controls():
    text = """set evens = []
for each n in range(1, 20):
  if n % 2 is 1:
    next
  if n > 10:
    leave loop
  add n to evens
remove 4 from evens
return evens"""
    assert run(text)[0] == [2, 6, 8, 10]


def test_while_and_until():
    assert run("set n = 1\nwhile n < 100:\n  set n = n * 2\nreturn n")[0] == 128
    assert run("set n = 0\nrepeat until n is 5:\n  set n = n + 1\nreturn n")[0] == 5
    assert run("set n = 0\nwhile yes:\n  set n = n + 1\n  if n is 3:\n    leave loop\nreturn n")[0] == 3


def test_a_loop_that_never_ends_is_stopped():
    with pytest.raises(bloc.BlocError, match="went round 200 times"):
        run("set n = 0\nwhile n >= 0:\n  set n = n + 1")


def test_for_each_on_a_number_and_nested_loops():
    text = "set out = []\nfor each i in 3:\n  for each j in [1, 2]:\n    if j is 2:\n      leave loop\n    add i * 10 + j to out\nreturn out"
    assert run(text)[0] == [11, 21, 31]


# ------------------------------------------------------------------ your own functions


def test_functions_return_values_and_keep_their_variables_inside():
    text = '''define with_tax(price, rate):
  set total = price * (1 + rate / 100)
  return round(total, 2)

define fact(n):
  if n <= 1:
    return 1
  return n * fact(n - 1)

set total = 0
set a = with_tax(100, 20)
call with_tax(50, 10) -> b
tell me "{a} {b} {fact(5)} {total}"'''
    assert told(text) == ["120 55 120 0"]


def test_a_function_can_use_the_tools():
    assert told('define greet(who):\n  tell me "Hello {who}"\ncall greet("Sara")\ncall greet(upper("ali"))') == [
        "Hello Sara",
        "Hello ALI",
    ]


def test_runaway_recursion_is_stopped():
    with pytest.raises(bloc.BlocError, match="at most 30 deep"):
        run("define f(n):\n  return f(n + 1)\nreturn f(1)")


@pytest.mark.parametrize(
    "text, line, words",
    [
        ("set x = lenght(3)", 1, "no function called lenght().*Did you mean len"),
        ("define f(a):\n  return a\nset x = f(1, 2)", 3, r"f\(\) takes 1 value"),
        ("next", 1, "only works inside a loop"),
        ("leave loop", 1, "only works inside a loop"),
        ("if yes:\n  define f():\n    return 1", 2, "top level"),
        ("define f():\n  return 1\ndefine f():\n  return 2", 3, "defined twice"),
        ("define len(x):\n  return 1", 1, "built-in"),
        ('tell me "{pricee * 2}"\nset price = 1', 1, r"I don't know \{pricee\}"),
        ("set x = round(3", 1, "expected"),
        ('set x = "abc', 1, "quote"),
        ("define f(a, a):\n  return a", 1, "define total"),
    ],
)
def test_mistakes_are_found_before_running(text, line, words):
    import re

    errs = errors(text)
    assert errs and errs[0]["line"] == line and re.search(words, errs[0]["message"]), errs


# ------------------------------------------------------------------ older blocs keep working


@pytest.mark.parametrize(
    "text, expected",
    [
        ('set word = "hello"\nif {word} is hello:\n  tell me "yes"', ["yes"]),
        ('find "x" -> offers\nif {offers.first.title} contains PS5 slim:\n  tell me "found"', ["found"]),
        ('set url = https://shop.ma/a-b?x=1\ntell me "{url}"', ["https://shop.ma/a-b?x=1"]),
        ('set who = Karim B.\ntell me "{who}"', ["Karim B."]),
        ('ask me "go?" -> ok\nif ok:\n  tell me "going"', ["going"]),
        ('set n = 3\nif {n} > 2 and {n} < 5:\n  tell me "between"', ["between"]),
    ],
)
def test_older_blocs_keep_working(text, expected):
    assert told(text) == expected


def test_every_saved_bloc_on_this_computer_still_checks():
    from pathlib import Path

    real = Path(__file__).resolve().parent.parent / "data" / "blocs"
    for f in real.glob("*.bloc") if real.is_dir() else []:
        assert bloc.check(f.read_text(encoding="utf-8"))["ok"], (f.name, bloc.check(f.read_text(encoding="utf-8"))["errors"])


# ------------------------------------------------------------------ it and expect: one step's result flows to the next


def test_it_is_the_last_steps_result():
    text = """set offers = [3, 1, 2]
call sort(offers) -> sorted
tell me "first {it.first}"
find "phones" -> found
tell me "{it.count} found"
set it = "mine"
tell me "{it}"
"""
    result, r, said = run(text)
    assert said[0] == "first 1" and said[1].endswith("found") and said[2] == "mine"


def test_expect_stops_with_your_reason_and_can_be_caught():
    result, r, said = run('set n = 3\nexpect n > 2\nexpect {n} is 3\ntell me "ok"')
    assert said == ["ok"] and "  ✓ n > 2" in r.lines
    with pytest.raises(bloc.BlocError, match="too few: 3"):
        run('set n = 3\nexpect n > 5 else "too few: {n}"')
    with pytest.raises(bloc.BlocError, match="I expected n > 5, and it isn't so"):
        run("set n = 3\nexpect n > 5")
    caught = 'set n = 3\ntry:\n  expect n > 5 else "need more than 5"\nif it fails:\n  tell me "caught: {error}"'
    assert told(caught) == ["caught: need more than 5"]
    assert not errors('expect it is empty else "nothing yet"')


def test_commas_inside_calls_and_lists_stay_in_one_value():
    text = 'set names = ["Ali", "Sara"]\nuse tool notes.write with note = "x", text = "Hi " + join(names, ", ")'
    program = bloc.parse(text)
    values = program["body"][1]["with"]
    assert list(values) == ["note", "text"]
    assert not errors('use tool sheet.add_row with sheet = "s", tags = ["a", "b"], n = max(1, 2)')


def test_an_input_can_be_one_of_some_words(tmp_path):
    from walaa.blocs import graph
    from walaa.tools import files

    text = (
        'input save = "no" one of "no", "list", note, sheet\n'
        "input kind one of image, text\n"
        'input folder = "pics"\n'
        "use tool files.find with folder = folder, kind = kind -> found\n"
        'tell me "{save} {kind} {len(found)}"'
    )
    got = bloc.check(text)
    assert got["choices"] == {"save": ["no", "list", "note", "sheet"], "kind": ["image", "text"]}
    assert got["inputs"]["kind"] == "image" and set(got["picks"]) == {"save", "kind", "folder"}
    (tmp_path / "pics").mkdir()
    files.add_folder("pics", str(tmp_path / "pics"))
    program = bloc.parse(text)
    assert [c["value"] for c in bloc.input_choices(program, "folder")["choices"]][0] == "pics"  # the tool's own list
    assert [c["value"] for c in bloc.input_choices(program, "save")["choices"]] == ["no", "list", "note", "sheet"]
    r = bloc.Run(text, "t", {"save": "List"}, stop_event=None)
    told = []
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told == ["list image 0"]  # written in any case, kept as the choice is
    with pytest.raises(bloc.BlocError, match="save is one of no, list, note, sheet"):
        bloc.Run(text, "t", {"save": "email"}, stop_event=None)
    assert "starts as one of its choices" in bloc.check('input save = "x" one of a, b')["errors"][0]["message"]
    nodes = graph.graph_of(text + "\n")  # the editor keeps the choices, both ways
    assert graph.code_of(nodes).startswith('input save = "no" one of "no", "list", note, sheet\ninput kind one of image')


def test_inputs_have_a_kind_and_say_what_they_are_for(tmp_path):
    from walaa.blocs import graph
    from walaa.tools import files

    text = (
        'input save: yes/no = no about "Keep the answer"\n'
        "input count: number = 5\n"
        'input where: folder = "pics"\n'
        "input how: one of fast, slow\n"
        "input ai: model\n"
        'input words = "hello"\n'
        'tell me "{save} {count} {where} {how} {words}"'
    )
    got = bloc.check(text)
    assert got["ok"] and got["types"] == {
        "save": "yes/no",
        "count": "number",
        "where": "folder",
        "how": "one of",
        "ai": "model",
        "words": "text",
    }
    assert got["abouts"] == {"save": "Keep the answer"} and got["inputs"]["save"] is False and got["inputs"]["count"] == 5
    assert {"save", "where", "how", "ai"} <= set(got["picks"])
    (tmp_path / "pics").mkdir()
    files.add_folder("pics", str(tmp_path / "pics"))
    program = bloc.parse(text)
    assert [c["value"] for c in bloc.input_choices(program, "where")["choices"]] == ["pics"]
    assert [c["value"] for c in bloc.input_choices(program, "save")["choices"]] == ["yes", "no"]
    r = bloc.Run(text, "t", {"save": "yes", "count": "7", "how": "Slow"}, stop_event=None)
    told = []
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told == ["yes 7 pics slow hello"]  # "7" is 7, "yes" is yes
    for given, says in (({"save": "maybe"}, "save is yes or no"), ({"count": "many"}, "count is a number")):
        with pytest.raises(bloc.BlocError, match=says):
            bloc.Run(text, "t", given, stop_event=None)
    for bad, says in (
        ("input s: colour", "an input's kind is"),
        ("input s: yes/no = maybe", "s is yes or no"),
        ('input s: number = "x"', "s is a number"),
    ):
        assert says in bloc.check(bad)["errors"][0]["message"], bad
    nodes = graph.graph_of(text + "\n")  # the editor keeps each kind and about, both ways
    assert graph.code_of(nodes).startswith(text.split("\ntell")[0])


def test_yes_picks_the_first_real_choice_of_a_one_of_input():
    p = bloc.parse('bloc "t"\ninput save: one of "no", "list", "note", "sheet"\nreturn save\n')
    assert bloc.input_given("save", "yes", p) == "list"
    assert bloc.input_given("save", True, p) == "list"
    assert bloc.input_given("save", "False", p) == "no"
    assert bloc.input_given("save", "", p) == "no"
    assert bloc.input_given("save", "Note", p) == "note"
    with pytest.raises(bloc.BlocError):
        bloc.input_given("save", "drawer", p)


def test_a_picture_in_the_folder_chosen_above_and_a_field_shown_only_when_needed(tmp_path):
    from walaa.tools import files

    for sub in ("shop", "home"):
        (tmp_path / "pics" / sub).mkdir(parents=True)
    (tmp_path / "pics" / "shop" / "cat-on-sofa.png").write_bytes(b"x")
    (tmp_path / "pics" / "home" / "dog.png").write_bytes(b"x")
    files.add_folder("pics", str(tmp_path / "pics"))
    text = (
        'bloc "t"\n'
        'input folder: folder = "pics/shop"\n'
        'input name: picture in folder about "The picture"\n'
        'input save: one of "no", "list"\n'
        'input save_in = "p" if save is not "no" about "Where"\n'
        "return name\n"
    )
    got = bloc.check(text)
    assert got["ok"] and got["insides"] == {"name": "folder"}
    assert got["shows"] == {"save_in": {"input": "save", "not": True, "word": "no"}}
    program = bloc.parse(text)
    pick = lambda v: [c["value"] for c in bloc.input_choices(program, "name", v)["choices"]]  # noqa: E731
    assert pick({}) == ["cat-on-sofa.png"]  # in the folder it starts as, named from it
    assert pick({"folder": "pics/home"}) == ["dog.png"]  # follows the folder you pick
    with pytest.raises(bloc.BlocError, match="write input other above it"):
        bloc.parse('bloc "t"\ninput a = "x" if other is "y"\nreturn a\n')
