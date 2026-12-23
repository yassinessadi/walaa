"""The Bloc language as a real language: records, changing parts, small functions, fail, import."""

import pytest

from tests.test_bloc import FakeTools, run
from walaa.blocs import lang as bloc

OFFERS = 'set offers = [{title: "ps5 slim", price: 300}, {title: "ps4", price: 120}, {"title": "xbox", price: 250}]\n'


def told(text, **kw):
    status, result, r, tools = run(text, **kw)
    assert status == "done", r.lines
    return tools.told


def test_records_and_changing_one_part():
    out = told(
        OFFERS
        + """set first = offers[1]
set first.price = 280
set offers[2].price = 99
set offers[4] = {title: "wii", price: 40}
set shop = {}
set shop.name = "Ali"
set shop.tags[1] = "used"
tell me "{first.price} {offers[1].price} {offers[2].price} {len(offers)} {shop.name} {shop.tags[1]} {to_json(shop)}"
tell me "{keys(offers[1])} {has(shop, \\"name\\")} {get(shop, \\"city\\", \\"Rabat\\")} {merge(shop, {city: \\"Fes\\"}).city}"
"""
    )
    # first is a copy: changing it leaves offers[1] as it was
    assert out[0] == '280 300 99 4 Ali used {"name": "Ali", "tags": ["used"]}'
    assert out[1] == "title\nprice yes Rabat Fes"


@pytest.mark.parametrize(
    "text, words",
    [
        ("set n = 3\nset n.price = 1", "isn't a record"),
        ("set xs = [1]\nset xs[3] = 1", "the list has 1 items"),
        ("set xs = [1]\nset xs[0] = 1", "counting from 1"),
        ("set nope.price = 1", "I don't know {nope}"),
    ],
)
def test_changing_a_part_says_what_is_wrong(text, words):
    with pytest.raises(bloc.BlocError, match=words.replace("{", r"\{").replace("}", r"\}")):
        run(text)


def test_small_functions_on_lists():
    out = told(
        OFFERS
        + """set limit = 280
set cheap = filter(offers, o => o.price < limit)
set titles = offers.map(o => upper(o.title))
set total = reduce(pick(offers, "price"), (sum, p) => sum + p, 0)
set best = offers.sort_by(o => o.price).first
set by = group_by(offers, o => o.price > 200)
set big = first_where(offers, o => o.price > 1000)
tell me "{len(cheap)}|{join(titles)}|{total}|{best.title}|{len(by.yes)}|{type_of(big)}"
tell me "{every(offers, o => o.price > 100)} {some(offers, o => o.title contains \\"xbox\\")} {count_where(offers, o => o.price < 260)}"
tell me "{\\"ps5\\".upper()} {[3, 1, 2].sort().first} {2 ^ 10} {2 ^ 3 ^ 2}"
"""
    )
    assert out == ["2|PS5 SLIM, PS4, XBOX|670|ps4|2|nothing", "yes yes 2", "PS5 1 1024 512"]


def test_your_own_functions_go_in_as_values():
    out = told(
        """define double(x):
  return x * 2
define map(a, b):
  return "mine"
set twice = n => double(n)
tell me "{join(map(1, 2))} {apply(twice, 21)} {apply(\\"double\\", 4)} {type_of(twice)}"
"""
    )
    # map was not a built-in before: a bloc that defined its own keeps it
    assert out == ["mine 42 8 function"]
    with pytest.raises(bloc.BlocError, match="already a built-in"):
        bloc.parse("define len(x):\n  return 1")
    with pytest.raises(bloc.BlocError, match="isn't a function"):
        run('set f = "nope"\ntell me "{apply(f, 1)}"')


def test_fail_stops_with_your_message_and_try_catches_it():
    out = told('set item = "PS5"\ntry:\n  fail "No stock for {item}"\nif it fails:\n  tell me "caught: {error}"')
    assert out == ["caught: No stock for PS5"]
    with pytest.raises(bloc.BlocError, match="line 1: out of PS5"):
        run('fail "out of PS5"')


LIBS = {
    "money": "import tax\ndefine total(price, count):\n  return price * count + tax.vat(price)\n",
    "tax": "define vat(p):\n  return p * rate()\ndefine rate():\n  return 0.2\n",
    "loop-a": "import loop-b\ndefine f():\n  return 1\n",
    "loop-b": "import loop-a\ndefine g():\n  return 2\n",
    "broken": "define f(:\n",
}


def test_import_the_functions_of_another_bloc():
    tools = FakeTools(blocs=LIBS)
    out = told('import money\nimport "money" as m\ntell me "{money.total(10, 2)} {m.total(1, 1)}"', tools=tools)
    assert out == ["22 1.2"]
    with pytest.raises(bloc.BlocError, match="has no function called nope"):
        run("import money\ntell me {money.nope()}", FakeTools(blocs=LIBS))
    with pytest.raises(bloc.BlocError, match="imports itself"):
        run("import loop-a\ntell me 1", FakeTools(blocs=LIBS))
    with pytest.raises(bloc.BlocError, match="No bloc called “nothing-here”"):
        run("import nothing-here\ntell me 1", FakeTools(blocs=LIBS))
    with pytest.raises(bloc.BlocError, match="broken has a mistake on its line 1"):
        run("import broken\ntell me 1", FakeTools(blocs=LIBS))
    with pytest.raises(bloc.BlocError, match="top level"):
        bloc.parse("if yes:\n  import money")
    with pytest.raises(bloc.BlocError, match="used twice"):
        bloc.parse("import money\nimport tax as money")


def test_more_of_the_library():
    out = told(
        """tell me "{slice([1, 2, 3, 4], 2, 3)} {slice(\\"Walaa\\", 1, 3)} {index_of([5, 6], 6)} {flatten([[1], [2, 3]])}"
tell me "{title(\\"used ps5\\")} {matches(\\"+212600\\", \\"^\\+212\\")} {format(3900.5, 2)} {sqrt(16)}"
tell me "{add_days(\\"2026-12-30\\", 3)} {days_between(\\"2026-12-01\\", \\"2026-12-24\\")} {default(\\"\\", \\"friend\\")}"
tell me "{from_json(\\"[1, 2]\\")[2]} {values({a: 1, b: 2})} {without({a: 1, b: 2}, \\"a\\")}"
"""
    )
    assert out == [
        "2\n3 Wal 2 1\n2\n3",
        "Used Ps5 yes 3,900.50 4",
        "2027-01-02 23 friend",
        '2 1\n2 {"b": 2}',
    ]


def test_old_blocs_read_as_before():
    # a text that looks like JSON or CSS stays text; a time or an address is still text
    out = told(
        """set css = "a {color: red}"
set when = 09:30
set url = https://shop.ma/a?x=1
tell me "{css} {when} {url}"
"""
    )
    assert out == ["a {color: red} 09:30 https://shop.ma/a?x=1"]


def test_a_loop_of_small_functions_has_a_limit(monkeypatch):
    monkeypatch.setattr(bloc, "MAX_APPLY", 50)
    with pytest.raises(bloc.BlocError, match="more than 50 small function calls"):
        run("set xs = map(range(1, 100), x => x)")
