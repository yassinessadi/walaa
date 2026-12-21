import json
import sys

import httpx
import pytest

from walaa.ai import providers
from walaa.ai.core import AIUnavailable
from walaa.channels import claude_desktop
from walaa.core import settings, vault

# ------------------------------------------------------------------ vault


def test_vault_round_trip_and_hint():
    vault.put("claude_key", "sk-ant-api03-abcdefghijklmnop1234")
    assert vault.get("claude_key") == "sk-ant-api03-abcdefghijklmnop1234"
    assert vault.info("claude_key")["hint"] == "1234"
    raw = vault.VAULT.read_text(encoding="utf-8")
    if sys.platform == "win32":
        assert "abcdefghijklmnop" not in raw  # encrypted on disk
        assert vault.info("claude_key")["protected"]
    assert vault.delete("claude_key") and vault.get("claude_key") is None
    assert not vault.delete("claude_key")


def test_vault_short_values_have_no_hint_and_empty_is_refused():
    vault.put("x", "short")
    assert vault.info("x")["hint"] == ""
    with pytest.raises(vault.VaultError):
        vault.put("x", "   ")


def test_damaged_vault_entry_reads_as_missing():
    vault.put("x", "a-long-enough-secret")
    data = json.loads(vault.VAULT.read_text(encoding="utf-8"))
    data["items"]["x"]["data"] = "not base64!!"
    vault.VAULT.write_text(json.dumps(data), encoding="utf-8")
    assert vault.get("x") is None


# ------------------------------------------------------------------ settings


def test_key_from_dashboard_wins_over_env(monkeypatch):
    assert not settings.ai_ready("claude")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-from-env")
    assert settings.api_key("claude") == "sk-ant-from-env" and settings.key_source("claude") == ".env"
    vault.put("claude_key", "sk-ant-from-dashboard-1234")
    assert settings.api_key("claude") == "sk-ant-from-dashboard-1234" and settings.key_source("claude") == "dashboard"


def test_provider_and_model_defaults():
    assert settings.provider() == "claude" and settings.model() == "claude-opus-5-5"
    data = settings.load()
    data["ai"].update(provider="gemini", models={"gemini": "gemini-x", "openai": "bad name/../"})
    settings.save(data)
    assert settings.provider() == "gemini" and settings.model() == "gemini-x"
    assert settings.model("openai") == settings.PROVIDERS["openai"]["model"]  # invalid name ignored


# ------------------------------------------------------------------ providers over HTTP


def mock_http(handler):
    return httpx.Client(transport=httpx.MockTransport(handler))


def use(provider, key="k" * 20):
    settings.update("ai", provider=provider)
    vault.put(f"{provider}_key", key)


SCHEMA = {"type": "object", "properties": {"a": {"type": "integer"}}}


def test_openai_json_call():
    use("openai", "sk-test-1234567890abcd")
    seen = {}

    def handler(request):
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "model": "gpt-5",
                "output": [{"type": "reasoning"}, {"type": "message", "content": [{"type": "output_text", "text": '{"a": 1}'}]}],
            },
        )

    out = providers.json_call("sys", SCHEMA, "hello", http=mock_http(handler))
    assert out == {"a": 1, "_model": "gpt-5"}
    assert seen["auth"] == "Bearer sk-test-1234567890abcd"
    assert seen["body"]["instructions"] == "sys" and seen["body"]["input"] == "hello"
    assert seen["body"]["text"]["format"]["schema"] == SCHEMA


def test_openai_web_find_uses_web_search_and_reads_fenced_json():
    use("openai")
    seen = {}

    def handler(request):
        seen["body"] = json.loads(request.content)
        return httpx.Response(
            200,
            json={
                "output": [
                    {
                        "type": "message",
                        "content": [
                            {"type": "output_text", "text": 'Here you go:\n```json\n{"summary": "s", "results": []}\n```'}
                        ],
                    }
                ]
            },
        )

    out = providers.web_find("sys", SCHEMA, "a tent", http=mock_http(handler))
    assert out["summary"] == "s"
    assert seen["body"]["tools"] == [{"type": "web_search"}]


