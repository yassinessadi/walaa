"""“Show me this step”: you teach a skill while it runs.

When a step can't be done (its button moved, the page is new, a case Walaa never saw), or
when you ask it to learn what comes after a step, the run waits in Needs you and asks you to
do it yourself in Walaa's browser window. Walaa watches only that window, only on the sites
the skill was taught on, and never keeps what you type in a password, card or code field.
You press “I did it” and the run goes on.

What you showed becomes a lesson: plain steps you read in the skill's page, then keep (they
replace the step that didn't work, or are added after the step you chose) or throw away.
Nothing changes in the skill until you keep it."""

import json
import re
import secrets
from datetime import UTC, datetime
from pathlib import Path

from walaa import DATA, RECORDINGS, ROOT, SKILLS

KINDS = ("fix", "add", "heal")  # heal: Walaa found the step's element in a new place (heal.py)
MAX_STEPS = 60


def recorder_js() -> str:
    """The extension's recorder (extension/content.js), talking to this run instead of the
    extension: every step goes to window.__walaaShowMe, which only this run listens to."""
    code = (ROOT / "extension" / "content.js").read_text(encoding="utf-8")
    code = code.replace("window.__walaaRecorder", "window.__walaaShowMeRecorder")
    shim = (
        "{runtime: {sendMessage: (m) => { try { window.__walaaShowMe(JSON.stringify(m)); } catch (_) {} "
        "return Promise.resolve(); }, onMessage: {addListener() {}}}}"
    )
    return f"(function (chrome) {{\n{code}\n}})({shim});\n" + BANNER_JS


BANNER_JS = """
window.__walaaBanner = (text) => {
  let b = document.getElementById("walaa-show-me");
  if (!text) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement("div");
    b.id = "walaa-show-me";
    b.style.cssText = "position:fixed;z-index:2147483647;left:50%;top:12px;transform:translateX(-50%);" +
      "background:#5b4ee8;color:#fff;font:600 14px system-ui,sans-serif;padding:10px 16px;border-radius:999px;" +
      "box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none;max-width:90vw;text-align:center;";
    (document.body || document.documentElement).appendChild(b);
  }
  b.textContent = text;
};
"""


class Watcher:
    """Collects what you do in the run's browser while a “show me” question is open."""

    def __init__(self, context, allowed_hosts: list):
        from walaa.skills.runner import host_allowed

        self.allowed = lambda host: host_allowed(allowed_hosts, host)
        self.on = False
        self.raw = []
        self.elsewhere = 0  # steps on sites this skill wasn't taught on: not kept
        self.banner = ""
        self.context = context
        context.expose_binding("__walaaShowMe", self._got)
        script = recorder_js()
        context.add_init_script(script)
        for page in context.pages:
            self._prepare(page, script)
        context.on("page", lambda page: page.on("load", lambda _: self._show_banner(page)))

    def _prepare(self, page, script):
        try:
            page.evaluate(script)
        except Exception:
            pass  # a page still loading gets the script from add_init_script
        page.on("load", lambda _: self._show_banner(page))
        page.on("framenavigated", lambda frame: self._navigated(page, frame))

    def _navigated(self, page, frame):
        if not self.on or frame != page.main_frame:
            return
        from urllib.parse import urlparse

        url = frame.url
        if self.allowed(urlparse(url).netloc):
            self.raw.append({"action": "navigated", "url": url, "host": urlparse(url).netloc})

    def _show_banner(self, page):
        try:
            page.evaluate("t => window.__walaaBanner && window.__walaaBanner(t)", self.banner if self.on else "")
        except Exception:
            pass

    def _got(self, _source, payload):
        if not self.on or len(self.raw) >= 500:
            return
        try:
            step = json.loads(payload).get("step") or {}
        except (TypeError, ValueError):
            return
        if not isinstance(step, dict) or step.get("action") not in ("click", "fill", "select", "press", "read"):
            return
        if not self.allowed(str(step.get("host") or "")):
            self.elsewhere += 1
            return
        if step.get("secret"):
            step.pop("value", None)  # never kept: the skill asks you to type it each time
        self.raw.append(step)

    def start(self, banner: str):
        self.raw, self.elsewhere, self.on, self.banner = [], 0, True, banner
        for page in self.context.pages:
            self._show_banner(page)

    def stop(self) -> list:
        self.on = False
        for page in self.context.pages:
            self._show_banner(page)
        return self.raw


SHOW_DONE = DATA / "showing-done"  # the app's "Done, I finished" button writes it


def as_recording(task: str, url: str, hosts: list, raw: list, elsewhere: int = 0, started_ms: int | None = None) -> dict:
    """What you showed in Walaa's browser, shaped like the extension's recording, so the
    same "Make skill" turns it into a skill."""
    from urllib.parse import urlparse

    return {
        "id": "w" + secrets.token_hex(5),
        "task": (task or "").strip()[:80] or urlparse(url).netloc,
        "allowedHosts": list(hosts),
        "startedAt": started_ms or int(datetime.now(UTC).timestamp() * 1000),
        "source": "walaa-browser",
        "elsewhere": elsewhere,
        "steps": [{"action": "goto", "url": url, "host": urlparse(url).netloc}, *raw[:500]],
    }


def save_recording(recording: dict) -> Path:
    RECORDINGS.mkdir(parents=True, exist_ok=True)
    path = RECORDINGS / f"{recording['id']}.json"
    path.write_text(json.dumps(recording, indent=2, ensure_ascii=False), encoding="utf-8")
    return path


