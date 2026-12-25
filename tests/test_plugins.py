"""Plugins: files only, checked before installing, and removing one takes away exactly what it added."""

import base64
import io
import json
import zipfile

import pytest

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import lang as bloc
from walaa.core import plugins
from walaa.tools import connectors
from walaa.tools import registry as toolkit
from walaa.web import server


def zip_of(files: dict, top: str = "") -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for rel, data in files.items():
            z.writestr(f"{top}{rel}", data if isinstance(data, bytes) else json.dumps(data) if isinstance(data, dict) else data)
    return buf.getvalue()


def made(tmp_path, name="my_shop") -> dict:
    root = plugins.scaffold(tmp_path / "src", name)
    return plugins.read_files(root)


def test_new_check_pack_install_use_and_remove(tmp_path):
    files = made(tmp_path)
    p = plugins.check(files)
    assert [c["name"] for c in p["connectors"]] == ["my_shop_api"] and p["tools"][0]["actions"][0]["bloc"] == "my-shop-hello"
    assert p["reach"]["hosts"] == ["api.example.com"] and p["reach"]["risky"] == []
    name, data = plugins.pack(tmp_path / "src" / "my_shop")
    assert name == "my_shop-0.1.0.zip"
    rec = plugins.install(data)
    assert rec["added"] == {"connectors": ["my_shop_api"], "blocs": ["my-shop-hello"], "skills": [], "tools": ["my_shop"]}
    assert json.loads(connectors.path_of("my_shop_api").read_text(encoding="utf-8"))["from"] == "plugin:my_shop"
    assert bloc.load_text("my-shop-hello").startswith('bloc "My shop: hello"')
    assert toolkit.call("my_shop", "hello", {"who": "Sara"}) == "Hello Sara!"
    tool = next(t for t in toolkit.describe() if t["name"] == "my_shop")
    assert tool["kind"] == "plugin" and "my_shop_api" in toolkit.TOOLS
    with pytest.raises(plugins.PluginError, match="installed already"):
        plugins.install(data)
    assert plugins.install(data, replace=True)["release"] == "0.1.0"  # an update
    plugins.set_on("my_shop", False)
    assert "my_shop" not in toolkit.TOOLS and not toolkit.TOOLS["my_shop_api"].status()[0]
    plugins.set_on("my_shop", True)
    assert "my_shop" in toolkit.TOOLS
    plugins.remove("my_shop")
    assert "my_shop" not in toolkit.TOOLS and "my_shop_api" not in toolkit.TOOLS
    assert not connectors.path_of("my_shop_api").exists() and bloc.load_text("my-shop-hello") is None
    assert plugins.installed() == []
    with pytest.raises(plugins.PluginError, match="no plugin called"):
        plugins.remove("my_shop")


def test_a_zip_holds_only_plugin_files(tmp_path):
    files = made(tmp_path)
    for extra, why in [
        ({"../evil.json": "{}"}, "outside the plugin"),
        ({"blocs/run.py": "print(1)"}, "no code"),
        ({"blocs/x.exe": b"MZ"}, "no code"),
        ({"C:/x.json": "{}"}, "outside the plugin"),
    ]:
        with pytest.raises(plugins.PluginError, match=why):
            plugins.install(zip_of({**files, **extra}))
    link = io.BytesIO()
    with zipfile.ZipFile(link, "w") as z:
        for rel, data in files.items():
            z.writestr(rel, data)
        info = zipfile.ZipInfo("blocs/link.bloc")
        info.external_attr = 0o120777 << 16
        z.writestr(info, "/etc/passwd")
    with pytest.raises(plugins.PluginError, match="links"):
        plugins.install(link.getvalue())
    with pytest.raises(plugins.PluginError, match="isn't a plugin .zip"):
        plugins.install(b"not a zip at all")
    with pytest.raises(plugins.PluginError, match="too big"):
        plugins.install(b"x" * (plugins.MAX_ZIP + 1))
    assert plugins.check(plugins.read_files(zip_of(files, top="my_shop/")))["name"] == "my_shop"  # one folder around it


