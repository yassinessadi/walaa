"""Skills that do the task the way you did it: slips skipped (never lost), harmless
steps without AI checkpoints, and a runner that copes with small page changes."""

import json
from types import SimpleNamespace

from walaa.ai import core as ai
from walaa.skills import build as sk
from walaa.skills import runner

YT = "https://www.youtube.com/"
BOX = {"tag": "input", "label": "Search", "selectors": ['input[name="search_query"]']}


def step(action, url=YT, **kw):
    return {"action": action, "url": url, "host": "www.youtube.com", **kw}


def youtube_recording():
    """Shaped like a real recording: a search, then a longer one, a video,
    two clicks on the seek slider, and a "clear search" at the very end."""
    res = YT + "results?search_query="
    return {
        "task": "Find anime",
        "allowedHosts": ["www.youtube.com"],
        "steps": [
            step("goto"),
            step("fill", value="best anime 2026", target=BOX),
            step("press", key="Enter", target=BOX),
            step("fill", res + "best+anime+2026", value="best anime 2026 isekai", target=BOX),
            step("press", res + "best+anime+2026", key="Enter", target=BOX),
            step(
                "click",
                res + "best+anime+2026+isekai",
                text="Top 10 Isekai",
                target={"tag": "a", "label": "Top 10 Isekai", "selectors": ["a#video-title"]},
            ),
            step("click", YT + "watch?v=1", target={"tag": "div", "label": "Seek slider", "selectors": ["div.ytp-progress-bar"]}),
            step("click", YT + "watch?v=1", target={"tag": "div", "label": "Seek slider", "selectors": ["div.ytp-progress-bar"]}),
            step(
                "click", YT + "watch?v=1", target={"tag": "button", "label": "Clear search query", "selectors": ["button.clear"]}
            ),
        ],
    }


def test_slips_are_skipped_with_a_reason_and_need_no_variable():
    s = sk.build_skill([youtube_recording()], "find-anime")
    skipped = {i + 1: st["skipReason"] for i, st in enumerate(s["steps"]) if st.get("skip")}
    assert set(skipped) == {2, 3, 8, 9}  # first search + its Enter, the second slider click, the final clear
    assert "changed right after" in skipped[2] and "twice" in skipped[8] and "Clears" in skipped[9]
    assert list(s["variables"]) == ["search"] and s["variables"]["search"]["default"] == "best anime 2026 isekai"
    assert s["steps"][1]["value"] == "best anime 2026"  # kept as it was, ready if you bring it back
    assert s["steps"][5]["label"] == "Top 10 Isekai" and s["version"] == 7
    assert any("skipped 4 step" in w for w in s["warnings"])
    assert "~~" in sk.to_markdown(s)


def test_a_new_different_search_is_not_a_slip():
    rec = youtube_recording()
    rec["steps"][3]["value"] = "cooking videos"  # not a longer version of the first: two real searches
    s = sk.build_skill([rec], "x")
    assert not s["steps"][1].get("skip") and not s["steps"][2].get("skip")


def test_skipping_and_bringing_back_a_step():
    s = sk.build_skill([youtube_recording()], "find-anime")
    assert sk.set_skips(s, {2: False, 6: True}) == [2, 6]
    assert not s["steps"][1].get("skip") and s["steps"][5]["skipReason"] == "You turned it off"
    assert sk.set_skips(s, {6: True}) == []


def test_ai_checkpoints_on_typing_and_searching_are_refused_but_clicks_keep_them():
    s = sk.build_skill([youtube_recording()], "find-anime")
    out = ai.apply_review(
        s,
        {
            "variables": [],
            "steps": [],
            "summary": "ok",
            "approvals": [{"n": 4, "reason": "types"}, {"n": 5, "reason": "searches"}, {"n": 6, "reason": "opens a video"}],
        },
    )
    asks = [i + 1 for i, st in enumerate(out["steps"]) if st.get("needsApproval")]
    assert asks == [6]


def test_old_skills_lose_ai_checkpoints_on_typing_only():
    old = {
        "version": 4,
        "name": "x",
        "task": "x",
        "allowedHosts": [],
        "variables": {},
        "warnings": [],
        "steps": [
            {"action": "fill", "selectors": [], "value": "a", "needsApproval": True, "approvalBy": "ai", "approvalReason": "t"},
            {
                "action": "press",
                "key": "Enter",
                "selectors": ['input[name="search_query"]'],
                "needsApproval": True,
                "approvalBy": "ai",
            },
            {"action": "press", "key": "Enter", "selectors": ["#message"], "needsApproval": True, "approvalBy": "ai"},
            {"action": "fill", "selectors": [], "value": "b", "needsApproval": True, "approvalBy": "you"},
            {"action": "click", "selectors": [], "needsApproval": True, "approvalBy": "ai"},
            {"action": "click", "selectors": [], "needsApproval": True, "risky": True},
        ],
    }
    new = sk.migrate(json.loads(json.dumps(old)))
    assert [bool(st.get("needsApproval")) for st in new["steps"]] == [False, False, True, True, True, True]
    assert new["version"] == 7 and "2 typing or search step" in new["warnings"][0]


def test_runner_knows_a_search_that_was_already_showing():
    page = SimpleNamespace(url="https://www.youtube.com/results?search_query=new+anime+episodes")
    assert runner.already_there(page, "New anime episodes")
    assert not runner.already_there(page, "cooking") and not runner.already_there(page, None)


def test_dry_run_shows_skipped_steps(tmp_path, capsys):
    s = sk.build_skill([youtube_recording()], "find-anime")
    f = tmp_path / "skill.json"
    f.write_text(json.dumps(s), encoding="utf-8")
    assert runner.run_skill(str(f), {}, dry_run=True) == "dry-run"