def test_gemini_json_call_and_search():
    use("gemini", "AIza-test-key-123456")
    seen = []

    def handler(request):
        seen.append((str(request.url), request.headers["x-goog-api-key"], json.loads(request.content)))
        return httpx.Response(
            200,
            json={
                "modelVersion": "gemini-2.5-flash",
                "candidates": [
                    {
                        "finishReason": "STOP",
                        "content": {"parts": [{"text": "thinking...", "thought": True}, {"text": '{"a": 2}'}]},
                    }
                ],
            },
        )

    assert providers.json_call("sys", SCHEMA, "hi", http=mock_http(handler))["a"] == 2
    url, key, body = seen[0]
    assert url.endswith("/models/gemini-2.5-flash:generateContent") and key == "AIza-test-key-123456"
    assert body["generationConfig"]["responseMimeType"] == "application/json"
    providers.web_find("sys", SCHEMA, "a tent", http=mock_http(handler))
    assert seen[1][2]["tools"] == [{"google_search": {}}]


@pytest.mark.parametrize(
    "status, words", [(401, "refused the API key"), (429, "too many"), (404, "model"), (500, "answered 500")]
)
def test_http_errors_are_plain_and_never_show_the_key(status, words):
    use("openai", "sk-secret-value-9999")
    http = mock_http(lambda r: httpx.Response(status, json={"error": {"message": "boom"}}))
    with pytest.raises(AIUnavailable) as err:
        providers.json_call("s", SCHEMA, "c", http=http)
    assert words in str(err.value) and "sk-secret" not in str(err.value)


def test_refusals_and_bad_json():
    use("gemini")
    blocked = mock_http(lambda r: httpx.Response(200, json={"promptFeedback": {"blockReason": "SAFETY"}}))
    with pytest.raises(AIUnavailable, match="declined"):
        providers.json_call("s", SCHEMA, "c", http=blocked)
    use("openai")
    refusal = mock_http(
        lambda r: httpx.Response(200, json={"output": [{"type": "message", "content": [{"type": "refusal", "refusal": "no"}]}]})
    )
    with pytest.raises(AIUnavailable, match="declined"):
        providers.json_call("s", SCHEMA, "c", http=refusal)
    prose = mock_http(
        lambda r: httpx.Response(
            200, json={"output": [{"type": "message", "content": [{"type": "output_text", "text": "sorry"}]}]}
        )
    )
    with pytest.raises(AIUnavailable, match="JSON"):
        providers.json_call("s", SCHEMA, "c", http=prose)


def test_no_key_for_the_chosen_provider():
    settings.update("ai", provider="openai")
    with pytest.raises(AIUnavailable, match="Settings"):
        providers.json_call("s", SCHEMA, "c", http=mock_http(lambda r: httpx.Response(500)))


def test_connection_check():
    use("openai")
    ok = mock_http(
        lambda r: httpx.Response(
            200,
            json={
                "model": "gpt-5",
                "output": [{"type": "message", "content": [{"type": "output_text", "text": '{"ok": true}'}]}],
            },
        )
    )
    out = providers.test_connection(http=ok)
    assert out["ok"] is True and out["provider"] == "openai" and out["model"] == "gpt-5"
    assert out.get("asked") in (None, settings.model("openai"))  # another test may have chosen gpt-5-mini


def test_finder_uses_the_chosen_provider(monkeypatch):
    from walaa.find import finder

    use("gemini")
    monkeypatch.setattr(
        providers,
        "web_find",
        lambda system, schema, content, **kw: {
            "summary": "s",
            "best_pick": 0,
            "results": [{"title": "Tent", "url": "https://shop.ma/t", "price": 300}],
        },
    )
    out = finder.search({"query": "tent"})
    assert out["bestPick"] == "https://shop.ma/t"


# ------------------------------------------------------------------ Claude Desktop config


