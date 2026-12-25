"""Skills that heal: when a site moves a button, Walaa finds it again and offers to remember where.

While a skill runs, a step whose element isn't found by its saved selectors is looked for again,
by its words and then by the AI (runner.find, runner.ai_find). When that works and the step then
does what it did when you showed it, Walaa reads a few stable ways to find that element now
(its test id, id, name, role and words) and keeps them as a lesson of kind "heal": the same
step, with the new ways first and the old ones after (the site may come back).

Nothing changes in the skill until you keep it (the skill's page, or Telegram's button). A step
you type a secret into, a step that picks a result from a list, and an element that sends,
pays or deletes are never healed by the AI (runner.ai_find refuses them).
"""

import re

from walaa.skills import showme

MOST_SELECTORS = 8

# The extension's selectorsFor (extension/content.js), without the CSS path (it is what breaks).
SELECTORS_JS = """el => {
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim().slice(0, 80);
  const quote = (s) => JSON.stringify(s);
  const stable = (id) => /^[A-Za-z][\\w-]{0,60}$/.test(id) && !/\\d{4,}/.test(id) && !/[a-f0-9]{8,}/i.test(id);
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  const role = el.getAttribute("role") || (tag === "a" && el.hasAttribute("href") ? "link"
    : tag === "button" || ["button", "submit", "reset"].includes(type) ? "button"
    : tag === "select" ? "combobox" : tag === "textarea" ? "textbox"
    : tag === "input" ? (["checkbox", "radio"].includes(type) ? type : type === "search" ? "searchbox" : "textbox") : "");
  const label = clean(el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText)
    || el.placeholder || el.title || (["button", "link"].includes(role) ? el.innerText || el.value : ""));
  const out = [];
  for (const attr of ["data-testid", "data-test", "data-qa"]) {
    const v = el.getAttribute(attr);
    if (v) out.push(`[${attr}=${quote(v)}]`);
  }
  if (el.id && stable(el.id)) out.push(`#${CSS.escape(el.id)}`);
  const name = el.getAttribute("name");
  if (name) out.push(`${tag}[name=${quote(name)}]`);
  if (role && label) out.push(`role=${role}[name=${quote(label)}]`);
  const aria = el.getAttribute("aria-label");
  if (aria) out.push(`[aria-label=${quote(aria)}]`);
  if (el.placeholder) out.push(`${tag}[placeholder=${quote(el.placeholder)}]`);
  if (["button", "link"].includes(role) && clean(el.innerText)) out.push(`text=${quote(clean(el.innerText))}`);
  return { selectors: [...new Set(out)], label, role };
}"""


def read_element(loc) -> dict | None:
    """How to find this element again: {"selectors", "label", "role"}, or None if it can't be read."""
    try:
        got = loc.evaluate(SELECTORS_JS)
    except Exception:
        return None
    if not isinstance(got, dict) or not got.get("selectors"):
        return None
    got["selectors"] = [s for s in got["selectors"] if isinstance(s, str) and 0 < len(s) <= 300][:MOST_SELECTORS]
    return got if got["selectors"] else None


def found_elsewhere(step: dict, sel: str | None) -> bool:
    """The element was found, but not by the step's saved selectors (by its words, or by the AI)."""
    return bool(sel) and sel not in (step.get("selectors") or [])


def can_heal(step: dict) -> bool:
    return step.get("action") not in ("goto",) and not step.get("pick") and not step.get("secret")


def healed_step(step: dict, now: dict) -> dict:
    """The step with the new ways of finding its element first, the old ones after."""
    new = dict(step)
    new["selectors"] = list(dict.fromkeys(list(now["selectors"]) + list(step.get("selectors") or [])))[: MOST_SELECTORS + 4]
    if now.get("label") and now["label"] != step.get("label"):
        new["label"] = now["label"]
    return new


def name_of(step: dict, now: dict | None = None) -> str:
    label = (now or {}).get("label") if now else step.get("label")
    role = (now or {}).get("role") if now else ""
    return f"{role} “{label}”".strip() if label else (step.get("selectors") or ["?"])[0]


def propose(skill: dict, entries: list, run_id: str) -> list:
    """After a run: a "heal" lesson for each step that was found somewhere new and then worked.
    An older heal of the same step is replaced (only the latest place counts). Returns their ids."""
    made = []
    pending = {(x.get("kind"), int(x.get("step") or 0)): x for x in showme.list_lessons(skill["name"])}
    for e in entries:
        now = e.get("healed")
        n = int(e.get("n") or 0)
        if not now or e.get("result") != "done" or not 1 <= n <= len(skill["steps"]):
            continue
        step = skill["steps"][n - 1]
        if step["description"] != e.get("description") or not can_heal(step):
            continue
        old = pending.get(("heal", n))
        if old:
            showme.discard(skill["name"], old["id"])
        lesson = showme.save(
            skill["name"],
            "heal",
            n,
            [healed_step(step, now)],
            run_id,
            step["description"],
            heal={"was": name_of(step), "now": name_of(step, now), "how": str(e.get("healedBy") or "")[:200]},
        )
        made.append(lesson["id"])
    return made


def pending_for(skill_name: str) -> list:
    if not re.fullmatch(r"[\w-]{1,80}", skill_name or ""):
        return []
    return [x for x in showme.list_lessons(skill_name) if x.get("kind") == "heal"]


def keep_all(skill_name: str) -> int:
    """Keep every waiting heal of this skill (Telegram's one tap). Returns how many were kept."""
    kept = 0
    for lesson in pending_for(skill_name):
        try:
            showme.keep(skill_name, lesson["id"])
            kept += 1
        except (showme.Outdated, KeyError, ValueError):
            continue
    return kept
