"""Which app opens a file: your choice per kind of file (.docx → Word, .txt → VS Code), or Windows' own.

Set in Tools → Files → Open with, from Telegram (/openwith txt vscode), or for one step:
`use tool files.open with path = doc.path, app = "vscode"`. Without a choice, Windows opens the
file with its default app. Only these apps can be chosen, found where Windows installed them;
nothing else is ever started."""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

from walaa.tools.registry import ToolError

# app -> (what people call it, its program, where it usually is besides App Paths and PATH)
APPS = {
    "word": ("Word", "winword.exe", ()),
    "excel": ("Excel", "excel.exe", ()),
    "powerpoint": ("PowerPoint", "powerpnt.exe", ()),
    "notepad": ("Notepad", "notepad.exe", ()),
    "vscode": (
        "VS Code",
        "code.exe",
        (
            "%LOCALAPPDATA%/Programs/Microsoft VS Code/Code.exe",
            "%ProgramFiles%/Microsoft VS Code/Code.exe",
        ),
    ),
    "paint": ("Paint", "mspaint.exe", ()),
    "photos": ("Photos", "", ()),  # Windows' picture viewer: the default for pictures
    "default": ("Windows' default app", "", ()),
}
WORDS = {"code": "vscode", "vs code": "vscode", "visual studio code": "vscode", "ms word": "word", "windows": "default"}
EXT = re.compile(r"\.?[a-z0-9]{1,10}")


def app_name(word: str) -> str:
    w = str(word or "").strip().lower()
    w = WORDS.get(w, w)
    if w not in APPS:
        raise ToolError(f"I can open files with: {', '.join(APPS)}")
    return w


def ext_of(word: str) -> str:
    e = str(word or "").strip().lower()
    if not EXT.fullmatch(e):
        raise ToolError("a kind of file is its ending, like docx, txt or png")
    return "." + e.lstrip(".")


def choices() -> dict[str, str]:
    from walaa.core import settings

    got = settings.load()["files"].get("openWith") or {}
    return {k: v for k, v in got.items() if isinstance(k, str) and v in APPS}


def set_choice(ext: str, app: str) -> dict[str, str]:
    from walaa.core import settings

    ext, app = ext_of(ext), app_name(app)
    now = choices()
    if app == "default":
        now.pop(ext, None)
    else:
        now[ext] = app
    settings.update("files", openWith=dict(sorted(now.items())))
    return choices()


def program(app: str) -> str | None:
    """Where an app's program is on this computer, or None."""
    _, exe, places = APPS[app]
    if not exe:
        return None
    if sys.platform == "win32":
        import winreg

        for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(root, rf"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\{exe}") as key:
                    path = winreg.QueryValue(key, None).strip('"')
                    if path and Path(path).is_file():
                        return path
            except OSError:
                pass
    for place in places:
        p = Path(os.path.expandvars(place))
        if p.is_file():
            return str(p)
    return shutil.which(exe)


def status() -> dict:
    return {
        "choices": choices(),
        "apps": [{"name": a, "label": APPS[a][0], "found": a in ("default", "photos") or bool(program(a))} for a in APPS],
    }


def open_with(path: Path, app: str | None = None) -> str:
    """Open a file with the app asked for, else your choice for its kind, else Windows' default."""
    if sys.platform != "win32":
        raise ToolError("opening files works when Walaa runs on your Windows computer")
    app = app_name(app) if app else choices().get(path.suffix.lower(), "default")
    if app in ("default", "photos"):
        os.startfile(str(path))  # noqa: S606 - the person's own file, in its own app
        return "default"
    exe = program(app)
    if not exe:
        raise ToolError(f"{APPS[app][0]} isn't installed on this computer: pick another app, or default")
    try:
        subprocess.Popen([exe, str(path)], close_fds=True)  # noqa: S603 - an app from the list above
    except OSError:
        other = shutil.which(APPS[app][1])  # a Store app's own folder may refuse: its PATH alias works
        if not other or other == exe:
            raise ToolError(f"{APPS[app][0]} didn't start") from None
        subprocess.Popen([other, str(path)], close_fds=True)  # noqa: S603
    return app