@pytest.fixture
def desktop(tmp_path, monkeypatch):
    cfg = tmp_path / "Claude" / "claude_desktop_config.json"
    cfg.parent.mkdir()
    monkeypatch.setattr(claude_desktop, "config_paths", lambda: [cfg])
    return cfg


def test_claude_desktop_connect_keeps_other_servers(desktop):
    desktop.write_text(json.dumps({"mcpServers": {"other": {"command": "x"}}, "theme": "dark"}), encoding="utf-8")
    assert not claude_desktop.status()["connected"]
    claude_desktop.connect()
    data = json.loads(desktop.read_text(encoding="utf-8"))
    assert data["theme"] == "dark" and "other" in data["mcpServers"]
    entry = data["mcpServers"]["walaa"]
    assert entry["args"] == ["-m", "walaa", "mcp"] and entry["env"]["PYTHONPATH"]
    assert desktop.with_suffix(".json.bak").is_file()
    assert claude_desktop.status()["connected"]
    claude_desktop.disconnect()
    assert "walaa" not in json.loads(desktop.read_text(encoding="utf-8"))["mcpServers"]


def test_claude_desktop_never_overwrites_a_broken_config(desktop):
    desktop.write_text("{ not json", encoding="utf-8")
    with pytest.raises(ValueError):
        claude_desktop.connect()
    assert desktop.read_text(encoding="utf-8") == "{ not json"


def test_claude_desktop_creates_a_new_config(desktop):
    claude_desktop.connect()
    assert "walaa" in json.loads(desktop.read_text(encoding="utf-8"))["mcpServers"]


def test_localhost_is_asked_over_ipv4():
    from walaa.ai.providers import reach

    assert reach("http://localhost:11434/v1") == "http://127.0.0.1:11434/v1"
    assert reach("http://192.168.1.5:1234/v1") == "http://192.168.1.5:1234/v1"


def local_on(model="qwen2.5:1.5b"):
    data = settings.load()
    data["ai"]["provider"] = "local"
    data["ai"]["models"]["local"] = model
    settings.save(data)


def test_local_model_is_held_to_the_schema_and_its_thinking_is_dropped():
    from walaa.ai import providers

    local_on()
    sent = []

    def handler(req):
        sent.append(json.loads(req.content))
        assert req.url.host == "127.0.0.1" and req.url.path == "/v1/chat/completions"
        return httpx.Response(200, json={"choices": [{"message": {"content": '<think>hmm</think>{"answer": "مرحبا"}'}}]})

    out = providers.json_call("sys", SCHEMA, "hi", http=mock_http(handler))
    assert out["answer"] == "مرحبا" and out["_model"] == "qwen2.5:1.5b"
    assert sent[0]["response_format"]["json_schema"]["schema"] == SCHEMA and sent[0]["reasoning_effort"] == "none"
    assert settings.ai_ready() and not settings.can_search()


def test_local_server_without_structured_output_is_asked_again_plainly():
    from walaa.ai import providers

    local_on()
    sent = []

    def handler(req):
        body = json.loads(req.content)
        sent.append(body)
        if "response_format" in body:
            return httpx.Response(400, json={"error": "unknown field"})
        return httpx.Response(200, json={"choices": [{"message": {"content": 'Sure! {"answer": "ok"}'}}]})

    assert providers.json_call("sys", SCHEMA, "hi", http=mock_http(handler))["answer"] == "ok"
    assert len(sent) == 2 and "response_format" not in sent[1] and "reasoning_effort" not in sent[1]


def test_local_model_errors_are_plain():
    from walaa.ai import providers
    from walaa.ai.core import AIUnavailable

    local_on("missing:1b")
    with pytest.raises(AIUnavailable, match="ollama pull missing:1b"):
        providers.json_call("s", SCHEMA, "c", http=mock_http(lambda r: httpx.Response(404, text="not found")))
    with pytest.raises(AIUnavailable, match="search the web.*turned on"):
        providers.web_find("s", SCHEMA, "c")
    with pytest.raises(AIUnavailable, match="Start Ollama"):
        providers.local_models(http=mock_http(lambda r: (_ for _ in ()).throw(httpx.ConnectError("no"))))


