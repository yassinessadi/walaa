"""Options for the Telegram commands (/find lamp --max 300 --images) and the help of each (/find --help)."""

import pytest

from tests.test_remote import bot, button, env, msg, pair  # noqa: F401 (fixtures)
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


def test_tool_uses_one_action_with_words_and_values(paired, monkeypatch):
    from walaa.tools import registry as toolkit

    calls = []

    def fake_call(tool, action, values, approve=None, fake=None):
        calls.append((tool, action, values))
        return [{"rank": 1, "title": "Lofi beats", "url": "https://youtu.be/a", "channel": "Chill", "duration": "1:00:00"}]

    monkeypatch.setattr(toolkit, "call", fake_call)
    paired.handle(msg("/tool youtube.search lofi music count=3"))
    assert calls == [("youtube", "search", {"count": "3", "query": "lofi music"})]
    text = paired.api.last()
    assert text.startswith("🧰 youtube.search") and "1. Lofi beats (Chill · 1:00:00)" in text and "https://youtu.be/a" in text

    paired.handle(msg('/use web.read "https://example.com/a b"'))
    assert calls[-1] == ("web", "read", {"url": "https://example.com/a b"})
    paired.handle(msg("/tool youtube.search count=3"))
    assert "needs query" in paired.api.last() and len(calls) == 2
    paired.handle(msg("/tool youtube.dance now"))
    assert "can't dance" in paired.api.last()
    paired.handle(msg("/tool"))  # short: how to write it
    assert paired.api.last().startswith('/tool use -<short name> "words"') and "/tool help" in paired.api.last()
    paired.handle(msg("/tool --help"))  # every tool there is, with its short names
    assert paired.api.last().startswith("Short names of each ready tool:") and "✓ titles: top -top" in paired.api.last()


def test_a_risky_tool_waits_for_the_tap(paired, monkeypatch):
    from walaa.tools import registry as toolkit

    real = toolkit.call
    ran = []
    monkeypatch.setattr(toolkit.TOOLS["discord"], "status", lambda: (True, ""))
    monkeypatch.setattr(toolkit.get("discord", "post"), "run", lambda values: ran.append(values) or {"posted": True})
    monkeypatch.setattr(toolkit, "call", lambda *a, **k: real(*a, **k))
    paired.handle(msg("/tool discord.post Hello team"))
    assert ran == []  # nothing is posted before the tap
    sent = paired.api.sent()[-1]
    assert sent["text"].startswith("⏸ ")
    row = sent["reply_markup"]["inline_keyboard"][0]
    assert [b["text"] for b in row] == ["✓ Do it", "✗ No"]
    paired.handle(button(row[1]["callback_data"]))  # No: nothing happens
    assert ran == []
    paired.handle(msg("/tool discord.post Hello team"))
    paired.handle(button(paired.api.sent()[-1]["reply_markup"]["inline_keyboard"][0][0]["callback_data"]))
    assert ran == [{"text": "Hello team"}] and "posted: True" in paired.api.last()


def test_tool_understands_the_ways_people_write_it(paired, monkeypatch):
    from walaa.tools import registry as toolkit

    calls = []
    monkeypatch.setattr(toolkit, "call", lambda tool, action, values, **k: calls.append((tool, action, values)) or [])
    for text in (
        "/tool use youtube.search lofi",
        "/use tool youtube.search lofi",
        "/tools youtube.search lofi",
        "/tool run youtube.search lofi",
    ):
        paired.handle(msg(text))
    assert calls == [("youtube", "search", {"query": "lofi"})] * 4
    paired.handle(msg("/tool youtube"))
    assert "• youtube.search" in paired.api.last()
    paired.handle(msg("/tool lofi music"))
    assert paired.api.last() == "I don't know “-lofi”. See every tool and its short names with /tool help"
    paired.handle(msg("/tools nothing-like-it"))
    assert paired.api.last() == "No tool has “nothing-like-it”. See them all with /tools"


