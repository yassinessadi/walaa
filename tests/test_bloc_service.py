"""The Bloc language for code editors: the formatter, and the service the VS Code extension talks to."""

import io
import json
import re
from pathlib import Path

from tests.test_chains import EXAMPLES
from walaa.blocs import lang as bloc
from walaa.blocs import service

MESSY = (
    'bloc   "X"\n\n\n\nfor each   v in   [1,2]:\n      tell me  "a   b"   # say it\n'
    '      # check it\n      if v>1:\n            set  x  =  v\n            ask ai "hi"->y\n\n\n# end\n'
)


def every_bloc() -> dict:
    """The examples of the repository and of the editor."""
    texts = {f.name: f.read_text(encoding="utf-8") for f in Path("examples/bloc").glob("*.bloc")}
    for label, raw in re.findall(r'\[\s*"([^"]+)",\s*"[^"]*",\s*`(.*?)`,?\s*\]', EXAMPLES.read_text(encoding="utf-8"), re.S):
        texts[label] = re.sub(r"\\(.)", lambda m: {"n": "\n"}.get(m.group(1), m.group(1)), raw)
    return texts


def test_format_tidies_without_changing_what_it_does():
    tidy = bloc.format_text(MESSY)
    assert tidy == (
        'bloc "X"\n\nfor each v in [1,2]:\n  tell me "a   b" # say it\n  # check it\n  if v>1:\n'
        '    set x = v\n    ask ai "hi" -> y\n\n# end\n'
    )
    assert bloc._shape(tidy) == bloc._shape(MESSY)  # what is in quotes is kept: "a   b"
    assert bloc.format_text(tidy) == tidy


def test_format_keeps_every_example_and_arabic():
    for name, text in every_bloc().items():
        tidy = bloc.format_text(text)
        assert bloc._shape(tidy) == bloc._shape(text), name
        assert bloc.format_text(tidy) == tidy, name
    arabic = 'bloc  "مرحبا"\ntell me   "سلام   عليكم"\n'
    assert bloc.format_text(arabic) == 'bloc "مرحبا"\ntell me "سلام   عليكم"\n'


def test_a_bloc_with_an_error_only_loses_its_trailing_spaces():
    broken = 'bloc "X"   \n  tell me "too far in"  \n'
    assert bloc.format_text(broken) == 'bloc "X"\n  tell me "too far in"\n'


def test_the_service_answers_line_by_line():
    requests = [
        {"id": 1, "op": "ping"},
        {"id": 2, "op": "check", "text": 'bloc "X"\nuse tool nosuch.y\n'},
        {"id": 3, "op": "check", "text": 'bloc "Y"\ninput url = "https://example.com/p"\ntell me "{url}"'},
        {"id": 4, "op": "format", "text": 'bloc  "مرحبا"'},
        {"id": 5, "op": "symbols"},
        {"id": 6, "op": "nope"},
    ]
    stdin = io.StringIO("\n".join(json.dumps(r, ensure_ascii=False) for r in requests) + "\nnot json\n")
    out = io.StringIO()
    service.serve(stdin, out)
    answers = [json.loads(line) for line in out.getvalue().splitlines()]
    by = {a["id"]: a for a in answers if a["id"]}
    assert by[1] == {"id": 1, "ok": True}
    assert by[2]["ok"] is False and by[2]["errors"][0]["line"] == 2 and "nosuch" in by[2]["errors"][0]["message"]
    assert by[3]["ok"] and by[3]["warnings"][0]["line"] == 2 and by[3]["inputs"] == ["url"]
    assert by[4]["text"] == 'bloc "مرحبا"\n'
    youtube = next(t for t in by[5]["tools"] if t["name"] == "youtube")
    assert any(a["name"] == "search" and "query" in a["params"] for a in youtube["actions"])
    assert set(by[5]) >= {"tools", "skills", "blocs", "agents"}
    assert "unknown op" in by[6]["error"]
    assert answers[-1] == {"id": None, "error": answers[-1]["error"]}  # a bad line: answered, and it goes on


def test_the_service_never_changes_a_bloc(tmp_path):
    before = sorted(p.name for p in bloc.BLOCS.glob("*")) if bloc.BLOCS.is_dir() else []
    service.handle({"op": "check", "text": 'bloc "Z"\ntell me "x"'})
    service.handle({"op": "format", "text": 'bloc "Z"\ntell me "x"'})
    after = sorted(p.name for p in bloc.BLOCS.glob("*")) if bloc.BLOCS.is_dir() else []
    assert before == after


def test_the_extension_knows_every_function_and_how_many_values_it_takes():
    from walaa.blocs import expr

    names = json.loads(Path("editors/vscode-bloc/signatures.json").read_text(encoding="utf-8"))
    assert set(names) == set(expr.FUNCTIONS)
    for name, params in names.items():
        lo, hi, _ = expr.FUNCTIONS[name]
        needed = [p for p in params if not p.endswith("?")]
        assert len(needed) == lo, name
        if any("..." in p for p in params):
            assert hi > len(params), name
        else:
            assert hi == len(params), name