# ------------------------------------------------------------------ a local model searching through Walaa's browser


FOUND = [
    {"title": "PS5 used", "url": "https://www.avito.ma/ps5-1", "snippet": "3000 DH", "text": "PS5 slim, Rabat, 3000 DH"},
    {"title": "PS5 deal", "url": "https://jumia.ma/ps5", "snippet": "", "text": ""},
]


def test_local_model_finds_with_walaas_search_and_keeps_only_real_links():
    from walaa.find import finder

    local_on()
    settings.update("ai", localSearch=True)
    assert not settings.can_search()  # on, but no engine chosen yet
    settings.update("ai", searchEngine="searxng")
    assert settings.can_search()
    searched, prompts = [], []

    def handler(req):
        prompts.append(json.loads(req.content)["messages"][1]["content"])
        answer = {
            "summary": "2 offers",
            "tips": [],
            "picks": [
                {"item": 7, "why": "not in the search", "kind": "product"},
                {"item": 1, "why": "cheapest", "kind": "product"},
            ],
        }
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(answer)}}]})

    data = providers.web_find(
        finder.SYSTEM,
        finder.SHOW_RESULTS["input_schema"],
        "I'm looking for: ps5",
        http=mock_http(handler),
        query="ps5 Rabat",
        searcher=lambda q: searched.append(q) or FOUND,
    )
    assert (
        searched == ["ps5 Rabat"] and "PS5 slim, Rabat, 3000 DH" in prompts[0] and "jumia.ma" not in prompts[0]
    )  # numbers, not links
    assert [r["title"] for r in data["results"]] == ["PS5 used", "PS5 deal"] and data["best_pick"] == 0  # item 7 doesn't exist
    out = finder.clean(data)
    assert (
        out["bestPick"] == "https://www.avito.ma/ps5-1"
        and out["results"][0]["price"] == 3000
        and out["results"][0]["kind"] == "product"
    )


def test_local_search_is_off_until_turned_on_and_errors_are_plain():
    from walaa.find import websearch

    local_on()
    assert not settings.can_search()
    settings.update("ai", localSearch=True, searchEngine="searxng")

    def offline(q):
        raise websearch.SearchError("couldn't reach the search engine. Is the internet on?")

    with pytest.raises(AIUnavailable, match="internet"):
        providers.web_find("s", SCHEMA, "c", query="x", searcher=offline)


def test_invented_links_are_dropped_and_best_pick_follows():
    from walaa.find.websearch import keep_found, same_page

    assert same_page("https://www.avito.ma/ps5-1/", "https://avito.ma/ps5-1")
    assert (
        keep_found({"results": [{"url": "https://a.ma/1"}], "best_pick": True}, [{"url": "https://a.ma/1"}])["best_pick"] is None
    )


def test_searxng_results_are_read_and_cleaned():
    from walaa.find import websearch

    settings.update("ai", searchEngine="searxng", searxngUrl="http://localhost:9999")
    seen = []

    def handler(req):
        seen.append(str(req.url))
        return httpx.Response(
            200,
            json={
                "results": [
                    {"title": "PS5", "url": "https://avito.ma/ps5", "content": "<b>3000</b> DH"},
                    {"title": "dup", "url": "https://avito.ma/ps5"},
                    {"title": "bad", "url": "javascript:alert(1)"},
                ]
            },
        )

    out = websearch.engine_results("ps5 rabat", http=mock_http(handler))
    assert seen[0].startswith("http://localhost:9999/search?") and "format=json" in seen[0]
    assert out == [{"title": "PS5", "url": "https://avito.ma/ps5", "snippet": "3000 DH", "text": ""}]
    with pytest.raises(websearch.SearchError, match="json"):
        websearch.engine_results("x", http=mock_http(lambda r: httpx.Response(403)))
    with pytest.raises(websearch.SearchError, match="localhost:9999"):
        websearch.engine_results("x", http=mock_http(lambda r: (_ for _ in ()).throw(httpx.ConnectError("no"))))


