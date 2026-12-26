"""Turns one or two recordings into a skill: a skill.json the runner uses,
and a SKILL.md a person can read and edit.

With two recordings of the same task, only what changed between them becomes
a variable. With one, everything you typed becomes a variable whose default
is what you typed."""

import json
import re
import unicodedata
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

from walaa import SKILLS

# skill.json format. v2 added: "ai" (what Claude changed, or null) and, on steps,
# "approvalReason" / "approvalBy". v3 added, on click/press steps,
# "expect": {"leavesPage": true} when the step took you to another page while
# recording, so the runner can tell when nothing happened. v4 added
# "minutesSaved" (how long the task takes by hand, or null) and, on steps,
# "risky": true for checkpoints that can never be turned off (send, pay,
# delete… and fields only you can type). v5 added, on steps, "label" (the text on
# the button or field, so the runner can find it by its words when the page changed)
# and "skip": true with "skipReason" for steps that looked like a slip while you
# showed the task (a search you then changed, a double click…): the runner passes
# them, and you can bring them back. v5 also drops checkpoints the AI had added on
# steps that only type or choose (typing never sends anything by itself).
# v6 added two kinds of step. A click with "pick": {"items", "inner", "index"} opens
# result #index of a list (search results, products…) whatever that result is on the
# day, instead of the exact item clicked while recording. A "read" step ("name",
# "label") brings back the text of an element each run (a price, a status…).
# Older files are upgraded by migrate().
SKILL_VERSION = 7

# Clicks on buttons with these words always wait for your OK.
RISKY = re.compile(
    r"\b(send|submit|pay|buy|purchase|checkout|order|delete|remove|discard|confirm|publish|post|share|transfer|approve|sign)\b"
    r"|envoyer|supprimer|payer|confirmer|publier|إرسال|ارسال|حذف|دفع|تأكيد|نشر|شراء",
    re.IGNORECASE,
)


