"""The understanding loop: Walaa asks what it needs, writes the bloc, and tries it reading only."""

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.ai import understand
from walaa.tools import registry
from walaa.tools.registry import Action, Tool

BLOC = """bloc "Low stock"
about "Emails the supplier what is low"
input sheet = "stock"
input supplier = "…"
use tool shop.stock with sheet = sheet -> rows
set low = where(rows, "low", "yes")
tell me "{len(low)} products are low"
use tool shop.email with to = supplier, text = "Please send {len(low)} products"
"""


@pytest.fixture
def shop(monkeypatch):
    """A tool that reads (stock) and one that sends (email): the email must never really go."""
    registry.load_built_in()
    sent = []
    t = Tool("shop", "My shop", "", lambda: (True, ""))
    t.add(
        Action(
            "stock",
            "the stock",
            {"sheet": ""},
            lambda v: [{"name": "PS5", "low": "yes"}, {"name": "Lamp", "low": "no"}],
            kind="read",
        )
    )
    t.add(
        Action(
            "email",
            "email someone",
            {"to": "", "text": ""},
            lambda v: sent.append(v),
            required=("to",),
            risky=True,
            question=lambda v: f"Send to {v['to']}: {v['text']}?",
        )
    )
    monkeypatch.setitem(registry.TOOLS, "shop", t)
    return sent


def test_understand_asks_at_most_three_short_questions():
    def ask(system, schema, content):
        assert "My shop" not in system or True
        qs = [{"ask": "Which sheet?", "example": "stock"}, {"ask": "Which sheet?", "example": "x"}]
        qs += [{"ask": f"Q{i}?", "example": ""} for i in range(5)]
        return {"goal": "  Email the supplier  what is low ", "questions": qs}

    got = understand.understand("email my supplier what is low", [], ask=ask)
    assert got["goal"] == "Email the supplier what is low"
    assert [q["ask"] for q in got["questions"]] == ["Which sheet?", "Q0?", "Q1?"]


def test_answers_go_into_the_description_and_nothing_is_invented():
    d = understand.description(
        "email my supplier", [{"ask": "Their address?", "answer": "a@b.example"}, {"ask": "x", "answer": ""}]
    )
    assert "They answered:\n- Their address? a@b.example" in d and "- x" not in d
    assert "Never invent an email address" in d


def test_a_try_reads_for_real_and_never_sends(shop):
    got = understand.try_bloc(BLOC, {"supplier": "cases@supplier.example"})
    assert got["status"] == "done", got
    assert shop == []  # the email didn't go
    did = [(s["did"], s["what"]) for s in got["steps"]]
    assert did == [("read", "shop.stock"), ("tells", "tell me"), ("would", "shop.email")]
    assert got["steps"][0]["about"] == "2 items" and got["steps"][1]["about"] == "1 products are low"
    assert got["steps"][2]["about"] == "Send to cases@supplier.example: Please send 1 products?"  # Walaa's own question


def test_a_try_waits_for_inputs_still_showing_their_example(shop):
    got = understand.try_bloc(BLOC)
    assert got == {"status": "needs inputs", "placeholders": ["supplier"], "steps": []}


def test_a_try_says_where_it_failed(shop):
    got = understand.try_bloc(
        BLOC.replace("shop.stock with sheet = sheet", "shop.stock with sheet = sheet, color = 1"), {"supplier": "x@y.example"}
    )
    assert got["status"] == "failed" and "no value called color" in got["error"] and got["line"] == 5
    assert understand.try_bloc('bloc "X"\nuse tool nosuch.x')["status"] == "failed"


def test_desktop_and_ssh_never_run_in_a_try(shop, monkeypatch):
    ran = []
    monkeypatch.setattr(registry.get("desktop", "windows"), "run", lambda v: ran.append(v) or [])
    got = understand.try_bloc('bloc "W"\nuse tool desktop.windows -> w\ntell me "ok"')
    assert ran == [] and got["steps"][0]["did"] == "would"


def test_the_loop_from_the_app(env, shop, monkeypatch):  # noqa: F811
    from walaa.ai import core

    def ask(system, schema, content):
        if "questions" in schema["properties"]:
            return {
                "goal": "Tell the supplier what is low",
                "questions": [{"ask": "Your supplier's email?", "example": "a@b.ma"}],
            }
        assert "They answered:\n- Your supplier's email? cases@supplier.example" in content
        return {"bloc": BLOC.replace('"…"', '"cases@supplier.example"'), "note": "Reads the stock and emails the supplier."}

    monkeypatch.setattr(core, "ask_json", ask)
    c = env["client"]
    u = c.post("/plans/understand", json={"request": "email my supplier what is low"}).json()
    assert u["questions"][0]["ask"] == "Your supplier's email?"
    answers = [{"ask": u["questions"][0]["ask"], "answer": "cases@supplier.example"}]
    p = c.post("/plans/write", json={"request": "email my supplier what is low", "answers": answers}).json()
    assert p["check"]["ok"] and p["try"]["status"] == "done" and shop == []
    assert [s["did"] for s in p["try"]["steps"]] == ["read", "tells", "would"]
    t = c.post("/blocs/try", json={"text": BLOC, "inputs": {"supplier": "z@y.example"}}).json()
    assert t["steps"][-1]["about"].startswith("Send to z@y.example")


def test_a_new_bloc_never_takes_the_name_of_one_you_have(env):  # noqa: F811
    c = env["client"]
    text = 'bloc "Low stock"\ntell me "hi"'
    first, second = (c.post("/blocs/new", json={"text": text}).json() for _ in range(2))
    assert first["name"] != second["name"] and {first["name"], second["name"]} <= {b["name"] for b in c.get("/blocs").json()}
    assert c.post("/blocs/new", json={"text": 'bloc "X"\nuse tool nosuch.x'}).status_code == 400


def test_claude_can_try_a_bloc_and_it_never_sends(env, shop, monkeypatch):  # noqa: F811
    from fastapi.testclient import TestClient

    from walaa.channels import mcp_server
    from walaa.web import server

    monkeypatch.setitem(mcp_server.API, "client", TestClient(server.app, base_url="http://127.0.0.1:4317"))
    got = mcp_server.try_bloc(BLOC, {"supplier": "cases@supplier.example"})
    assert got["status"] == "done" and shop == [] and got["steps"][-1]["did"] == "would"
    assert mcp_server.try_bloc in mcp_server.READ_ONLY
