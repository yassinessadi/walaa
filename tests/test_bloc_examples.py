"""The example blocs in examples/bloc read well (they are what people copy first)."""

from pathlib import Path

import pytest

from walaa.blocs import lang as bloc

EXAMPLES = sorted((Path(__file__).parent.parent / "examples" / "bloc").glob("*.bloc"))


@pytest.mark.parametrize("path", EXAMPLES, ids=lambda p: p.name)
def test_example_reads_well(path, monkeypatch):
    monkeypatch.setattr(bloc, "LIBRARY_DIRS", [*bloc.LIBRARY_DIRS, path.parent])  # import finds its neighbours
    info = bloc.check(path.read_text(encoding="utf-8"))
    assert info["ok"], info["errors"]