def test_what_a_plugin_must_say(tmp_path):
    files = made(tmp_path)
    manifest = json.loads(files["plugin.json"])

    def with_manifest(**changes):
        return {**files, "plugin.json": json.dumps({**manifest, **changes}).encode()}

    for changes, why in [
        ({"version": 9}, "newer Walaa"),
        ({"walaa": "99.0"}, "needs Walaa 99.0"),
        ({"name": "Bad Name"}, "its name"),
        ({"release": "soon"}, "release"),
        ({"homepage": "http://x.example"}, "https"),
        ({"icon": "nope.svg"}, "icon"),
        ({"tools": [{"name": "t1", "actions": [{"name": "a", "bloc": "missing"}]}]}, "isn't a bloc"),
        ({"tools": [{"name": "t1", "actions": [{"name": "a", "bloc": "my-shop-hello", "kind": "pay"}]}]}, "kind"),
    ]:
        with pytest.raises(plugins.PluginError, match=why):
            plugins.check(with_manifest(**changes))
    with pytest.raises(plugins.PluginError, match="needs a plugin.json"):
        plugins.check({k: v for k, v in files.items() if k != "plugin.json"})
    with pytest.raises(plugins.PluginError, match="connectors/my_shop_api.json"):
        plugins.check({**files, "connectors/my_shop_api.json": b'{"name": "x"}'})
    with pytest.raises(plugins.PluginError, match="blocs/broken.bloc"):
        plugins.check({**files, "blocs/broken.bloc": b'bloc "x"\nuse tool nothing_here.x -> y'})


def test_never_over_what_is_yours(tmp_path):
    data = zip_of(made(tmp_path))
    connectors.save({"name": "my_shop_api", "base": "https://mine.example", "actions": [{"name": "x", "path": "/x"}]})
    bloc.save_text("my-shop-hello", 'bloc "Mine"\nreturn 1')
    with pytest.raises(plugins.PluginError, match="connector my_shop_api, bloc my-shop-hello"):
        plugins.install(data)
    assert "mine.example" in connectors.path_of("my_shop_api").read_text(encoding="utf-8")
    files = made(tmp_path / "b", "web")  # a tool that is built in
    with pytest.raises(plugins.PluginError, match="tool web"):
        plugins.install(zip_of(files))


def test_a_plugins_skill_asks_before_every_click(tmp_path):
    files = made(tmp_path)
    skill = {
        "version": 4,
        "task": "Order",
        "allowedHosts": ["shop.example"],
        "steps": [
            {"action": "goto", "url": "https://shop.example"},
            {"action": "click", "text": "Next", "description": "Next"},
            {"action": "click", "text": "Pay now", "description": "Pay"},
        ],
    }
    files["skills/order/skill.json"] = json.dumps(skill).encode()
    files["skills/order/SKILL.md"] = b"# Order"
    rec = plugins.install(zip_of(files))
    assert rec["added"]["skills"] == ["order"] and rec["reach"]["sites"] == ["shop.example"]
    saved = json.loads((server.SKILLS / "order" / "skill.json").read_text(encoding="utf-8"))
    goto, nxt, pay = saved["steps"]
    assert not goto.get("needsApproval") and nxt["needsApproval"] and pay["needsApproval"] and pay["risky"]
    assert (server.SKILLS / "order" / "SKILL.md").read_bytes() == b"# Order"
    plugins.remove("my_shop")
    assert not (server.SKILLS / "order").exists()


def test_what_it_reaches_comes_from_its_files(tmp_path):
    files = made(tmp_path)
    files["blocs/mail.bloc"] = b'bloc "Mail"\nuse tool gmail.send with to = "a@example.com", subject = "x", text = "y" -> r'
    files["connectors/paid.json"] = json.dumps(
        {
            "name": "paid",
            "base": "https://paid.example/api",
            "auth": {"type": "bearer", "label": "Paid key"},
            "actions": [{"name": "rm", "path": "/x", "method": "DELETE"}],
        }
    ).encode()
    reach = plugins.check(files)["reach"]
    assert reach["hosts"] == ["api.example.com", "paid.example"] and reach["keys"] == ["paid"]
    assert reach["risky"] == ["gmail.send", "paid.rm"] and "gmail.send" in reach["uses"]


