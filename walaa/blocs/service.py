"""python -m walaa bloc serve: the Bloc language for code editors (the VS Code extension in editors/vscode-bloc).

One JSON request per line on stdin, one JSON answer per line on stdout, so an editor starts it once
and asks as you type. It only reads: it never runs, saves or changes a bloc, and never calls an AI.

  {"id": 1, "op": "check", "text": "...", "path": "C:/…/x.bloc"}  → {"id": 1, "errors": [...], "warnings": [...], ...}
  {"id": 2, "op": "format", "text": "..."}                         → {"id": 2, "text": "..."}
  {"id": 3, "op": "symbols"}                                       → {"id": 3, "tools": [...], "skills": [...], ...}

Lines are counted from 1, like the checker's messages."""

import io
import json
import sys
from pathlib import Path

from walaa.blocs import lang as bloc


def check(text: str, path: str = "") -> dict:
    if path:
        folder = Path(path).resolve().parent
        if folder not in bloc.LIBRARY_DIRS:
            bloc.LIBRARY_DIRS.append(folder)  # import finds the blocs next to the file
    info = bloc.check(text)
    return {
        "ok": info["ok"],
        "errors": [{"line": max(1, int(e.get("line") or 1)), "message": e["message"]} for e in info["errors"]],
        "warnings": [{"line": max(1, int(w.get("line") or 1)), "message": w["message"]} for w in info.get("warnings", [])],
        "name": info.get("name") or "",
        "when": info.get("when"),
        "inputs": list((info.get("inputs") or {}).keys()),
    }


def symbols() -> dict:
    """What a bloc can name: the tools of this computer with their values, and your skills, blocs and agents."""
    from walaa.tools import registry as toolkit

    toolkit.load_built_in()
    tools = []
    for t in list(toolkit.TOOLS.values()):
        ready, why = t.status()
        tools.append(
            {
                "name": t.name,
                "title": t.title,
                "ready": ready,
                "why": "" if ready else why,
                "actions": [
                    {
                        "name": a.name,
                        "about": a.about,
                        "params": a.params,
                        "required": list(a.required),
                        "risky": a.risky,
                    }
                    for a in t.actions.values()
                ],
            }
        )
    parts = bloc.known_parts()
    skills = []
    from walaa.web import server

    for name in parts["skill"]:
        try:
            s = server.load_skill(name)
            skills.append({"name": name, "task": s.get("task") or "", "variables": list(s.get("variables") or {})})
        except Exception:  # noqa: BLE001 - a damaged skill: listed by name only
            skills.append({"name": name, "task": "", "variables": []})
    return {"tools": tools, "skills": skills, "blocs": parts["bloc"], "agents": parts["agent"]}


def handle(req: dict) -> dict:
    op = req.get("op")
    text = str(req.get("text") or "")
    if op == "check":
        return check(text, str(req.get("path") or ""))
    if op == "format":
        return {"text": bloc.format_text(text)}
    if op == "symbols":
        return symbols()
    if op == "ping":
        return {"ok": True}
    return {"error": f"unknown op {op!r} (check, format, symbols)"}


def serve(stdin=None, stdout=None) -> None:
    """Answer requests until stdin closes. Anything a tool prints goes to stderr, never into the answers."""
    stdin = stdin or io.TextIOWrapper(sys.stdin.buffer, encoding="utf-8")
    out = stdout or io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", newline="\n")
    sys.stdout = sys.stderr  # a print() somewhere would break the line-per-answer protocol
    for line in stdin:
        if not line.strip():
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get("id") if isinstance(req, dict) else None
            answer = {"id": rid, **handle(req)}
        except Exception as err:  # noqa: BLE001 - one bad request never stops the service
            answer = {"id": rid, "error": str(err)[:500]}
        out.write(json.dumps(answer, ensure_ascii=False) + "\n")
        out.flush()
