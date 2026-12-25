"""Opening sites, plain-language requests, /make, /stop and friends: Telegram as the remote control."""

import pytest

from tests.test_remote import FakeAPI, bot, button, env, msg, pair  # noqa: F401 (fixtures)
from walaa.ai import assistant
from walaa.blocs import lang as bloc
from walaa.core import settings
from walaa.skills import schedules
from walaa.tools import opener


@pytest.fixture
def opened(monkeypatch):
    urls = []
    monkeypatch.setattr(opener.webbrowser, "open", lambda u, new=0: urls.append(u))
    return urls


@pytest.fixture
def now(bot, monkeypatch):
    """Run the bot's background work right away, so tests can check what it sent."""
    monkeypatch.setattr(bot, "background", lambda fn, *args: fn(*args))
    pair(bot)
    return bot


def keys(bot):
    return [b["callback_data"] for row in bot.api.sent()[-1]["reply_markup"]["inline_keyboard"] for b in row]


# ------------------------------------------------------------------ opener


@pytest.mark.parametrize(
    "text, url",
    [
        ("youtube lofi music", "https://www.youtube.com/results?search_query=lofi+music"),
        ("google maps café Rabat", "https://www.google.com/maps/search/?api=1&query=caf%C3%A9+Rabat"),
        ("يوتيوب", "https://www.youtube.com/"),
        ("google for weather", "https://www.google.com/search?q=weather"),
        ("example.com/page", "https://example.com/page"),
        ("https://a.ma/x?y=1", "https://a.ma/x?y=1"),
        ("something random", None),
        ("https://two words", None),
    ],
)
def test_resolve(text, url):
    assert opener.resolve(text) == url


def test_wants_open_only_for_open_messages():
    assert opener.wants_open("open youtube cats") == "https://www.youtube.com/results?search_query=cats"
    assert opener.wants_open("افتح جوجل") == "https://www.google.com/"
    assert opener.wants_open("youtube cats") is None
    assert opener.wants_open("open the fridge") is None


def test_open_url_refuses_other_schemes():
    for bad in ("file:///C:/Windows", "javascript:alert(1)", "ftp://x.ma", ""):
        with pytest.raises(ValueError):
            opener.open_url(bad, opener=lambda u: None)
    got = []
    assert opener.open_url("https://a.ma", opener=got.append) == "https://a.ma" and got == ["https://a.ma"]


def test_assistant_open_action():
    def ask(system, schema, content):
        return {
            "action": "open",
            "name": "",
            "values": [],
            "text": "lofi",
            "place": "youtube",
            "cron": "",
            "when": "",
            "say": "Opening.",
        }

    p = assistant.understand("put some lofi on youtube", [], [], ask=ask)
    assert p["action"] == "open" and p["url"] == "https://www.youtube.com/results?search_query=lofi"
    p = assistant.understand("open it", [], [], ask=lambda *a: {**ask(*a), "place": "", "text": "nowhere"})
    assert p["action"] == "unclear"


# ------------------------------------------------------------------ telegram


def test_open_command_and_plain_open(now, opened):
    now.handle(msg("/open youtube lofi"))
    assert opened == ["https://www.youtube.com/results?search_query=lofi"] and "Opened" in now.api.last()
    now.handle(msg("افتح يوتيوب", mid=2))
    assert opened[-1] == "https://www.youtube.com/"
    now.handle(msg("/open the moon", mid=3))
    assert "What should I open?" in now.api.last() and len(opened) == 2


def test_plain_message_becomes_a_proposal(now, monkeypatch, opened):
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    monkeypatch.setattr(
        assistant,
        "understand",
        lambda wish, skills, blocs: {
            "action": "open",
            "say": "I'll open YouTube.",
            "url": "https://www.youtube.com/",
            "wish": wish,
        },
    )
    now.handle(msg("put youtube on please", mid=4))
    assert "I'll open YouTube." in now.api.last()
    do, no = keys(now)
    assert do.startswith("do:") and no.startswith("no:")
    assert opened == []  # nothing happens before the tap
    now.handle(button(do))
    assert opened == ["https://www.youtube.com/"]
    now.handle(button(do))  # a proposal is used once
    assert now.api.calls[-1][1].get("text") == "That's too old. Send it again."


def test_proposal_runs_a_bloc_only_after_the_tap(now, monkeypatch):
    bloc.save_text("greet", 'bloc "Greet"\ninput who = "you"\nset result = "hi {who}"')
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    monkeypatch.setattr(
        assistant,
        "understand",
        lambda wish, skills, blocs: {
            "action": "run_bloc",
            "say": "Run Greet?",
            "name": "greet",
            "title": "Greet",
            "values": {"who": "Sara"},
            "wish": wish,
        },
    )
    now.handle(msg("say hi to sara", mid=5))
    assert "who: Sara" in now.api.last()
    now.handle(button(keys(now)[1]))  # No
    assert now.api.calls[-1][1].get("text") == "OK, nothing done."
    now.handle(msg("say hi to sara", mid=6))
    now.handle(button(keys(now)[0]))
    assert any("hi Sara" in s["text"] for s in now.api.sent())


