"""Inspect: every run keeps a trace of its steps and of each agent's thought, action and result."""

from test_bloc_prod import Tools, run
from test_remote import env  # noqa: F401  (the server fixture)

from walaa.blocs import lang as bloc


def scripted(turns):
    """An AI that plays the given agent turns in order, then answers."""
    turns = list(turns)

    def fake_ask_json(system, schema, content, client=None, **kw):
        if "action" not in schema["properties"]:
            return {"answer": "done"}
        return turns.pop(0) if turns else {"thought": "enough", "action": "finish", "input": "the end", "values": []}

    return fake_ask_json


def test_an_agent_leaves_its_thoughts_and_actions_in_the_trace(monkeypatch):
    monkeypatch.setattr(
        "walaa.ai.core.ask_json",
        scripted(
            [
                {"thought": "Search first", "action": "find", "input": "used PS5 Rabat", "values": []},
                {"thought": "Not a tool I have", "action": "fly", "input": "x", "values": []},
                {"thought": "Good enough", "action": "finish", "input": "PS5 at 3500", "values": []},
            ]
        ),
    )
    status, _, r, tools = run('agent "hunter" -> best:\n  goal "best ps5"\n  can find\n  max steps 5\ntell me "{best}"')
    assert status == "done" and tools.told == ["PS5 at 3500"]
    kinds = [e["type"] for e in r.trace]
    assert kinds == ["step", "agent", "turn", "turn", "turn", "step"]
    agent = r.trace[1]
    assert agent["agent"] == "hunter" and agent["goal"] == "best ps5" and agent["tools"] == ["find"]
    first, wrong, last = r.trace[2:5]
    assert first["thought"] == "Search first" and first["action"] == "find" and first["input"] == "used PS5 Rabat"
    assert "result" in first and "took" in first and "thinking" in first
    assert wrong["error"] == "not one of its actions"
    assert last["action"] == "finish" and last["input"] == "PS5 at 3500"
    assert r.trace[0]["step"] == "agent" and r.trace[0]["result"] == "PS5 at 3500"  # the step holds the agent's answer
    assert r.trace[-1]["step"] == "tell me" and r.trace[-1]["line"] == 5


def test_plain_steps_are_not_traced_and_errors_are():
    status, _, r, _ = run('set x = 1\nif x is 1:\n  tell me "one"\nask ai "hi" -> a')
    assert [e.get("step") for e in r.trace] == ["tell me", "ask ai"]
    assert r.trace[1]["result"].startswith("AI") or r.trace[1]["result"]


def test_a_long_result_is_cut():
    assert bloc.short("x" * 5000).endswith("(3,500 more characters)")
    assert len(bloc.short({"a": "b" * 3000}, 100)) < 140


def test_the_trace_is_saved_and_inspect_lists_it(monkeypatch, tmp_path):
    monkeypatch.setattr(bloc, "BLOC_RUNS", tmp_path / "runs")
    monkeypatch.setattr(
        "walaa.ai.core.ask_json",
        scripted([{"thought": "Answer now", "action": "finish", "input": "42", "values": []}]),
    )
    monkeypatch.setattr(bloc, "Tools", lambda run: Tools())
    rec = bloc.execute("thinker", text='agent "deep" -> a:\n  goal "the answer"\n  can find\ntell me "{a}"', run_id="r1")
    assert rec["status"] == "done" and rec["trace"][1]["agent"] == "deep"
    assert "trace" not in bloc.runs(5)[0]  # History stays light
    listed = bloc.inspect_list(10)
    assert listed[0]["agents"] == ["deep"] and listed[0]["turns"] == 1 and listed[0]["problems"] == 0
    assert bloc.inspect_list(10, agents_only=True)
    one = bloc.inspect_one("r1")
    assert one["trace"][2]["thought"] == "Answer now"
    assert bloc.inspect_one(listed[0]["file"])["id"] == "r1"
    assert bloc.inspect_one("../../etc/passwd") is None


def test_the_endpoints(env):
    c = env["client"]
    assert c.get("/inspect/runs").status_code == 200
    assert c.get("/inspect/runs/nope").status_code == 404


def test_a_search_runs_in_the_background_and_says_what_it_does():
    import threading

    from walaa.find import jobs

    go = threading.Event()

    def work(req):
        jobs.step(f"Searching for {req['query']}")
        go.wait(5)
        return {"id": "find-1", "results": [{"title": "a"}]}

    job = jobs.start({"query": "used PS5"}, work)
    assert job["status"] == "running" and "_t0" not in job
    for _ in range(50):
        if len(jobs.get(job["id"])["steps"]) >= 2:
            break
        threading.Event().wait(0.02)
    assert [s["text"] for s in jobs.get(job["id"])["steps"]] == ["Started", "Searching for used PS5"]
    assert any(j["id"] == job["id"] and j["status"] == "running" for j in jobs.all_jobs())
    go.set()
    for _ in range(100):
        if jobs.get(job["id"])["status"] != "running":
            break
        threading.Event().wait(0.02)
    done = jobs.get(job["id"])
    assert done["status"] == "done" and done["findId"] == "find-1" and done["steps"][-1]["text"] == "Done: 1 results"
    assert jobs.step("nobody listens") is None  # off a job's thread: nothing happens


def test_a_failed_search_keeps_its_reason():
    import threading

    from walaa.ai.core import AIUnavailable
    from walaa.find import jobs

    def work(req):
        raise AIUnavailable("connect an AI in Settings")

    job = jobs.start({"query": "x"}, work)
    for _ in range(100):
        if jobs.get(job["id"])["status"] != "running":
            break
        threading.Event().wait(0.02)
    assert jobs.get(job["id"])["status"] == "failed" and "connect an AI" in jobs.get(job["id"])["error"]


def test_find_job_endpoints(env):
    c = env["client"]
    assert c.get("/finds/jobs").status_code == 200
    assert c.get("/finds/jobs/nope").status_code == 404