def test_share_yours_as_a_plugin(tmp_path, monkeypatch):
    connectors.save({"name": "crm", "base": "https://crm.example", "actions": [{"name": "list", "path": "/l"}]})
    bloc.save_text("daily-crm", 'bloc "Daily CRM"\nuse tool crm.list -> l\nreturn l')
    data = plugins.make("crm_kit", "CRM kit", "my CRM tools", ["crm"], ["daily-crm"], [])
    files = plugins.read_files(data)
    assert set(files) == {"plugin.json", "connectors/crm.json", "blocs/daily-crm.bloc"}
    assert "from" not in json.loads(files["connectors/crm.json"])
    with pytest.raises(plugins.PluginError, match="no connector called"):
        plugins.make("crm_kit", connectors_=["nope"])
    # on another Walaa: it installs and works
    connectors.delete("crm")
    bloc.delete("daily-crm")
    plugins.install(data)
    monkeypatch.setattr(connectors, "call_api", lambda spec, action, values: [{"id": 1}])
    assert toolkit.call("crm", "list", {}) == [{"id": 1}]


def test_the_store_and_its_weather_plugin(monkeypatch):
    store = {p["name"]: p for p in plugins.gallery()}
    w = store["weather_report"]
    assert not w["installed"] and w["reach"]["hosts"] == ["api.open-meteo.com"] and "error" not in w
    plugins.install_from_gallery("weather_report")
    assert {p["name"]: p for p in plugins.gallery()}["weather_report"]["installed"]
    seen = {}

    def call_api(spec, action, values):
        seen.update(values)
        return {"daily": {"temperature_2m_min": [12.5], "temperature_2m_max": [21], "precipitation_sum": [0.4]}}

    monkeypatch.setattr(connectors, "call_api", call_api)
    line = toolkit.call("weather_report", "today", {"city": "Rabat", "latitude": "34.02", "longitude": "-6.83"})
    assert line == "Rabat today: 12.5° to 21°, rain 0.4 mm" and seen["forecast_days"] == 1
    with pytest.raises(plugins.PluginError, match="no such plugin"):
        plugins.install_from_gallery("../x")


def test_plugins_on_the_page(env, tmp_path):
    c = env["client"]
    root = plugins.scaffold(tmp_path / "src", "my_shop")
    raw = plugins.pack(root)[1]
    body = {"file": base64.b64encode(raw).decode()}
    seen = c.post("/plugins/preview", json=body).json()
    assert seen["name"] == "my_shop" and seen["conflicts"] == [] and "text" not in seen["blocs"][0]
    assert c.post("/plugins", json=body).json()["name"] == "my_shop"
    assert c.post("/plugins", json=body).status_code == 400
    listed = c.get("/plugins").json()
    assert [p["name"] for p in listed["installed"]] == ["my_shop"] and "weather_report" in [p["name"] for p in listed["store"]]
    assert c.put("/plugins/my_shop/on", json={"on": False}).json()["on"] is False
    got = c.get("/plugins/my_shop/download")
    assert got.headers["content-type"] == "application/zip" and plugins.read_files(got.content)["plugin.json"]
    made_zip = c.post("/plugins/make", json={"name": "kit", "blocs": ["my-shop-hello"]})
    assert made_zip.status_code == 200 and "blocs/my-shop-hello.bloc" in plugins.read_files(made_zip.content)
    assert c.delete("/plugins/my_shop").json()["name"] == "my_shop"
    assert c.post("/plugins/store/weather_report").json()["name"] == "weather_report"
    assert c.post("/plugins", json={"file": base64.b64encode(b"nope-nope-nope").decode()}).status_code == 400