def slug(text, fallback="value") -> str:
    text = unicodedata.normalize("NFKD", str(text or "")).encode("ascii", "ignore").decode()
    return cut_at_word(re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_"), 30, "_") or fallback


def cut_at_word(name: str, most: int, sep: str) -> str:
    """At most `most` characters, cut between words: search-youtube-for-new-anime, not …-anime-e."""
    if len(name) <= most:
        return name
    head = name[: most + 1]
    cut = head.rsplit(sep, 1)[0] if sep in head else ""
    return (cut if len(cut) >= most // 3 else name[:most]).strip(sep)


def key_of(step: dict) -> str:
    target = step.get("target") or {}
    lst = target.get("list")
    if step.get("action") == "click" and isinstance(lst, dict) and lst.get("items"):
        # the same place in a list, even when the item there changed between recordings
        return f"click|list:{lst['items']}|{lst.get('inner') or ''}|{lst.get('index')}"
    selectors = target.get("selectors") or []
    return f"{step['action']}|{selectors[0] if selectors else step.get('url') or step.get('key') or ''}"


def first_selector(step: dict):
    selectors = (step.get("target") or {}).get("selectors") or []
    return selectors[0] if selectors else None


CLEAR = re.compile(r"\b(clear|reset|effacer|vider)\b|مسح", re.IGNORECASE)


def is_clear_click(step: dict) -> bool:
    """A click on a "clear the box" button (like YouTube's ×)."""
    if step.get("action") != "click":
        return False
    target = step.get("target") or {}
    label = " ".join(str(x or "") for x in (target.get("label"), step.get("text"), step.get("description")))
    return bool(CLEAR.search(label))


def clears_before_typing(steps: list, i: int) -> bool:
    """Step i clears a box and the next step types into one. Typing replaces the
    text anyway, and the clear button only exists while the box has text, so on
    another day it may not be there at all."""
    return is_clear_click(steps[i]) and i + 1 < len(steps) and steps[i + 1].get("action") == "fill"


def normalize(steps: list) -> list:
    """Remove noise: page loads caused by clicks, repeated fills of the same box,
    and the same address opened twice in a row."""
    out = []
    last_value = {}  # what each box last held, so a repeat with the same text is dropped
    for s in steps:
        action = s.get("action")
        if action in ("click", "press", "goto", "navigated"):
            last_value.clear()
            prev = out[-1] if out else None
            if action == "press" and prev and prev["action"] == "fill" and first_selector(prev) == first_selector(s):
                # the box loses focus after Enter and fires "change" with the
                # same text again: remember it so that echo is dropped
                last_value[key_of(prev)] = prev.get("value")
        if action == "navigated":
            continue
        if action == "fill" and not s.get("secret"):
            if last_value.get(key_of(s)) == s.get("value"):
                continue
            last_value[key_of(s)] = s.get("value")
        prev = out[-1] if out else None
        if action == "goto" and prev and prev["action"] == "goto":
            out[-1] = s
            continue
        if action == "fill" and prev and prev["action"] == "fill" and key_of(prev) == key_of(s):
            out[-1] = s
            continue
        out.append(s)
    return [s for i, s in enumerate(out) if not clears_before_typing(out, i)]


def looks_like_card(value) -> bool:
    """13 to 19 digits that pass the Luhn check: a card number, never kept."""
    digits = re.sub(r"[\s-]", "", str(value or ""))
    if not re.fullmatch(r"\d{13,19}", digits):
        return False
    total = 0
    for i, ch in enumerate(reversed(digits)):
        d = int(ch)
        if i % 2:
            d = d * 2 - 9 if d * 2 > 9 else d * 2
        total += d
    return total % 10 == 0


def keep_private(steps: list) -> list:
    """Before a recording is saved: no value of a secret step, and a card number typed into
    any box becomes a secret step (an older extension may have sent it)."""
    for s in steps:
        if not isinstance(s, dict) or s.get("action") not in ("fill", "select"):
            continue
        if s.get("secret") or looks_like_card(s.get("value")):
            s["secret"] = True
            s.pop("value", None)
            s.pop("varies", None)
    return steps


def describe(s: dict) -> str:
    target = s.get("target") or {}
    what = target.get("label") or s.get("text") or target.get("tag") or "element"
    action = s["action"]
    if action == "goto":
        return f"Open {s['url']}"
    if action == "click":
        return f"Click “{what}”"
    if action == "fill":
        return f"You type into “{what}” yourself (kept private)" if s.get("secret") else f"Type into “{what}”"
    if action == "select":
        return f"Choose an option in “{what}”"
    if action == "press":
        return f"Press {s.get('key')} in “{what}”"
    if action == "read":
        return f"Read “{s.get('name') or what}”"
    return action


def migrate(skill: dict) -> dict:
    """Bring an older skill.json up to the current format, in place."""
    version = skill.get("version", 1)
    if version < 2:
        skill.setdefault("ai", None)
        skill.setdefault("warnings", [])
        skill["version"] = 2
    if skill["version"] < 3:
        skill["version"] = 3  # "expect" is optional: old steps simply have none
    if skill["version"] < 4:
        skill.setdefault("minutesSaved", None)
        for s in skill.get("steps", []):
            # before v4 only the rules (not Claude, not you) could add a checkpoint without saying who
            if s.get("secret") or (s.get("needsApproval") and not s.get("approvalBy")):
                s["risky"] = True
        skill["version"] = 4
    if skill["version"] < 5:
        dropped = drop_ai_checkpoints(skill)
        if dropped:
            skill.setdefault("warnings", []).append(
                f"Walaa no longer asks before {dropped} typing or search step(s) the AI had marked; "
                "typing never sends anything by itself. Turn any back on in the steps list."
            )
        skill["version"] = 5
    if skill["version"] < 6:
        skill["version"] = 6  # "pick" and "read" are optional: old steps simply have none
    if skill["version"] < 7:
        skill["version"] = 7  # "shown" (a step you showed while it ran) is optional too
    return skill


SEARCHY = re.compile(r"search|query|recherche|chercher|بحث|\bq\b|combobox|searchbox", re.IGNORECASE)


def harmless_for_ai(step: dict) -> bool:
    """Steps the AI may not put a checkpoint on: opening a page, typing, choosing,
    and pressing Enter in a search box. None of them sends anything by itself;
    sending, paying, deleting and publishing buttons stay locked by the rules."""
    action = step.get("action")
    if action in ("goto", "fill", "select", "read"):
        return True
    if action == "press":
        if step.get("key") != "Enter":
            return True
        where = " ".join([str(step.get("label") or ""), step.get("description") or ""] + list(step.get("selectors") or []))
        return bool(SEARCHY.search(where))
    return False


def drop_ai_checkpoints(skill: dict) -> int:
    """Remove checkpoints the AI added on harmless steps (see harmless_for_ai)."""
    n = 0
    for s in skill.get("steps", []):
        if s.get("approvalBy") == "ai" and not s.get("risky") and harmless_for_ai(s):
            for k in ("needsApproval", "approvalBy", "approvalReason"):
                s.pop(k, None)
            n += 1
    return n


def set_skips(skill: dict, wanted: dict) -> list:
    """Skip a step, or bring a skipped one back, by step number (1-based).
    Risky steps can't be skipped this way: they always ask instead."""
    changed = []
    for n, skip in wanted.items():
        n = int(n)
        if not 1 <= n <= len(skill["steps"]):
            raise ValueError(f"no step {n}")
        s = skill["steps"][n - 1]
        if bool(s.get("skip")) == bool(skip):
            continue
        if skip:
            s["skip"] = True
            s["skipReason"] = "You turned it off"
        else:
            s.pop("skip", None)
            s.pop("skipReason", None)
        changed.append(n)
    return changed


class LockedStep(ValueError):
    pass


def set_approvals(skill: dict, wanted: dict) -> list:
    """Turn "asks you first" on or off for steps, by step number (1-based).
    Risky steps always ask; asking to turn one off raises LockedStep.
    Returns the step numbers that changed."""
    changed = []
    for n, on in wanted.items():
        n = int(n)
        if not 1 <= n <= len(skill["steps"]):
            raise ValueError(f"no step {n}")
        s = skill["steps"][n - 1]
        if s.get("risky") and not on:
            raise LockedStep(f"step {n} ({s['description']}) always asks you first")
        if s["action"] in ("goto", "read") and on:
            raise ValueError(
                f"step {n} only {'opens a page' if s['action'] == 'goto' else 'reads the page'}; there is nothing to approve"
            )
        if bool(s.get("needsApproval")) == bool(on):
            continue
        if on:
            s["needsApproval"] = True
            s["approvalBy"] = "you"
        else:
            for k in ("needsApproval", "approvalBy", "approvalReason"):
                s.pop(k, None)
        changed.append(n)
    return changed


def page_of(url) -> str:
    """The page an address points to, ignoring #fragments."""
    try:
        p = urlsplit(url or "")
    except ValueError:
        return ""
    return f"{p.netloc}{p.path}?{p.query}"


def mark_page_changes(steps: list) -> list:
    """Copy the steps, noting on each the page the next recorded step happened
    on. Done before normalize(), which drops some of the steps it needs."""
    out = [dict(s) for s in steps]
    for i, s in enumerate(out):
        nxt = next((t.get("url") for t in out[i + 1 :] if t.get("url")), None)
        s["_leaves_page"] = bool(nxt) and bool(s.get("url")) and page_of(nxt) != page_of(s["url"])
    return out


LOOKING = re.compile(r"seek|slider|volume|mute|progress|scrub|lecture|pause|play\b", re.IGNORECASE)


def label_of(step: dict) -> str:
    target = step.get("target") or {}
    return str(target.get("label") or step.get("text") or "").strip()


def slips(steps: list) -> dict:
    """Steps that look like a slip while showing the task, by index -> plain reason.
    They're kept in the skill but skipped, so you can bring them back:
    - a search you then changed: you typed and pressed Enter, then typed a longer
      (or the same) search in the same box and pressed Enter again;
    - the same click twice in a row on a slider or button that didn't change the page;
    - a "clear" click at the very end, with nothing typed after it."""
    out = {}
    n = len(steps)
    submits = []  # (fill index, press index, box, value)
    for i, s in enumerate(steps):
        if (
            s.get("action") == "press"
            and s.get("key") == "Enter"
            and i
            and steps[i - 1].get("action") == "fill"
            and first_selector(steps[i - 1]) == first_selector(s)
            and not steps[i - 1].get("secret")
        ):
            submits.append((i - 1, i, first_selector(s), str(steps[i - 1].get("value") or "")))
    for (f1, p1, box1, v1), (f2, _p2, box2, v2) in zip(submits, submits[1:]):
        between = steps[p1 + 1 : f2]
        if (
            box1 == box2
            and v1.strip()
            and v2.strip().lower().startswith(v1.strip().lower())
            and not any(t.get("action") in ("click", "fill", "select") for t in between)
        ):
            out[f1] = out[p1] = "A search you changed right after (the next search replaces it)"
    for i in range(1, n):
        a, b = steps[i - 1], steps[i]
        if (
            a.get("action") == b.get("action") == "click"
            and key_of(a) == key_of(b)
            and not a.get("_leaves_page")
            and (LOOKING.search(label_of(a)) or i - 1 not in out)
        ):
            out[i] = "The same click twice in a row"
    last_fill = max((i for i, s in enumerate(steps) if s.get("action") == "fill"), default=-1)
    for i in range(n - 1, -1, -1):
        s = steps[i]
        if i > last_fill and is_clear_click(s):
            out[i] = "Clears the search box at the end; nothing is typed after it"
        elif s.get("action") != "goto":
            break
    return out


def list_pick(s: dict, other: dict | None) -> dict | None:
    """A click on an item of a list that stands for “result #n”, not for that exact item:
    - with two recordings, the same place in the list held different items;
    - with one, a link with a long title (a video, a product, an article) or none.
    Buttons that send, pay or delete always stay exact."""
    target = s.get("target") or {}
    lst = target.get("list")
    if s.get("action") != "click" or not isinstance(lst, dict) or not lst.get("items"):
        return None
    if not isinstance(lst.get("index"), int) or not 1 <= lst["index"] <= 500:
        return None
    label = label_of(s)
    if RISKY.search(f"{s.get('text') or ''} {label}"):
        return None
    if other is not None:
        dynamic = label_of(other) != label
    else:
        dynamic = (target.get("role") == "link" or target.get("tag") == "a") and (len(label) >= 20 or not label)
    if not dynamic:
        return None
    return {"items": str(lst["items"]), "inner": str(lst.get("inner") or ""), "index": lst["index"]}


def build_skill(recordings: list, name: str) -> dict:
    runs = [normalize(mark_page_changes(r["steps"])) for r in recordings]
    base = runs[0]
    compare = runs[1] if len(runs) > 1 else None
    same_shape = bool(compare) and len(compare) == len(base) and all(key_of(a) == key_of(b) for a, b in zip(base, compare))
    warnings = []
    if compare and not same_shape:
        warnings.append(
            "The two recordings have different steps, so I used the first one and made everything you typed "
            "a variable. Record both runs the same way for a cleaner skill."
        )

    variables = {}

    def new_var(label, value):
        root = slug(label)
        n, i = root, 2
        while n in variables:
            n, i = f"{root}_{i}", i + 1
        shown, j = label or n, 2
        while any(v["label"] == shown for v in variables.values()):  # two “Search” fields: “Search”, “Search (2)”
            shown, j = f"{label or n} ({j})", j + 1
        variables[n] = {"label": shown, "default": value}
        return n

    slip = slips(base)  # looked like a slip while you showed it: kept, but skipped
    steps = []
    reads = set()
    for i, s in enumerate(base):
        other = compare[i] if same_shape else None
        target = s.get("target") or {}
        step = {
            "action": s["action"],
            "description": describe(s),
            "selectors": target.get("selectors", []),
            "host": s.get("host"),
        }
        if s["action"] == "goto":
            step["url"] = s["url"]
            if other and other["url"] != s["url"]:
                step["url"] = "{{" + new_var("page_url", s["url"]) + "}}"
        if s["action"] in ("fill", "select"):
            if s.get("secret"):
                step["secret"] = True
                step["needsApproval"] = True
                step["risky"] = True
            else:
                # Two recordings show what changes; your answer in the side panel ("Is this
                # different each time?") decides for one, and a "yes" always makes an input.
                said = s.get("varies")
                if other:
                    changed = other["value"] != s.get("value") or said is True
                else:
                    changed = said is not False
                changed = changed and i not in slip  # a skipped slip needs no value of its own
                step["value"] = (
                    "{{" + new_var(target.get("label") or target.get("tag"), s.get("value")) + "}}" if changed else s.get("value")
                )
            if s.get("editable"):
                step["editable"] = True
        if s["action"] == "press":
            step["key"] = s.get("key")
        if s["action"] in ("click", "press") and s.get("_leaves_page") and (other is None or other.get("_leaves_page")):
            step["expect"] = {"leavesPage": True}
        if s["action"] == "click" and (s.get("asksFirst") or RISKY.search(f"{s.get('text') or ''} {target.get('label') or ''}")):
            step["needsApproval"] = True
            step["risky"] = True
        label = label_of(s)
        if label:
            step["label"] = label[:120]
        pick = list_pick(s, other)
        if pick:
            step["pick"] = pick
            step["description"] = f"Open result #{pick['index']} in the list"
            if label:
                step["description"] += f" (last time: “{label[:50]}”)"
        if s["action"] == "read":
            shown = " ".join(str(s.get("name") or label or "value").split())[:40]
            key, n = slug(shown), 2
            while key in reads:
                key, n = f"{slug(shown)}_{n}", n + 1
            reads.add(key)
            step.update(name=key, label=shown, description=f"Read “{shown}”")
        steps.append(step)

    # Slips (seen in the first recording) are skipped, never deleted: you can bring them back.
    for i, reason in slip.items():
        if not steps[i].get("risky"):
            steps[i]["skip"] = True
            steps[i]["skipReason"] = reason
    skipped = sum(1 for s in steps if s.get("skip"))
    if skipped:
        warnings.append(
            f"I skipped {skipped} step(s) that looked like a slip while you showed me (they're greyed out "
            "in the steps list). Bring any of them back if it's part of the task."
        )

    if (
        not compare
        and variables
        and any(
            s.get("action") in ("fill", "select") and not s.get("secret") and not isinstance(s.get("varies"), bool) for s in base
        )
    ):
        warnings.append(
            f"Made from one recording, so all {len(variables)} value(s) you typed became inputs. Show the task "
            "once more with other values (Make a skill → pick two recordings) and Walaa keeps only what changes."
        )

    hosts = []
    for r in recordings:
        for h in r.get("allowedHosts", []):
            if h not in hosts:
                hosts.append(h)

    return {
        "name": name,
        "task": recordings[0].get("task") or name,
        "version": SKILL_VERSION,
        "createdAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "learnedFrom": len(recordings),
        "allowedHosts": hosts,
        "variables": variables,
        "steps": steps,
        "warnings": warnings,
        "ai": None,
        "minutesSaved": None,
        "engine": "auto",  # your Chrome when it is open (engines.py); skills made before this: background
    }


def to_markdown(skill: dict) -> str:
    lines = [f"# {skill['task']}", ""]
    lines += [f"Skill: `{skill['name']}` · learned from {skill['learnedFrom']} recording(s) · {skill['createdAt'][:10]}", ""]
    lines += [f"Walaa may only work on: {', '.join(skill['allowedHosts']) or '(none)'}", ""]
    if skill["variables"]:
        lines += ["## What changes each time", ""]
        for k, v in skill["variables"].items():
            lines.append(f"- `{k}` ({v['label']}), last time: “{v['default']}”")
        lines.append("")
    lines += ["## Steps", ""]
    for i, s in enumerate(skill["steps"], 1):
        line = f"{i}. {s['description']}"
        if s.get("skip"):
            line = f"{i}. ~~{s['description']}~~ (skipped: {s.get('skipReason') or 'turned off'})"
        if s.get("value"):
            line += f": `{s['value']}`"
        if s["action"] == "read":
            line += f" → `{s.get('name')}`"
        if s.get("needsApproval"):
            line += "  ⚠ **asks you first**"
            if s.get("approvalReason"):
                line += f" ({s['approvalReason']})"
        lines.append(line)
    lines.append("")
    reads = [s for s in skill["steps"] if s["action"] == "read" and not s.get("skip")]
    if reads:
        lines += ["## What it brings back", ""]
        lines += [f"- `{s['name']}`: {s.get('label') or s['name']}" for s in reads]
        lines += ["", "Each run shows these in History and Telegram; a bloc gets them as `{result.NAME}`.", ""]
    if skill.get("warnings"):
        lines += ["## Notes", ""] + [f"- {w}" for w in skill["warnings"]] + [""]
    from walaa.ai.core import diff_markdown

    lines += diff_markdown(skill)
    example = " ".join(f'-v {k}="{v["default"]}"' for k, v in skill["variables"].items())
    lines += ["## Run it", "", "```", f"python -m walaa run {skill['name']} {example}".strip(), "```", ""]
    return "\n".join(lines)


def save_skill(skill: dict) -> Path:
    folder = SKILLS / skill["name"]
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "skill.json").write_text(json.dumps(skill, indent=2, ensure_ascii=False), encoding="utf-8")
    (folder / "SKILL.md").write_text(to_markdown(skill), encoding="utf-8")
    return folder


def make_skill(files: list, name: str | None = None, use_ai: bool = True, minutes_saved: float | None = None) -> Path:
    recordings = [json.loads(Path(f).read_text(encoding="utf-8")) for f in files]
    name = slug(name or recordings[0].get("task") or "skill", "skill").replace("_", "-")
    taken, n = name, 2
    while (SKILLS / name).exists():  # never write over a skill you already have
        name, n = f"{taken}-{n}", n + 1
    skill = build_skill(recordings, name)
    if name != taken:
        skill["warnings"].append(f"You already have a skill called {taken}, so this one is {name}: rename or remove one.")
    if minutes_saved:
        skill["minutesSaved"] = minutes_saved
    if use_ai:
        from walaa.ai.core import improve

        print("  Asking Claude to name things and check the risky steps…")
        skill = improve(skill)
    folder = save_skill(skill)

    asks = sum(1 for s in skill["steps"] if s.get("needsApproval"))
    print(f'✓ Skill "{name}" written to data/skills/{name}/')
    print(f"  {len(skill['steps'])} steps · {len(skill['variables'])} variables · {asks} need your OK")
    if skill.get("ai"):
        print(f"  Claude made {len(skill['ai']['changes'])} change(s); they're listed in SKILL.md for you to check.")
    for w in skill["warnings"]:
        print(f"  ! {w}")
    print(f"  Read it: data/skills/{name}/SKILL.md")
    return folder
