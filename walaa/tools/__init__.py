"""Tools blocs, the agent, Telegram and Claude Desktop can use (YouTube, web, sheets, titles…).

`walaa.tools.registry` holds the list; each other module here adds its tools to it."""

from walaa.tools.registry import load_built_in

load_built_in()
