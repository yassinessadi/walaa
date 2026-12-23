"""Connectors: your own tools from a web API, checked, saved as files, called safely."""

import importlib.util
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.core import vault
from walaa.tools import connectors
from walaa.tools import registry as toolkit


class API(BaseHTTPRequestHandler):
    """A tiny API on this computer: it answers what it was asked."""

    seen: list = []

    def answer(self, body=None):
        self.seen.append({"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body})
        if self.path.startswith("/fail"):
            self.send_response(500)
            self.end_headers()
            self.wfile.write(b"broken")
            return
        data = json.dumps({"path": self.path, "body": body}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.answer()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        self.answer(json.loads(self.rfile.read(n) or b"null"))

    def log_message(self, *args):
        pass


@pytest.fixture
def api():
    API.seen = []
    srv = ThreadingHTTPServer(("127.0.0.1", 0), API)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}", API.seen
    srv.shutdown()


def shop(base, **more):
    return {
        "name": "shop",
        "title": "My shop",
        "base": base,
        "actions": [
            {"name": "item", "method": "GET", "path": "/items/{id}", "params": {"id": "", "lang": ""}, "fixed": {"v": 2}},
            {"name": "order", "method": "POST", "path": "/orders", "params": {"what": "", "count": ""}, "required": ["what"]},
            {"name": "broken", "method": "GET", "path": "/fail", "params": {}},
        ],
        **more,
    }


def test_checking_says_what_is_wrong():
    ok = connectors.check(shop("https://api.shop.example/v1/"))
    assert ok["base"] == "https://api.shop.example/v1" and ok["version"] == 2  # 3 only with auth "account"
    assert ok["actions"][0]["required"] == ["id"]  # a value in the path is always needed
    assert [a["risky"] for a in ok["actions"]] == [False, True, False]  # anything but GET asks you first
    marked = shop("https://x.example", actions=[{"name": "a", "method": "POST", "path": "/", "risky": False}])
    assert connectors.check(marked)["actions"][0]["risky"]  # can't be turned off
    for bad, says in [
        ({**shop("https://x.example"), "name": "My Shop"}, "Name"),
        ({**shop("https://x.example"), "name": "web"}, "built-in"),
        (shop("http://api.example.com"), "https://"),
        (shop("https://x.example?key=1"), "without ?"),
        (shop("ftp://x.example"), "https://"),
        ({**shop("https://x.example"), "actions": []}, "at least one"),
        ({**shop("https://x.example"), "auth": {"type": "header", "name": "X-Key", "value": "sk-123456"}}, "encrypted"),
        ({**shop("https://x.example"), "auth": {"type": "magic"}}, "type"),
        ({**shop("https://x.example"), "actions": [{"name": "a", "path": "https://evil.example/x"}]}, "path"),
        ({**shop("https://x.example"), "actions": [{"name": "a", "path": "/../admin"}]}, "path"),
        ({**shop("https://x.example"), "actions": [{"name": "a", "path": "/x/{id}"}]}, "{id}"),
        ({**shop("https://x.example"), "actions": [{"name": "a", "path": "/", "method": "TRACE"}]}, "method"),
    ]:
        with pytest.raises(connectors.ConnectorError, match=says):
            connectors.check(bad)
    assert connectors.check(shop("http://localhost:8080"))  # a service on this computer


def test_a_saved_connector_is_a_tool_like_the_others(api):
    base, seen = api
    connectors.save(shop(base))
    assert json.loads((connectors.CONNECTORS / "shop.json").read_text(encoding="utf-8"))["name"] == "shop"
    info = next(t for t in toolkit.describe() if t["name"] == "shop")
    assert info["kind"] == "connector" and info["ready"] and info["key"] is None
    assert [a["risky"] for a in info["actions"]] == [False, True, False]
    assert toolkit.call("shop", "item", {"id": "a b/1", "lang": "ar"}) == {"path": "/items/a%20b%2F1?v=2&lang=ar", "body": None}
    with pytest.raises(toolkit.ToolError, match="needs your OK"):
        toolkit.call("shop", "order", {"what": "tea"})
    assert len(seen) == 1  # the order was never sent
    got = toolkit.call("shop", "order", {"what": "tea", "count": 2}, approve=lambda q: "My shop" in q)
    assert got["body"] == {"what": "tea", "count": 2} and seen[-1]["method"] == "POST"
    with pytest.raises(toolkit.ToolError, match="My shop said 500: broken"):
        toolkit.call("shop", "broken", {})
    # in a bloc, like any tool
    r = bloc.Run('use tool shop.item with id = "7" -> it\ntell me "{it.path}"', "t", {}, stop_event=None)
    told = []
    r.tools.tell = told.append
    assert r.start()[0] == "done" and told == ["/items/7?v=2"]


def test_keys_stay_in_the_vault_and_out_of_errors(api):
    base, seen = api
    connectors.save(shop(base, auth={"type": "header", "name": "X-Api-Key", "label": "Shop key"}))
    with pytest.raises(toolkit.ToolError, match="needs its Shop key"):
        toolkit.call("shop", "item", {"id": "1"})
    vault.put("connector:shop", "secret-key-1234")
    toolkit.call("shop", "item", {"id": "1"})
    assert seen[-1]["headers"]["X-Api-Key"] == "secret-key-1234"
    assert "secret" not in (connectors.CONNECTORS / "shop.json").read_text(encoding="utf-8")
    assert next(t for t in toolkit.describe() if t["name"] == "shop")["key"]["hint"].endswith("1234")
    connectors.save(shop(base, auth={"type": "query", "name": "api_key"}))
    with pytest.raises(toolkit.ToolError) as err:
        toolkit.call("shop", "broken", {})
    assert "secret-key-1234" not in str(err.value)
    connectors.save(shop("https://unreachable.invalid", auth={"type": "query", "name": "api_key"}))
    with pytest.raises(toolkit.ToolError) as err:
        toolkit.call("shop", "item", {"id": "1"})
    assert "unreachable.invalid" in str(err.value) and "secret" not in str(err.value)


def test_off_broken_and_deleted_connectors(api):
    base, _ = api
    connectors.save(shop(base))
    connectors.set_on("shop", False)
    with pytest.raises(toolkit.ToolError, match="turned off"):
        toolkit.call("shop", "item", {"id": "1"})
    (connectors.CONNECTORS / "bad.json").write_text("{ not json", encoding="utf-8")
    listed = {c["name"]: c for c in connectors.reload()}
    assert not listed["bad"]["ok"] and "bad" not in toolkit.TOOLS and "shop" in toolkit.TOOLS
    assert connectors.delete("shop") and "shop" not in toolkit.TOOLS
    assert not connectors.delete("shop")


def test_the_gallery_installs_ready_connectors():
    ready = connectors.gallery()
    names = {"weather", "places", "wikipedia", "money", "holidays", "github", "news", "ntfy", "jellyfin", "plex"}
    assert names <= {g["name"] for g in ready}
    for g in ready:
        assert g["base"].startswith(("https://", "http://localhost:")) and not g["installed"]
    for media in ("jellyfin", "plex"):  # your own server: reading is free, a library scan asks you first
        acts = {a["name"]: a["risky"] for a in next(g for g in ready if g["name"] == media)["actions"]}
        assert acts["refresh"] and not acts["now_playing"] and not acts["search"]
        assert next(g for g in ready if g["name"] == media)["needsKey"]
    assert next(g for g in ready if g["name"] == "news")["needsKey"]
    assert next(g for g in ready if g["name"] == "ntfy")["actions"][0]["risky"]  # it sends: it asks you first
    connectors.install("weather")
    assert "weather" in toolkit.TOOLS and next(g for g in connectors.gallery() if g["name"] == "weather")["installed"]
    with pytest.raises(connectors.ConnectorError, match="installed already"):
        connectors.install("weather")
    with pytest.raises(connectors.ConnectorError, match="No such"):
        connectors.install("../vault")


def test_the_connectors_endpoints(env, api):
    c = env["client"]
    base, _ = api
    assert c.post("/connectors/check", json={"spec": {"name": "x"}}).json()["ok"] is False
    assert c.post("/connectors/check", json={"spec": shop(base)}).json()["ok"] is True
    assert c.put("/connectors/other", json={"spec": shop(base)}).status_code == 400
    assert c.put("/connectors/shop", json={"spec": shop(base)}).json()["name"] == "shop"
    assert any(t["name"] == "shop" for t in c.get("/tools").json()["tools"])
    assert c.post("/tools/shop/item", json={"values": {"id": "9"}}).json()["result"]["path"] == "/items/9?v=2"
    assert c.post("/tools/shop/order", json={"values": {"what": "tea"}}).status_code == 400  # risky: only with your yes
    assert c.patch("/connectors/shop", json={"on": False}).json()["on"] is False
    assert c.post("/connectors/gallery/wikipedia").json()["from"] == "gallery"
    assert {g["name"]: g["installed"] for g in c.get("/connectors/gallery").json()}["wikipedia"]
    assert {x["name"] for x in c.get("/connectors").json()} == {"shop", "wikipedia"}
    assert c.delete("/connectors/shop").status_code == 200 and c.delete("/connectors/shop").status_code == 404
    trashed = next(t for t in c.get("/trash").json()["items"] if t["kind"] == "connector")
    assert c.post(f"/trash/{trashed['id']}/restore").status_code == 200 and "shop" in toolkit.TOOLS


def test_preview_shows_the_address_as_you_type_without_calling(env, api):
    base, seen = api
    connectors.save({**shop(base), "auth": {"type": "query", "name": "api_key"}})
    vault.put(connectors.key_name("shop"), "sk-secret-123")
    p = toolkit.preview("shop", "item", {"id": "a b", "lang": "ar"})
    assert p["url"] == f"{base}/items/a%20b?api_key=%E2%80%A2%E2%80%A2%E2%80%A2&v=2&lang=ar"
    assert p["live"] and p["missing"] == [] and "sk-secret" not in p["url"]
    assert toolkit.preview("shop", "item", {})["missing"] == ["id"]
    assert not toolkit.preview("shop", "order", {"what": "tea"})["live"]  # it sends something: never as you type
    assert seen == []  # nothing was called
    info = next(t for t in toolkit.describe() if t["name"] == "shop")
    assert [(a["live"], a["preview"]) for a in info["actions"]] == [(True, True), (False, True), (True, True)]
    r = env["client"].post("/tools/browser/open/preview", json={"values": {"site": "youtube lofi beats"}})
    assert r.json() == {"url": "https://www.youtube.com/results?search_query=lofi+beats", "live": False, "missing": []}
    assert env["client"].post("/tools/browser/open/preview", json={"values": {"site": "yout"}}).json()["url"] is None
    assert env["client"].post("/tools/nope/x/preview", json={"values": {}}).status_code == 404


def test_connectors_say_who_they_are():
    assert connectors.USER_AGENT.startswith("Walaa/") and "+http" in connectors.USER_AGENT


def test_the_store_has_shelves_and_every_tool_that_sends_asks_first():
    ready = {g["name"]: g for g in connectors.gallery()}
    for name in (
        "maps",
        "shopify",
        "woocommerce",
        "facebook_page",
        "instagram",
        "home_assistant",
        "radarr",
        "todoist",
        "dokploy",
    ):
        assert name in ready and ready[name]["category"] != "More"
    for g in ready.values():
        for a in g["actions"]:
            assert a["risky"] or a["method"] == "GET"  # a POST, PUT or DELETE always asks
    posting = [a for n in ("facebook_page", "instagram") for a in ready[n]["actions"] if a["method"] == "POST"]
    assert posting and all(a["risky"] for a in posting)
    assert all(not a["risky"] for a in ready["shopify"]["actions"])  # your shop: reads only
    assert ready["woocommerce"]["auth"]["type"] == "basic"
    assert all(a.get("live") is False for a in ready["maps"]["actions"])  # Nominatim: never as you type


def test_basic_auth_and_actions_that_wait_for_the_button(api):
    base, seen = api
    spec = shop(base, auth={"type": "basic", "label": "Key:secret"})
    spec["actions"][0]["live"] = False
    connectors.save(spec)
    vault.put("connector:shop", "ck_user:cs_secret")
    toolkit.call("shop", "item", {"id": "1"})
    assert seen[-1]["headers"]["Authorization"] == "Basic Y2tfdXNlcjpjc19zZWNyZXQ="
    listed = next(t for t in toolkit.describe() if t["name"] == "shop")
    assert not next(a for a in listed["actions"] if a["name"] == "item")["live"]


def test_each_action_has_a_kind_and_can_be_switched_off(api, env):  # noqa: F811
    base, seen = api
    connectors.save(
        shop(base, actions=[*shop(base)["actions"], {"name": "tell", "method": "GET", "path": "/tell", "kind": "send"}])
    )
    info = {a["name"]: a for a in next(t for t in toolkit.describe() if t["name"] == "shop")["actions"]}
    assert {n: a["kind"] for n, a in info.items()} == {"item": "read", "order": "create", "broken": "read", "tell": "send"}
    assert info["tell"]["risky"]  # a GET that sends still asks first
    assert {a["kind"] for a in next(t for t in toolkit.describe() if t["name"] == "gmail")["actions"]} == {"send"}
    files = {a["name"]: a["kind"] for a in next(t for t in toolkit.describe() if t["name"] == "files")["actions"]}
    assert files["read"] == "read" and files["write"] == "create" and files["move"] == "update"
    with pytest.raises(connectors.ConnectorError, match="kind is one of"):
        connectors.check(shop(base, actions=[{"name": "x", "path": "/x", "kind": "pay"}]))

    c = env["client"]
    assert c.put("/tools/shop/item/on", json={"on": False}).json() == {"tool": "shop", "action": "item", "on": False}
    with pytest.raises(toolkit.ToolError, match="switched off in Tools → My shop"):
        toolkit.call("shop", "item", {"id": "1"})
    assert not bloc.check('use tool shop.item with id = "7" -> it')["ok"]  # a bloc can't use it either
    assert not next(a for a in next(t for t in toolkit.describe() if t["name"] == "shop")["actions"] if a["name"] == "item")["on"]
    assert "shop.item:" not in bloc.tools_reference()  # the AI isn't offered it
    assert seen == []
    c.put("/tools/shop/item/on", json={"on": True})
    assert toolkit.call("shop", "item", {"id": "1"})["path"] == "/items/1?v=2"
    assert c.put("/tools/shop/nope/on", json={"on": False}).status_code == 404
    from walaa.core import accounts

    assert accounts.allowed("member", "PUT", "/tools/gmail/send/on")


def test_version_1_files_move_to_version_2_by_themselves(api):
    base, _ = api
    old = {**shop(base), "version": 1}
    connectors.CONNECTORS.mkdir(parents=True, exist_ok=True)
    f = connectors.CONNECTORS / "shop.json"
    f.write_text(json.dumps(old), encoding="utf-8")
    connectors.reload()
    now = json.loads(f.read_text(encoding="utf-8"))
    assert now["version"] == 2 and [a["kind"] for a in now["actions"]] == ["read", "create", "read"]
    assert [a["path"] for a in now["actions"]] == [a["path"] for a in old["actions"]]
    with pytest.raises(connectors.ConnectorError, match="newer Walaa"):
        connectors.check({**old, "version": 4})


SHOP_API = {
    "openapi": "3.0.3",
    "info": {"title": "Acme Orders", "description": "Orders of the Acme shop\nmore lines"},
    "servers": [{"url": "https://{region}.acme.example/v2", "variables": {"region": {"default": "eu"}}}],
    "components": {
        "securitySchemes": {"key": {"type": "apiKey", "in": "header", "name": "X-Acme-Key"}},
        "schemas": {
            "Order": {"type": "object", "required": ["item"], "properties": {"item": {"description": "what"}, "count": {}}}
        },
        "parameters": {"Id": {"name": "id", "in": "path", "required": True}},
    },
    "paths": {
        "/orders": {
            "get": {
                "operationId": "listOrders",
                "summary": "list orders",
                "parameters": [{"name": "status", "in": "query", "schema": {"enum": ["new", "paid", "sent"]}}],
            },
            "post": {
                "operationId": "createOrder",
                "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Order"}}}},
            },
        },
        "/orders/{id}": {
            "parameters": [{"$ref": "#/components/parameters/Id"}],
            "put": {"summary": "change an order"},
            "delete": {"operationId": "cancelOrder", "parameters": [{"name": "X-Trace", "in": "header"}]},
        },
    },
}


