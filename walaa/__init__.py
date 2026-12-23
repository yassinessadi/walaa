"""Walaa: show it a task once in Chrome, and it learns to do it for you.

The code is in sub-packages:

    core/      storage, the key vault, settings, approvals, run history
    skills/    building skills from recordings, running them in a browser, schedules, suggestions
    blocs/     lang-bloc, the little language for your own automations
    ai/        talking to the AI you chose, and what Walaa asks it
    find/      Find for me: web search, reading pages, saved searches
    tools/     tools blocs, the agent, Telegram and Claude Desktop use (YouTube, web, sheets, titles…)
    web/       the local server and the dashboard
    channels/  Telegram and Claude Desktop

Settings that matter when running in Docker (all optional):
    WALAA_DATA            where Walaa keeps everything (default: ./data next to the code)
    WALAA_HOST            the address the server listens on (default 127.0.0.1)
    WALAA_HEADLESS_ONLY   1 = skills always run without a window (no screen in a container)
    WALAA_SCHEDULER       0 = don't run scheduled skills (like `server --no-scheduler`)
    WALAA_SEARXNG_URL, WALAA_SEARCH_ENGINE, WALAA_LOCAL_URL   defaults for Settings → AI"""

import os
from pathlib import Path

__version__ = "0.3.13"

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ["WALAA_DATA"]).resolve() if os.environ.get("WALAA_DATA") else ROOT / "data"
RECORDINGS = DATA / "recordings"
SKILLS = DATA / "skills"
RUNS = DATA / "runs"
PROFILE = DATA / "browser-profile"
APPROVALS = DATA / "approvals"
SCHEDULES_FILE = DATA / "schedules.json"

# Where modules from before 0.2 live now, so `from walaa import bloc` (old scripts, notebooks) keeps working.
MOVED = {
    "store": "walaa.core.store",
    "vault": "walaa.core.vault",
    "settings": "walaa.core.settings",
    "approvals": "walaa.core.approvals",
    "history": "walaa.core.history",
    "skill": "walaa.skills.build",
    "runner": "walaa.skills.runner",
    "schedules": "walaa.skills.schedules",
    "insights": "walaa.skills.insights",
    "bloc": "walaa.blocs.lang",
    "blocexpr": "walaa.blocs.expr",
    "providers": "walaa.ai.providers",
    "assistant": "walaa.ai.assistant",
    "finder": "walaa.find.finder",
    "websearch": "walaa.find.websearch",
    "pages": "walaa.find.pages",
    "toolkit": "walaa.tools.registry",
    "opener": "walaa.tools.opener",
    "server": "walaa.web.server",
    "telegram": "walaa.channels.telegram",
    "mcp_server": "walaa.channels.mcp_server",
    "claude_desktop": "walaa.channels.claude_desktop",
}


def __getattr__(name):
    if name in MOVED:
        import importlib

        return importlib.import_module(MOVED[name])
    raise AttributeError(f"module 'walaa' has no attribute {name!r}")
