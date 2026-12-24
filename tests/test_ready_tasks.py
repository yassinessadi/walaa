"""The newer ready-made tasks on the Skills page, run end to end with their tools faked.

Each one reads, works something out, asks you where it sends, and tells you the result."""

from datetime import date

import pytest

from tests.test_chains import You, example, run
from walaa.tools import registry


@pytest.fixture
def tools(monkeypatch):
    """Fake the actions these tasks use: calls[(tool, action)] is every set of values they got."""
    registry.load_built_in()
    calls, answers = {}, {}

    def fake(tool, action, answer):
        answers[(tool, action)] = answer
        a = registry.get(tool, action)

        def ran(values):
            calls.setdefault((tool, action), []).append(values)
            got = answers[(tool, action)]
            return got(values) if callable(got) else got

        monkeypatch.setattr(a, "run", ran)
        monkeypatch.setattr(registry.TOOLS[tool], "status", lambda: (True, ""))

    return fake, calls


def test_competitor_price_watch_warns_where_they_are_cheaper(tools):
    fake, calls = tools
    rows = [
        {"product": "PS5", "my_price": "4200", "competitor": "https://shop.example/ps5"},
        {"product": "Xbox", "my_price": "3000", "competitor": "https://shop.example/xbox"},
        {"product": "Switch", "my_price": "2500", "competitor": "https://shop.example/switch"},
    ]
    fake("gsheets", "read", {"rows": rows})
    pages = {"ps5": "PS5 Slim – 3 900 DH in stock", "xbox": "Xbox Series X 3 500 DH"}

    def read(values):
        key = values["url"].rsplit("/", 1)[1]
        if key not in pages:
            raise registry.ToolError("couldn't read that page")
        return pages[key]

    fake("web", "read", read)
    fake("docs", "excel", {"path": "docs/prices/Prices.xlsx"})
    you = You()
    (status, _), r = run(example("Competitor price watch"), you)
    assert status == "done", r.lines
    report = calls[("docs", "excel")][0]["rows"]
    assert [x["note"] for x in report] == ["they are cheaper by 300", "you are cheaper or the same", "no price found"]
    assert you.told[0] == "Couldn't read the page for Switch: couldn't read that page"
    assert you.told[-1].startswith("1 of 3 products are cheaper elsewhere:\n- PS5: you 4200, they 3900")


def test_weekly_offers_posts_only_after_your_yes(tools):
    fake, calls = tools
    rows = [
        {"product": "PS5", "price": "3900", "old_price": "4200", "active": "yes"},
        {"product": "Xbox", "price": "3000", "old_price": "3200", "active": "no"},
    ]
    fake("gsheets", "read", {"rows": rows})
    fake("channel", "post", {"posted": True})
    you = You()
    (status, _), r = run(example("Weekly offers"), you, {"channel": "@shop"})
    assert status == "done", r.lines
    assert [t for t, _ in you.reviewed] == ["This week's offers", "The post (change anything you like)"]
    assert you.reviewed[0][1] == [rows[0]]  # only this week's
    assert len(you.asked) == 1 and calls[("channel", "post")][0]["channel"] == "@shop"
    assert you.told == ["Posted 1 offers to @shop"]


def test_restock_orders_what_is_low_and_asks_before_the_email(tools):
    fake, calls = tools
    rows = [
        {"product": "Cables", "in_stock": "3", "limit": "10", "order": "25"},
        {"product": "Cases", "in_stock": "2", "limit": "5", "order": ""},
        {"product": "Chargers", "in_stock": "40", "limit": "10", "order": ""},
    ]
    fake("docs", "read", {"rows": rows})
    fake("docs", "word", {"path": "docs/orders/Order.docx"})
    fake("gmail", "send", {"id": "m1"})
    you = You(keep=5)
    (status, _), r = run(example("Restock from stock"), you, {"supplier": "sup@example.com"})
    assert status == "done", r.lines
    assert [x["product"] for x in you.reviewed[0][1]] == ["Cables", "Cases"]
    text = calls[("gmail", "send")][0]["text"]
    assert "- Cables: 25\n- Cases: 10" in text and "Chargers" not in text
    assert calls[("gmail", "send")][0]["attach"] == "docs/orders/Order.docx"
    assert len(you.asked) == 1  # the email waited for your yes
    assert you.told == ["Ordered 2 products from sup@example.com. Order sheet: docs/orders/Order.docx"]


def test_daily_orders_summary_adds_up_today(tools):
    fake, _ = tools
    today = date.today().isoformat()
    rows = [
        {"date": today, "product": "PS5", "quantity": "1", "total": "3900"},
        {"date": today, "product": "Cables", "quantity": "4", "total": "200"},
        {"date": today, "product": "PS5", "quantity": "1", "total": "3900"},
        {"date": "2020-01-01", "product": "Xbox", "quantity": "9", "total": "27000"},
    ]
    fake("gsheets", "read", {"rows": rows})
    you = You()
    (status, _), r = run(example("Daily orders summary"), you)
    assert status == "done", r.lines
    assert you.told == [f"Today {today}: 3 orders, 8,000.00 MAD.\nBest sellers:\n- Cables: 4\n- PS5: 2"]
    fake("gsheets", "read", {"rows": rows[3:]})
    (status, _), r = run(example("Daily orders summary"), you := You())
    assert status == "done" and r.lines[-1] == f"■ No orders today ({today})" and you.told == []
