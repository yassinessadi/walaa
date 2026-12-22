"""Sending a run's data to your own web address: only named ones, always with a yes, no redirects."""

import json

import httpx
import pytest

from tests.test_outputs import BLOC
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.core import vault
from walaa.tools import registry as toolkit
from walaa.tools import sheets, webhooks

HOOK = "https://hooks.example.com/w/abc123token"


class Reply:
    def __init__(self, code, data=None):
        self.status_code, self.data, self.text = code, data, json.dumps(data)

    def json(self):
        if self.data is None:
            raise ValueError
        return self.data


@pytest.fixture
def sent(monkeypatch):
    calls = []

    def post(url, **kw):
        calls.append({"url": url, **kw})
        return Reply(200, {"ok": True})

    monkeypatch.setattr(httpx, "post", post)
    return calls


def asked(answer=True):
    questions = []

    def approve(question, owner_only=False):
        questions.append(question)
        return answer

    return approve, questions


def test_only_named_addresses_and_always_a_yes(sent):
    with pytest.raises(toolkit.ToolError, match="isn't ready"):
        toolkit.call("webhook", "send", {"data": [1]}, asked()[0])
    webhooks.save("crm", HOOK, "s3cret-value")
    assert webhooks.names() == ["crm"]
    assert webhooks.status() == [
        {"name": "crm", "host": "hooks.example.com", "secret": True, "env": "WEBHOOK_CRM_URL", "fromEnv": False}
    ]
    no, questions = asked(False)
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("webhook", "send", {"hook": "crm", "data": [{"title": "PS5"}], "about": "offers"}, no)
    assert not sent and "“crm”" in questions[0] and "hooks.example.com" in questions[0] and "PS5" in questions[0]
    assert "abc123token" not in questions[0]  # the path may hold a token: only the host is shown
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("webhook", "send", {"hook": "crm", "data": [1]})  # nobody to ask: it waits
    with pytest.raises(toolkit.ToolError, match="no web address called “shop”"):
        toolkit.call("webhook", "send", {"hook": "shop", "data": [1]}, asked()[0])
    out = toolkit.call("webhook", "send", {"hook": "crm", "data": [{"title": "مرحبا"}], "about": "offers"}, asked()[0])
    assert out["sent"] and out["host"] == "hooks.example.com" and out["answer"] == {"ok": True}
    call = sent[-1]
    assert call["url"] == HOOK and call["follow_redirects"] is False
    assert call["headers"]["X-Walaa-Secret"] == "s3cret-value"
    body = json.loads(call["content"].decode("utf-8"))
    assert body["data"] == [{"title": "مرحبا"}] and body["about"] == "offers" and body["sent"]


def test_addresses_are_checked(sent):
    for url, why in [
        ("ftp://x.example.com/a", "https://"),
        ("http://hooks.example.com/a", "use https://"),
        ("https://me:pw@hooks.example.com/a", "secret"),
    ]:
        with pytest.raises(toolkit.ToolError, match=why):
            webhooks.save("x", url)
    for url in ["http://localhost:5678/webhook/a", "http://192.168.1.20:5678/w", "http://n8n:5678/w"]:
        webhooks.save("home", url)  # a self-hosted n8n on this computer or your network
    with pytest.raises(toolkit.ToolError, match="short word"):
        webhooks.save("Bad Name!", HOOK)
    webhooks.save("default", HOOK)
    with pytest.raises(toolkit.ToolError, match="at most"):
        toolkit.call("webhook", "send", {"data": "x" * (webhooks.MAX_BODY + 1)}, asked()[0])
    webhooks.forget("home")
    assert webhooks.names() == ["default"] and vault.get("webhook:home") is None


def test_a_refusal_is_explained(monkeypatch):
    webhooks.save("default", HOOK)
    monkeypatch.setattr(httpx, "post", lambda url, **kw: Reply(302))
    with pytest.raises(toolkit.ToolError, match=r"said no \(302\)"):
        toolkit.call("webhook", "send", {"data": [1]}, asked()[0])


def test_set_up_test_and_export_from_the_app(env, sent, monkeypatch, tmp_path):
    monkeypatch.setattr(sheets, "SHEETS", tmp_path / "sheets")
    c = env["client"]
    assert c.put("/webhooks/crm", json={"url": "http://example.com/x"}).status_code == 400
    listed = c.put("/webhooks/crm", json={"url": HOOK}).json()["webhooks"]
    assert listed[0]["name"] == "crm" and not listed[0]["secret"] and "abc123token" not in json.dumps(listed)
    assert c.post("/webhooks/crm/test").json()["sent"]
    c.put("/blocs/deals", json={"text": BLOC})
    run_id = bloc.execute("deals")["id"]
    out = c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "webhook", "target": "crm"}).json()
    assert out["kind"] == "webhook" and out["label"] == "Web address “crm”" and out["detail"] == "hooks.example.com"
    body = json.loads(sent[-1]["content"])
    assert body["bloc"] == "deals" and body["run"] == run_id and body["about"] == "offers" and len(body["data"]) == 2
    missing = c.post(f"/blocs/runs/{run_id}/export", json={"name": "offers", "to": "webhook", "target": "nope"})
    assert missing.status_code == 400 and "nope" in missing.json()["detail"]
    assert c.delete("/webhooks/crm").json() == {"webhooks": []}
