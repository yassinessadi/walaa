"""Posting to a Telegram channel and to Discord: always asks, says exactly what, pings no one."""

import httpx
import pytest

from walaa.core import vault
from walaa.tools import registry as toolkit
from walaa.tools import social  # noqa: F401 (registers the tools)

HOOK = "https://discord.com/api/webhooks/123456789/abc-DEF_42"


class Reply:
    def __init__(self, code, data):
        self.status_code, self.data = code, data

    def json(self):
        return self.data


@pytest.fixture
def sent(monkeypatch):
    calls = []

    def post(url, **kw):
        calls.append({"url": url, **kw})
        if "discord" in url:
            return Reply(200, {"id": "9", "channel_id": "7"})
        return Reply(200, {"ok": True, "result": {"message_id": 55}})

    monkeypatch.setattr(httpx, "post", post)
    return calls


def asked(answer=True):
    questions = []

    def approve(question, owner_only=False):
        questions.append(question)
        return answer

    return approve, questions


def test_channel_posts_only_after_a_yes_that_saw_the_text(sent):
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("channel", "post", {"channel": "@my_news", "text": "hi"}, asked()[0])
    vault.put("telegram_token", "123:tok")
    no, questions = asked(False)
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("channel", "post", {"channel": "@my_news", "text": "مرحبا بالجميع"}, no)
    assert not sent and "@my_news" in questions[0] and "مرحبا بالجميع" in questions[0]
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("channel", "post", {"channel": "@my_news", "text": "hi"})  # nobody to ask: it waits, never posts
    yes, _ = asked()
    out = toolkit.call("channel", "post", {"channel": "@my_news", "text": "مرحبا"}, yes)
    assert out == {"posted": True, "channel": "@my_news", "id": 55, "link": "https://t.me/my_news/55"}
    assert sent[-1]["url"].endswith("/sendMessage") and sent[-1]["json"] == {"chat_id": "@my_news", "text": "مرحبا"}
    toolkit.call("channel", "post", {"channel": "-1001234567", "text": "look", "photo": "https://x.test/a.png"}, yes)
    assert sent[-1]["url"].endswith("/sendPhoto") and sent[-1]["json"]["caption"] == "look"


def test_channel_checks_what_it_posts(sent):
    vault.put("telegram_token", "123:tok")
    yes, _ = asked()
    for values, why in [
        ({"channel": "my_news", "text": "hi"}, "@name"),
        ({"channel": "@my_news", "text": "x" * 4097}, "at most 4096"),
        ({"channel": "@my_news", "text": "x" * 1025, "photo": "https://x.test/a.png"}, "at most 1024"),
        ({"channel": "@my_news", "text": "hi", "photo": "file:///C:/secret.png"}, "https://"),
    ]:
        with pytest.raises(toolkit.ToolError, match=why):
            toolkit.call("channel", "post", values, yes)
    assert not sent


def test_channel_explains_a_missing_admin_right(monkeypatch):
    vault.put("telegram_token", "123:tok")
    monkeypatch.setattr(httpx, "post", lambda url, **kw: Reply(400, {"ok": False, "description": "Bad Request: chat not found"}))
    with pytest.raises(toolkit.ToolError, match="admin of that channel") as err:
        toolkit.call("channel", "post", {"channel": "@my_news", "text": "hi"}, asked()[0])
    assert "123:tok" not in str(err.value)


def test_discord_goes_only_to_discord_and_pings_no_one(sent):
    yes, questions = asked()
    vault.put("discord_webhook", "https://evil.example/api/webhooks/1/x")
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("discord", "post", {"text": "hi"}, yes)
    vault.put("discord_webhook", "https://discord.com.evil.example/api/webhooks/1/x")
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("discord", "post", {"text": "hi"}, yes)
    assert not sent
    vault.put("discord_webhook", HOOK)
    out = toolkit.call("discord", "post", {"text": "@everyone new video!", "name": "Walaa"}, yes)
    assert out == {"posted": True, "id": "9", "channel": "7"}
    assert "@everyone new video!" in questions[-1] and "Walaa" in questions[-1]
    call = sent[-1]
    assert call["url"] == HOOK and call["params"] == {"wait": "true"} and call["follow_redirects"] is False
    assert call["json"]["allowed_mentions"] == {"parse": []}  # the text stays, the ping doesn't happen
    with pytest.raises(toolkit.ToolError, match="2000"):
        toolkit.call("discord", "post", {"text": "x" * 2001}, yes)
    with pytest.raises(toolkit.ToolError, match="discord"):
        toolkit.call("discord", "post", {"text": "hi", "name": "Discord staff"}, yes)


def test_the_social_tools_are_built_in_and_risky():
    listed = {t["name"]: t for t in toolkit.describe()}
    for name in ("channel", "discord"):
        assert listed[name]["kind"] == "built-in"
        assert all(a["risky"] and not a["live"] for a in listed[name]["actions"])
    assert listed["discord"]["key"]["label"] == "Discord channel webhook address"
