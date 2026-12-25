"""Walaa as a connector for Claude Desktop (an MCP server over stdio).

Claude Desktop starts this with `python -m walaa mcp`. Each tool calls the local
Walaa server (http://127.0.0.1:4317), so the server must be running.

What Claude can do here: see skills, runs, schedules and suggestions; run a
skill; schedule one; plan a new task; make a skill from recordings; save web
search results into Walaa's Find page.

What it can't do: approve, skip or stop a step that waits for your OK. Only you
can, in the Walaa dashboard or in Telegram. Claude only sees which steps are waiting."""

import logging
import re

import httpx

logging.getLogger("httpx").setLevel(logging.WARNING)

BASE = "http://127.0.0.1:4317"
API = {"client": None}

INSTRUCTIONS = """Walaa is the person's local desktop assistant. It learned tasks ("skills") by watching them in Chrome and replays them in a browser.
- Before running a skill, check its variables with get_skill, and tell the person what values you'll use.
- Runs that reach a send/pay/delete-type step stop and wait for the person's OK in the Walaa dashboard or Telegram. You can't approve steps: tell them where to approve.
- To find products or offers, search the web yourself, then call save_find_results so the list appears in Walaa's Find page.
- To teach a new task, call plan_new_task; the person then shows the task in Chrome with the Walaa extension.
- Walaa has tools (list_tools): use_tool can search YouTube or keep rows in the person's spreadsheets. A run that stopped can go on with resume_run."""


try:  # the MCP library's own kind: its message reaches Claude (any other error shows only "Error executing tool")
    from mcp.server.mcpserver.exceptions import ToolError as _Shown
except ImportError:  # pragma: no cover - without the mcp package (tests of the rest)
    _Shown = Exception


class WalaaError(_Shown):
    """A failure Claude can read: `code` (see walaa.tools.registry.CODES), the reason, what to do next."""

    def __init__(self, message: str, code: str = "", next_step: str = ""):
        from walaa.tools.registry import CODES

        self.code, self.reason = code or "upstream_error", message
        self.next_step = next_step or CODES.get(self.code, "")
        super().__init__(f"{self.code}: {message}" + (f" Next: {self.next_step}" if self.next_step else ""))


def machine_token() -> str:
    """When Walaa has accounts, the server keeps a token for programs on this computer in
    data/auth/machine.token (a member: it can run and build, never approve or manage)."""
    from walaa import DATA

    path = DATA / "auth" / "machine.token"
    try:
        return path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    except OSError:
        return ""


def client() -> httpx.Client:
    if API["client"] is None:
        API["client"] = httpx.Client(base_url=BASE, timeout=httpx.Timeout(600.0, connect=5.0))
    token = machine_token()  # read each time: the owner may have just been made
    API["client"].headers.pop("Authorization", None)
    if token:
        API["client"].headers["Authorization"] = f"Bearer {token}"
    return API["client"]


def api(method: str, path: str, **kwargs):
    try:
        r = client().request(method, path, **kwargs)
    except httpx.ConnectError:
        raise WalaaError(
            "The Walaa server isn't running.", "not_ready", "Ask the person to start it: python -m walaa server"
        ) from None
    except httpx.TimeoutException:
        raise WalaaError("Walaa took too long to answer.", "timeout") from None
    except httpx.HTTPError as err:
        raise WalaaError(f"Couldn't talk to Walaa: {type(err).__name__}", "upstream_error") from None
    try:
        data = r.json()
    except ValueError:
        data = None
    if r.status_code >= 400:
        detail = data.get("detail") if isinstance(data, dict) else None
        if isinstance(detail, list):  # FastAPI's check of the values sent
            detail = "; ".join(f"{'.'.join(map(str, d.get('loc', [])[1:]))}: {d.get('msg')}" for d in detail[:5])
        raise WalaaError(str(detail or f"Walaa answered {r.status_code}"), code_of(r, str(detail or "")))
    return data


def code_of(r: httpx.Response, detail: str) -> str:
    """The error's code: the one the server sent, or what its status says."""
    from walaa.tools.registry import ToolError, error_code

    sent = r.headers.get("X-Walaa-Error", "")
    if sent:
        return sent
    if r.status_code in (401, 403):
        return "not_allowed"
    if r.status_code == 422:
        return "missing_value"
    if r.status_code == 404 or re.search(r"^No (skill|bloc|run|such)", detail):
        return "not_found"
    if r.status_code >= 500:
        return "internal"
    return error_code(ToolError(detail))


# ------------------------------------------------------------------ tools


