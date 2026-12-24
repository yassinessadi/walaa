import json

import pytest
from fastapi.testclient import TestClient

from walaa.core import approvals
from walaa.skills import build as sk
from walaa.skills import schedules
from walaa.web import server

EXT = "chrome-extension://" + "a" * 32


@pytest.fixture
def client(tmp_path, monkeypatch, rec):
    for mod, name, sub in [
        (server, "RECORDINGS", "recordings"),
        (server, "SKILLS", "skills"),
        (server, "RUNS", "runs"),
        (sk, "SKILLS", "skills"),
        (schedules, "SKILLS", "skills"),
        (approvals, "APPROVALS", "approvals"),
    ]:
        monkeypatch.setattr(mod, name, tmp_path / sub)
    monkeypatch.setattr(schedules, "SCHEDULES_FILE", tmp_path / "schedules.json")
    (tmp_path / "recordings").mkdir()
    for i, (c, a) in enumerate([("Karim", "990"), ("Sara", "450")], 1):
        r = rec(customer=c, amount=a)
        r.update(id=f"r{i}", startedAt=1797776357191 + i)
        (tmp_path / "recordings" / f"r{i}.json").write_text(json.dumps(r), encoding="utf-8")
    return TestClient(server.app, base_url="http://localhost:4317")


# ------------------------------------------------------------------ safety


