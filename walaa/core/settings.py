"""Walaa settings that aren't secret: which AI provider to use, its model, and
the Telegram pairing. Keys and tokens live in the vault (vault.py), never here."""

import os
import re

from walaa import DATA, ROOT
from walaa.core import vault
from walaa.core.store import read_json, write_json

SETTINGS_FILE = DATA / "settings.json"

PROVIDERS = {
    "claude": {
        "label": "Claude",
        "maker": "Anthropic",
        "model": "claude-opus-5-5",
        "env": "ANTHROPIC_API_KEY",
        "keysUrl": "https://platform.claude.com/settings/keys",
        "prefix": "sk-ant-",
    },
    "openai": {
        "label": "ChatGPT",
        "maker": "OpenAI",
        "model": "gpt-5",
        "env": "OPENAI_API_KEY",
        "keysUrl": "https://platform.openai.com/api-keys",
        "prefix": "sk-",
    },
    "gemini": {
        "label": "Gemini",
        "maker": "Google",
        "model": "gemini-2.5-flash",
        "env": "GEMINI_API_KEY",
        "keysUrl": "https://aistudio.google.com/apikey",
        "prefix": "",
    },
    # Ollama, LM Studio, llama.cpp or anything with an OpenAI-style /v1/chat/completions.
    "local": {
        "label": "Local model",
        "maker": "Ollama, LM Studio…",
        "model": "",
        "env": None,
        "keysUrl": "https://ollama.com/download",
        "prefix": "",
        "local": True,
    },
}
MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$")
LOCAL_MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,119}$")  # e.g. llama3.1:8b, org/model-gguf
# In Docker these come from the environment (see walaa/__init__.py); a value saved in Settings wins.
DEFAULT_LOCAL_URL = os.environ.get("WALAA_LOCAL_URL") or "http://localhost:11434/v1"
DEFAULT_SEARXNG_URL = os.environ.get("WALAA_SEARXNG_URL") or "http://localhost:8888"
SEARCH_ENGINES = ("searxng", "brave")
BRAVE_KEY = "brave_key"  # vault name of the Brave Search API key  # Ollama; LM Studio is http://localhost:1234/v1

DEFAULTS = {
    # localSearch: let a local model search the web through Walaa's hidden browser (off until you turn it on)
    # searchEngine: "searxng" (your own, at searxngUrl) or "brave" (key in the vault); see websearch.py
    "ai": {
        "provider": "claude",
        "models": {},
        "localUrl": DEFAULT_LOCAL_URL,
        "localSearch": False,
        "searchEngine": os.environ.get("WALAA_SEARCH_ENGINE")
        if os.environ.get("WALAA_SEARCH_ENGINE") in ("searxng", "brave")
        else None,
        "searxngUrl": DEFAULT_SEARXNG_URL,
    },
    "telegram": {
        "botName": None,
        "chatId": None,
        "chatName": None,
        "pairCode": None,
        "pairExpires": None,
        "wrongCodes": 0,
        "webhook": None,
    },
    # The first-run setup (Settings → Setup). keys: where keys typed in the app go,
    # "env" (the .env file, envfile.py) or "vault" (the default, also for older setups).
    "setup": {"done": False, "keys": "vault"},
    # Folders blocs and agents may use (walaa/tools/files.py): [{"name": "pictures", "path": "C:/…"}].
    # Nothing outside them, and nothing at all until you add one.
    # openWith: the app that opens each kind of file (".docx": "word"); see walaa/tools/openwith.py
    "files": {"folders": [], "openWith": {}},
    # Desktop apps blocs and agents may use (walaa/tools/desktop.py): "notepad", "word"… or "app.exe".
    "desktop": {"apps": []},
    # The Chrome extension (walaa/core/extension.py): what it may do, and on which sites ([] = any site
    # you allow in Chrome itself, which asks you for each one; nothing is allowed there by default).
    "extension": {"teach": True, "read": True, "sites": []},
    # Your Google account (walaa/core/connections.py): the permissions Google allowed, and who you
    # are (to show "connected as"). scopes None: connected before 0.3.7, so Sheets only.
    "google": {"scopes": None, "email": ""},
    # The accounts you added (data/accounts/<name>.json): name -> {"scopes", "email", "until"}.
    "accounts": {},
    # Pictures on this PC (walaa/tools/pictures.py): "auto", "ollama", "onnx" or "ultralytics",
    # and the Ollama model that sees pictures ("" = the first one that can).
    "pictures": {"engine": "auto", "model": ""},
    # Tool actions you switched off in Tools ("gmail.send"), walaa/tools/registry.py: nothing uses them.
    "actions": {"off": []},
    # The language of the app, the server's messages and Telegram: "en" or "ar" (walaa/core/i18n.py).
    # country: your country's ISO code ("ma"), for searches that ask for one (Maps); "" = worldwide.
    "ui": {"language": "en", "country": ""},
}


