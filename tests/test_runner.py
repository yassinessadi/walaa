import json

import pytest

from walaa.skills import runner


def test_fill_replaces_variables():
    assert runner.fill("Hi {{name}}, {{n}}", {"name": "سارة", "n": 3}) == "Hi سارة, 3"


def test_fill_leaves_plain_text_and_non_strings():
    assert runner.fill("no vars", {}) == "no vars"
    assert runner.fill(None, {}) is None


def test_fill_missing_value_raises():
    with pytest.raises(ValueError):
        runner.fill("{{missing}}", {})


@pytest.mark.parametrize(
    "host, ok",
    [
        ("localhost:4317", True),
        ("docs.google.com", True),
        ("mail.docs.google.com", True),
        ("evildocs.google.com.attacker.net", False),
        ("notgoogle.com", False),
        ("localhost:9999", False),
    ],
)
def test_host_allowed(host, ok):
    assert runner.host_allowed(["localhost:4317", "docs.google.com"], host) is ok


def test_load_skill_migrates_v1(tmp_path):
    f = tmp_path / "skill.json"
    f.write_text(
        json.dumps({"version": 1, "name": "x", "task": "x", "allowedHosts": [], "variables": {}, "steps": []}), encoding="utf-8"
    )
    skill = runner.load_skill(str(f))
    assert skill["version"] == 6 and skill["ai"] is None


def test_dry_run_on_v1_skill(tmp_path, capsys):
    f = tmp_path / "skill.json"
    f.write_text(
        json.dumps(
            {
                "version": 1,
                "name": "x",
                "task": "T",
                "allowedHosts": ["h"],
                "variables": {"who": {"label": "Who", "default": "Ali"}},
                "steps": [
                    {"action": "fill", "description": "Type", "selectors": ["#a"], "value": "{{who}}"},
                    {
                        "action": "click",
                        "description": "Send",
                        "selectors": ["#b"],
                        "needsApproval": True,
                        "approvalReason": "sends it",
                    },
                ],
            }
        ),
        encoding="utf-8",
    )
    assert runner.run_skill(str(f), {"who": "Sara"}, dry_run=True) == "dry-run"
    out = capsys.readouterr().out
    assert "Type: Sara" in out and "[asks you]" in out


def test_no_keyboard_when_stdin_is_not_a_console(monkeypatch):
    import io

    monkeypatch.setattr("sys.stdin", io.StringIO(""))
    assert runner.has_keyboard() is False
    assert runner.ask("? ") == ""


def test_nul_device_is_not_a_keyboard(monkeypatch):
    import os

    with open(os.devnull) as nul:  # on Windows, NUL claims isatty() == True
        monkeypatch.setattr("sys.stdin", nul)
        assert runner.has_keyboard() is False


class FakePage:
    def __init__(self, urls):
        self.urls, self.waited = list(urls), 0

    @property
    def url(self):
        return self.urls[0] if len(self.urls) == 1 else self.urls.pop(0)

    def wait_for_timeout(self, ms):
        self.waited += ms


def test_left_page_notices_a_move():
    page = FakePage(["https://y.com/", "https://y.com/", "https://y.com/results?q=a"])
    assert runner.left_page(page, "https://y.com/", timeout_s=5)


def test_left_page_ignores_fragments_and_times_out():
    page = FakePage(["https://y.com/#top"])
    assert not runner.left_page(page, "https://y.com/", timeout_s=0.3)