def walaa_status() -> dict:
    """What Walaa is doing now: the running skill and blocs, steps waiting for the person's OK, this week's numbers (skills and blocs apart), and the next scheduled runs of both (each with its kind)."""
    overview = api("GET", "/overview")
    blocs_week = overview.pop("blocs", {})
    overview.pop("today", None)
    return {
        "running": api("GET", "/runs/active"),
        "runningBlocs": [
            {"id": r["id"], "bloc": r["bloc"], "line": r.get("line"), "waiting": r.get("waiting")}
            for r in api("GET", "/blocs/runs/now")["running"]
        ],
        "waitingForYourOK": [
            {"skill": a["skill"], "step": a["step"], "of": a["total"], "description": a["description"], "asked": a["createdAt"]}
            for a in api("GET", "/approvals")
        ],
        "thisWeek": {"skills": overview, "blocs": blocs_week},
        "nextRuns": scheduled()[:5],
        "ai": api("GET", "/health"),
    }


def scheduled() -> list:
    """Every schedule, skills and blocs, soonest first: {kind, name, at, …}."""
    out = [
        {"kind": "skill", "name": s["skill"], "at": s["nextRun"], "id": s["id"], "cron": s["cron"]}
        for s in api("GET", "/schedules")["schedules"]
        if s.get("nextRun")
    ]
    out += [
        {"kind": "bloc", "name": b["name"], "at": b["nextRun"], "when": b.get("when"), "cron": b["cron"]}
        for b in api("GET", "/blocs")
        if b.get("nextRun") and b.get("ok")
    ]
    return sorted(out, key=lambda s: s["at"])


def list_skills() -> dict:
    """The skills Walaa has learned: name, task, sites, number of steps, the values that change each time (variables, with defaults), and how many steps ask first.
    `damaged` lists skill files that can't be used, with the reason (get_skill can't open those)."""
    return {
        "skills": [
            {k: s[k] for k in ("name", "task", "hosts", "steps", "variables", "asks", "learnedFrom", "minutesSaved")}
            for s in api("GET", "/skills")
        ],
        "damaged": api("GET", "/skills/damaged"),
    }


def get_skill(name: str) -> dict:
    """One skill's steps in plain words, its variables, and which steps wait for the person's OK."""
    s = api("GET", f"/skills/{name}")
    return {
        "name": s["name"],
        "task": s.get("task"),
        "sites": s.get("allowedHosts"),
        "variables": s["variables"],
        "steps": [
            {
                "n": i,
                "description": st.get("description"),
                "asksFirst": bool(st.get("needsApproval")),
                "value": None if st.get("secret") else st.get("value"),
            }
            for i, st in enumerate(s["steps"], 1)
        ],
    }


def run_skill(name: str, values: dict[str, str] | None = None, show_browser: bool = False) -> dict:
    """Run a skill now in the background. `values` sets its variables (others use their defaults).
    Steps that send, pay, delete or publish wait for the person's OK in the dashboard or Telegram.
    Use list_runs or walaa_status afterwards to see how it went."""
    return api("POST", "/runs", json={"skill": name, "values": values or {}, "show": show_browser, "source": "claude-desktop"})


def list_runs(limit: int = 10) -> dict:
    """The latest runs of skills and blocs, newest first, each with its kind: name, status (done, failed, waiting, stopped, running), when, and where it stopped. get_run shows one in full."""
    limit = max(1, min(limit, 50))
    out = [
        {
            "kind": "skill",
            "id": r["id"],
            "name": r["skill"],
            "status": r["status"],
            "startedAt": r.get("startedAt"),
            "error": r.get("error"),
            "stoppedAt": r.get("stoppedAt"),
        }
        for r in api("GET", "/runs", params={"limit": limit})
    ]
    out += [
        {
            "kind": "bloc",
            "id": r["id"],
            "name": r["bloc"],
            "status": r.get("status"),
            "startedAt": r.get("startedAt"),
            "error": r.get("error"),
            "stoppedAt": {"line": r.get("line")} if r.get("status") != "done" else None,
        }
        for r in api("GET", "/blocs/runs", params={"limit": limit})
    ]
    out = sorted(out, key=lambda r: r.get("startedAt") or "", reverse=True)[:limit]
    return {"runs": out, "count": len(out)}


