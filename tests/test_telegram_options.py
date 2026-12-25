"""Options for the Telegram commands (/find lamp --max 300 --images) and the help of each (/find --help)."""

import pytest

from tests.test_remote import bot, env, msg, pair  # noqa: F401 (fixtures)
from tests.test_telegram_pictures import FOUND
from walaa.channels import telegram, tgflags
from walaa.core import settings
from walaa.find import finder

FIND = tgflags.COMMANDS["find"]


def test_options_are_taken_out_of_the_words():
    words, opts = tgflags.parse('used iPhone 13 --max 4k --in "Casa Port" --sort cheap -i --need warranty --need=box', FIND)
    assert words == "used iPhone 13"
    assert opts == {
        "max": 4000,
        "in": "Casa Port",
        "sort": "cheapest first",
        "images": True,
        "need": ["warranty", "box"],
    }
    assert tgflags.parse("t-shirt size -5% --budget=300", FIND) == ("t-shirt size -5%", {"max": 300})
    assert tgflags.parse("مصباح مكتب --in الرباط", FIND) == ("مصباح مكتب", {"in": "الرباط"})
    assert tgflags.parse("lamp --help", FIND)[1] == {"help": True}


@pytest.mark.parametrize(
    "text, says",
    [
        ("lamp --colour red", "I don't know --colour for /find"),
        ("lamp --max", "--max needs a value, like: --max 4000"),
        ("lamp --max lots", "--max takes a number from 1 to 1000000"),
        ("lamp --count 99", "--count takes a number from 1 to 20"),
        ("lamp --sort random", "--sort is one of: best, cheapest"),
        ("lamp --in --images", "--in needs a value"),
    ],
)
def test_a_wrong_option_is_explained_never_guessed(text, says):
    with pytest.raises(tgflags.Problem, match=says.replace("(", r"\(")):
        tgflags.parse(text, FIND)


def test_every_command_has_a_help_and_the_examples_parse():
    names = {c for c, _ in telegram.COMMANDS} - {"help"}
    assert names <= set(tgflags.COMMANDS)
    for c in tgflags.COMMANDS.values():
        text = tgflags.help_text(c)
        assert text.startswith(f"/{c.name}") and c.about in text
        for e in c.examples:
            cmd, _, rest = e.partition(" ")
            assert cmd == f"/{c.name}"
            tgflags.parse(rest, c)  # never a Problem


@pytest.fixture
def paired(bot, monkeypatch):  # noqa: F811
    pair(bot)
    monkeypatch.setattr(bot, "background", lambda fn, *a: fn(*a))
    return bot


def test_help_of_a_command(paired):
    paired.handle(msg("/find --help"))
    assert paired.api.last().startswith("/find <what you want>") and "--max 4000" in paired.api.last()
    paired.handle(msg("/help search"))
    assert paired.api.last().startswith("/search <words>")
    paired.handle(msg("/status -h"))  # a command with no options explains itself too
    assert paired.api.last().startswith("/status")
    paired.handle(msg("/find lamp --colour red"))
    assert "I don't know --colour" in paired.api.last()


def test_find_options_reach_the_finder_and_the_list(paired, monkeypatch):
    asked = []
    results = [
        {"title": "Dear", "url": "https://s.example/1", "price": 300},
        {"title": "Cheap", "url": "https://s.example/2", "price": 90},
        {"title": "No price", "url": "https://s.example/3"},
        {"title": "Mid", "url": "https://s.example/4", "price": 150},
    ]
    monkeypatch.setattr(settings, "can_search", lambda: True)
    monkeypatch.setattr(finder, "search", lambda req: asked.append(req) or {"results": [dict(r) for r in results]})
    paired.handle(msg('/find desk lamp --max 200 --in Rabat --used --need "warm light" --sort cheapest --count 3'))
    req = asked[0]
    assert req["query"] == "desk lamp" and req["budget"] == "200" and req["location"] == "Rabat"
    assert req["needs"] == "warm light; used or second hand only" and req["sort"] == "cheapest first"
    text = paired.api.last()
    assert text.index("Cheap") < text.index("Mid") < text.index("Dear") and "No price" not in text


