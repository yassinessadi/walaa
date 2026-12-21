"""Add Walaa to Claude Desktop as a connector (a local MCP server).

Claude Desktop reads claude_desktop_config.json. The normal installer keeps it in
%APPDATA%\\Claude; the Microsoft Store version keeps it under
%LOCALAPPDATA%\\Packages\\Claude_*\\LocalCache\\Roaming\\Claude. We update every copy
that exists (after a .bak backup), or create the normal one."""

import json
import os
import shutil
import sys
from pathlib import Path

from walaa import ROOT

NAME = "walaa"


def python_exe() -> str:
    venv = ROOT / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return str(venv if venv.is_file() else Path(sys.executable))


def server_entry() -> dict:
    return {
        "command": python_exe(),
        "args": ["-m", "walaa", "mcp"],
        "env": {"PYTHONPATH": str(ROOT), "PYTHONIOENCODING": "utf-8"},
    }


def config_paths() -> list[Path]:
    paths = []
    appdata = os.environ.get("APPDATA")
    local = os.environ.get("LOCALAPPDATA")
    if appdata:
        paths.append(Path(appdata) / "Claude" / "claude_desktop_config.json")
    if local:
        for pkg in sorted((Path(local) / "Packages").glob("Claude_*")):
            paths.append(pkg / "LocalCache" / "Roaming" / "Claude" / "claude_desktop_config.json")
    if sys.platform == "darwin":
        paths.append(Path.home() / "Library/Application Support/Claude/claude_desktop_config.json")
    return paths


def installed() -> bool:
    """Claude Desktop seems to be installed (its settings folder exists)."""
    return any(p.parent.is_dir() for p in config_paths())


def _read(path: Path) -> dict:
    if not path.is_file():
        return {}
    data = json.loads(path.read_text(encoding="utf-8") or "{}")
    if not isinstance(data, dict):
        raise ValueError(f"{path} isn't a JSON object")
    return data


def status() -> dict:
    found = []
    for p in config_paths():
        try:
            if NAME in (_read(p).get("mcpServers") or {}):
                found.append(str(p))
        except (OSError, ValueError):
            pass
    return {
        "installed": installed(),
        "connected": bool(found),
        "configs": found,
        "snippet": {"mcpServers": {NAME: server_entry()}},
    }


def connect() -> list[str]:
    """Add (or update) Walaa in every Claude Desktop config. Returns the files written."""
    targets = [p for p in config_paths() if p.parent.is_dir()] or config_paths()[:1]
    if not targets:
        raise OSError("Couldn't find where Claude Desktop keeps its settings")
    written = []
    for path in targets:
        data = _read(path)  # a broken file raises: we never overwrite what we can't read
        if path.is_file():
            shutil.copy2(path, path.with_suffix(".json.bak"))
        data.setdefault("mcpServers", {})[NAME] = server_entry()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
        written.append(str(path))
    return written


def disconnect() -> list[str]:
    written = []
    for path in config_paths():
        try:
            data = _read(path)
        except (OSError, ValueError):
            continue
        if NAME in (data.get("mcpServers") or {}):
            shutil.copy2(path, path.with_suffix(".json.bak"))
            del data["mcpServers"][NAME]
            path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            written.append(str(path))
    return written
