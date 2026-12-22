"""The first-run setup: keys typed in the app go to the .env file or the vault, your choice."""

import os

import pytest
from fastapi.testclient import TestClient

from walaa.core import envfile, settings, vault
from walaa.web import server


def local():
    return TestClient(server.app, base_url="http://localhost:4317", client=("127.0.0.1", 50000))


def test_the_env_file_keeps_other_lines_and_never_breaks_them():
    p = envfile.path()
    p.write_text("# mine\nSEARXNG_SECRET=abc\nTELEGRAM_BOT_TOKEN=old\nTELEGRAM_BOT_TOKEN=older\n", encoding="utf-8")
    envfile.write("TELEGRAM_BOT_TOKEN", "123:new-token")
    text = p.read_text(encoding="utf-8")
    assert text == "# mine\nSEARXNG_SECRET=abc\nTELEGRAM_BOT_TOKEN='123:new-token'\n"
    assert envfile.read()["TELEGRAM_BOT_TOKEN"] == "123:new-token" and os.environ["TELEGRAM_BOT_TOKEN"] == "123:new-token"
    for bad in ["two\nlines", "it's", ""]:
        with pytest.raises(envfile.EnvFileError):
            envfile.write("TELEGRAM_BOT_TOKEN", bad)
    with pytest.raises(envfile.EnvFileError):
        envfile.write("lower_case", "x")
    assert envfile.remove("TELEGRAM_BOT_TOKEN") and "TELEGRAM_BOT_TOKEN" not in os.environ
    assert p.read_text(encoding="utf-8") == "# mine\nSEARXNG_SECRET=abc\n"
    assert not envfile.remove("TELEGRAM_BOT_TOKEN")


def test_keys_go_to_the_vault_until_you_choose_the_env_file():
    assert settings.keys_store() == "vault"
    vault.put("claude_key", "sk-ant-vault-key-1234")
    assert not envfile.path().exists()
    settings.update("setup", keys="env")
    vault.put("openai_key", "sk-env-key-56789012")
    vault.put("connector:news", "news-key-abcdefgh")
    saved = envfile.read()
    assert saved["OPENAI_API_KEY"] == "sk-env-key-56789012" and saved["CONNECTOR_NEWS_KEY"] == "news-key-abcdefgh"
    assert vault.get("openai_key") == "sk-env-key-56789012"
    assert vault.info("openai_key")["from"] == "OPENAI_API_KEY" and vault.info("openai_key")["hint"] == "9012"
    assert "openai_key" not in vault._items()
    assert vault.delete("openai_key") and "OPENAI_API_KEY" not in envfile.read() and vault.get("openai_key") is None


def test_switching_moves_the_keys_both_ways():
    vault.put("claude_key", "sk-ant-moving-key-1234")
    vault.put("connector:news", "news-key-abcdefgh")
    vault.put("not_for_env", "stays-in-the-vault")
    assert vault.move_all("env") == 2
    assert envfile.read() == {"ANTHROPIC_API_KEY": "sk-ant-moving-key-1234", "CONNECTOR_NEWS_KEY": "news-key-abcdefgh"}
    assert set(vault._items()) == {"not_for_env"}
    assert vault.move_all("vault") == 2
    assert envfile.read() == {} and vault.get("claude_key") == "sk-ant-moving-key-1234"
    assert vault.get("connector:news") == "news-key-abcdefgh"


def test_the_setup_endpoints():
    c = local()
    got = c.get("/settings/setup").json()
    assert got["keys"] == "vault" and not got["done"] and got["envFile"]["path"] == str(envfile.path())
    c.put("/settings/keys/claude", json={"value": "sk-ant-setup-key-1234"})
    r = c.put("/settings/setup", json={"keys": "env"}).json()
    assert r["keys"] == "env" and r["moved"] == 1 and envfile.read()["ANTHROPIC_API_KEY"] == "sk-ant-setup-key-1234"
    assert c.put("/settings/setup", json={"keys": "plain"}).status_code == 422
    assert c.put("/settings/setup", json={"done": True}).json()["done"]
    assert c.get("/settings").json()["setup"]["keys"] == "env"
    assert c.put("/settings/setup", json={"keys": "vault"}).json()["moved"] == 1
    assert "ANTHROPIC_API_KEY" not in envfile.read() and vault.get("claude_key") == "sk-ant-setup-key-1234"
