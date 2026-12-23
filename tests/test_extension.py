"""The Chrome extension as a store item: Walaa's policy, Chrome's permissions, hello, download."""

import io
import json
import time
import zipfile

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import extension

FROM_CHROME = {"Origin": "chrome-extension://" + "a" * 32}


@pytest.fixture(autouse=True)
def hello_file(tmp_path, monkeypatch):
    monkeypatch.setattr(extension, "HELLO", tmp_path / "extension.json")


def test_the_manifest_asks_for_nothing_by_default():
    m = extension.manifest()
    assert "<all_urls>" not in json.dumps(m) and "content_scripts" not in m
    assert m["optional_host_permissions"] == ["https://*/*", "http://*/*"]
    assert set(m["host_permissions"]) <= {"http://localhost:4317/*", "http://127.0.0.1:4317/*"}
    assert "tabs" not in m["permissions"] and "webNavigation" not in m["permissions"]
    assert m["optional_permissions"] == ["webNavigation"] and m["icons"]["128"]


def test_the_policy_and_its_sites(env):
    assert extension.policy() == {"teach": True, "read": True, "sites": []}
    p = extension.set_policy(sites=["https://www.Shop.com/cart", "docs.google.com", "shop.com"])
    assert p["sites"] == ["shop.com", "docs.google.com"]
    assert extension.site_allowed("www.shop.com") and extension.site_allowed("m.shop.com:443")
    assert not extension.site_allowed("evilshop.com")
    with pytest.raises(extension.ExtensionError, match="isn't a site"):
        extension.set_policy(sites=["not a site!"])


def test_hello_shows_connected_and_outdated(env):
    s = env["client"].get("/extension").json()
    assert s["version"] == extension.manifest()["version"] and not s["connected"] and s["installed"] is None
    got = env["client"].post("/extension/hello", json={"version": "0.5.0", "granted": ["*://*.shop.com/*", "bad site"]})
    assert got.json()["teach"] is True
    s = env["client"].get("/extension").json()
    assert s["connected"] and s["installed"] == "0.5.0" and s["outdated"] and s["granted"] == ["shop.com"]
    data = json.loads(extension.HELLO.read_text(encoding="utf-8"))
    extension.HELLO.write_text(json.dumps({**data, "at": time.time() - 3600}), encoding="utf-8")
    assert not env["client"].get("/extension").json()["connected"]


def test_walaa_checks_what_the_extension_sends(env):
    c = env["client"]
    rec = {"id": "r1", "task": "t", "allowedHosts": ["shop.com"], "steps": [{"action": "click", "host": "shop.com"}]}
    page = {"url": "https://shop.com/offers", "title": "Offers", "text": "a phone 100", "links": []}
    assert c.post("/recordings", json=rec, headers=FROM_CHROME).status_code == 200
    assert c.put("/extension/policy", json={"teach": False}).json()["policy"]["teach"] is False
    no = c.post("/recordings", json=rec, headers=FROM_CHROME)
    assert no.status_code == 403 and "turned off" in no.json()["detail"]
    assert c.post("/recordings", json=rec).status_code == 200  # the command line and tests aren't the extension
    c.put("/extension/policy", json={"teach": True, "sites": ["docs.google.com"]})
    no = c.post("/recordings", json=rec, headers=FROM_CHROME)
    assert no.status_code == 403 and "shop.com" in no.json()["detail"]
    no = c.post("/pages", json=page, headers=FROM_CHROME)
    assert no.status_code == 403 and "shop.com" in no.json()["detail"]
    c.put("/extension/policy", json={"sites": ["shop.com"], "read": False})
    assert "turned off" in c.post("/pages", json=page, headers=FROM_CHROME).json()["detail"]
    assert c.put("/extension/policy", json={"sites": ["nope nope"]}).status_code == 400


def test_the_download_is_the_extension_without_the_listing(env):
    r = env["client"].get("/extension/download")
    assert r.status_code == 200 and "walaa-extension-" in r.headers["content-disposition"]
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert "walaa-extension/manifest.json" in names and "walaa-extension/icons/icon128.png" in names
    assert not any("store/" in n for n in names)
    _, store = extension.package(for_store=True)
    assert "manifest.json" in zipfile.ZipFile(io.BytesIO(store)).namelist()  # at the top, for the Web Store


def test_only_the_owner_changes_what_it_may_do():
    from walaa.core import accounts

    assert accounts.allowed("member", "PUT", "/extension/policy") == "Only the owner can do this"
    assert accounts.allowed("member", "POST", "/extension/hello") is None  # the extension with a member's token
    assert accounts.allowed("owner", "PUT", "/extension/policy") is None
