"""What the release build needs: versions that must agree."""


def test_playwright_is_the_same_version_everywhere():
    """The Docker image's browsers belong to one Playwright: requirements.txt must ask for that one."""
    import re

    from walaa import ROOT

    image = re.search(r"ARG PLAYWRIGHT_VERSION=([\d.]+)", (ROOT / "Dockerfile").read_text(encoding="utf-8")).group(1)
    pinned = re.search(r"^playwright==([\d.]+)", (ROOT / "requirements.txt").read_text(encoding="utf-8"), re.M).group(1)
    assert image == pinned
