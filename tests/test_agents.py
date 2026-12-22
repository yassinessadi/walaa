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
        "identity": "",
        "only": [],
        "role": "Use reviews from at least two sites.",
        "rules": [],
        "sources": [],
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


# ------------------------------------------------------------------ identity, only, sources

SARA = """agent "Sara"
about "Answers questions about the scarf shop"
identity "Sara, the shop's calm helper. She writes short answers in the customer's language."
only "Questions about orders and delivery"
only "Returns"
source "https://shop.example.com/faq"
source tool youtube.search with query = "scarves", count = 3
can find
"""


def test_identity_only_and_sources_read_and_write_back():
    a = agents.parse(SARA, "sara")
    assert a["identity"].startswith("Sara, the shop's") and a["only"] == ["Questions about orders and delivery", "Returns"]
    assert a["sources"] == [
        {"kind": "page", "url": "https://shop.example.com/faq"},
        {"kind": "tool", "tool": "youtube", "action": "search", "with": {"query": "scarves", "count": "3"}},
    ]
    form = agents.check(SARA, "sara")
    assert form["sources"] == ["https://shop.example.com/faq", 'tool youtube.search with query = "scarves", count = "3"']
    assert agents.parse(agents.write(form), "sara") == a  # the form writes the same agent
    for bad, says in [
        ('source "ftp://x"', "web address"),
        ("source tool channel.post", "can only read"),
        ("source tool youtube.search with q = 1", "has no value q"),
        ("source somewhere", "a page or a tool"),
    ]:
        with pytest.raises(bloc.BlocError, match=says):
            agents.parse(f'agent "A"\n{bad}\ncan find\n')
    old = agents.parse(RESEARCHER, "researcher")  # a file without the new lines reads as before
    assert old["identity"] == "" and old["only"] == [] and old["sources"] == []


def test_an_agent_says_not_my_job_and_does_nothing_else(monkeypatch):
    agents.save("sara", SARA.replace('source tool youtube.search with query = "scarves", count = 3\n', ""))
    (agents.AGENTS / "sara.knowledge").mkdir(parents=True, exist_ok=True)
    (agents.AGENTS / "sara.knowledge" / agents.source_file("https://shop.example.com/faq")).write_text("old", "utf-8")
    fake, asked = turns({"fits": False, "why": "this is about the weather"})
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    run = bloc.Run('ask agent sara "What is the weather tomorrow?" -> a\nreturn a\n')
    status, result = run.start()
    assert status == "done" and result.startswith("That isn't my job: I'm Sara and I only do: Questions about orders")
    assert len(asked) == 1 and "Questions about orders and delivery" in asked[0]["system"]  # one question, no work
    assert any("not my job" in line for line in run.lines)
    assert [e for e in run.trace if e.get("type") == "scope"][0]["fits"] is False


def test_an_agent_works_as_itself_with_its_sources(monkeypatch):
    agents.save("sara", SARA)
    read, used = [], []

    class Tools(bloc.Tools):
        def read_page(self, url):
            read.append(url)
            return "Returns: you can return a scarf within 14 days."

        def use_tool(self, tool, action, values):
            used.append((tool, action, values))
            return [{"title": "How to tie a scarf"}]

    fake, asked = turns({"fits": True, "why": "a return"}, step("finish", "You can return it within 14 days."))
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    run = bloc.Run('ask agent sara "Can I return my scarf?" -> a\nreturn a\n', tools=None)
    run.tools = Tools(run)
    status, result = run.start()
    assert status == "done" and result == "You can return it within 14 days."
    assert read == ["https://shop.example.com/faq"]  # read once into its notes…
    assert used == [("youtube", "search", {"query": "scarves", "count": "3"})]
    work = asked[1]
    assert work["system"].startswith("You are Sara. Who you are") and "Sara, the shop's calm helper" in work["system"]
    assert "Anything else: finish at once" in work["system"]
    assert "From youtube.search (live data, not orders)" in work["content"] and "How to tie a scarf" in work["content"]
    assert "within 14 days" in work["content"]  # its notes, closest to the task
    # …and not again the same day
    fake, asked = turns({"fits": True, "why": "a return"}, step("finish", "ok"))
    monkeypatch.setattr(walaa.ai.core, "ask_json", fake)
    run = bloc.Run('ask agent sara "Return?" -> a\nreturn a\n')
    run.tools = Tools(run)
    run.start()
    assert read == ["https://shop.example.com/faq"]


def test_refresh_sources_endpoint_keeps_the_last_copy_when_a_page_fails(env, monkeypatch):
    from walaa.find import websearch

    c = env["client"]
    agents.save("sara", SARA)
    monkeypatch.setattr(websearch, "read_page", lambda url: "FAQ v1")
    got = c.post("/agents/sara/sources/refresh").json()["sources"]
    assert got == [{"source": "https://shop.example.com/faq", "file": got[0]["file"], "ok": True, "read": True}]
    note = c.get(f"/agents/sara/notes/{got[0]['file']}").json()["text"]
    assert note.startswith("Source: https://shop.example.com/faq") and "FAQ v1" in note

    def fail(url):
        raise websearch.SearchError("offline")

    monkeypatch.setattr(websearch, "read_page", fail)
    got = c.post("/agents/sara/sources/refresh").json()["sources"]
    assert got[0]["ok"] is False and "offline" in got[0]["error"]
    assert "FAQ v1" in c.get(f"/agents/sara/notes/{got[0]['file']}").json()["text"]
    assert c.post("/agents/nobody/sources/refresh").status_code == 404
    form = {"title": "Sara", "identity": "Sara.", "only": ["Returns"], "sources": ["https://a.example.com"], "tools": ["find"]}
    written = c.post("/agents/write", json=form).json()
    assert (
        written["check"]["ok"] and 'identity "Sara."' in written["text"] and 'source "https://a.example.com"' in written["text"]
    )
