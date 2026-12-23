"""Build the app (frontend/ → frontend/dist) when the server starts and it is missing or older than its code.

So on your computer `python -m walaa server` is the only command: you never have to remember
`npm run build`. It needs Node.js; without it, the last build is used (and Walaa says so). In
Docker there is no frontend/ code (the image has the built app only), so nothing happens.
WALAA_AUTOBUILD=0 (or `walaa server --no-build`) turns it off.
"""

import os
import shutil
import subprocess

from walaa import ROOT

FRONT = ROOT / "frontend"
DIST = FRONT / "dist"
# what the build is made from: a change to any of these means building again
SOURCES = ("src", "public", "index.html", "package.json", "package-lock.json", "vite.config.ts", "tsconfig.json")
BUILD_TIMEOUT_S = 600


def _newest(path) -> float:
    if path.is_file():
        return path.stat().st_mtime
    if not path.is_dir():
        return 0.0
    return max((f.stat().st_mtime for f in path.rglob("*") if f.is_file()), default=0.0)


def needs_build() -> bool:
    built = DIST / "index.html"
    if not built.is_file():
        return True
    return max(_newest(FRONT / s) for s in SOURCES) > built.stat().st_mtime


def _run(cmd: list, say) -> bool:
    try:
        done = subprocess.run(
            cmd, cwd=FRONT, timeout=BUILD_TIMEOUT_S, capture_output=True, text=True, encoding="utf-8", errors="replace"
        )
    except (OSError, subprocess.TimeoutExpired) as err:
        say(f"  couldn't run {cmd[0]}: {type(err).__name__}")
        return False
    if done.returncode != 0:
        tail = (done.stderr or done.stdout or "").strip().splitlines()[-8:]
        say("  " + "\n  ".join(tail))
        return False
    return True


def ensure_built(say=print) -> str:
    """Build the app if it needs it. Returns what happened: off, docker, fresh, built, no-node or failed."""
    if os.environ.get("WALAA_AUTOBUILD", "1").strip() == "0":
        return "off"
    if not (FRONT / "src").is_dir() or not (FRONT / "package.json").is_file():
        return "docker"  # only the built app is here
    if not needs_build():
        return "fresh"
    npm, node = shutil.which("npm"), shutil.which("node")
    have = (DIST / "index.html").is_file()
    if not npm or not node:
        say(
            "The app's code changed but Node.js isn't installed, so it can't be built: "
            + ("the last build is used." if have else "the app at /app is missing.")
            + " Install Node.js from https://nodejs.org and start Walaa again."
        )
        return "no-node"
    say("Building the app (the first time takes a minute)...")
    lock = FRONT / "package-lock.json"
    modules = FRONT / "node_modules" / ".package-lock.json"
    if not modules.is_file() or (lock.is_file() and lock.stat().st_mtime > modules.stat().st_mtime):
        say("  installing its packages (npm ci)...")
        if not _run([npm, "ci", "--no-audit", "--no-fund"], say):
            say("The app couldn't be built" + (": the last build is used." if have else "."))
            return "failed"
    vite = FRONT / "node_modules" / "vite" / "bin" / "vite.js"
    if not _run([node, str(vite), "build"], say):
        say("The app couldn't be built" + (": the last build is used." if have else "."))
        return "failed"
    say("  the app is built.")
    return "built"