def test_tool_short_names_and_a_tool_name_alone(paired, monkeypatch):
    from walaa.tools import registry as toolkit

    calls = []
    monkeypatch.setattr(toolkit, "call", lambda tool, action, values, **k: calls.append((tool, action, values)) or [])
    paired.handle(msg('/tool use -yt "lofi music" count=5'))
    paired.handle(msg('/tool -news "Morocco" time=day'))
    paired.handle(msg("/use —news Morocco tab=videos"))  # what you write wins; a phone's — for --
    paired.handle(msg("/tool use youtube lofi"))
    paired.handle(msg("/tool use read https://example.com"))
    assert calls == [
        ("youtube", "search", {"count": "5", "query": "lofi music"}),
        ("web", "search", {"tab": "news", "time": "day", "query": "Morocco"}),
        ("web", "search", {"tab": "videos", "query": "Morocco"}),
        ("youtube", "search", {"query": "lofi"}),
        ("web", "read", {"url": "https://example.com"}),
    ]
    paired.handle(msg("/tool use -wiki Casablanca"))  # a store tool that isn't added here
    assert "there's no tool called wikipedia" in paired.api.last()


def test_your_own_short_names_and_those_a_new_tool_brings(paired, monkeypatch, tmp_path):
    from walaa.tools import registry as toolkit

    monkeypatch.setattr(tgflags, "MINE", tmp_path / "tool-aliases.json")
    monkeypatch.setattr(toolkit.get("web", "read"), "alias", "page")  # as a new plugin's file would say
    calls = []
    monkeypatch.setattr(toolkit, "call", lambda tool, action, values, **k: calls.append((tool, action, values)) or [])

    paired.handle(msg("/tool alias lofi = youtube.search count=2"))
    assert paired.api.last() == "✓ /tool use -lofi now does youtube.search count=2."
    paired.handle(msg('/tool use -lofi "rain"'))
    paired.handle(msg("/tool use -page https://example.com"))
    assert calls == [("youtube", "search", {"count": "2", "query": "rain"}), ("web", "read", {"url": "https://example.com"})]
    for name in ("web", "youtube"):  # ready, as on a computer with SearXNG
        monkeypatch.setattr(toolkit.TOOLS[name], "status", lambda: (True, ""))
    paired.handle(msg("/tool help"))
    guide = paired.api.last()
    assert "read -page" in guide and "search -lofi -yt" in guide and "Yours: lofi = youtube.search count=2" in guide

    for bad in ("/tool alias use = web.read", "/tool alias youtube = web.read", "/tool alias b!g = web.read"):
        paired.handle(msg(bad))
        assert "short name is 1 to 20" in paired.api.last(), bad
    paired.handle(msg("/tool alias x = web.read colour=red"))
    assert paired.api.last().startswith("web.read takes:")
    paired.handle(msg("/tool alias lofi off"))
    assert paired.api.last() == "✓ Forgot the short name lofi." and tgflags.mine() == {}


def test_every_short_name_points_at_a_tool_action_or_a_store_one():
    import json
    from pathlib import Path

    from walaa.tools import registry as toolkit

    store = {p.stem for p in Path("walaa/tools/gallery").glob("*.json")}
    for short, (target, preset) in tgflags.SHORT.items():
        tool, act = target.split(".")
        if tool in toolkit.TOOLS:
            a = toolkit.get(tool, act, even_off=True)
            assert set(preset) <= set(a.params), short
        else:
            assert tool in store, short
            actions = [
                x["name"] for x in json.loads(Path(f"walaa/tools/gallery/{tool}.json").read_text(encoding="utf-8"))["actions"]
            ]
            assert act in actions, short


def test_tool_reaches_the_desktop_and_plain_words(paired, monkeypatch):
    from walaa.tools import registry as toolkit

    calls, asked = [], []
    monkeypatch.setattr(
        toolkit, "call", lambda tool, action, values, **k: calls.append((tool, action, values)) or {"answer": "14"}
    )
    monkeypatch.setattr(paired, "cmd_ask", asked.append)
    paired.handle(msg('/tool use calc "10 + 4 = ?"'))
    paired.handle(msg('/tool use -notepad "buy milk"'))
    paired.handle(msg('/tool do "write my shopping list in Notepad"'))
    assert calls == [("desktop", "calc", {"sum": "10 + 4 = ?"}), ("desktop", "write", {"text": "buy milk"})]
    assert asked == ["write my shopping list in Notepad"]
    paired.handle(msg("/tool use calc 10 + 4 = ?"))  # without quotes too
    assert calls[-1] == ("desktop", "calc", {"sum": "10 + 4 = ?"})
