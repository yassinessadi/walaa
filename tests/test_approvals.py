from datetime import timedelta

import pytest

from walaa.core import approvals
from walaa.skills import runner


@pytest.fixture(autouse=True)
def folder(tmp_path, monkeypatch):
    monkeypatch.setattr(approvals, "APPROVALS", tmp_path / "approvals")
    return tmp_path / "approvals"


def make(**kw):
    args = dict(
        skill="new-order",
        step=5,
        total=6,
        description="Click “Send order”",
        reason="sends it",
        values={"customer_name": "سارة"},
        source="schedule:abc",
        timeout_s=60,
    )
    args.update(kw)
    return approvals.create(**args)


def test_create_and_list(folder):
    a = make()
    assert a["status"] == "pending" and (folder / f"{a['id']}.json").exists()
    assert [x["id"] for x in approvals.list_all("pending")] == [a["id"]]
    assert approvals.get(a["id"])["values"]["customer_name"] == "سارة"


@pytest.mark.parametrize("decision, status", [("approve", "approved"), ("skip", "skipped"), ("stop", "stopped")])
def test_decide(decision, status):
    a = make()
    assert approvals.decide(a["id"], decision)["status"] == status
    assert approvals.list_all("pending") == []
    with pytest.raises(approvals.NotPending):
        approvals.decide(a["id"], "approve")


def test_decide_checks_input():
    with pytest.raises(ValueError):
        approvals.decide(make()["id"], "maybe")
    with pytest.raises(KeyError):
        approvals.decide("nothere1", "approve")
    with pytest.raises(KeyError):
        approvals.decide("../../etc", "approve")


@pytest.mark.parametrize("decision", ["approve", "skip", "stop"])
def test_wait_returns_the_decision(decision):
    a = make()
    calls = []

    def sleep(_):
        calls.append(1)
        approvals.decide(a["id"], decision, by="test")

    assert approvals.wait(a["id"], sleep=sleep) == decision
    assert len(calls) == 1


def test_wait_expires():
    a = make(timeout_s=60)
    later = lambda: approvals.now() + timedelta(minutes=2)  # noqa: E731
    assert approvals.wait(a["id"], sleep=lambda _: None, clock=later) == "expired"
    assert approvals.get(a["id"])["status"] == "expired"


def test_deleted_file_means_stop(folder):
    a = make()
    (folder / f"{a['id']}.json").unlink()
    assert approvals.wait(a["id"], sleep=lambda _: None) == "stop"


# ------------------------------------------------- runner.get_approval

SKILL = {"name": "new-order", "steps": [{}, {}, {}, {}, {"description": "Click “Send order”", "needsApproval": True}]}
STEP = SKILL["steps"][4]


@pytest.mark.parametrize("answer, decision", [("y", "approve"), ("yes", "approve"), ("s", "skip"), ("", "stop"), ("n", "stop")])
def test_get_approval_at_the_keyboard(answer, decision):
    assert runner.get_approval(SKILL, STEP, 5, {}, True, ask_fn=lambda _: answer) == (decision, None)


def test_get_approval_nobody_and_no_waiting():
    assert runner.get_approval(SKILL, STEP, 5, {}, False, wait_s=0) == ("nobody", None)
    assert approvals.list_all() == []


def test_get_approval_creates_pending_and_waits():
    seen = {}

    def wait_fn(approval_id):
        seen["pending"] = approvals.get(approval_id)
        return "approve"

    decision, approval_id = runner.get_approval(
        SKILL, STEP, 5, {"x": "1"}, False, wait_s=600, source="schedule:abc", wait_fn=wait_fn
    )
    assert decision == "approve" and approval_id == seen["pending"]["id"]
    assert seen["pending"]["status"] == "pending"
    assert seen["pending"]["source"] == "schedule:abc" and seen["pending"]["step"] == 5
