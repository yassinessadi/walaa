from walaa.ai import assistant

SKILLS = [
    {
        "name": "new-order",
        "task": "Enter a new order",
        "variables": {"customer": {"default": "Karim"}, "amount": {"default": "990"}},
    },
    {"name": "check-mail", "task": "Check mail", "variables": {}},
]
BLOCS = [
    {"name": "price-watch", "title": "Price watch", "about": "cheapest offer", "inputs": {"item": "PS5"}, "ok": True},
    {"name": "broken", "title": "Broken", "inputs": {}, "ok": False},
]


def answer(**kw):
    base = {"action": "unclear", "name": "", "values": [], "text": "", "place": "", "cron": "", "when": "", "say": ""}
    sent = []

    def ask(system, schema, content):
        sent.append(content)
        return {**base, **kw}

    return ask, sent


def test_run_skill_keeps_only_real_values_and_fills_defaults():
    ask, sent = answer(
        action="run_skill",
        name="new-order",
        say="I'll add Sara's order.",
        values=[{"name": "customer", "value": "Sara"}, {"name": "password", "value": "x"}],
    )
    out = assistant.understand("add an order for Sara", SKILLS, BLOCS, ask=ask)
    assert out["action"] == "run_skill" and out["name"] == "new-order"
    assert out["values"] == {"customer": "Sara", "amount": "990"}  # invented "password" is dropped
    assert "new-order: Enter a new order (values: customer, amount)" in sent[0] and "price-watch" in sent[0]
    assert "broken" not in sent[0]  # a bloc with errors isn't offered


def test_invented_names_become_a_question():
    ask, _ = answer(action="run_skill", name="pay-bills", say="Paying.")
    out = assistant.understand("pay my bills", SKILLS, BLOCS, ask=ask)
    assert out["action"] == "unclear" and "pay-bills" in out["say"] and out["suggest"] == ["write_bloc", "teach"]
    ask, _ = answer(action="run_bloc", name="nope")
    assert assistant.understand("x", SKILLS, BLOCS, ask=ask)["action"] == "unclear"


def test_skill_and_bloc_mixups_are_corrected():
    ask, _ = answer(action="run_skill", name="price-watch")
    out = assistant.understand("watch prices", SKILLS, BLOCS, ask=ask)
    assert out["action"] == "run_bloc" and out["values"] == {"item": "PS5"}
    ask, _ = answer(action="run_bloc", name="check-mail")
    assert assistant.understand("mail", SKILLS, BLOCS, ask=ask)["action"] == "run_skill"


def test_bloc_inputs_and_schedule_cron_are_checked():
    ask, _ = answer(action="run_bloc", name="Price-Watch", values=[{"name": "item", "value": "iPhone"}])
    out = assistant.understand("watch iphone prices", SKILLS, BLOCS, ask=ask)
    assert out["name"] == "price-watch" and out["values"] == {"item": "iPhone"} and out["say"]
    ask, _ = answer(action="schedule_skill", name="check-mail", cron="0 9 * * 1-5", when="weekdays at 09:00")
    out = assistant.understand("check mail every workday at 9", SKILLS, BLOCS, ask=ask)
    assert out["cron"] == "0 9 * * 1-5" and out["when"] == "weekdays at 09:00"
    ask, _ = answer(action="schedule_skill", name="check-mail", cron="sometimes")
    assert assistant.understand("x", SKILLS, BLOCS, ask=ask)["action"] == "unclear"


def test_other_actions_and_unknown_action():
    ask, _ = answer(action="find", text="used PS5", place="Rabat")
    out = assistant.understand("ps5 in rabat", SKILLS, BLOCS, ask=ask)
    assert out["text"] == "used PS5" and out["place"] == "Rabat"
    assert assistant.understand("ps5 in casablanca", SKILLS, BLOCS, ask=ask)["place"] == ""  # a place they never said
    ask, _ = answer(action="write_bloc", text="")
    assert assistant.understand("every morning check offers then tell me", SKILLS, BLOCS, ask=ask)["text"].startswith(
        "every morning"
    )
    ask, _ = answer(action="delete_everything", text="ok")
    assert assistant.understand("x", SKILLS, BLOCS, ask=ask)["action"] == "unclear"


def test_ask_over_http(monkeypatch):
    from fastapi.testclient import TestClient

    from walaa.web import server

    c = TestClient(server.app, base_url="http://localhost:4317")
    assert c.post("/ask", json={"text": "x"}).status_code == 422
    assert c.post("/ask", json={"text": "hello there"}).status_code == 503  # no AI connected

    def fake(system, schema, content):
        return {
            "action": "answer",
            "name": "",
            "values": [],
            "text": "You have no skills yet.",
            "place": "",
            "cron": "",
            "when": "",
            "say": "",
        }

    monkeypatch.setattr(assistant, "ask_json", fake)
    r = c.post("/ask", json={"text": "what can you do?"}).json()
    assert r["action"] == "answer" and r["say"] == "You have no skills yet."
