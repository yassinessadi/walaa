import json

import pytest

from walaa.skills import build as sk


def test_normalize_drops_navigations_and_repeated_fills(rec):
    steps = sk.normalize(rec()["steps"])
    actions = [s["action"] for s in steps]
    assert "navigated" not in actions
    # the partial "Kar" then "Karim B." collapse into one fill
    fills = [s for s in steps if s["action"] == "fill"]
    assert [f["value"] for f in fills] == ["Karim B.", "990"]


def test_normalize_keeps_last_of_consecutive_gotos():
    steps = [{"action": "goto", "url": "a"}, {"action": "goto", "url": "b"}]
    assert sk.normalize(steps) == [{"action": "goto", "url": "b"}]


def test_normalize_drops_same_value_refill():
    t = {"selectors": ["#x"]}
    steps = [
        {"action": "fill", "value": "1", "target": t},
        {"action": "select", "value": "a", "target": {"selectors": ["#y"]}},
        {"action": "fill", "value": "1", "target": t},
    ]
    assert len(sk.normalize(steps)) == 2


def test_one_recording_makes_every_typed_value_a_variable(rec):
    skill = sk.build_skill([rec()], "new-order")
    assert set(skill["variables"]) == {"customer_name", "product", "amount_mad"}
    assert skill["variables"]["customer_name"]["default"] == "Karim B."


def test_two_recordings_only_differences_become_variables(rec):
    skill = sk.build_skill([rec(), rec(customer="Sara M.", amount="450")], "new-order")
    assert set(skill["variables"]) == {"customer_name", "amount_mad"}
    product = next(s for s in skill["steps"] if s["action"] == "select")
    assert product["value"] == "scarf"
    assert not skill["warnings"]


def test_different_shapes_warn_and_fall_back(rec):
    other = rec()
    other["steps"] = other["steps"][:3]
    skill = sk.build_skill([rec(), other], "x")
    assert skill["warnings"]
    assert len(skill["variables"]) == 3


def test_secret_fields_have_no_value_and_need_approval(rec):
    skill = sk.build_skill([rec(password=True)], "x")
    secret = next(s for s in skill["steps"] if s.get("secret"))
    assert "value" not in secret and secret["needsApproval"]


@pytest.mark.parametrize("label", ["Send order", "Pay now", "Delete", "Envoyer", "Supprimer", "إرسال", "حذف الطلب", "تأكيد"])
def test_risky_clicks_need_approval(label):
    r = {
        "task": "t",
        "allowedHosts": ["h"],
        "steps": [{"action": "click", "host": "h", "text": label, "target": {"label": label, "selectors": ["#b"]}}],
    }
    assert sk.build_skill([r], "t")["steps"][0].get("needsApproval")


@pytest.mark.parametrize("label", ["Add another", "Next", "Search", "Sender details"])
def test_harmless_clicks_do_not(label):
    assert not sk.RISKY.search(label)


def test_new_skills_are_current_version(rec):
    skill = sk.build_skill([rec()], "x")
    assert skill["version"] == sk.SKILL_VERSION == 6
    assert skill["ai"] is None


def test_migrate_v1():
    old = {"version": 1, "name": "x", "steps": [], "variables": {}}
    new = sk.migrate(old)
    assert new["version"] == 6 and new["ai"] is None and new["warnings"] == []
    assert sk.migrate(new) == new  # idempotent


def test_make_skill_without_ai_writes_files(rec, tmp_path, monkeypatch):
    monkeypatch.setattr(sk, "SKILLS", tmp_path)
    f = tmp_path / "r.json"
    f.write_text(json.dumps(rec(customer="كريم"), ensure_ascii=False), encoding="utf-8")
    folder = sk.make_skill([f], "new-order", use_ai=False)
    data = json.loads((folder / "skill.json").read_text(encoding="utf-8"))
    assert data["variables"]["customer_name"]["default"] == "كريم"
    md = (folder / "SKILL.md").read_text(encoding="utf-8")
    assert "What Claude changed" not in md and "asks you first" in md


def test_normalize_drops_change_echo_after_enter():
    # real YouTube recording: typing, Enter, then "change" fires on blur with the same text
    t = {"selectors": ['input[name="search_query"]']}
    steps = [
        {"action": "fill", "value": "lofi", "target": t},
        {"action": "press", "key": "Enter", "target": t},
        {"action": "fill", "value": "lofi", "target": t},
    ]
    assert [s["action"] for s in sk.normalize(steps)] == ["fill", "press"]
    # a different text after Enter is a real new step
    steps[2] = {"action": "fill", "value": "jazz", "target": t}
    assert len(sk.normalize(steps)) == 3