def get_run(run_id: str, kind: str = "") -> dict:
    """One run of a skill or a bloc (its id from list_runs or run_bloc): status, its messages, the error, the line or step where it stopped, and the question it is waiting on. Only the person can answer that question, in the dashboard or Telegram."""
    tries = [kind] if kind in ("skill", "bloc") else ["bloc", "skill"]
    for k in tries:
        try:
            r = api("GET", f"/blocs/runs/{run_id}" if k == "bloc" else f"/runs/{run_id}")
        except WalaaError as err:
            if err.code == "not_found" and len(tries) > 1:
                continue
            raise
        if k == "bloc":
            waiting = r.get("waiting")
            return {
                "kind": "bloc",
                "id": r.get("id"),
                "name": r.get("bloc"),
                "status": r.get("status"),
                "startedAt": r.get("startedAt"),
                "endedAt": r.get("endedAt"),
                "messages": (r.get("lines") or [])[-60:],
                "result": r.get("result"),
                "error": r.get("error"),
                "line": r.get("line"),
                "waitingForYourOK": waiting and {"question": waiting.get("question"), "line": waiting.get("line")},
            }
        return {
            "kind": "skill",
            "id": r["id"],
            "name": r["skill"],
            "status": r["status"],
            "startedAt": r.get("startedAt"),
            "endedAt": r.get("endedAt"),
            "steps": r.get("steps"),
            "error": r.get("error"),
            "stoppedAt": r.get("stoppedAt"),
            "waitingForYourOK": r.get("waiting"),
        }
    raise WalaaError(f'No run called "{run_id}"', "not_found")


def list_schedules() -> dict:
    """Everything that runs on its own: scheduled skills (cron, values) and blocs with a `when` line, each with its kind and next run."""
    skills = [{"kind": "skill", **s} for s in api("GET", "/schedules")["schedules"]]
    blocs = [
        {
            "kind": "bloc",
            "name": b["name"],
            "when": b.get("when"),
            "cron": b["cron"],
            "nextRun": b.get("nextRun"),
            "ok": b.get("ok"),
            "warnings": b.get("warnings", []),
        }
        for b in api("GET", "/blocs")
        if b.get("cron")
    ]
    return {"schedules": skills + blocs, "count": len(skills) + len(blocs)}


def schedule_skill(name: str, cron: str, values: dict[str, str] | None = None) -> dict:
    """Run a skill on a schedule. `cron` has 5 fields in the computer's local time, e.g. "0 9 * * 1-5" for weekdays at 09:00.
    Confirm the time with the person first. The computer and Walaa server must be on at that time."""
    return api("POST", "/schedules", json={"skill": name, "cron": cron, "values": values or {}})


def remove_schedule(schedule_id: str) -> dict:
    """Remove a schedule by its id (from list_schedules)."""
    return api("DELETE", f"/schedules/{schedule_id}")


def suggestions() -> list:
    """Things Walaa noticed from its own data: skills run by hand often (could be scheduled), skills failing, recordings ready to become skills."""
    return api("GET", "/insights")


def plan_new_task(task: str, sites: list[str], minutes_by_hand: float | None = None, when: str = "") -> dict:
    """Prepare a new task to teach Walaa. `sites` are hostnames like www.youtube.com: Walaa records only on them.
    The person then clicks the Walaa icon in Chrome (the task is filled in), does the task twice, and makes the skill."""
    return api("POST", "/teach", json={"task": task, "sites": sites, "minutes": minutes_by_hand, "when": when})


def list_recordings() -> list:
    """Recordings made with the Chrome extension, newest first, ready to become skills."""
    return api("GET", "/recordings")


def make_skill(recordings: list[str], name: str | None = None) -> dict:
    """Make a skill from one or two recordings of the same task (ids from list_recordings). Two recordings let Walaa learn which values change."""
    s = api("POST", "/skills", json={"recordings": recordings, "name": name, "ai": False})
    return get_skill(s["name"])


def save_find_results(
    query: str,
    results: list[dict],
    summary: str = "",
    best_pick_url: str | None = None,
    best_pick_why: str | None = None,
    tips: list[str] | None = None,
    budget: str = "",
    location: str = "",
    needs: str = "",
) -> dict:
    """Save a list of offers you found on the web into Walaa's Find page.
    Each result: title, url (http/https), price (number or null), currency, price_text, seller, location,
    rating (out of 5 or null), reviews (count or null), condition, fits (one sentence), notes (warnings or null).
    Only include offers from pages you actually found."""
    found = api(
        "POST",
        "/finds/save",
        json={
            "query": query,
            "results": results,
            "summary": summary,
            "best_pick_url": best_pick_url,
            "best_pick_why": best_pick_why,
            "tips": tips or [],
            "budget": budget,
            "location": location,
            "needs": needs,
        },
    )
    return {"saved": found["id"], "results": len(found["results"]), "open": f"http://localhost:4317/app/find/{found['id']}"}