def test_brave_needs_its_key_from_the_vault():
    from walaa.core import vault
    from walaa.find import websearch

    settings.update("ai", searchEngine="brave")
    assert not settings.search_ready()
    with pytest.raises(websearch.SearchError, match="Brave Search API key"):
        websearch.engine_results("x", http=mock_http(lambda r: httpx.Response(200, json={})))
    vault.put(settings.BRAVE_KEY, "BSAkey123")
    assert settings.search_ready()
    keys = []

    def handler(req):
        keys.append(req.headers.get("X-Subscription-Token"))
        return httpx.Response(200, json={"web": {"results": [{"title": "A", "url": "https://a.ma/", "description": "d"}]}})

    assert websearch.engine_results("x", http=mock_http(handler))[0]["url"] == "https://a.ma/" and keys == ["BSAkey123"]
    with pytest.raises(websearch.SearchError, match="didn't accept"):
        websearch.engine_results("x", http=mock_http(lambda r: httpx.Response(401)))


def test_connection_check_says_when_another_model_answered(monkeypatch):
    monkeypatch.setattr(providers, "json_call", lambda *a, **k: {"ok": True, "_model": "gemini-3.5-flash-lite"})
    monkeypatch.setattr(providers.settings, "model", lambda p=None: "gemini-2.5-flash")
    out = providers.test_connection()
    assert out["model"] == "gemini-3.5-flash-lite" and out["asked"] == "gemini-2.5-flash"
    monkeypatch.setattr(providers, "json_call", lambda *a, **k: {"ok": True, "_model": "gemini-2.5-flash-001"})
    assert "asked" not in providers.test_connection()


def test_gemini_search_answer_in_prose_is_turned_into_json():
    use("gemini")
    schema = {"type": "object", "properties": {"summary": {"type": "string"}, "results": {"type": "array"}}}
    answers = iter(
        [
            "Here are three cafés I found: Le Bloom, Basmane and Bondi.",
            '{"summary": "3 cafés", "results": [{"title": "Le Bloom"}]}',
        ]
    )
    bodies = []

    def handler(request):
        bodies.append(json.loads(request.content))
        return httpx.Response(
            200, json={"candidates": [{"finishReason": "STOP", "content": {"parts": [{"text": next(answers)}]}}]}
        )

    out = providers.web_find("sys", schema, "cafés", http=mock_http(handler))
    assert out["results"][0]["title"] == "Le Bloom"
    assert "tools" in bodies[0] and "tools" not in bodies[1]  # the fix-up call doesn't search again
    assert bodies[1]["generationConfig"]["responseMimeType"] == "application/json"
    assert "Le Bloom" in bodies[1]["contents"][0]["parts"][0]["text"]


def test_a_bare_list_is_wrapped_when_the_schema_wants_one_list():
    schema = {"type": "object", "properties": {"summary": {"type": "string"}, "results": {"type": "array"}}}
    assert providers.extract_json('```json\n[{"title": "x"}]\n```', schema) == {"results": [{"title": "x"}]}
    with pytest.raises(AIUnavailable):
        providers.extract_json("[1, 2]")


def test_a_local_model_cannot_write_for_ten_minutes():
    """A small model stuck repeating itself on a laptop CPU: every answer has a ceiling, short ones a low one."""
    from walaa.ai import providers

    local_on()
    sent = []

    def handler(req):
        sent.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": '{"answer": "ok"}'}}]})

    providers.json_call("sys", SCHEMA, "hi", http=mock_http(handler))
    providers.json_call("sys", SCHEMA, "hi", http=mock_http(handler), max_tokens=providers.SHORT_ANSWER_TOKENS)
    assert [s["max_tokens"] for s in sent] == [providers.LOCAL_MAX_TOKENS, 600]
    assert providers.LOCAL_MAX_TOKENS <= 2048