def to_steps(raw: list, hosts: list, values: dict) -> list:
    """What you showed, as skill steps: the same rules as a recording (risky clicks ask you
    first, private fields stay private). A typed text that is one of the run's values becomes
    that value, so next time it follows what the skill is given."""
    from walaa.skills.build import build_skill

    if not any(s.get("action") != "navigated" for s in raw):
        return []
    built = build_skill([{"steps": raw, "allowedHosts": hosts, "task": "shown"}], "shown")
    by_value = {str(v): k for k, v in values.items() if str(v).strip()}
    out = []
    for s in built["steps"]:
        if s.get("skip"):
            continue  # a slip while showing (the same click twice…): not part of the lesson
        for field in ("value", "url"):
            m = re.fullmatch(r"\{\{(\w+)\}\}", str(s.get(field) or ""))
            if m:
                shown = str(built["variables"][m.group(1)]["default"] or "")
                s[field] = "{{" + by_value[shown] + "}}" if shown in by_value else shown
        s["shown"] = True
        out.append(s)
    return out[:MAX_STEPS]


def folder(skill: str):
    if not re.fullmatch(r"[\w-]{1,80}", skill or ""):
        raise KeyError(skill)
    return SKILLS / skill / "lessons"


_last = [datetime.min.replace(tzinfo=UTC)]


def _now() -> datetime:
    """Now, always later than the last lesson's time: Windows' clock moves in ~15 ms steps, and two
    lessons saved together must keep their order."""
    from datetime import timedelta

    now = max(datetime.now(UTC), _last[0] + timedelta(microseconds=1))
    _last[0] = now
    return now


def save(skill: str, kind: str, step: int, steps: list, run: str, about: str, elsewhere: int = 0, heal=None) -> dict:
    assert kind in KINDS
    lesson = {
        "id": secrets.token_hex(4),
        "skill": skill,
        "kind": kind,  # fix, heal: replaces step `step` · add: comes after step `step` (0 = at the start)
        "step": step,
        "about": about,  # the step that didn't work, or the one it comes after
        "steps": steps,
        "run": run,
        "elsewhere": elsewhere,
        "createdAt": _now().isoformat(timespec="microseconds"),
    }
    if heal:
        lesson["heal"] = heal  # {"was", "now", "how"}: where it was, where Walaa found it, and how
    f = folder(skill)
    f.mkdir(parents=True, exist_ok=True)
    (f / f"{lesson['id']}.json").write_text(json.dumps(lesson, indent=2, ensure_ascii=False), encoding="utf-8")
    return lesson


def list_lessons(skill: str) -> list:
    f = folder(skill)
    if not f.is_dir():
        return []
    out = []
    for p in f.glob("*.json"):
        try:
            out.append((json.loads(p.read_text(encoding="utf-8")), p.stat().st_mtime_ns))
        except (OSError, ValueError):
            continue
    return [x for x, _ in sorted(out, key=lambda o: (o[0].get("createdAt", ""), o[1]))]


def get(skill: str, lesson_id: str) -> dict:
    if not re.fullmatch(r"[0-9a-f]{8}", lesson_id or ""):
        raise KeyError(lesson_id)
    p = folder(skill) / f"{lesson_id}.json"
    if not p.is_file():
        raise KeyError(lesson_id)
    return json.loads(p.read_text(encoding="utf-8"))


def discard(skill: str, lesson_id: str):
    get(skill, lesson_id)
    (folder(skill) / f"{lesson_id}.json").unlink()


class Outdated(Exception):
    """The skill changed since the lesson: the step it was about isn't the same any more."""


def apply(skill: dict, lesson: dict) -> dict:
    """The skill with the lesson in it (not saved). A fix replaces the step that didn't work;
    an addition goes after its step. The step must still be the one you were shown."""
    steps = skill["steps"]
    n = int(lesson["step"])
    new = [dict(s) for s in lesson["steps"]]
    if not new:
        raise ValueError("this lesson has no steps")
    if lesson["kind"] in ("fix", "heal"):
        if not 1 <= n <= len(steps) or steps[n - 1]["description"] != lesson["about"]:
            raise Outdated("the skill changed since you showed me: show me again")
        steps[n - 1 : n] = new
    else:
        if not 0 <= n <= len(steps) or (n and steps[n - 1]["description"] != lesson["about"]):
            raise Outdated("the skill changed since you showed me: show me again")
        steps[n:n] = new
    taught = sum(1 for s in new if s["action"] != "goto")
    skill.setdefault("warnings", [])
    if lesson["kind"] == "heal":
        note = f"Step {n} moved on the site; Walaa found it again and you kept its new place ({lesson['createdAt'][:10]})."
    else:
        note = f"You showed me {taught} step(s) while it ran ({lesson['createdAt'][:10]})."
    if note not in skill["warnings"]:
        skill["warnings"].append(note)
    return skill


KEEP_BACKUPS = 10


def backup(skill_name: str) -> None:
    """The skill as it was, before a lesson changes it (the last 10, in skills/<name>/before/)."""
    now = SKILLS / skill_name / "skill.json"
    if not now.is_file():
        return
    box = SKILLS / skill_name / "before"
    box.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f")
    (box / f"skill-{stamp}.json").write_bytes(now.read_bytes())
    for old in sorted(box.glob("skill-*.json"))[:-KEEP_BACKUPS]:
        old.unlink()


def keep(skill_name: str, lesson_id: str) -> dict:
    from walaa.skills.build import save_skill
    from walaa.skills.runner import load_skill

    lesson = get(skill_name, lesson_id)
    skill = apply(load_skill(skill_name), lesson)
    backup(skill_name)
    save_skill(skill)
    discard(skill_name, lesson_id)
    return skill
