"""Claude Desktop sees why a call failed: a code, the reason and what to do next, never a key.

Before, every failure reached Claude as only "Error executing tool use_tool": the MCP library
shows the text of its own ToolError only, and Walaa raised a plain exception."""

import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.channels import mcp_server
from walaa.core import vault
from walaa.tools import registry
from walaa.tools.registry import Action, Tool, ToolError
from walaa.web import server

SECRET = "sk-live-0123456789abcdef"


@pytest.fixture
def tools(env, monkeypatch):  # noqa: F811
    monkeypatch.setitem(mcp_server.API, "client", TestClient(server.app, base_url="http://127.0.0.1:4317"))
    registry.load_built_in()

    def keyless(values):
        raise ToolError("News needs its NewsAPI key: paste it in Tools")

    def crash(values):
        raise RuntimeError(f"boom with Authorization: Bearer {SECRET} and {vault.get('t_key')}")

    vault.put("t_key", "a-saved-key-998877")
    fake = Tool("fakenews", "Fake news", "", lambda: (True, "")).add(Action("headlines", "", {"country": ""}, keyless))
    fake.add(Action("crash", "", {}, crash))
    fake.add(Action("search", "", {"query": ""}, lambda values: [], required=("query",)))
    monkeypatch.setitem(registry.TOOLS, "fakenews", fake)
    return mcp_server


def code(call):
    with pytest.raises(mcp_server.WalaaError) as got:
        call()
    return got.value


def test_each_failure_says_its_own_reason(tools, tmp_path):
    from walaa.tools import files

    (tmp_path / "Docs").mkdir()
    files.add_folder("docs", str(tmp_path / "Docs"))
    cases = {
        ("fakenews", "headlines", (("country", "us"),)): "needs_key",
        ("fakenews", "search", ()): "missing_value",
        ("nosuchtool", "x", ()): "unknown_tool",
        ("youtube", "nosuchaction", ()): "unknown_action",
        ("files", "list", (("folder", "pictures"),)): "not_allowed",
        ("lists", "read", (("list", "zz-nope"),)): "not_found",
        ("notes", "read", (("note", "zz-nope"),)): "not_found",
        ("sheet", "read", (("sheet", "zz-nope"),)): "not_found",  # was [] while lists and notes failed
    }
    seen = set()
    for (tool, action, values), want in cases.items():
        err = code(lambda t=tool, a=action, v=values: tools.use_tool(t, a, dict(v)))
        assert err.code == want, (tool, action, str(err))
        assert err.reason and err.next_step and str(err).startswith(f"{want}: ")
        seen.add(str(err))
    assert len(seen) == len(cases)  # each one its own message


def test_a_crash_is_internal_and_shows_no_key(tools, capsys):
    err = code(lambda: tools.use_tool("fakenews", "crash", {}))
    assert err.code == "internal" and "RuntimeError" in str(err)
    assert SECRET not in str(err) and "a-saved-key-998877" not in str(err)
    log = capsys.readouterr().out
    assert "[crash] fakenews.crash" in log and "boom" in log
    assert SECRET not in log and "a-saved-key-998877" not in log


def test_the_reason_reaches_claude_through_the_mcp_library(tools):
    """What Claude really reads: the MCP server's own handling, not only our function."""
    from mcp.server.mcpserver.exceptions import ToolError as Shown

    mcp = tools.build()
    with pytest.raises(Shown) as got:
        asyncio.run(mcp.call_tool("use_tool", {"tool": "fakenews", "action": "search", "values": {}}))
    assert "missing_value: fakenews.search needs query" in str(got.value)
    with pytest.raises(Shown) as got:
        asyncio.run(mcp.call_tool("get_skill", {"name": "nope"}))
    assert "not_found" in str(got.value) and "nope" in str(got.value)


def test_scrub_hides_saved_keys_and_key_shapes():
    vault.put("t_other", "zzzz-secret-value-1")
    text = vault.scrub("x zzzz-secret-value-1 y api_key=abcdef123456 Bearer abc.def.ghi1234")
    assert "zzzz-secret-value-1" not in text and "abcdef123456" not in text and "abc.def.ghi1234" not in text
    assert text.count("•••") == 3


def test_every_listed_skill_opens_and_damaged_ones_say_why(tools, env):  # noqa: F811
    import json

    skills = env["tmp"] / "skills"
    good = json.loads((skills / "new-order" / "skill.json").read_text(encoding="utf-8"))
    (skills / "old-folder").mkdir()  # a skill whose folder kept its old name
    (skills / "old-folder" / "skill.json").write_text(json.dumps({**good, "name": "renamed-skill"}), encoding="utf-8")
    (skills / "broken").mkdir()
    (skills / "broken" / "skill.json").write_text("{not json", encoding="utf-8")
    (skills / "no-steps").mkdir()
    (skills / "no-steps" / "skill.json").write_text(json.dumps({"name": "no-steps"}), encoding="utf-8")
    listed = tools.list_skills()
    names = [s["name"] for s in listed["skills"]]
    assert sorted(names) == ["new-order", "renamed-skill"]
    for name in names:
        assert tools.get_skill(name)["name"] == name
    assert listed["damaged"] == [
        {"folder": "broken", "damaged": "its skill.json isn't readable JSON"},
        {"folder": "no-steps", "damaged": "it has no list of steps"},
    ]
    err = code(lambda: tools.get_skill("no-steps"))
    assert "damaged" in str(err) and "no list of steps" in str(err)


def test_files_folders_names_the_allowed_folders_without_their_paths(tools, tmp_path):
    from walaa.tools import files

    (tmp_path / "Private Stuff").mkdir()
    files.add_folder("si", str(tmp_path / "Private Stuff"))
    got = tools.use_tool("files", "folders", {})["result"]
    assert got == [{"name": "si", "exists": True}] and "Private Stuff" not in str(got)
    err = code(lambda: tools.use_tool("files", "list", {"folder": "pictures"}))
    assert err.code == "not_allowed" and "(si)" in err.reason and "files.folders" in err.next_step


def test_list_tools_leaves_out_the_icons(tools):
    short = tools.list_tools()
    assert short and all("icon" not in t for t in short) and all("actions" in t for t in short)
    assert "<svg" not in json.dumps(short) and len(json.dumps(short)) < len(json.dumps(tools.list_tools(details=True)))
