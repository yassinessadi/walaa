import json
from types import SimpleNamespace

import pytest

from walaa.ai import core as ai
from walaa.skills import build as sk


@pytest.fixture
def skill(rec):
    return sk.build_skill([rec(password=True)], "new-order")


def review(**over):
    base = {"variables": [], "steps": [], "approvals": [], "summary": "ok"}
    base.update(over)
    return base


# ---------------------------------------------------------------- payload


def test_payload_has_no_secrets_or_query_strings(skill):
    skill["steps"][0]["url"] = "http://localhost:4317/demo?token=SECRET#frag"
    data = json.dumps(ai.payload(skill), ensure_ascii=False)
    assert "SECRET" not in data and "frag" not in data
    secret = next(s for s in ai.payload(skill)["steps"] if s.get("secret"))
    assert "value" not in secret
    assert "css=" not in data  # brittle css paths are noise


def test_payload_truncates_long_values(skill):
    skill["variables"]["customer_name"]["default"] = "x" * 500
    v = ai.payload(skill)["variables"][0]
    assert len(v["example"]) == ai.MAX_EXAMPLE


def test_strip_url_keeps_templates():
    assert ai.strip_url("{{page_url}}") == "{{page_url}}"
    assert ai.strip_url("https://a.com/p?q=1") == "https://a.com/p"


# ----------------------------------------------------------- apply_review


def test_rename_updates_templates(skill):
    out = ai.apply_review(skill, review(variables=[{"name": "amount_mad", "new_name": "order_amount", "label": "Order amount"}]))
    assert "order_amount" in out["variables"] and "amount_mad" not in out["variables"]
    assert any(s.get("value") == "{{order_amount}}" for s in out["steps"])
    assert out["variables"]["order_amount"]["default"] == "990"
    # original untouched
    assert "amount_mad" in skill["variables"]


@pytest.mark.parametrize("bad", ["Order Amount", "1st", "", "x" * 41, "اسم", "a-b", "{{x}}"])
def test_invalid_names_are_ignored(skill, bad):
    out = ai.apply_review(skill, review(variables=[{"name": "amount_mad", "new_name": bad, "label": ""}]))
    assert "amount_mad" in out["variables"]


def test_colliding_names_are_ignored(skill):
    out = ai.apply_review(
        skill,
        review(
            variables=[
                {"name": "amount_mad", "new_name": "customer_name", "label": ""},
                {"name": "product", "new_name": "item", "label": ""},
            ]
        ),
    )
    assert list(out["variables"]) == ["customer_name", "item", "amount_mad"]


def test_unknown_variable_ignored(skill):
    out = ai.apply_review(skill, review(variables=[{"name": "nope", "new_name": "x", "label": "X"}]))
    assert out["variables"] == skill["variables"]


def test_descriptions_are_checked(skill):
    out = ai.apply_review(
        skill,
        review(
            steps=[
                {"n": 2, "description": "Type the  customer's name"},
                {"n": 3, "description": "x" * 200},
                {"n": 4, "description": "Type {{amount_mad}}"},
                {"n": 99, "description": "nope"},
            ]
        ),
    )
    assert out["steps"][1]["description"] == "Type the customer's name"
    assert out["steps"][2]["description"] == skill["steps"][2]["description"]
    assert out["steps"][3]["description"] == skill["steps"][3]["description"]
    assert [c["step"] for c in out["ai"]["changes"]] == [2]


def test_approvals_only_added_never_removed(skill):
    risky = [i for i, s in enumerate(skill["steps"], 1) if s.get("needsApproval")]
    out = ai.apply_review(
        skill,
        review(
            approvals=[
                {"n": 7, "reason": "Adds a new order"},  # "Add another" click
                {"n": 1, "reason": "opening a page"},  # goto: ignored
            ]
        ),
    )
    now = [i for i, s in enumerate(out["steps"], 1) if s.get("needsApproval")]
    assert set(risky) <= set(now)
    assert 7 in now and 1 not in now
    assert out["steps"][6]["approvalBy"] == "ai"
    # a review with nothing in it removes nothing
    assert [i for i, s in enumerate(ai.apply_review(skill, review())["steps"], 1) if s.get("needsApproval")] == risky


def test_garbage_review_is_harmless(skill):
    out = ai.apply_review(skill, {"variables": "x", "steps": [1, None], "approvals": [{"n": "3"}]})
    assert out["steps"] == skill["steps"] and out["variables"] == skill["variables"]


def test_diff_in_markdown(skill):
    out = ai.apply_review(
        skill,
        review(
            variables=[{"name": "amount_mad", "new_name": "order_amount", "label": "Order amount"}],
            steps=[{"n": 2, "description": "Type the customer's name"}],
            approvals=[{"n": 7, "reason": "Adds a new order"}],
        ),
    )
    md = sk.to_markdown(out)
    assert "```diff" in md
    assert "- amount_mad (Amount (MAD))" in md and "+ order_amount (Order amount)" in md
    assert "+ Type the customer's name" in md
    assert "+ asks you first: Adds a new order" in md
    assert "(Adds a new order)" in md  # also shown on the step itself
    assert "order_amount=" in md  # the run example uses the new name


