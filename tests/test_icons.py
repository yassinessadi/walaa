"""Icons: logos that come with Walaa, your own choice, and your own picture made safe."""

import base64

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.core import connections, icons
from walaa.tools import connectors
from walaa.tools import registry as toolkit

PNG = icons.PNG_MAGIC + b"\x00\x00\x00\rIHDR" + b"\x00" * 40
EVIL = b"""<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24" onload="alert(1)">
  <script>alert(2)</script>
  <defs><linearGradient id="g"><stop offset="0" stop-color="#f00"/></linearGradient></defs>
  <path d="M0 0h24v24H0z" fill="url(#g)" onclick="alert(3)" style="fill:url(https://evil.example/x)"/>
  <a xlink:href="javascript:alert(4)"><circle cx="12" cy="12" r="4"/></a>
  <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">hi</div></foreignObject>
  <image href="https://evil.example/track.png"/>
  <circle cx="5" cy="5" r="2" fill="#123456"/>
</svg>"""


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def test_logos_that_come_with_walaa():
    gh = icons.brand("github")
    assert gh["title"] == "GitHub" and len(gh["hex"]) == 6 and gh["path"].startswith("M")
    assert icons.brand("nothing-like-this") is None
    assert [b["slug"] for b in icons.search("google sheets")] == ["googlesheets"]
    assert len(icons.search("", 5)) == 5
    svg = icons.brand_svg("github")
    assert svg.startswith("<svg") and f'fill="#{gh["hex"]}"' in svg and "<title>GitHub</title>" in svg


def test_every_tool_and_store_connector_logo_exists():
    for slug in icons.BUILT_IN.values():
        assert icons.brand(slug), slug
    for c in connectors.gallery():
        if c.get("icon"):
            assert c["logo"] and c["logo"]["slug"] == c["icon"], c["name"]
    assert next(c for c in connectors.gallery() if c["name"] == "github")["logo"]["slug"] == "github"
    for p in connections.presets():
        if p["name"] != "microsoft":  # Microsoft's logo isn't in Simple Icons
            assert icons.brand(p.get("icon") or p["name"]), p["name"]


def test_a_tool_shows_its_logo_and_you_can_change_it():
    gmail = next(t for t in toolkit.describe() if t["name"] == "gmail")["icon"]
    assert gmail["kind"] == "brand" and gmail["slug"] == "gmail" and not gmail["mine"]
    assert next(t for t in toolkit.describe() if t["name"] == "web")["icon"] is None  # its drawn icon in the app
    assert icons.choose("web", "duckduckgo")["slug"] == "duckduckgo"
    assert next(t for t in toolkit.describe() if t["name"] == "web")["icon"]["mine"]
    with pytest.raises(icons.IconError, match="no logo called"):
        icons.choose("web", "not-a-logo")
    with pytest.raises(icons.IconError, match="small letters"):
        icons.choose("../x", "github")
    mine = icons.upload("web", b64(PNG))
    assert mine["kind"] == "file" and mine["url"].startswith("/icons/mine/web?v=")
    assert icons.mine_file("web") == (PNG, "image/png")
    assert icons.reset("web") is None and icons.mine_file("web") is None


def test_your_own_svg_is_made_safe():
    clean = icons.clean_svg(EVIL).decode()
    for gone in ("script", "onload", "onclick", "javascript", "foreignObject", "evil.example", "<a", "image"):
        assert gone not in clean, gone
    assert 'fill="url(#g)"' in clean and 'fill="#123456"' in clean and "linearGradient" in clean
    for bad, why in [
        (b'<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>', "DOCTYPE"),
        (b"<svg><path></svg>", "isn't an SVG"),
        (b"<svg>" + b" " * icons.MAX_SVG + b"</svg>", "too big"),
    ]:
        with pytest.raises(icons.IconError, match=why):
            icons.clean_svg(bad)
    with pytest.raises(icons.IconError, match="SVG or PNG"):
        icons.upload("web", b64(b"GIF89a....."))
    with pytest.raises(icons.IconError, match="too big"):
        icons.upload("web", b64(icons.PNG_MAGIC + b"\x00" * icons.MAX_PNG))


def test_a_connector_names_its_logo():
    base = {"name": "cal", "base": "https://example.com", "actions": [{"name": "x", "path": "/x"}]}
    assert connectors.check({**base, "icon": "GoogleCalendar"})["icon"] == "googlecalendar"
    assert "icon" not in connectors.check(base)
    with pytest.raises(connectors.ConnectorError, match="Icon"):
        connectors.check({**base, "icon": "../x.svg"})
    connectors.install("google_calendar")
    connectors.install("github")
    connectors.reload()
    assert toolkit.TOOLS["google_calendar"].icon == "googlecalendar" and toolkit.TOOLS["github"].icon == "github"


def test_accounts_have_logos():
    assert connections.status("google", "x")["icon"]["slug"] == "google"
    connections.save_spec(next(p for p in connections.presets() if p["name"] == "github"))
    assert connections.status("github", "x")["icon"]["slug"] == "github"


def test_icons_on_the_page(env):
    c = env["client"]
    assert c.get("/icons/brands?q=git").json()[0]["slug"] in ("git", "gitea", "github", "gitlab")
    r = c.get("/icons/brand/github.svg")
    assert r.status_code == 200 and r.headers["content-type"].startswith("image/svg+xml")
    assert "sandbox" in r.headers["content-security-policy"] and r.headers["x-content-type-options"] == "nosniff"
    assert c.get("/icons/brand/nope.svg").status_code == 404
    assert c.put("/icons/tool/web", json={"brand": "duckduckgo"}).json()["icon"]["slug"] == "duckduckgo"
    url = c.put("/icons/tool/web", json={"file": b64(EVIL)}).json()["icon"]["url"]
    pic = c.get(url)
    assert pic.headers["content-type"].startswith("image/svg+xml") and b"script" not in pic.content
    assert "sandbox" in pic.headers["content-security-policy"]
    assert c.put("/icons/tool/web", json={"file": b64(b"hello")}).status_code == 400
    assert c.delete("/icons/tool/gmail").json()["icon"]["slug"] == "gmail"  # back to its own
    assert c.delete("/icons/tool/web").json()["icon"] is None
    assert c.get("/icons/mine/web").status_code == 404
