"""Telegram bot, Claude Desktop connector (MCP tools), and the Settings API."""

import json
import time
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi.testclient import TestClient

from walaa.channels import mcp_server, telegram
from walaa.core import approvals, settings, vault
from walaa.skills import build as sk
from walaa.skills import schedules
from walaa.web import server

OWNER = 111
STRANGER = 999
TOKEN = "123456789:" + "A" * 35


@pytest.fixture
def env(tmp_path, monkeypatch, rec):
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
    monkeypatch.setattr(server, "TEACH_FILE", tmp_path / "teach.json")
    monkeypatch.setattr(telegram, "STATE_FILE", tmp_path / "telegram.json")
    from walaa.find import finder

    monkeypatch.setattr(finder, "FINDS", tmp_path / "finds")
    (tmp_path / "recordings").mkdir()
    for i, (c, a) in enumerate([("Karim", "990"), ("Sara", "450")], 1):
        r = rec(customer=c, amount=a)
        r.update(id=f"r{i}", startedAt=1797776357191 + i)
        (tmp_path / "recordings" / f"r{i}.json").write_text(json.dumps(r), encoding="utf-8")
    started = []
    monkeypatch.setattr(schedules, "run_entry", lambda entry, log: started.append(entry))
    client = TestClient(server.app, base_url="http://localhost:4317")
    assert client.post("/skills", json={"recordings": ["r1", "r2"], "name": "new-order", "ai": False}).status_code == 200
    return {"client": client, "started": started, "tmp": tmp_path}


class FakeAPI:
    def __init__(self):
        self.calls = []
        self.next_id = 100

    def __call__(self, method, **params):
        self.calls.append((method, params))
        if method == "sendMessage":
            self.next_id += 1
            return {"message_id": self.next_id}
        return True

    def sent(self):
        return [p for m, p in self.calls if m == "sendMessage"]

    def last(self):
        return self.sent()[-1]["text"]


def msg(text, chat=OWNER, kind="private", mid=1):
    return {
        "update_id": mid,
        "message": {
            "message_id": mid,
            "text": text,
            "chat": {"id": chat, "type": kind},
            "from": {"id": chat, "first_name": "Sara"},
        },
    }


def button(data, who=OWNER, mid=5):
    return {
        "update_id": 99,
        "callback_query": {"id": "cb1", "data": data, "from": {"id": who}, "message": {"message_id": mid, "chat": {"id": who}}},
    }


@pytest.fixture
def bot(env):
    vault.put(telegram.VAULT_KEY, TOKEN)
    settings.update("telegram", botName="walaa_test_bot")
    telegram.new_pair_code()
    return telegram.Bot(api=FakeAPI())


def pair(bot):
    bot.handle(msg(f"/start {settings.load()['telegram']['pairCode']}"))
    assert settings.load()["telegram"]["chatId"] == OWNER


# ------------------------------------------------------------------ pairing


def test_connect_checks_the_token(env):
    with pytest.raises(telegram.TelegramError, match="bot token"):
        telegram.connect("not-a-token")
    calls = []

    def api(token, method, **p):
        calls.append(method)
        return {"username": "my_bot"} if method == "getMe" else True

    tg = telegram.connect(TOKEN, api=api)
    assert calls[0] == "getMe" and "setMyCommands" in calls
    assert vault.get(telegram.VAULT_KEY) == TOKEN
    assert len(tg["pairCode"]) == 6 and tg["botName"] == "my_bot"
    st = telegram.status()
    assert st["pairLink"] == f"https://t.me/my_bot?start={tg['pairCode']}" and not st["paired"]
    assert TOKEN not in json.dumps(st)


def test_pairing_with_the_code(bot):
    bot.handle(msg("/start"))
    assert "isn't paired" in bot.api.last()
    bot.handle(msg("/start 000000x"))
    assert "isn't right" in bot.api.last() and settings.load()["telegram"]["chatId"] is None
    pair(bot)
    assert "Paired" in bot.api.last() and settings.load()["telegram"]["pairCode"] is None


