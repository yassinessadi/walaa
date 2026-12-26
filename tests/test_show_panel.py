"""Teach → Show: what the side panel adds to a recording (extension/panel.js) is used when
the skill is made, and nothing private is ever saved."""

import json

import pytest
from fastapi.testclient import TestClient

from walaa.skills import build

HOST = "shop.example.com"


def fill(label, value, **extra):
    return {
        "action": "fill",
        "target": {"tag": "input", "label": label, "selectors": [f'input[name="{label}"]']},
        "value": value,
        "host": HOST,
        **extra,
    }


def click(label, **extra):
    return {
        "action": "click",
        "target": {"tag": "button", "role": "button", "label": label, "selectors": [f"text={label}"]},
        "text": label,
        "host": HOST,
        **extra,
    }


@pytest.fixture
def client():
    from walaa.web import server

    return TestClient(server.app, base_url="http://localhost:4317")


def recording(*steps):
    return {
        "id": "r1",
        "task": "Price",
        "allowedHosts": [HOST],
        "steps": [{"action": "goto", "url": f"https://{HOST}/", "host": HOST}, *steps],
    }


def test_your_answer_decides_what_changes_with_one_recording():
    skill = build.build_skill([recording(fill("Client", "Acme", varies=True), fill("Note", "Thanks", varies=False))], "price")
    by_label = {s["label"]: s for s in skill["steps"] if s["action"] == "fill"}
    assert by_label["Client"]["value"].startswith("{{")
    assert by_label["Note"]["value"] == "Thanks"
    assert list(skill["variables"]) == ["client"]
    # every value was answered: no "made from one recording" warning
    assert not any("one recording" in w for w in skill["warnings"])


def test_without_an_answer_a_typed_value_is_still_an_input():
    skill = build.build_skill([recording(fill("Client", "Acme"))], "price")
    assert next(s for s in skill["steps"] if s["action"] == "fill")["value"].startswith("{{")
    assert any("one recording" in w for w in skill["warnings"])


def test_two_recordings_that_differ_win_over_a_no():
    a = recording(fill("Client", "Acme", varies=False))
    b = recording(fill("Client", "Globex", varies=False))
    skill = build.build_skill([a, b], "price")
    assert next(s for s in skill["steps"] if s["action"] == "fill")["value"].startswith("{{")


def test_a_yes_makes_an_input_even_when_both_recordings_typed_the_same():
    a = recording(fill("Client", "Acme", varies=True))
    b = recording(fill("Client", "Acme"))
    skill = build.build_skill([a, b], "price")
    assert next(s for s in skill["steps"] if s["action"] == "fill")["value"].startswith("{{")


def test_a_click_the_panel_marked_asks_first():
    # the words may be in another language the list doesn't know: the panel's mark is enough
    skill = build.build_skill([recording(click("Valider", asksFirst=True), click("Next"))], "price")
    marked = {s["label"]: bool(s.get("needsApproval")) for s in skill["steps"] if s["action"] == "click"}
    assert marked == {"Valider": True, "Next": False}


def test_card_numbers_and_secrets_are_never_kept():
    steps = [
        fill("Card", "4242 4242 4242 4242", varies=True),
        fill("Password", "hunter2", secret=True),
        fill("Phone", "0612345678"),  # digits, but not a card number
        fill("Order", "1234567890123"),  # 13 digits that fail the Luhn check
    ]
    build.keep_private(steps)
    assert steps[0] == {**steps[0], "secret": True} and "value" not in steps[0] and "varies" not in steps[0]
    assert "value" not in steps[1]
    assert steps[2]["value"] == "0612345678" and not steps[2].get("secret")
    assert steps[3]["value"] == "1234567890123"


def test_saving_a_recording_drops_a_card_number(client, tmp_path, monkeypatch):
    from walaa.web import server

    monkeypatch.setattr(server, "RECORDINGS", tmp_path)
    body = recording(fill("Card", "4242424242424242"), fill("Client", "Acme", varies=True))
    r = client.post("/recordings", content=json.dumps(body))
    assert r.status_code == 200
    saved = json.loads((tmp_path / "r1.json").read_text(encoding="utf-8"))
    card, name = saved["steps"][1], saved["steps"][2]
    assert card["secret"] is True and "value" not in card
    assert "4242" not in (tmp_path / "r1.json").read_text(encoding="utf-8")
    assert name["varies"] is True and name["value"] == "Acme"


def test_the_live_view_says_when_it_is_paused(client):
    r = client.post(
        "/watch", json={"session": {"task": "Price", "allowedHosts": [HOST], "startedAt": 1, "steps": [], "paused": True}}
    )
    assert r.status_code == 200
    assert client.get("/watch").json()["paused"] is True
    client.post("/watch", json={"session": None})


def test_the_extension_asks_for_the_side_panel_and_ships_it():
    from walaa.core import extension

    m = extension.manifest()
    assert "sidePanel" in m["permissions"]
    assert m["side_panel"]["default_path"] == "panel.html"
    folder = extension.FOLDER
    assert (folder / "panel.html").is_file() and (folder / "panel.js").is_file()
