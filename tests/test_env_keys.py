"""Keys from the environment or .env, as an extra place next to the encrypted vault."""

from walaa.core import settings, vault
from walaa.tools import connectors
from walaa.tools import registry as toolkit


def test_a_key_can_come_from_the_environment(monkeypatch):
    assert vault.env_name("telegram_token") == "TELEGRAM_BOT_TOKEN"
    assert vault.env_name("connector:news") == "CONNECTOR_NEWS_KEY"
    assert vault.env_name("connector:../x") is None and vault.env_name("whatever") is None
    assert vault.get("tmdb_key") is None and vault.info("tmdb_key") is None
    monkeypatch.setenv("TMDB_API_KEY", "  tmdb-from-env-123456  ")
    assert vault.get("tmdb_key") == "tmdb-from-env-123456"
    assert vault.info("tmdb_key") == {"hint": "3456", "at": None, "protected": False, "from": "TMDB_API_KEY"}
    vault.put("tmdb_key", "tmdb-typed-in-the-app-999")  # the one saved in the app wins
    assert vault.get("tmdb_key") == "tmdb-typed-in-the-app-999" and vault.info("tmdb_key")["from"] == "vault"
    vault.delete("tmdb_key")
    assert vault.get("tmdb_key") == "tmdb-from-env-123456"  # .env is still there


def test_ai_keys_and_connector_keys_from_env(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-from-env-000000")
    assert settings.api_key("claude") == "sk-ant-from-env-000000" and settings.key_source("claude") == ".env"
    connectors.save(
        {
            "name": "news",
            "title": "News",
            "base": "https://newsapi.example",
            "auth": {"type": "header", "name": "X-Api-Key"},
            "actions": [{"name": "top", "path": "/top"}],
        }
    )
    status = next(t for t in toolkit.describe() if t["name"] == "news")["key"]
    assert status["set"] is False and status["env"] == "CONNECTOR_NEWS_KEY"
    monkeypatch.setenv("CONNECTOR_NEWS_KEY", "news-key-from-env-42")
    status = next(t for t in toolkit.describe() if t["name"] == "news")["key"]
    assert status["set"] and status["fromEnv"] and status["hint"] == "v-42"