def test_a_company_api_becomes_a_connector_to_review(env):  # noqa: F811
    got = connectors.from_openapi(SHOP_API)
    spec = got["spec"]
    assert (
        spec["name"] == "acme_orders"
        and spec["base"] == "https://eu.acme.example/v2"
        and spec["about"] == "Orders of the Acme shop"
    )
    assert spec["auth"] == {"type": "header", "name": "X-Acme-Key", "label": "Acme Orders API key"}
    acts = {a["name"]: a for a in spec["actions"]}
    assert list(acts) == ["list_orders", "create_order", "put_orders_by_id", "cancel_order"]
    assert [a["kind"] for a in acts.values()] == ["read", "create", "update", "delete"]
    assert acts["list_orders"]["params"] == {"status": ""} and acts["create_order"]["required"] == ["item"]
    assert acts["list_orders"]["options"] == {"status": ["new", "paid", "sent"]}
    assert acts["put_orders_by_id"]["required"] == ["id"] and "X-Trace" not in acts["cancel_order"]["params"]
    saved = connectors.check(spec)  # it is a valid connector as it is
    assert [a["risky"] for a in saved["actions"]] == [False, True, True, True]
    assert not (connectors.CONNECTORS / "acme_orders.json").exists()  # nothing saved

    c = env["client"]
    r = c.post("/connectors/openapi", json={"text": json.dumps(SHOP_API)})
    assert r.status_code == 200 and r.json()["spec"]["name"] == "acme_orders"
    for body, why in [
        ({"text": "{}"}, "isn't an OpenAPI"),
        # YAML needs PyYAML (optional): without it, Walaa asks for JSON; with it, the file has no paths
        ({"text": "openapi: 3.0.0"}, "no paths" if importlib.util.find_spec("yaml") else "JSON"),
        ({}, "Paste the OpenAPI"),
        ({"url": "http://10.0.0.5/openapi.json"}, "public https://"),
    ]:
        bad = c.post("/connectors/openapi", json=body)
        assert bad.status_code == 400 and why in bad.json()["detail"], (body, bad.json())


