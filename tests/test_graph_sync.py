"""The editor's graph always matches the bloc's text: every statement becomes a step in its
place (none dropped), blank lines and comments stay, and the text written back has the same
lines; Save never writes over a file that changed since it was opened."""

import re
from pathlib import Path

from tests.test_remote import env  # noqa: F401 (fixture)
from walaa.blocs import graph
from walaa.blocs import lang as bloc

FIXTURE = Path(__file__).parent / "fixtures" / "back-in-stock.bloc"


def reference_statements() -> list:
    """The statements of the language reference, in its order and nesting (without the help after them)."""
    out, on = [], False
    for raw in bloc.REFERENCE.splitlines():
        if raw.startswith(('bloc "', 'agent "', "open ")):
            on = True
        if raw.startswith(("Functions:", "Tools for")):
            on = False
        if not on or not raw.strip() or re.match(r"\s{8,}", raw):
            continue
        if raw.lstrip().startswith(("{", "an agent's", "and team notes")):  # prose, not statements
            continue
        indent = raw[: len(raw) - len(raw.lstrip())]
        code = re.split(r"\s{2,}(?=\S)", raw.strip(), maxsplit=1)[0]
        out.append(indent + code.replace("…", 'tell me "…"'))
    return out


def steps_in_order(text: str) -> list:
    """(line, node id) of each code line, as the editor's Text tab shows it."""
    result = graph.check_graph(graph.graph_of(text))
    return [(line, owner) for line, owner in zip(result["code"].splitlines(), result["lineNodes"], strict=True)]


def test_the_reference_has_every_kind_of_statement():
    lines = reference_statements()
    kinds = {graph.kind_of(x.strip()) for x in lines}
    for kind in ("if", "else if", "else", "try", "if it fails", "for each", "repeat", "while", "define", "agent", "ask ai"):
        assert kind in kinds
    assert len(lines) > 50


def test_every_reference_statement_round_trips_in_its_place():
    lines = reference_statements()
    text = "\n".join(lines) + "\n"
    g = graph.graph_of(text)
    not_understood = [n["text"] for n in g["nodes"] if n["kind"] == "line"]
    assert not_understood == []  # each statement has its step (a plain one when it has no form)
    assert graph.code_of(g) == text  # same lines, same order, same nesting
    by_id = {n["id"]: n for n in g["nodes"]}
    header = {"bloc", "about", "when", "input", "use service"}
    for n, line in enumerate(lines, 1):
        owner = g["lineNodes"][str(n)]
        node = by_id[owner]
        if graph.kind_of(line.strip()) in header:
            assert owner == "start"
        elif node["kind"] != "agent":
            assert node["text"] == line.strip()  # this line's own step, not a neighbour's


def test_nesting_of_if_try_loops_define_and_agent():
    text = """bloc "nest"

try 2 times:
  for each x in [1, 2]:
    if x > 1:
      tell me "big"
    else if x is 1:
      tell me "one"
    else:
      tell me "other"
if it fails:
  stop "no"
repeat 2 times:
  while n < 3:
    set n = n + 1
agent "helper" -> answer:
  goal "help"
  can find
tell me "{answer}"

define twice(v):
  return v * 2
"""
    g = graph.graph_of(text)
    assert graph.code_of(g) == text
    node = {n["text"]: n["id"] for n in g["nodes"] if n.get("text")}
    edges = {(e["source"], e["sourceHandle"]): e["target"] for e in g["edges"]}
    assert edges[("start", "next")] == node["try 2 times:"]
    assert edges[(node["try 2 times:"], "body")] == node["for each x in [1, 2]:"]
    assert edges[(node["try 2 times:"], "fails")] == node["if it fails:"]
    assert edges[(node["if it fails:"], "body")] == node['stop "no"']
    assert edges[(node["for each x in [1, 2]:"], "body")] == node["if x > 1:"]
    assert edges[(node["if x > 1:"], "body")] == node['tell me "big"']
    assert edges[(node["if x > 1:"], "else")] == node["else if x is 1:"]
    assert edges[(node["else if x is 1:"], "else")] == node["else:"]
    assert edges[(node["try 2 times:"], "next")] == node["repeat 2 times:"]
    assert edges[(node["repeat 2 times:"], "body")] == node["while n < 3:"]
    assert edges[(node["while n < 3:"], "body")] == node["set n = n + 1"]
    agent = next(n for n in g["nodes"] if n["kind"] == "agent")
    assert edges[(node["repeat 2 times:"], "next")] == agent["id"]
    assert edges[(agent["id"], "next")] == node['tell me "{answer}"']
    assert agent["fields"]["goal"] == "help" and agent["fields"]["can"] == ["find"]
    assert edges[(node["define twice(v):"], "body")] == node["return v * 2"]