def youtube(query):
    """Shaped like the live YouTube recording: Enter moves to the results page."""
    t = {"tag": "input", "label": "Search", "selectors": ['input[name="search_query"]']}
    home, results = "https://www.youtube.com/", f"https://www.youtube.com/results?search_query={query}"
    return {
        "task": "Search YouTube",
        "allowedHosts": ["www.youtube.com"],
        "steps": [
            {"action": "goto", "url": home, "host": "www.youtube.com"},
            {"action": "fill", "value": query, "target": t, "url": home, "host": "www.youtube.com"},
            {"action": "press", "key": "Enter", "target": t, "url": home, "host": "www.youtube.com"},
            {"action": "fill", "value": query, "target": t, "url": results, "host": "www.youtube.com"},
        ],
    }


def test_steps_that_left_the_page_expect_to_again():
    skill = sk.build_skill([youtube("lofi"), youtube("gnawa")], "yt")
    assert [s["action"] for s in skill["steps"]] == ["goto", "fill", "press"]
    assert skill["steps"][2]["expect"] == {"leavesPage": True}
    assert "expect" not in skill["steps"][1]
    assert list(skill["variables"]) == ["search"]


def test_fragment_change_is_not_leaving_the_page(rec):
    # the demo's "Send order" only changes #sent
    skill = sk.build_skill([rec()], "x")
    assert not any("expect" in s for s in skill["steps"])
    assert not any(k.startswith("_") for s in skill["steps"] for k in s)


def test_runs_must_agree_to_expect_a_page_change():
    other = youtube("gnawa")
    for s in other["steps"]:
        s["url"] = "https://www.youtube.com/"
    skill = sk.build_skill([youtube("lofi"), other], "yt")
    assert "expect" not in skill["steps"][2]


def test_migrate_v2_to_v3():
    assert sk.migrate({"version": 2, "ai": None, "warnings": []})["version"] == 6


def test_risky_steps_are_marked_and_locked(rec):
    skill = sk.build_skill([rec(password=True)], "x")
    risky = [i for i, s in enumerate(skill["steps"], 1) if s.get("risky")]
    assert len(risky) == 2  # the PIN field and "Send order"
    with pytest.raises(sk.LockedStep):
        sk.set_approvals(skill, {risky[0]: False})


def test_you_can_add_and_remove_your_own_checkpoints(rec):
    skill = sk.build_skill([rec()], "x")
    n = next(i for i, s in enumerate(skill["steps"], 1) if s["action"] == "fill")
    assert sk.set_approvals(skill, {n: True}) == [n]
    assert skill["steps"][n - 1]["approvalBy"] == "you"
    assert sk.set_approvals(skill, {n: True}) == []  # already on
    assert sk.set_approvals(skill, {n: False}) == [n]
    assert "needsApproval" not in skill["steps"][n - 1]
    with pytest.raises(ValueError):
        sk.set_approvals(skill, {1: True})  # opening a page
    with pytest.raises(ValueError):
        sk.set_approvals(skill, {99: True})


def test_migrate_marks_rule_based_checkpoints_risky():
    old = {
        "version": 3,
        "ai": None,
        "warnings": [],
        "steps": [
            {"action": "click", "needsApproval": True},
            {"action": "click", "needsApproval": True, "approvalBy": "ai"},
            {"action": "fill", "secret": True, "needsApproval": True},
            {"action": "click"},
        ],
    }
    new = sk.migrate(old)
    assert [bool(s.get("risky")) for s in new["steps"]] == [True, False, True, False]
    assert new["minutesSaved"] is None and new["version"] == 6


# ------------------------------------------------------------------ clear-the-box clicks


def clear_click(label="Clear search query"):
    return {
        "action": "click",
        "host": "www.youtube.com",
        "text": label,
        "target": {"tag": "button", "label": label, "selectors": [f'[aria-label="{label}"]']},
    }


def search_fill(value):
    return {
        "action": "fill",
        "host": "www.youtube.com",
        "value": value,
        "target": {"tag": "input", "label": "Search", "selectors": ['input[name="search_query"]']},
    }


def test_clear_click_before_typing_is_dropped():
    out = sk.normalize([clear_click(), search_fill("kdrama")])
    assert [s["action"] for s in out] == ["fill"]


@pytest.mark.parametrize("label", ["Clear search query", "Effacer la recherche", "مسح البحث", "Reset"])
def test_clear_labels(label):
    assert sk.is_clear_click(clear_click(label))


def test_clear_click_kept_when_not_followed_by_typing():
    out = sk.normalize([clear_click(), {"action": "click", "text": "Search", "target": {"label": "Search"}}])
    assert len(out) == 2
    assert not sk.is_clear_click({"action": "click", "text": "Clearance sale", "target": {"label": "Clearance sale"}})