def test_expired_code_and_too_many_tries(bot):
    code = settings.load()["telegram"]["pairCode"]
    settings.update("telegram", pairExpires=(datetime.now(UTC) - timedelta(minutes=1)).isoformat())
    bot.handle(msg(f"/start {code}"))
    assert settings.load()["telegram"]["chatId"] is None
    telegram.new_pair_code()
    for _ in range(telegram.MAX_WRONG_CODES):
        bot.handle(msg("/start 123"))
    assert "Too many" in bot.api.last() and settings.load()["telegram"]["pairCode"] is None


def test_only_the_owner_in_a_private_chat(bot):
    pair(bot)
    before = len(bot.api.calls)
    bot.handle(msg("/skills", chat=STRANGER))
    bot.handle(msg("/skills", kind="group"))
    assert len(bot.api.calls) == before  # ignored, no answer
    bot.handle(button("run:new-order", who=STRANGER))
    assert bot.api.calls[-1] == ("answerCallbackQuery", {"callback_query_id": "cb1", "text": "Not allowed"})


# ------------------------------------------------------------------ commands


def test_skills_and_run(bot, env):
    pair(bot)
    bot.handle(msg("/skills"))
    sent = bot.api.sent()[-1]
    assert "new-order" in sent["text"]
    assert sent["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "run:new-order"

    bot.handle(msg("/run nope"))
    assert "Can't run" in bot.api.last()
    bot.handle(msg('/run new-order customer_name="Ali B."'))
    time.sleep(0.1)
    entry = env["started"][-1]
    assert entry["source"] == "telegram" and entry["headless"] and entry["values"] == {"customer_name": "Ali B."}
    assert "customer_name: Ali B." in bot.api.last()

    bot.handle(button("run:new-order"))
    time.sleep(0.1)
    assert len(env["started"]) == 2


def test_schedule_from_the_phone(bot):
    pair(bot)
    bot.handle(msg("/schedule new-order whenever 9"))
    assert "Like this" in bot.api.last()
    bot.handle(msg("/schedule new-order weekdays 09:30 customer_name=Ali"))
    assert "Scheduled" in bot.api.last()
    entry = schedules.load()[0]
    assert entry["cron"] == "30 9 * * 1-5" and entry["values"] == {"customer_name": "Ali"}
    bot.handle(msg("/schedules"))
    assert entry["id"] in bot.api.last()
    bot.handle(msg(f"/unschedule {entry['id']}"))
    assert schedules.load() == []


def test_free_text_then_teach_without_ai(bot, env):
    pair(bot)
    bot.handle(msg("every monday I send invoices", mid=7))
    buttons = bot.api.sent()[-1]["reply_markup"]["inline_keyboard"][0]
    assert [b["callback_data"] for b in buttons] == ["find:7", "teach:7"]
    bot.handle(button("teach:7"))
    plan = json.loads((env["tmp"] / "teach.json").read_text(encoding="utf-8"))
    assert plan["task"] == "every monday I send invoices"
    assert "Start watching" in bot.api.last()
    bot.handle(button("teach:7"))  # used once only
    assert bot.api.calls[-1][1].get("text") == "That message is too old. Send it again."


def test_find_needs_an_ai(bot):
    pair(bot)
    bot.handle(msg("/find a tent"))
    assert "connect Claude, ChatGPT or Gemini" in bot.api.last()


def test_find_text_lists_best_pick_first():
    f = {
        "request": {"query": "tent"},
        "summary": "Two tents.",
        "bestPick": "https://b.ma",
        "bestPickWhy": "Cheaper.",
        "results": [
            {"title": "A", "url": "https://a.ma", "price": 500, "currency": "MAD"},
            {"title": "B", "url": "https://b.ma", "price": None, "price_text": "ask", "rating": 4.5, "reviews": 3},
        ],
    }
    text = telegram.find_text(f)
    assert text.index("⭐ Best pick: B") < text.index("A — 500 MAD")
    assert "★4.5 (3)" in text and "never buy" in text


def test_find_text_for_places_and_videos_has_no_price_talk():
    f = {
        "request": {"query": "coffee maarif"},
        "summary": "Three cafés.",
        "bestPick": None,
        "bestPickWhy": None,
        "results": [
            {
                "title": "Café X",
                "url": "https://maps.example/x",
                "price": None,
                "kind": "place",
                "description": "Quiet, wifi",
                "location": "Maarif",
            }
        ],
    }
    text = telegram.find_text(f)
    assert "1. Café X" in text and "Quiet, wifi" in text and "price" not in text.lower() and "never buy" not in text


def test_finds_can_all_be_cleared(env):
    from walaa.find import finder

    for q in ("a", "b"):
        finder.save({"query": q}, {"summary": "", "results": [], "tips": []})
    c = env["client"]
    assert len(c.get("/finds").json()) == 2
    assert c.post("/finds/clear").json() == {"deleted": 2} and c.get("/finds").json() == []


# ------------------------------------------------------------------ approvals


def test_approval_buttons(bot):
    pair(bot)
    a = approvals.create("new-order", 5, 6, "Click “Send order”.", reason="Sends", values={"customer_name": "Ali"}, timeout_s=600)
    bot.check_approvals()
    sent = bot.api.sent()[-1]
    assert "Go ahead: Click “Send order”?" in sent["text"] and "customer_name: Ali" in sent["text"]
    assert sent["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == f"ap:{a['id']}:approve"
    bot.check_approvals()
    assert len([s for s in bot.api.sent() if "Go ahead" in s["text"]]) == 1  # asked once

    bot.handle(button(f"ap:{a['id']}:approve", who=STRANGER))
    assert approvals.get(a["id"])["status"] == "pending"
    bot.handle(button(f"ap:{a['id']}:approve"))
    done = approvals.get(a["id"])
    assert done["status"] == "approved" and done["decidedBy"] == "telegram"
    edit = [p for m, p in bot.api.calls if m == "editMessageText"][-1]
    assert "→ ✓ Approved (telegram)" in edit["text"]


def test_approval_decided_elsewhere_updates_the_message(bot):
    pair(bot)
    a = approvals.create("new-order", 5, 6, "Send", timeout_s=600)
    bot.check_approvals()
    approvals.decide(a["id"], "skip", by="dashboard")
    bot.check_approvals()
    edit = [p for m, p in bot.api.calls if m == "editMessageText"][-1]
    assert "Skipped (dashboard)" in edit["text"]
    assert telegram.Bot(api=FakeAPI()).sent == {}  # state saved: nothing left to tidy


def test_run_end_message(bot):
    pair(bot)
    bot.on_run_end({"skill": "new-order"}, "dashboard", "done")
    assert not bot.api.sent()[-1]["text"].startswith("✓ Done")
    bot.on_run_end({"skill": "new-order"}, "schedule:abc", "failed")
    assert bot.api.last().startswith("✗ Failed: new-order (scheduled)")


# ------------------------------------------------------------------ Claude Desktop tools


@pytest.fixture
def tools(env, monkeypatch):
    monkeypatch.setitem(mcp_server.API, "client", TestClient(server.app, base_url="http://127.0.0.1:4317"))
    return mcp_server


def test_mcp_tools_read_and_run(tools, env):
    assert tools.list_skills()["skills"][0]["name"] == "new-order"
    s = tools.get_skill("new-order")
    assert any(st["asksFirst"] for st in s["steps"])
    out = tools.run_skill("new-order", {"customer_name": "Ali"})
    time.sleep(0.1)
    assert out["started"] and env["started"][-1]["source"] == "claude-desktop"
    st = tools.walaa_status()
    assert st["waitingForYourOK"] == [] and "ai" in st


def test_mcp_cannot_approve():
    names = {f.__name__ for f in mcp_server.READ_ONLY + mcp_server.ACTIONS}
    assert not any("approve" in n or "decide" in n for n in names)


def test_mcp_save_find_results(tools):
    out = tools.save_find_results(
        "tent",
        [{"title": "Tent", "url": "https://shop.ma/t", "price": 300}, {"title": "Bad", "url": "javascript:alert(1)"}],
        summary="One tent.",
        best_pick_url="https://shop.ma/t",
    )
    saved = tools.list_finds()[0]
    assert saved["id"] == out["saved"] and out["results"] == 1


def test_mcp_plan_and_schedule(tools):
    tools.plan_new_task("Anime", ["www.youtube.com"], 5)
    sch = tools.schedule_skill("new-order", "0 9 * * 1-5")
    assert tools.list_schedules()["schedules"][0]["id"] == sch["id"]
    tools.remove_schedule(sch["id"])
    with pytest.raises(mcp_server.WalaaError, match="isn't a site"):
        tools.plan_new_task("Anime", ["javascript:alert(1)"])


def test_mcp_explains_when_walaa_is_off(monkeypatch):
    monkeypatch.setitem(mcp_server.API, "client", httpx.Client(base_url="http://127.0.0.1:9"))
    with pytest.raises(mcp_server.WalaaError, match="isn't running"):
        mcp_server.list_skills()


def test_mcp_server_builds():
    assert mcp_server.build() is not None


# ------------------------------------------------------------------ settings API


def test_settings_api_never_returns_keys(env):
    c = env["client"]
    assert c.put("/settings/keys/claude", json={"value": "sk-wrong-prefix-123456"}).status_code == 400
    assert c.put("/settings/keys/claude", json={"value": "sk-ant has spaces 1234"}).status_code == 400
    r = c.put("/settings/keys/claude", json={"value": "sk-ant-api03-secretsecret-7777"})
    assert r.status_code == 200
    body = c.get("/settings").text
    assert "secretsecret" not in body and "7777" in body
    assert c.get("/health").json()["aiReady"]
    assert c.put("/settings/keys/nope", json={"value": "whatever-1234"}).status_code == 404
    assert (
        c.put(
            "/settings/keys/gemini", json={"value": "AIza-any-format-ok"}, headers={"Origin": "https://evil.example"}
        ).status_code
        == 403
    )
    assert c.delete("/settings/keys/claude").status_code == 200
    assert not c.get("/health").json()["aiReady"]


def test_choose_provider_and_model(env):
    c = env["client"]
    r = c.put("/settings/ai", json={"provider": "openai", "model": "gpt-5-mini"})
    assert r.json()["provider"] == "openai" and r.json()["providers"]["openai"]["model"] == "gpt-5-mini"
    assert c.get("/health").json()["providerLabel"] == "ChatGPT"
    assert c.put("/settings/ai", json={"provider": "openai", "model": "../../x"}).status_code == 400
    assert c.put("/settings/ai", json={"provider": "other"}).status_code == 422
    assert c.post("/settings/ai/test").status_code == 503  # no key


def test_telegram_settings_api(env, monkeypatch):
    c = env["client"]
    monkeypatch.setattr(telegram, "restart", lambda: None)
    assert c.put("/settings/telegram", json={"value": "not-a-token"}).status_code == 400
    monkeypatch.setattr(telegram, "call", lambda token, method, **p: {"username": "b"} if method == "getMe" else True)
    st = c.put("/settings/telegram", json={"value": TOKEN}).json()
    assert st["connected"] and st["pairCode"] and TOKEN not in json.dumps(c.get("/settings").json())
    assert len(c.post("/settings/telegram/pair").json()["pairCode"]) == 6
    assert not c.delete("/settings/telegram").json()["connected"]
    assert vault.get(telegram.VAULT_KEY) is None


def test_delete_skill_removes_its_schedules(env):
    c = env["client"]
    c.post("/schedules", json={"skill": "new-order", "cron": "0 9 * * *"})
    r = c.delete("/skills/new-order")
    assert r.status_code == 200 and len(r.json()["schedulesRemoved"]) == 1
    assert c.get("/skills").json() == [] and schedules.load() == []
    assert c.delete("/skills/new-order").status_code == 404


def test_http_runs_cannot_pretend_to_be_telegram(env):
    assert env["client"].post("/runs", json={"skill": "new-order", "source": "telegram"}).status_code == 422


# ------------------------------------------------------------------ webhook, local model, blocs over HTTP


def test_webhook_is_detected_and_taken_over_only_on_request(env):
    calls = []

    def api(token, method, **p):
        calls.append(method)
        if method == "getMe":
            return {"username": "b"}
        if method == "getWebhookInfo":
            return {"url": "https://hooks.example.com/secret-path-123"}
        return True

    telegram.connect(TOKEN, api=api)
    st = telegram.status()
    assert st["webhook"] == "hooks.example.com" and "secret-path" not in json.dumps(st)
    assert "deleteWebhook" not in calls
    telegram.take_over(api=api)
    assert calls[-1] == "deleteWebhook" and telegram.status()["webhook"] is None


def test_local_model_settings(env):
    c = env["client"]
    assert c.put("/settings/ai", json={"provider": "local", "model": "llama3.1:8b", "localUrl": "ftp://x"}).status_code == 400
    r = c.put(
        "/settings/ai",
        json={"provider": "local", "model": "lmstudio-community/qwen2.5-7b", "localUrl": "http://localhost:1234/v1/"},
    )
    assert r.status_code == 200 and r.json()["localUrl"] == "http://localhost:1234/v1" and r.json()["localIsThisComputer"]
    h = c.get("/health").json()
    assert h["aiReady"] and not h["canSearch"] and h["providerLabel"] == "Local model"


def test_local_web_search_settings(env):
    c = env["client"]
    c.put("/settings/ai", json={"provider": "local", "model": "qwen2.5:1.5b"})
    assert c.put("/settings/ai", json={"provider": "local", "searchEngine": "google"}).status_code == 422
    assert c.put("/settings/ai", json={"provider": "local", "searxngUrl": "file:///x"}).status_code == 400
    r = c.put("/settings/ai", json={"provider": "local", "localSearch": True, "searchEngine": "brave"}).json()
    assert r["localSearch"] and r["search"]["engine"] == "brave" and not r["search"]["ready"]
    assert not c.get("/health").json()["canSearch"]
    assert c.put("/settings/search-key", json={"value": "bad key with spaces"}).status_code == 400
    r = c.put("/settings/search-key", json={"value": "BSAabcdef123456"}).json()
    assert r["search"]["ready"] and r["search"]["braveKey"] == {"set": True, "hint": "3456"}
    assert "BSAabcdef123456" not in json.dumps(r) and c.get("/health").json()["canSearch"]
    r = c.put(
        "/settings/ai", json={"provider": "local", "searchEngine": "searxng", "searxngUrl": "http://localhost:8080/"}
    ).json()
    assert r["search"]["searxngUrl"] == "http://localhost:8080" and r["search"]["ready"]
    assert not c.delete("/settings/search-key").json()["search"]["braveKey"]["set"]


def test_blocs_over_http(env, monkeypatch):
    c = env["client"]
    assert c.put("/blocs/Bad Name", json={"text": "stop"}).status_code == 400
    r = c.put("/blocs/greet", json={"text": 'bloc "Greet"\ninput who = "you"\nset result = "hi {who}"'})
    assert r.json()["check"]["ok"]
    c.put("/blocs/broken", json={"text": 'print "x"'})
    names = {b["name"]: b for b in c.get("/blocs").json()}
    assert names["greet"]["ok"] and not names["broken"]["ok"]
    assert "Fix line 1" in c.post("/blocs/broken/run", json={}).json()["detail"]
    assert c.post("/blocs/greet/run", json={"inputs": {"colour": "red"}}).status_code == 400
    assert c.post("/blocs/greet/run", json={"inputs": {"who": "Sara"}}).json()["started"]
    for _ in range(50):
        runs = c.get("/blocs/runs").json()
        if runs:
            break
        time.sleep(0.05)
    assert runs[0]["result"] == "hi Sara" and runs[0]["status"] == "done"
    assert c.post("/blocs/check", json={"text": "wait 5 hours"}).json()["ok"] is False
    assert c.post("/blocs/write", json={"description": "say hi"}).status_code == 503  # no AI connected
    assert c.delete("/blocs/greet").status_code == 200


def test_made_pages_are_sandboxed(env):
    from walaa.blocs import lang as bloc

    page = bloc.make(
        "page",
        "x",
        None,
        "b",
        ask=lambda s, sc, c: {"title": "Demo", "html": "<html><script>fetch('/approvals')</script></html>"},
    )
    folder = page["url"].split("/made/")[1].split("/")[0]
    r = env["client"].get(f"/made/{folder}/index.html")
    assert r.status_code == 200 and "sandbox" in r.headers["content-security-policy"]
    assert "connect-src 'none'" in r.headers["content-security-policy"]
    assert env["client"].get(f"/made/{folder}/..%2F..%2Fvault.json").status_code == 404


def test_telegram_runs_a_bloc(bot, env):
    from walaa.blocs import lang as bloc

    pair(bot)
    bloc.save_text("greet", 'bloc "Greet"\ninput who = "you"\nset result = "hi {who}"')
    bot.handle(msg("/blocs"))
    assert bot.api.sent()[-1]["reply_markup"]["inline_keyboard"][0][0]["callback_data"] == "bloc:greet"
    bot.handle(msg("/bloc greet who=Sara"))
    for _ in range(50):
        if "✓ Done" in bot.api.last():
            break
        time.sleep(0.05)
    assert "hi Sara" in bot.api.last()


def test_mcp_writes_and_runs_blocs(tools):
    assert "agent" in tools.lang_bloc_reference()
    saved = tools.save_bloc("hello", 'bloc "Hello"\nset result = "hi"')
    assert saved["check"]["ok"]
    assert tools.list_blocs()[0]["name"] == "hello"
    assert tools.run_bloc("hello")["started"]


def test_deleted_things_go_to_the_trash_and_come_back(env):
    from walaa.find import finder

    c = env["client"]
    for q in ("ps5", "cafés"):
        finder.save({"query": q}, {"summary": "s", "results": []})
    one = c.get("/finds").json()[0]["id"]
    assert c.delete(f"/finds/{one}").status_code == 200
    assert c.post("/finds/clear").json() == {"deleted": 1}
    assert c.delete("/skills/new-order").status_code == 200
    items = c.get("/trash").json()["items"]
    assert [i["kind"] for i in items] == ["skill", "searches", "search"] and items[1]["label"] == "1 saved searches"
    for i in items:
        assert c.post(f"/trash/{i['id']}/restore").status_code == 200
    assert len(c.get("/finds").json()) == 2 and c.get("/skills/new-order").status_code == 200
    assert c.get("/trash").json()["items"] == []


def test_restore_never_overwrites_and_trash_can_be_emptied(env):
    c = env["client"]
    assert c.delete("/skills/new-order").status_code == 200
    assert c.post("/skills", json={"recordings": ["r1", "r2"], "name": "new-order", "ai": False}).status_code == 200
    item = c.get("/trash").json()["items"][0]
    r = c.post(f"/trash/{item['id']}/restore")
    assert r.status_code == 409 and "already there" in r.json()["detail"]
    assert c.post("/trash/../etc/restore").status_code == 404
    assert c.post("/trash/empty").json() == {"deleted": 1} and c.get("/trash").json()["items"] == []


def test_old_trash_is_removed(env, monkeypatch):
    from walaa.core import store

    p = env["tmp"] / "x.txt"
    p.write_text("x", encoding="utf-8")
    item = store.to_trash(p, "file")
    meta = store.read_json(store.trash_root() / item / "trash.json")
    meta["at"] = "2020-01-01T00:00:00+00:00"
    store.write_json(store.trash_root() / item / "trash.json", meta)
    store.prune_trash()
    assert store.list_trash() == []