def test_blank_lines_and_comments_keep_the_line_numbers():
    text = """bloc "kept"
input city = "Rabat"

# first, the page
read page "https://shop.example/x" -> page   # the shop

set rows = lines("{page}")


tell me "{len(rows)}"
# the end
"""
    g = graph.graph_of(text)
    assert graph.code_of(g) == text
    read = next(n for n in g["nodes"] if n["kind"] == "read page")
    assert read["note"] == ["", "# first, the page"] and read["after"].strip() == "# the shop"
    # the Text tab shows each line where the file has it, and knows its step
    shown = steps_in_order(text)
    assert [line for line, _ in shown] == text.splitlines()
    assert shown[4][1] == read["id"] and shown[9][1] == next(n["id"] for n in g["nodes"] if n["kind"] == "tell me")


def test_a_graph_made_in_the_editor_still_gets_its_blank_lines():
    text = 'bloc "x"\ntell me "a"\n'
    g = graph.graph_of(text)
    assert graph.code_of(g) == text  # a file with no blank line comes back with none
    g["nodes"][0]["fields"].pop("spacing")  # steps made in the editor: the usual blank line after the start
    assert graph.code_of(g) == 'bloc "x"\n\ntell me "a"\n'


def test_back_in_stock_has_one_ask_ai_between_status_and_verdict():
    text = FIXTURE.read_text(encoding="utf-8")
    g = graph.graph_of(text)
    asks = [n for n in g["nodes"] if n["kind"] == "ask ai"]
    assert len(asks) == 1
    nxt = {e["source"]: e["target"] for e in g["edges"] if e["sourceHandle"] == "next"}
    status = next(n for n in g["nodes"] if n.get("text", "").startswith("set status ="))
    verdict = next(n for n in g["nodes"] if n.get("text", "").startswith("set verdict ="))
    assert nxt[status["id"]] == asks[0]["id"] and nxt[asks[0]["id"]] == verdict["id"]
    assert graph.code_of(g) == text.replace("\r\n", "\n")  # the same text, line for line
    statements = [x for x in text.splitlines() if bloc.strip_comment(x).strip()]
    assert len(g["lineNodes"]) == len(statements)  # every statement has its step


def test_save_refuses_a_bloc_changed_since_it_was_opened(env):
    c = env["client"]
    assert c.put("/blocs/stock", json={"text": FIXTURE.read_text(encoding="utf-8")}).status_code == 200
    opened = c.get("/blocs/stock/graph").json()
    assert opened["hash"] == c.get("/blocs/stock/hash").json()["hash"]
    assert sum(n["kind"] == "ask ai" for n in opened["graph"]["nodes"]) == 1
    # changed outside the editor (save_bloc, VS Code…): its version changes
    changed = opened["text"].replace('stop "Not in {city}', 'stop "Still not in {city}')
    assert c.put("/blocs/stock", json={"text": changed}).status_code == 200
    now = c.get("/blocs/stock/hash").json()["hash"]
    assert now != opened["hash"]
    g = opened["graph"]
    g.pop("check")
    r = c.put("/blocs/stock/graph", json={**g, "base": opened["hash"]})
    assert r.status_code == 409 and r.json()["detail"]["hash"] == now
    assert c.get("/blocs/stock").json()["text"] == changed  # nothing written over it
    # "Keep mine": the version now is the base, and Save goes through
    r = c.put("/blocs/stock/graph", json={**g, "base": now})
    assert r.status_code == 200 and r.json()["hash"] == c.get("/blocs/stock/hash").json()["hash"]
    assert c.get("/blocs/nothing/hash").json()["hash"] is None