def list_finds() -> list:
    """Searches saved in Walaa's Find page."""
    return api("GET", "/finds")


def lang_bloc_reference() -> str:
    """How to write lang-bloc, Walaa's small text language for the person's own automations. Read it before save_bloc."""
    return api("GET", "/blocs/reference")["reference"]


def list_blocs() -> list:
    """The person's lang-bloc scripts: name, title, schedule, inputs, last run, and any error."""
    return api("GET", "/blocs")


def get_bloc(name: str) -> dict:
    """One lang-bloc script's text and check result."""
    return api("GET", f"/blocs/{name}")


def save_bloc(name: str, text: str) -> dict:
    """Save a lang-bloc script (name: lowercase letters, digits, dashes). Check the result: fix any error it reports.
    Show the person the script before saving one that sends, pays or deletes."""
    return api("PUT", f"/blocs/{name}", json={"text": text})


TOOL_FIELDS = ("name", "title", "about", "ready", "why", "partly", "kind")
ACTION_FIELDS = ("name", "about", "params", "required", "risky", "on", "example")


def list_tools(details: bool = False) -> list:
    """Walaa's tools (YouTube, web, browser, spreadsheets…): whether each is ready (and why not, or what works only in part), its actions and the values they take. details=true adds everything the dashboard shows (icons, accounts…)."""
    tools = api("GET", "/tools")["tools"]
    if details:
        return tools
    out = []
    for t in tools:
        short = {k: t.get(k) for k in TOOL_FIELDS if t.get(k) not in (None, "")}
        if t.get("key"):
            short["key"] = {k: t["key"].get(k) for k in ("label", "required", "set")}
        short["actions"] = [{k: a.get(k) for k in ACTION_FIELDS} for a in t["actions"]]
        out.append(short)
    return out


def use_tool(tool: str, action: str, values: dict | None = None, raw: bool = False) -> dict:
    """Use one of Walaa's tools, e.g. tool="youtube", action="search", values={"query": "top 10 anime 2026", "count": 10},
    or tool="sheet", action="add_row", values={"sheet": "anime", "title": "…", "link": "…"} (every other value is a column).
    Answers come back with their useful fields only; raw=true gives the service's whole answer.
    Actions marked risky can't be used from here."""
    return api("POST", f"/tools/{tool}/{action}", json={"values": values or {}, "raw": raw})


def resume_run(run_id: str, show_browser: bool = True) -> dict:
    """Go on with a run that stopped or failed (its id from list_runs), from the step where it stopped.
    Steps that need the person's OK still wait for them."""
    return api("POST", f"/runs/{run_id}/resume", json={"show": show_browser, "source": "claude-desktop"})


def run_bloc(name: str, inputs: dict[str, str] | None = None) -> dict:
    """Start a saved lang-bloc script in the background. It returns the run's id: get_run(id) shows how it goes (messages, result, error, a question waiting for the person)."""
    return api("POST", f"/blocs/{name}/run", json={"inputs": inputs or {}, "source": "claude-desktop"})


def try_bloc(text: str, inputs: dict[str, str] | None = None) -> dict:
    """Try a lang-bloc script once before saving or running it: steps that only read (a sheet, a page, a search)
    run for real; every step that sends, posts, pays, deletes or changes something is NOT done, and is listed with the
    question Walaa would ask the person. Returns status, steps (did: read, tells, asks, would), error and line."""
    return api("POST", "/blocs/try", json={"text": text, "inputs": inputs or {}})


READ_ONLY = [
    walaa_status,
    list_skills,
    get_skill,
    list_runs,
    get_run,
    list_schedules,
    suggestions,
    list_recordings,
    list_finds,
    lang_bloc_reference,
    list_blocs,
    get_bloc,
    list_tools,
    try_bloc,
]
ACTIONS = [
    use_tool,
    resume_run,
    run_skill,
    schedule_skill,
    remove_schedule,
    plan_new_task,
    make_skill,
    save_find_results,
    save_bloc,
    run_bloc,
]


def build():
    from mcp.server.mcpserver import MCPServer
    from mcp_types import ToolAnnotations

    server = MCPServer("Walaa", instructions=INSTRUCTIONS)
    for fn in READ_ONLY:
        server.tool(annotations=ToolAnnotations(read_only_hint=True))(fn)
    for fn in ACTIONS:
        server.tool(annotations=ToolAnnotations(read_only_hint=False, destructive_hint=fn is remove_schedule))(fn)
    return server


def main():
    build().run()