def test_other_websites_cannot_act(client):
    a = approvals.create("s", 1, 1, "Send", timeout_s=60)
    r = client.post(f"/approvals/{a['id']}", json={"decision": "approve"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403
    assert approvals.get(a["id"])["status"] == "pending"
    for path, body in [("/runs", {"skill": "x"}), ("/schedules", {"skill": "x", "cron": "* * * * *"})]:
        assert client.post(path, json=body, headers={"Origin": "http://localhost.evil.example"}).status_code == 403
    assert client.delete("/recordings/r1", headers={"Origin": "null"}).status_code == 403


def test_dns_rebinding_host_is_refused(client):
    assert client.get("/skills", headers={"Host": "evil.example:4317"}).status_code == 403


def test_dashboard_extension_and_local_programs_can_act(client):
    a = approvals.create("s", 1, 1, "Send", timeout_s=60)
    r = client.post(f"/approvals/{a['id']}", json={"decision": "skip"}, headers={"Origin": "http://localhost:4317"})
    assert r.status_code == 200 and r.json()["status"] == "skipped" and r.json()["decidedBy"] == "dashboard"
    r = client.post("/recordings", content=json.dumps({"id": "x1", "steps": []}), headers={"Origin": EXT})
    assert r.status_code == 200
    assert client.delete("/recordings/x1").status_code == 200  # no Origin: a local program


def test_cors_only_for_the_extension(client):
    r = client.options("/recordings", headers={"Origin": EXT, "Access-Control-Request-Method": "POST"})
    assert r.headers.get("access-control-allow-origin") == EXT
    r = client.options("/recordings", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in r.headers


# ------------------------------------------------------------------ pages and lists


def test_the_old_dashboard_leads_to_the_app(client):
    assert client.get("/classic", follow_redirects=False).headers["location"] == "/app/"
    assert client.get("/static/app.css").status_code == 404  # gone: every page is in the app
    assert "aiReady" in client.get("/health").json()


def test_recordings_list(client):
    recs = client.get("/recordings").json()
    assert [r["id"] for r in recs] == ["r2", "r1"]  # newest first
    assert recs[0]["typed"] == 4 and recs[0]["clicks"] == 2  # raw, before cleaning


def test_make_skill_from_two_recordings(client):
    r = client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new order", "ai": False})
    assert r.status_code == 200
    s = r.json()
    assert s["name"] == "new-order" and set(s["variables"]) == {"customer_name", "amount_mad"}
    listed = client.get("/skills").json()
    assert listed[0]["name"] == "new-order" and listed[0]["asks"] == 1
    assert client.get("/skills/new-order").json()["version"] == sk.SKILL_VERSION


def test_make_skill_checks_input(client):
    assert client.post("/skills", json={"recordings": ["nope"], "ai": False}).status_code == 404
    assert client.post("/skills", json={"recordings": [], "ai": False}).status_code == 422
    assert client.post("/skills", json={"recordings": ["r1", "r2", "r1"], "ai": False}).status_code == 422


def test_runs_list(client, tmp_path):
    (tmp_path / "runs").mkdir()
    (tmp_path / "runs" / "a.json").write_text(
        json.dumps(
            {
                "skill": "new-order",
                "source": "schedule:abc",
                "status": "waiting",
                "startedAt": "2026-12-20T10:00:00",
                "steps": [
                    {"n": 1, "description": "Open", "result": "done"},
                    {"n": 2, "description": "Send", "result": "approval-expired"},
                ],
            }
        ),
        encoding="utf-8",
    )
    runs = client.get("/runs").json()
    assert runs[0]["stepsDone"] == 1 and runs[0]["stoppedAt"]["description"] == "Send"


# ------------------------------------------------------------------ runs, approvals, schedules


def test_start_run_checks(client, monkeypatch):
    client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new-order", "ai": False})
    assert client.post("/runs", json={"skill": "nope"}).status_code == 404
    assert client.post("/runs", json={"skill": "new-order", "values": {"colour": "red"}}).status_code == 400
    started = []
    monkeypatch.setattr(schedules, "run_entry", lambda entry, log: started.append(entry))
    r = client.post("/runs", json={"skill": "new-order", "values": {"customer_name": "Ali"}, "show": False})
    assert r.status_code == 200
    import time

    time.sleep(0.2)
    assert started[0]["source"] == "dashboard" and started[0]["headless"] is True
    with schedules.RUN_LOCK:
        assert client.post("/runs", json={"skill": "new-order"}).status_code == 409


def test_approvals_api(client):
    a = approvals.create("s", 2, 3, "Send", timeout_s=60)
    assert [x["id"] for x in client.get("/approvals").json()] == [a["id"]]
    assert client.post(f"/approvals/{a['id']}", json={"decision": "maybe"}).status_code == 400
    assert client.post(f"/approvals/{a['id']}", json={"decision": "approve"}).status_code == 200
    assert client.post(f"/approvals/{a['id']}", json={"decision": "approve"}).status_code == 409
    assert client.get("/approvals").json() == []
    assert len(client.get("/approvals?status=all").json()) == 1
    assert client.post("/approvals/nothere1", json={"decision": "approve"}).status_code == 404


def test_schedules_api(client):
    client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new-order", "ai": False})
    assert client.post("/schedules", json={"skill": "new-order", "cron": "whenever"}).status_code == 400
    r = client.post("/schedules", json={"skill": "new-order", "cron": "0 9 * * 1-5", "values": {"customer_name": "Ali"}})
    assert r.status_code == 200 and r.json()["nextRun"]
    sid = r.json()["id"]
    assert client.get("/schedules").json()["schedules"][0]["id"] == sid
    assert client.delete(f"/schedules/{sid}").status_code == 200
    assert client.delete(f"/schedules/{sid}").status_code == 404


# ------------------------------------------------------------------ redesign: review, home, teach, watch, find


@pytest.fixture
def made(client):
    r = client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new-order", "ai": False, "minutesSaved": 6})
    assert r.status_code == 200
    return r.json()


def step_no(skill, pred):
    return next(i for i, s in enumerate(skill["steps"], 1) if pred(s))


def test_patch_approvals_and_minutes(client, made):
    send = step_no(made, lambda s: s.get("risky"))
    other = step_no(made, lambda s: s["action"] == "fill" and not s.get("needsApproval"))
    goto = step_no(made, lambda s: s["action"] == "goto")
    assert made["minutesSaved"] == 6

    r = client.patch("/skills/new-order", json={"approvals": {str(other): True}, "minutesSaved": 9})
    assert r.status_code == 200
    s = r.json()
    assert s["steps"][other - 1]["needsApproval"] and s["steps"][other - 1]["approvalBy"] == "you"
    assert s["minutesSaved"] == 9
    assert client.get("/skills/new-order").json()["steps"][other - 1]["needsApproval"]  # saved

    assert client.patch("/skills/new-order", json={"approvals": {str(send): False}}).status_code == 409  # locked
    assert client.patch("/skills/new-order", json={"approvals": {str(goto): True}}).status_code == 400
    assert client.patch("/skills/new-order", json={"minutesSaved": -1}).status_code == 422
    assert client.patch("/skills/nope", json={}).status_code == 404

    s = client.patch("/skills/new-order", json={"approvals": {str(other): False}, "minutesSaved": None}).json()
    assert not s["steps"][other - 1].get("needsApproval") and s["minutesSaved"] is None


def test_edit_in_words_without_key(client, made, monkeypatch):
    from walaa.ai import core as ai

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setattr(ai, "load_env", lambda: None)
    r = client.post("/skills/new-order/edit", json={"instruction": "rename the customer"})
    assert r.status_code == 503 and "ANTHROPIC_API_KEY" in r.json()["detail"]
    assert client.post("/understand", json={"description": "Every Monday I send invoices"}).status_code == 503


def test_overview_and_insights(client, made):
    o = client.get("/overview").json()
    assert o["runsWeek"] == 0 and o["skillsOn"] == 0 and o["today"] == []
    assert client.get("/insights").json() == []  # both recordings already learned


def test_insights_offer_to_make_a_skill(client):
    items = client.get("/insights").json()
    assert [i["kind"] for i in items] == ["make"]
    assert sorted(items[0]["action"]["recordings"]) == ["r1", "r2"]


def test_teach_plan(client, tmp_path, monkeypatch):
    monkeypatch.setattr(server, "TEACH_FILE", tmp_path / "teach.json")
    assert client.get("/teach").json() is None
    bad = client.post("/teach", json={"task": "Anime", "sites": ["javascript:alert(1)"]})
    assert bad.status_code == 400
    r = client.post(
        "/teach",
        json={
            "task": "Anime",
            "sites": ["https://www.youtube.com/results?x=1", "www.youtube.com"],
            "minutes": 5,
            "cron": "0 99 * * *",
        },
    )
    assert r.status_code == 200
    plan = client.get("/teach").json()
    assert plan["sites"] == ["www.youtube.com"] and plan["cron"] is None and plan["minutes"] == 5
    # The extension reads it with no Origin; other websites can't change it.
    assert client.post("/teach", json={"task": "x"}, headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.delete("/teach").status_code == 200 and client.get("/teach").json() is None


def test_watch_never_shows_secret_values(client, monkeypatch):
    monkeypatch.setitem(server.WATCH, "session", None)
    assert client.get("/watch").json() is None
    session = {
        "task": "Pay",
        "allowedHosts": ["bank.example"],
        "startedAt": 1797776357191,
        "steps": [
            {"action": "goto", "url": "https://bank.example/", "host": "bank.example"},
            {"action": "navigated", "url": "https://bank.example/x"},
            {"action": "fill", "secret": True, "value": "hunter2", "target": {"label": "Password"}},
            {"action": "fill", "value": "Sara", "target": {"label": "Name"}},
        ],
    }
    assert client.post("/watch", json={"session": session}, headers={"Origin": EXT}).json() == {"watching": True}
    w = client.get("/watch").json()
    assert "hunter2" not in json.dumps(w)
    assert [s["action"] for s in w["steps"]] == ["goto", "fill", "fill"]
    assert w["steps"][1]["private"] and w["steps"][2]["value"] == "Sara"
    assert w["startedAt"].startswith("2026-12-20")
    client.post("/watch", json={"session": None}, headers={"Origin": EXT})
    assert client.get("/watch").json() is None
    client.post("/watch", json={"session": session}, headers={"Origin": EXT})
    assert client.post("/watch/clear").json() == {"watching": False}  # the screen's own Stop
    assert client.get("/watch").json() is None


def test_finds_api(client, tmp_path, monkeypatch):
    from walaa.ai.core import AIUnavailable
    from walaa.find import finder

    monkeypatch.setattr(finder, "FINDS", tmp_path / "finds")

    def no_key(req, client=None):
        raise AIUnavailable("add ANTHROPIC_API_KEY to .env to use Find for me")

    monkeypatch.setattr(finder, "search", no_key)
    assert client.post("/finds", json={"query": "tent"}).status_code == 503
    assert client.post("/finds", json={"query": "tent", "sort": "random"}).status_code == 422

    found = {"summary": "s", "bestPick": None, "bestPickWhy": None, "results": [], "tips": []}
    monkeypatch.setattr(finder, "search", lambda req, client=None: found)
    entry = client.post("/finds", json={"query": "tent", "location": "Rabat"}).json()
    assert entry["request"]["location"] == "Rabat"
    assert client.get("/finds").json()[0]["id"] == entry["id"]
    assert client.get(f"/finds/{entry['id']}").json()["summary"] == "s"
    assert client.get("/finds/..%2F..%2Fx").status_code == 404
    assert client.delete(f"/finds/{entry['id']}").status_code == 200
    assert client.get(f"/finds/{entry['id']}").status_code == 404


def test_the_teach_plan_lives_in_the_data_folder(tmp_path):
    """WALAA_DATA (and Docker's /data) moves the plan too, like everything else Walaa keeps."""
    import os
    import subprocess
    import sys

    from walaa import ROOT

    out = subprocess.run(
        [sys.executable, "-c", "from walaa.web import server; print(server.TEACH_FILE)"],
        cwd=ROOT,
        env={**os.environ, "WALAA_DATA": str(tmp_path), "PYTHONIOENCODING": "utf-8"},
        capture_output=True,
        text=True,
        timeout=120,
    ).stdout.strip()
    assert out == str(tmp_path.resolve() / "teach.json")


def test_skill_names_duplicates_and_one_recording(client):
    """Names were cut mid-word (…-anime-e), a second skill with the same name wrote over the first,
    and a skill from one recording didn't say a second one would make it cleaner."""
    assert sk.slug("Search YouTube for new anime episodes") == "search_youtube_for_new_anime"
    assert sk.slug("x" * 40) == "x" * 30  # one long word: cut where it must
    first = client.post("/skills", json={"recordings": ["r1"], "name": "new order", "ai": False}).json()
    assert any("one recording" in w for w in first["warnings"])
    again = client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new order", "ai": False}).json()
    assert again["name"] == "new-order-2" and any("already have a skill called new-order" in w for w in again["warnings"])
    assert client.get("/skills/new-order").json()["name"] == "new-order"  # the first one is still there
    assert not any("one recording" in w for w in again["warnings"])


def test_two_fields_with_the_same_label_get_their_own_names():
    from walaa.skills.build import build_skill

    steps = [
        {"action": "fill", "value": v, "target": {"label": "Search", "selectors": [f"#s{i}"]}, "host": "a.com"}
        for i, v in enumerate(["tea", "milk"])
    ]
    skill = build_skill([{"steps": steps}], "t")
    assert sorted(v["label"] for v in skill["variables"].values()) == ["Search", "Search (2)"]
