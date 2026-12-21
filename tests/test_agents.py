"""Saved agents: their file, their own model, blocs asking them, and agents asking agents."""

import pytest

import walaa.ai.core
from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.ai import agents, providers
from walaa.blocs import lang as bloc
from walaa.core import settings, vault

RESEARCHER = """# finds what people think
agent "Researcher"
about "Finds reviews and says what people think"
model local qwen2.5:7b
role "Use reviews from at least two sites."
can find, read page, ask agent critic
max steps 4
"""
CRITIC = """agent "Critic"
about "Checks an answer for mistakes"
model chatgpt gpt-5-mini
can find
"""


def turns(*answers):
    """A fake AI that answers each agent step in turn, and notes who was asked."""
    asked = []
    it = iter(answers)

    def fake(system, schema, content, client=None, max_tokens=None, provider=None, model=None):
        asked.append({"system": system, "content": content, "provider": provider, "model": model})
        return next(it)

    return fake, asked


def step(action, text="", thought=""):
    return {"thought": thought, "action": action, "input": text, "values": []}


# ------------------------------------------------------------------ the file


def test_an_agent_file_reads_like_a_bloc():
    a = agents.parse(RESEARCHER, "researcher")
    assert a == {
        "name": "researcher",
        "title": "Researcher",
        "about": "Finds reviews and says what people think",
        "role": "Use reviews from at least two sites.",
        "rules": [],
        "model": ["local", "qwen2.5:7b"],
        "tools": ["find", "read page", "ask agent critic"],
        "max": 4,
    }
    assert agents.parse('agent "A"\ncan find\nmodel claude\n')["model"] == ["claude", ""]  # Settings' Claude model
    assert agents.parse('agent "A"\ncan find\n')["model"] is None  # the AI in Settings
    assert agents.parse(agents.write(a), "researcher") | {"name": "researcher"} == a  # the form writes the same agent


@pytest.mark.parametrize(
    "text, message",
    [
        ('agent "A"\n', "needs a can line"),
        ("can find\n", "starts with its name"),
        ('agent "A"\ncan find\nmodel mistral big\n', "claude, chatgpt, gemini, local"),
        ('agent "A"\ncan find\nmodel local bad!name\n', "doesn't look like a model"),
        ('agent "A"\nabout "x"\nabout "y"\ncan find\n', "two “about” lines"),
        ('agent "A"\n  can find\n', "start at the left"),
        ('agent "A"\ncan fly\n', "an agent can use"),
        ('agent "A"\ncan find\nsing "x"\n', "I don't understand"),
        ('agent "A"\ncan ask agent a\n', "can't ask itself"),
    ],
)
def test_mistakes_are_explained(text, message):
    result = agents.check(text, "a")
    assert not result["ok"] and message in result["errors"][0]["message"]


def test_model_words():
    assert settings.pick_model("ChatGPT", "gpt-5") == ("openai", "gpt-5")
    assert settings.pick_model("ollama", "llama3.1:8b") == ("local", "llama3.1:8b")
    assert settings.pick_model("gemini") == ("gemini", "")
    with pytest.raises(ValueError):
        settings.pick_model("bard")


def test_one_call_can_use_another_model(monkeypatch):
    calls = []
    monkeypatch.setattr(providers, "local_request", lambda *a, **k: calls.append(("local", k.get("model"))) or {})
    monkeypatch.setattr(providers, "openai_request", lambda *a, **k: calls.append(("openai", k.get("model"))) or {})
    settings.update("ai", provider="local")
    walaa.ai.core.ask_json("s", {}, "c")  # as before: the AI in Settings, its model
    walaa.ai.core.ask_json("s", {}, "c", provider="openai", model="gpt-5-mini")
    walaa.ai.core.ask_json("s", {}, "c", provider="local", model="qwen2.5:7b")
    assert calls == [("local", None), ("openai", "gpt-5-mini"), ("local", "qwen2.5:7b")]


# ------------------------------------------------------------------ blocs asking agents


def test_a_bloc_asks_a_saved_agent_with_its_own_model(monkeypatch):
    agents.save("researcher", RESEARCHER.replace(", ask agent critic", ""))
    fake, asked = turns(step("finish", "People love it."))
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    text = 'input show = "Frieren"\nask agent researcher "Reviews of {show}" -> verdict\nreturn verdict\n'
    run = bloc.Run(text)
    status, result = run.start()
    assert status == "done" and result == "People love it."
    assert asked[0]["provider"] == "local" and asked[0]["model"] == "qwen2.5:7b"
    assert "Use reviews from at least two sites." in asked[0]["system"] and "Goal: Reviews of Frieren" in asked[0]["content"]
    assert any("🤖 Agent Researcher (Local model qwen2.5:7b): Reviews of Frieren" in line for line in run.lines)