def test_unclear_offers_to_build_it(now, monkeypatch):
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    monkeypatch.setattr(
        assistant,
        "understand",
        lambda wish, skills, blocs: {"action": "unclear", "say": "I don't have that yet.", "wish": wish, "text": ""},
    )
    now.handle(msg("water my plants every day", mid=7))
    build, search = keys(now)
    assert build.startswith("do:") and search.startswith("find:")


def test_make_writes_a_bloc_and_saves_on_tap(now, monkeypatch):
    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    script = 'bloc "Morning hello"\nwhen daily at 08:00\ntell me "good morning"'
    from walaa.ai import understand

    monkeypatch.setattr(understand, "understand", lambda r, skills: {"goal": "Say good morning", "questions": []})
    monkeypatch.setattr(
        bloc, "write_for_me", lambda d, skills, **kw: {"text": script, "note": "Says hi.", "check": bloc.writer_check(script)}
    )
    now.handle(msg("/make say good morning every day at 8"))
    assert "Morning hello" in now.api.last() and "runs on its own" in now.api.last()
    assert "💬 It would tell you: good morning" in now.api.last() and "nothing was sent" in now.api.last()
    save, run, no = keys(now)
    assert save.endswith(":save") and run.endswith(":run") and len(save.encode()) <= 64
    assert bloc.load_text("morning-hello") is None  # nothing saved before the tap
    now.handle(button(save))
    assert bloc.load_text("morning-hello") == script
    now.handle(button(save))
    assert now.api.calls[-1][1].get("text") == "That draft is too old. Ask again with /make."


def test_make_without_ai(now, monkeypatch):
    monkeypatch.setattr(settings, "ai_ready", lambda: False)
    now.handle(msg("/make a thing that checks prices"))
    assert "needs an AI" in now.api.last()


def test_stop_and_approvals_and_searches(now):
    now.handle(msg("/stop"))
    assert now.api.last() == "Nothing is running."
    now.handle(msg("/approvals", mid=2))
    assert "Nothing is waiting" in now.api.last()
    now.handle(msg("/searches", mid=3))
    assert "No searches yet" in now.api.last()


def test_stop_current_stops_the_skill(monkeypatch):
    class Proc:
        stopped = False

        def poll(self):
            return None

        def terminate(self):
            Proc.stopped = True

    assert schedules.stop_current() is None
    monkeypatch.setitem(schedules.RUNNING, "proc", Proc())
    monkeypatch.setitem(schedules.ACTIVE, "run", {"skill": "new-order"})
    assert schedules.stop_current(grace_s=0) == "new-order" and Proc.stopped and schedules.RUNNING["stopped"]
    monkeypatch.setitem(schedules.RUNNING, "stopped", False)


def test_stop_answers_the_runs_question_and_ends_it_only_if_stuck(monkeypatch):
    import subprocess
    import time

    from walaa.core import approvals

    class Proc:
        stopped = False

        def poll(self):
            return None

        def wait(self, timeout=None):
            raise subprocess.TimeoutExpired("walaa", timeout)

        def terminate(self):
            Proc.stopped = True

    mine = approvals.create("new-order", 2, 7, "Click “Send”", "x", timeout_s=60)
    other = approvals.create("other-skill", 1, 3, "Click “Pay”", "x", timeout_s=60)
    monkeypatch.setitem(schedules.RUNNING, "proc", Proc())
    monkeypatch.setitem(schedules.ACTIVE, "run", {"skill": "new-order"})
    assert schedules.stop_current(grace_s=0.1) == "new-order"
    assert approvals.get(mine["id"])["status"] != "pending"  # the run sees Stop and ends by itself
    assert approvals.get(other["id"])["status"] == "pending"  # another skill's question stays
    for _ in range(50):
        if Proc.stopped:
            break
        time.sleep(0.05)
    assert Proc.stopped  # still busy after the grace time: ended
    monkeypatch.setitem(schedules.RUNNING, "stopped", False)


def test_make_asks_what_it_needs_first(now, monkeypatch):
    """/make asks what's missing; the next message is the answers, and /skip writes it anyway."""
    from walaa.ai import understand

    monkeypatch.setattr(settings, "ai_ready", lambda: True)
    asks = [{"ask": "Which sheet has your stock?", "example": "stock"}, {"ask": "Your supplier's email?", "example": "a@b.ma"}]
    monkeypatch.setattr(understand, "understand", lambda r, skills: {"goal": "Email the supplier what is low", "questions": asks})
    seen = []
    script = 'bloc "Low stock"\ntell me "ok"'

    def write(d, skills, **kw):
        seen.append(d)
        return {"text": script, "note": "", "check": bloc.writer_check(script)}

    monkeypatch.setattr(bloc, "write_for_me", write)
    now.handle(msg("/make email my supplier what is low"))
    last = now.api.last()
    assert "I understood: Email the supplier what is low" in last and "1. Which sheet has your stock? (e.g. stock)" in last
    assert seen == []  # nothing written before the answers
    now.handle(msg("stock 2026\ncases@supplier.example", mid=3))
    assert "- Which sheet has your stock? stock 2026" in seen[0] and "- Your supplier's email? cases@supplier.example" in seen[0]
    assert "Low stock" in now.api.last()
    now.handle(msg("/make email my supplier what is low", mid=4))
    now.handle(msg("/skip", mid=5))
    assert len(seen) == 2 and "They answered" not in seen[1]
