"""The .env file Walaa reads its keys and settings from, written by the app's setup.

Where it is: WALAA_ENV_FILE, else .env next to Walaa. The Docker image sets
WALAA_ENV_FILE=/data/.env, inside the data volume, so what you save in the app stays across
restarts and updates. A value saved here wins over the same name given by docker compose.

Plain text, by your choice (Settings → Setup): anyone who can read the file can read the keys.
Walaa writes it readable only by itself on Linux and macOS, and never shows a value back."""

import os
import re
import tempfile
from pathlib import Path

from walaa import ROOT

NAME_RE = re.compile(r"[A-Z][A-Z0-9_]{1,63}")
LINE_RE = re.compile(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")


class EnvFileError(Exception):
    pass


def path() -> Path:
    return Path(os.environ.get("WALAA_ENV_FILE") or ROOT / ".env")


def _lines() -> list[str]:
    try:
        return path().read_text(encoding="utf-8").splitlines()
    except FileNotFoundError:
        return []


def _write(lines: list[str]):
    p = path()
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=".env.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write("\n".join(lines).rstrip("\n") + "\n")
        if os.name != "nt":
            os.chmod(tmp, 0o600)
        os.replace(tmp, p)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _check(name: str, value: str | None = None):
    if not NAME_RE.fullmatch(name or ""):
        raise EnvFileError(f"“{name}” isn't a name for .env (capitals, digits and _)")
    if value is not None:
        if not value or any(c in value for c in "\r\n\0'"):
            raise EnvFileError("that value can't go in .env (empty, or it has a line break or a ' in it)")


def read() -> dict[str, str]:
    """name → value, as python-dotenv reads the file."""
    try:
        from dotenv import dotenv_values
    except ImportError:
        return {}
    if not path().exists():
        return {}
    return {k: v for k, v in dotenv_values(path(), encoding="utf-8").items() if v}


def load():
    """Put the file's values into the environment: the file wins (it is what you saved last)."""
    for k, v in read().items():
        os.environ[k] = v


def write(name: str, value: str):
    value = (value or "").strip()
    _check(name, value)
    line = f"{name}='{value}'"
    lines, done = [], False
    for old in _lines():
        m = LINE_RE.match(old)
        if m and m.group(1) == name:
            if not done:
                lines.append(line)
                done = True
            continue  # a second line for the same name: dropped
        lines.append(old)
    if not done:
        lines.append(line)
    _write(lines)
    os.environ[name] = value


def remove(name: str) -> bool:
    _check(name)
    old = _lines()
    kept = [x for x in old if not ((m := LINE_RE.match(x)) and m.group(1) == name)]
    os.environ.pop(name, None)
    if len(kept) == len(old):
        return False
    _write(kept)
    return True


def status() -> dict:
    p = path()
    try:
        writable = os.access(p if p.exists() else p.parent, os.W_OK)
    except OSError:
        writable = False
    return {"path": str(p), "exists": p.exists(), "writable": writable}