def test_swagger_2_and_many_actions():
    doc = {
        "swagger": "2.0",
        "info": {"title": "Old CRM"},
        "host": "crm.example.com",
        "basePath": "/api",
        "securityDefinitions": {"t": {"type": "oauth2"}},
        "paths": {
            f"/things{i}": {"get": {}, "post": {"parameters": [{"in": "body", "schema": {"properties": {"name": {}}}}]}}
            for i in range(25)
        },
    }
    got = connectors.from_openapi(doc)
    assert got["spec"]["base"] == "https://crm.example.com/api" and got["spec"]["auth"]["type"] == "bearer"
    assert len(got["spec"]["actions"]) == 40 and any("10 more were left out" in n for n in got["notes"])
    assert got["spec"]["actions"][1]["params"] == {"name": ""}
    connectors.check(got["spec"])


def test_a_connectors_options_are_a_list_to_pick_from(api):
    base, _ = api
    spec = shop(base)
    spec["actions"][0]["options"] = {"lang": ["ar", "fr", "en"]}
    connectors.save(spec)
    assert toolkit.choices("shop", "item", "lang", {})["choices"] == [{"value": "ar"}, {"value": "fr"}, {"value": "en"}]
    item = next(a for a in next(t for t in toolkit.describe() if t["name"] == "shop")["actions"] if a["name"] == "item")
    assert item["choices"] == ["lang"]
    bad = shop(base)
    bad["actions"][0]["options"] = {"nope": ["x"]}
    with pytest.raises(connectors.ConnectorError, match="options are"):
        connectors.check(bad)
