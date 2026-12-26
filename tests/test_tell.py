"""Teach → Tell: the AI's plan is checked part by part. Nothing it invents is used, and a plan
that doesn't hold together becomes one short question."""

import pytest
from fastapi.testclient import TestClient

from walaa.ai import tell
from walaa.ai.core import AIUnavailable

TOOLS = [
    {"name": "gsheets", "title": "Google Sheets", "about": "read and add rows", "key": None, "ready": True, "why": ""},
    {
        "name": "gmail",
        "title": "Gmail",
        "about": "read and send email",
        "key": {"label": "Gmail key", "set": False, "required": True},
        "ready": False,
        "why": "add its key",
    },
]
SKILLS = [{"name": "new-order", "task": "Add an order", "hosts": ["admin.myshop.ma"]}]


def answer(**kw):
    base = {
        "task": "Invoice reminders",
        "when": "every_week",
        "time": "09:30",
        "day": "monday",
        "steps": ["Read the unpaid invoices in my sheet", "Email each client a reminder"],
        "sites": [],
        "asks_first": ["Before sending each email"],
        "route": "tools",
        "why": "Sheets and Gmail can do all of it.",
        "tools": ["gsheets", "Gmail"],
        "skill": "",
        "missing": [{"ask": "Which sheet?", "example": "https://docs.google.com/…"}],
        "question": "",
    }
    return {**base, **kw}


WORDS = "every monday I copy unpaid invoices from my sheet and email each client a reminder"


def test_a_tools_plan_is_kept_and_says_which_key_is_missing():
    p = tell.check(answer(), WORDS, TOOLS, SKILLS)
    assert p["ok"] and p["route"] == "tools" and p["question"] is None
    assert [t["name"] for t in p["tools"]] == ["gsheets", "gmail"]
    assert p["tools"][1]["needsKey"] == "Gmail key" and p["tools"][0]["needsKey"] is None
    assert p["when"] == {"choice": "every_week", "time": "09:30", "day": "monday", "cron": "30 9 * * 1"}
    assert p["missing"] == [{"ask": "Which sheet?", "example": "https://docs.google.com/…"}]


def test_an_invented_tool_is_never_used_and_the_route_becomes_show():
    p = tell.check(answer(tools=["MagicCRM"], sites=["admin.myshop.ma"]), WORDS, TOOLS, SKILLS)
    assert p["tools"] == [] and p["dropped"]["tools"] == ["MagicCRM"]
    assert p["route"] == "show" and p["sites"] == ["admin.myshop.ma"] and p["missing"] == []


def test_a_site_you_never_named_is_dropped_and_then_it_asks_one_question():
    p = tell.check(answer(route="show", tools=[], sites=["www.salesforce.com"]), WORDS, TOOLS, SKILLS)
    assert p["sites"] == [] and p["dropped"]["sites"] == ["www.salesforce.com"]
    assert not p["ok"] and p["question"].startswith("Which website")
    # the AI's own question is preferred when it gave one
    p = tell.check(answer(route="show", tools=[], question="On which site is your shop?"), WORDS, TOOLS, SKILLS)
    assert p["question"] == "On which site is your shop?"


def test_sites_you_named_or_your_skills_use_are_kept_never_google():
    words = "every morning I copy new orders from my shop on shop.example.com to my sheet"
    p = tell.check(
        answer(route="show", tools=[], sites=["https://shop.example.com/admin", "admin.myshop.ma", "www.google.com"]),
        words,
        TOOLS,
        SKILLS,
    )
    assert p["sites"] == ["shop.example.com", "admin.myshop.ma"]


def test_a_skill_must_exist():
    assert tell.check(answer(skill="new-order"), WORDS, TOOLS, SKILLS)["skill"] == "new-order"
    assert tell.check(answer(skill="made-up"), WORDS, TOOLS, SKILLS)["skill"] is None


def test_no_steps_is_a_question_not_a_guess():
    p = tell.check(answer(steps=[]), WORDS, TOOLS, SKILLS)
    assert not p["ok"] and p["question"]


@pytest.mark.parametrize(
    "when, time, day, cron",
    [
        ("every_day", "7:05", "", "5 7 * * *"),
        ("weekdays", "", "", "0 9 * * 1-5"),
        ("every_week", "18:00", "friday", "0 18 * * 5"),
        ("every_week", "25:00", "someday", "0 9 * * 1"),
        ("every_month", "08:00", "15", "0 8 15 * *"),
        ("every_month", "08:00", "31", "0 8 1 * *"),
        ("when_i_ask", "09:00", "monday", None),
        ("every_hour", "09:00", "", None),  # not a choice: when you ask
    ],
)
def test_the_code_writes_the_schedule_never_the_ai(when, time, day, cron):
    assert tell.when_of(when, time, day)["cron"] == cron


def test_understand_gives_the_ai_only_real_tools_and_your_answer(monkeypatch):
    monkeypatch.setattr(tell, "catalog", lambda: TOOLS)
    seen = {}

    def ask(system, schema, content):
        seen.update(system=system, content=content)
        return answer()

    p = tell.understand(WORDS, SKILLS, answer="The sheet is my Invoices sheet", ask=ask)
    assert "- gsheets: Google Sheets" in seen["system"] and "new-order (Add an order)" in seen["system"]
    assert seen["content"].endswith("They answered your question: The sheet is my Invoices sheet")
    assert p["ok"]


def test_the_page_gets_the_plan_or_says_the_ai_is_not_ready(monkeypatch):
    from walaa.web import server

    client = TestClient(server.app, base_url="http://localhost:4317")
    monkeypatch.setattr(tell, "catalog", lambda: TOOLS)
    monkeypatch.setattr(tell, "ask_json", lambda *a, **k: answer())
    r = client.post("/teach/understand", json={"description": WORDS})
    assert r.status_code == 200 and r.json()["route"] == "tools"

    def off(*a, **k):
        raise AIUnavailable("no AI is connected")

    monkeypatch.setattr(tell, "ask_json", off)
    r = client.post("/teach/understand", json={"description": WORDS})
    assert r.status_code == 503
