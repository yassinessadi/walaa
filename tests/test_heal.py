"""Skills that heal: a step found in a new place becomes a lesson you keep; nothing changes before."""

import json

import pytest

from tests.test_remote import bot, env  # noqa: F401 (fixtures)
from tests.test_tools import Site, site  # noqa: F401 (fixtures)
from walaa.skills import build, heal, runner, showme


@pytest.fixture
def skills(tmp_path, monkeypatch):
    root = tmp_path / "skills"
    for mod in (runner, build, showme):
        monkeypatch.setattr(mod, "SKILLS", root)
    monkeypatch.setattr(runner, "PROFILE", tmp_path / "profile")
    monkeypatch.setattr(runner, "RUNS", tmp_path / "runs")
    return root


def ps5(site_host, selectors):
    return {
        "name": "ps5",
        "task": "PS5 price",
        "version": 7,
        "allowedHosts": [site_host],
        "variables": {},
        "warnings": [],
        "ai": None,
        "learnedFrom": 2,
        "createdAt": "2026-12-01T09:00:00+00:00",
        "steps": [
            {
                "action": "goto",
                "description": "Open the shop",
                "selectors": [],
                "host": site_host,
                "url": f"http://{site_host}/index.html",
            },
            {
                "action": "click",
                "description": "Open the PS5 Pro",
                "label": "PS5 Pro",
                "selectors": selectors,
                "host": site_host,
                "expect": {"leavesPage": True},
            },
            {
                "action": "read",
                "description": "Read “Price”",
                "name": "price",
                "label": "Price",
                "selectors": ["#price"],
                "host": site_host,
            },
        ],
    }


def run(log_id="ps5-1797900000001"):
    try:
        status = runner.run_skill("ps5", {}, headless=True, use_chromium=True, log_id=log_id)
    except Exception as err:  # no Chromium for Playwright on this machine
        pytest.skip(f"no browser: {err}")
    return status, json.loads((runner.RUNS / f"{log_id}.json").read_text(encoding="utf-8"))


def test_a_moved_step_is_found_offered_then_kept(skills, site):  # noqa: F811
    pytest.importorskip("playwright.sync_api")
    build.save_skill(ps5(site, ["#the-old-link"]))  # the site changed: that link is gone
    before = (skills / "ps5" / "skill.json").read_text(encoding="utf-8")

    status, log = run()
    assert status == "done" and log["read"] == {"price": "6 499 DH"}
    assert len(log["heals"]) == 1 and log["steps"][1]["healedBy"] == 'link "PS5 Pro"'
    lesson = showme.get("ps5", log["heals"][0])
    assert lesson["kind"] == "heal" and lesson["step"] == 2 and lesson["heal"]["now"] == "link “PS5 Pro”"
    new = lesson["steps"][0]["selectors"]
    assert new[0] == 'role=link[name="PS5 Pro"]' and new[-1] == "#the-old-link"  # the old way stays, last
    assert (skills / "ps5" / "skill.json").read_text(encoding="utf-8") == before  # nothing changed yet

    showme.keep("ps5", lesson["id"])
    kept = runner.load_skill("ps5")
    assert kept["steps"][1]["selectors"][0] == 'role=link[name="PS5 Pro"]'
    assert "moved on the site" in kept["warnings"][-1]
    backups = list((skills / "ps5" / "before").glob("skill-*.json"))
    assert len(backups) == 1 and backups[0].read_text(encoding="utf-8") == before

    status, log = run("ps5-1797900000002")  # found at once now: nothing more to heal
    assert status == "done" and log["heals"] == [] and "healed" not in log["steps"][1]


def entry(n, result="done", description="Open the PS5 Pro"):
    return {
        "n": n,
        "description": description,
        "result": result,
        "healed": {"selectors": ["#new"], "label": "PS5 Pro", "role": "link"},
        "healedBy": 'link "PS5 Pro"',
    }


def test_only_steps_that_worked_and_can_heal_are_offered(skills):
    skill = ps5("shop.test", ["#old"])
    build.save_skill(skill)
    assert heal.propose(skill, [entry(2, result="not-found"), entry(2, description="Something else")], "r1") == []
    for unsafe in ({"secret": True}, {"pick": {"items": "css=li", "index": 1}}):
        other = json.loads(json.dumps(skill))
        other["steps"][1].update(unsafe)
        assert heal.propose(other, [entry(2)], "r1") == []
    first = heal.propose(skill, [entry(2)], "r1")
    second = heal.propose(skill, [entry(2)], "r2")  # the latest place replaces the older one
    assert len(first) == len(second) == 1 and [x["id"] for x in heal.pending_for("ps5")] == second


def test_a_heal_is_refused_when_the_skill_changed_and_telegram_keeps_them_all(skills):
    skill = ps5("shop.test", ["#old"])
    build.save_skill(skill)
    heal.propose(skill, [entry(2)], "r1")
    skill["steps"][1]["description"] = "Open the PS5 Slim"  # you changed the step meanwhile
    build.save_skill(skill)
    assert heal.keep_all("ps5") == 0 and runner.load_skill("ps5")["steps"][1]["selectors"] == ["#old"]

    skill["steps"][1]["description"] = "Open the PS5 Pro"
    build.save_skill(skill)
    heal.propose(skill, [entry(2)], "r2")
    assert heal.keep_all("ps5") == 1
    assert runner.load_skill("ps5")["steps"][1]["selectors"] == ["#new", "#old"]
    assert heal.pending_for("ps5") == [] and heal.pending_for("../etc") == []


def test_healed_step_keeps_everything_else():
    step = {"action": "click", "description": "Buy", "label": "Add to cart", "selectors": ["#a", "#b"], "needsApproval": True}
    new = heal.healed_step(step, {"selectors": ["#c", "#a"], "label": "Add to basket"})
    assert new["selectors"] == ["#c", "#a", "#b"] and new["label"] == "Add to basket" and new["needsApproval"] is True
    assert step["selectors"] == ["#a", "#b"]  # the skill's own step isn't changed in place
    assert heal.found_elsewhere(step, 'button "Add to cart"') and not heal.found_elsewhere(step, "#b")
    assert not heal.found_elsewhere(step, None)


def test_telegram_offers_one_tap_to_keep_them(skills, bot, monkeypatch):  # noqa: F811
    from tests.test_remote import button, pair
    from walaa.web import server

    pair(bot)
    skill = ps5("shop.test", ["#old"])
    build.save_skill(skill)
    ids = heal.propose(skill, [entry(2)], "r1")
    run_row = {"id": "ps5-1", "skill": "ps5", "status": "done", "heals": ids}
    monkeypatch.setattr(server, "runs_summary", lambda *a, **k: [run_row])
    bot.on_run_end({"skill": "ps5"}, "schedule:a1", "done")
    last = bot.api.sent()[-1]
    assert "1 step(s) moved on the site" in last["text"]
    data = last["reply_markup"]["inline_keyboard"][0][0]["callback_data"]
    assert data == "heal:ps5" and runner.load_skill("ps5")["steps"][1]["selectors"] == ["#old"]
    bot.handle(button(data))
    assert runner.load_skill("ps5")["steps"][1]["selectors"] == ["#new", "#old"]
    assert "Kept the new place of 1 step(s) in ps5" in bot.api.last()