def load() -> dict:
    data = read_json(SETTINGS_FILE, None)
    data = data if isinstance(data, dict) else {}
    return {k: {**v, **(data.get(k) or {})} for k, v in DEFAULTS.items()}


def save(data: dict):
    write_json(SETTINGS_FILE, data)


def update(section: str, **values) -> dict:
    data = load()
    data[section].update(values)
    save(data)
    return data


def provider() -> str:
    p = load()["ai"]["provider"]
    return p if p in PROVIDERS else "claude"


def model(p: str | None = None) -> str:
    p = p or provider()
    m = load()["ai"]["models"].get(p)
    pattern = LOCAL_MODEL_RE if p == "local" else MODEL_RE
    return m if isinstance(m, str) and pattern.match(m) else PROVIDERS[p]["model"]


def valid_local_url(url: str) -> str | None:
    from urllib.parse import urlsplit

    url = (url or "").strip().rstrip("/")
    try:
        parts = urlsplit(url)
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.query or parts.fragment:
        return None
    return url


def local_url() -> str:
    return valid_local_url(load()["ai"].get("localUrl")) or DEFAULT_LOCAL_URL


def searxng_url() -> str:
    return valid_local_url(load()["ai"].get("searxngUrl")) or DEFAULT_SEARXNG_URL


def search_engine() -> str | None:
    e = load()["ai"].get("searchEngine")
    return e if e in SEARCH_ENGINES else None


def search_ready() -> bool:
    """The local model's web search is set up: an engine, and Brave's key if Brave."""
    e = search_engine()
    return e == "searxng" or (e == "brave" and bool(vault.get(BRAVE_KEY)))


def is_this_computer(url: str) -> bool:
    from urllib.parse import urlsplit

    return (urlsplit(url).hostname or "") in ("localhost", "127.0.0.1", "::1")


def load_env():
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    load_dotenv(ROOT / ".env", encoding="utf-8")
    from walaa.core import envfile

    envfile.load()  # the file the app's setup writes (WALAA_ENV_FILE): what you saved last wins


def keys_store() -> str:
    """Where a key typed in the app goes: "env" (the .env file) or "vault"."""
    return "env" if load()["setup"].get("keys") == "env" else "vault"


def api_key(p: str | None = None) -> str | None:
    """The key typed in the dashboard; for older setups, the one in .env."""
    p = p or provider()
    key = vault.get(f"{p}_key")
    if key:
        return key
    if not PROVIDERS[p]["env"]:
        return None
    load_env()
    return os.environ.get(PROVIDERS[p]["env"]) or None


def key_source(p: str) -> str | None:
    found = vault.info(f"{p}_key")
    if found:
        return "dashboard" if found["from"] == "vault" else ".env"
    if not PROVIDERS[p]["env"]:
        return None
    load_env()
    return ".env" if os.environ.get(PROVIDERS[p]["env"]) else None


# How an agent names its model: "model local qwen2.5:7b", "model chatgpt gpt-5", "model claude".
PROVIDER_WORDS = {
    "claude": "claude",
    "anthropic": "claude",
    "chatgpt": "openai",
    "openai": "openai",
    "gpt": "openai",
    "gemini": "gemini",
    "google": "gemini",
    "local": "local",
    "ollama": "local",
    "lmstudio": "local",
}


def pick_model(word: str, name: str | None = None) -> tuple[str, str]:
    """("local", "qwen2.5:7b") from what an agent file says; the model may be left out (that AI's model in Settings).
    Raises ValueError with what to write instead."""
    p = PROVIDER_WORDS.get(str(word or "").lower())
    if p is None:
        raise ValueError(f"the model is one of: claude, chatgpt, gemini, local, then the model's name (not “{word}”)")
    name = str(name or "").strip()
    pattern = LOCAL_MODEL_RE if p == "local" else MODEL_RE
    if name and not pattern.match(name):
        raise ValueError(f"“{name}” doesn't look like a model name")
    return p, name


def ai_ready(p: str | None = None) -> bool:
    p = p or provider()
    if p == "local":
        return bool(model("local"))  # no key needed; just a model name
    return bool(api_key(p))


def can_search(p: str | None = None) -> bool:
    """Find for me needs a model that can search the web: a local one only with web search turned on."""
    p = p or provider()
    if p == "local":
        return ai_ready(p) and local_search() and search_ready()
    return ai_ready(p)


def local_search() -> bool:
    return load()["ai"].get("localSearch") is True