def test_agents_hand_work_to_agents(monkeypatch):
    agents.save("researcher", RESEARCHER)
    agents.save("critic", CRITIC)
    vault.put("openai_key", "sk-test-0000000000000000")
    monkeypatch.setattr(settings, "ai_ready", lambda p=None: True)
    fake, asked = turns(
        step("ask_agent_critic", "Check: Frieren is great"),  # researcher hands it over
        step("finish", "Looks right."),  # critic, on its own model
        step("finish", "Frieren is great (checked)."),  # researcher again
    )
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    status, result = bloc.Run('ask agent researcher "Is Frieren good?" -> v\nreturn v\n').start()
    assert result == "Frieren is great (checked)."
    assert [(a["provider"], a["model"]) for a in asked] == [
        ("local", "qwen2.5:7b"),
        ("openai", "gpt-5-mini"),
        ("local", "qwen2.5:7b"),
    ]
    assert "ask_agent_critic: hand a task to critic (Checks an answer for mistakes)" in asked[0]["system"]
    assert "Goal: Check: Frieren is great" in asked[1]["content"] and "→ Looks right." in asked[2]["content"]


def test_agents_asking_each_other_in_a_circle_stop(monkeypatch):
    agents.save("ping", 'agent "Ping"\ncan ask agent pong\nmax steps 2\n')
    agents.save("pong", 'agent "Pong"\ncan ask agent ping\nmax steps 2\n')
    order = iter(["ask_agent_pong", "ask_agent_ping"] * 20)
    monkeypatch.setattr(walaa.ai.core, "ask_json", lambda *a, **k: step(next(order), "go"))
    run = bloc.Run('ask agent ping "go" -> v\n')
    run.start()
    assert any("3 deep at most" in line for line in run.lines)


def test_an_agent_whose_ai_isnt_connected_says_so(monkeypatch):
    agents.save("critic", CRITIC)
    with pytest.raises(bloc.BlocError, match="uses ChatGPT: connect it in Settings"):
        bloc.Run('ask agent critic "check" -> v\n').start()
    with pytest.raises(bloc.BlocError, match="no saved agent called nobody"):
        bloc.Run('ask agent nobody "check" -> v\n').start()


def test_an_agent_in_a_bloc_can_have_its_own_model(monkeypatch):
    fake, asked = turns(step("finish", "ok"))
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    text = 'agent "quick" -> v:\n  goal "say ok"\n  can find\n  model local llama3.2:1b\n'
    assert bloc.check(text)["ok"]
    bloc.Run(text).start()
    assert (asked[0]["provider"], asked[0]["model"]) == ("local", "llama3.2:1b")
    assert "model local" in bloc.REFERENCE and "ask agent researcher" in bloc.REFERENCE


# ------------------------------------------------------------------ endpoints


def test_agent_endpoints(env):
    c = env["client"]
    assert c.get("/agents").json() == []
    form = {
        "title": "Researcher",
        "about": "Finds reviews",
        "role": "Two sites.",
        "model": ["local", "qwen2.5:7b"],
        "tools": ["find", "read page"],
        "max": 4,
    }
    written = c.post("/agents/write", json=form).json()
    assert written["check"]["ok"] and "model local qwen2.5:7b" in written["text"]
    assert c.put("/agents/researcher", json={"text": written["text"]}).json()["check"]["ok"]
    listed = c.get("/agents").json()
    assert listed[0]["name"] == "researcher" and listed[0]["model"] == ["local", "qwen2.5:7b"]
    assert c.get("/agents/researcher").json()["text"] == written["text"]
    assert c.post("/agents/check", json={"text": "can find"}).json()["ok"] is False
    models = c.get("/agents/models").json()
    assert {p["id"] for p in models["providers"]} == {"claude", "openai", "gemini", "local"} and models["default"] == "claude"
    assert c.put("/agents/Bad Name", json={"text": "x"}).status_code == 400
    assert c.delete("/agents/researcher").status_code == 200 and c.get("/agents/researcher").status_code == 404
    assert any(i["kind"] == "agent" for i in c.get("/trash").json()["items"])