# --------------------------------------------------------------- improve


class FakeClient:
    def __init__(self, text=None, stop_reason="end_turn", error=None):
        self.text, self.stop_reason, self.error, self.sent = text, stop_reason, error, None
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self.create))

    def create(self, **kwargs):
        self.sent = kwargs
        if self.error:
            raise self.error
        return SimpleNamespace(
            stop_reason=self.stop_reason,
            model="claude-opus-5-5",
            content=[SimpleNamespace(type="thinking"), SimpleNamespace(type="text", text=self.text)],
        )


def test_improve_applies_claude_answer(skill):
    client = FakeClient(
        json.dumps(review(variables=[{"name": "amount_mad", "new_name": "order_amount", "label": "Order amount"}]))
    )
    out = ai.improve(skill, client=client, log=lambda *_: None)
    assert "order_amount" in out["variables"]
    assert out["ai"]["model"] == "claude-opus-5-5"
    assert client.sent["model"] == ai.MODEL
    assert "PIN" in client.sent["messages"][0]["content"]  # the label is sent...
    assert client.sent["output_config"]["format"]["type"] == "json_schema"


@pytest.mark.parametrize(
    "client",
    [
        FakeClient("not json"),
        FakeClient(json.dumps(review()), stop_reason="refusal"),
        FakeClient(json.dumps(review()), stop_reason="max_tokens"),
        FakeClient("[1, 2]"),
    ],
)
def test_improve_falls_back(skill, client):
    logs = []
    assert ai.improve(skill, client=client, log=logs.append) is skill
    assert "rule-based" in logs[0]


def test_improve_falls_back_on_api_error(skill):
    import anthropic
    import httpx2

    err = anthropic.APIConnectionError(request=httpx2.Request("POST", "https://api.anthropic.com"))
    assert ai.improve(skill, client=FakeClient(error=err), log=lambda *_: None) is skill


def test_improve_without_key(skill, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr(ai, "load_env", lambda: None)
    logs = []
    assert ai.improve(skill, log=logs.append) is skill
    assert "ANTHROPIC_API_KEY" in logs[0]


# --------------------------------------------------------------- edit in words and understand


def test_edit_in_words_sends_the_instruction_and_records_it(skill):
    var = next(iter(skill["variables"]))
    client = FakeClient(json.dumps(review(variables=[{"name": var, "new_name": "client_name", "label": "Client"}])))
    out = ai.edit_in_words(skill, "  call the customer field client name ", client=client)
    assert "client_name" in out["variables"]
    assert out["ai"]["request"] == "call the customer field client name"
    assert "call the customer field client name" in client.sent["messages"][0]["content"]


def test_edit_in_words_needs_words(skill):
    with pytest.raises(ai.AIUnavailable):
        ai.edit_in_words(skill, "   ", client=FakeClient("{}"))


def understood(**over):
    base = {
        "task": "Invoice reminders",
        "sites": ["mail.google.com", "https://docs.google.com/spreadsheets/x"],
        "when": "Mondays 9am",
        "cron": "0 9 * * 1",
        "reads": "unpaid invoices",
        "writes": "",
        "sends": "reminder emails",
        "minutes": 25,
        "risky": "sends emails",
        "show_tip": "Do two clients.",
        "question": None,
    }
    base.update(over)
    return json.dumps(base)


def test_understand_task_cleans_sites_and_keeps_the_plan():
    u = ai.understand_task("Every Monday I email clients with unpaid invoices", client=FakeClient(understood()))
    assert u["sites"] == ["mail.google.com", "docs.google.com"]
    assert u["cron"] == "0 9 * * 1" and u["minutes"] == 25 and u["showTip"] == "Do two clients."
    assert u["question"] is None


@pytest.mark.parametrize(
    "over, key, expected",
    [
        ({"sites": ["evil", "a b.com", "javascript:alert(1)", "localhost:4317"]}, "sites", ["localhost:4317"]),
        ({"cron": "every monday"}, "cron", None),
        ({"cron": "0 99 * * *"}, "cron", None),
        ({"minutes": 0}, "minutes", None),
        ({"minutes": 9999}, "minutes", None),
        ({"minutes": 12.6}, "minutes", 13),
        ({"task": ""}, "task", "Send my report"),
    ],
)
def test_understand_task_rejects_bad_parts(over, key, expected):
    assert ai.understand_task("Send my report", client=FakeClient(understood(**over)))[key] == expected


def test_understand_task_needs_a_description():
    with pytest.raises(ai.AIUnavailable):
        ai.understand_task("  ", client=FakeClient(understood()))


def test_valid_cron():
    assert ai.valid_cron(" 0  9 * * 1-5 ") == "0 9 * * 1-5"
    assert ai.valid_cron(None) is None and ai.valid_cron("* * *") is None and ai.valid_cron("0 25 * * *") is None