def test_searches_show_sends_one_again(paired, monkeypatch):
    monkeypatch.setattr(settings, "can_search", lambda: True)
    monkeypatch.setattr(finder, "search", lambda req: dict(FOUND, results=[dict(r) for r in FOUND["results"]]))
    paired.handle(msg("/find desk lamp"))
    paired.handle(msg("/searches"))
    assert "1. desk lamp" in paired.api.last() and "--show 1" in paired.api.last()
    paired.handle(msg("/searches --show 1"))
    assert paired.api.last().startswith("🔎 desk lamp") and "Lamp A" in paired.api.last()
    paired.handle(msg("/searches --show 9"))
    assert "You have 1 searches" in paired.api.last()


def test_search_lists_results_and_never_needs_the_ai(paired, monkeypatch):
    from walaa.tools import registry as toolkit
    from walaa.tools import web

    calls = []

    def fake(tool, action, values, **kw):
        calls.append((tool, action, values))
        return [
            {"rank": 1, "title": "Match report", "url": "https://news.example/a", "snippet": "  The   game  ", "source": "News"},
            {"rank": 2, "title": "Other", "url": "https://news.example/b"},
        ]

    monkeypatch.setattr(web, "search_ready", lambda: (True, ""))
    monkeypatch.setattr(toolkit, "call", fake)
    monkeypatch.setattr(settings, "ai_ready", lambda: False)
    paired.handle(msg("/search Morocco football --news --time today --site hespress.com --count 1"))
    assert calls == [("web", "search", {"query": "Morocco football site:hespress.com", "tab": "news", "page": 1, "time": "day"})]
    text = paired.api.last()
    assert "1. Match report (News)" in text and "The game" in text and "Other" not in text
    paired.handle(msg("/search VAT rate --answer"))
    assert "needs an AI" in paired.api.last() and len(calls) == 1


def test_top_never_writes_over_a_sheet(paired, monkeypatch, tmp_path):
    from walaa.tools import registry as toolkit
    from walaa.tools import sheets

    monkeypatch.setattr(sheets, "sheets_root", lambda: tmp_path)
    (tmp_path / "mine.csv").write_text("a\n1\n", encoding="utf-8")
    monkeypatch.setattr(toolkit, "call", lambda *a, **k: pytest.fail("must not run"))
    paired.handle(msg("/top anime 2025 --save mine"))
    assert "already have a sheet" in paired.api.last()
    assert (tmp_path / "mine.csv").read_text(encoding="utf-8") == "a\n1\n"


def test_bloc_check_and_text(paired, monkeypatch):
    from walaa.blocs import lang as bloc

    text = 'bloc "Hi"\ninput who = "Sara"\ntell me "Hi {who}"\n'
    monkeypatch.setattr(bloc, "load_text", lambda name: text if name == "hi" else None)
    monkeypatch.setattr(bloc, "execute", lambda *a, **k: pytest.fail("must not run"))
    paired.handle(msg("/bloc hi --check"))
    assert paired.api.last().startswith("✓ hi looks right.") and "Inputs: who" in paired.api.last()
    paired.handle(msg("/bloc hi --text"))
    assert 'tell me "Hi {who}"' in paired.api.last()


def test_a_long_message_goes_in_parts_cut_between_lines():
    text = "\n".join(f"line {i} " + "x" * 90 for i in range(100))
    parts = telegram.pieces(text)
    assert len(parts) == 3 and all(len(p) <= 4000 for p in parts)
    assert "\n".join(parts) == text
    assert len(telegram.pieces("y" * 50_000)) == telegram.MOST_PARTS


def test_options_help_speaks_arabic(paired, monkeypatch):
    from walaa.core import i18n

    monkeypatch.setattr(i18n, "language", lambda: "ar")
    paired.handle(msg("/find --help"))
    assert "الخيارات:" in paired.api.last() and "ميزانيتك" in paired.api.last()
    paired.handle(msg("/find lamp --max"))
    assert paired.api.last() == "‎--max يحتاج قيمة، مثل: --max 4000"