def test_the_store_s_picture_plugin_finds_describes_keeps_and_sends_the_picture(tmp_path, monkeypatch):
    from tests.test_pictures import _tiny_png
    from tests.test_remote import FakeAPI
    from walaa.channels import telegram
    from walaa.tools import files, pictures

    root = tmp_path / "Pictures"
    root.mkdir()
    (root / "my-cat.png").write_bytes(_tiny_png())
    (root / "dog.png").write_bytes(_tiny_png())
    files.add_folder("pictures", str(root))
    monkeypatch.setattr(pictures, "vision_models", lambda http=None: ["qwen3.5:4b", "llava"])
    asked = []

    def look(p, task, schema, model="", http=None, max_tokens=700):
        asked.append((p.name, model, task.split("\n")[0]))
        return {"summary": "A grey cat on a sofa.", "things": ["cat", "sofa"], "text": ""}

    monkeypatch.setattr(pictures, "ask_picture", look)
    store = {p["name"]: p for p in plugins.gallery()}["picture_describe"]
    assert "error" not in store and store["reach"]["hosts"] == []  # nothing leaves this computer
    plugins.install_from_gallery("picture_describe")

    seen = toolkit.call("picture_describe", "describe", {"name": "cat", "folder": "pictures", "model": "llava"})
    assert seen["picture"] == "pictures/my-cat.png" and seen["summary"] == "A grey cat on a sofa." and not seen["saved"]
    assert [(n, m) for n, m, _ in asked] == [("my-cat.png", "llava")] and asked[0][2].startswith("Describe this picture")

    toolkit.call("picture_describe", "describe", {"name": "cat", "folder": "pictures", "save": "List", "save_in": "pets"})
    assert [i["title"] for i in toolkit.call("lists", "read", {"list": "pets"})] == ["my-cat.png"]
    toolkit.call("picture_describe", "describe", {"name": "cat", "folder": "pictures", "save": "sheet", "save_in": "pets"})
    assert toolkit.call("sheet", "read", {"sheet": "pets"})[0]["summary"] == "A grey cat on a sofa."
    for bad, says in (
        ({"name": "cat", "folder": "pictures", "save": "email"}, "save is one of no, list, note, sheet"),
        ({"name": "zebra", "folder": "pictures"}, "No picture with “zebra”"),
        ({"name": "cat", "folder": "pictures", "model": "gpt-4"}, "isn't a local model"),
        ({"name": "cat", "folder": "secret"}, "isn't one of your folders"),
    ):
        with pytest.raises(toolkit.ToolError, match=says):
            toolkit.call("picture_describe", "describe", bad)

    api = FakeAPI()  # from Telegram: the answer, then the picture itself
    bot = telegram.Bot(api=api)
    monkeypatch.setattr(bot, "chat_id", lambda: 7)
    bot._tool("picture_describe", "describe", {"name": "cat", "folder": "pictures"})
    photo = [p for m, p in api.calls if m == "sendPhoto"][-1]
    assert photo["_files"]["photo"][0] == "my-cat.png" and photo["caption"] == "A grey cat on a sofa."
    assert "A grey cat on a sofa." in api.last()
    assert toolkit.aliases()["see"] == "picture_describe.describe"
    # its values have the lists of its bloc's inputs: the words of "one of", and the tools' own lists
    assert set(toolkit.choice_params(toolkit.TOOLS["picture_describe"], toolkit.get("picture_describe", "describe"))) == {
        "folder",
        "name",
        "model",
        "save",
        "save_in",
    }
    pick = lambda param: [c["value"] for c in toolkit.choices("picture_describe", "describe", param, {})["choices"]]  # noqa: E731
    assert pick("save") == ["no", "list", "note", "sheet"] and pick("model") == ["qwen3.5:4b", "llava"]
    assert pick("folder")[0] == "pictures" and "pets" in pick("save_in")
    assert "my-cat.png" in pick("name")  # the pictures in the folder chosen above, named from it
