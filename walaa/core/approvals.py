"""Pending approvals: questions a run asks when nobody is at the keyboard.

A run that reaches an "asks you first" step creates one here and waits, with the
browser still open, until someone decides (approve / skip / stop) or it expires.
Each approval is one file in data/approvals/, so the server, the runner and the
command line can all use it at the same time."""

import json
import secrets
import time
from datetime import UTC, datetime, timedelta

from walaa import APPROVALS
from walaa.core.store import read_json, write_json

DECISIONS = ("approve", "skip", "stop")
STATUS_OF = {"approve": "approved", "skip": "skipped", "stop": "stopped"}


class NotPending(Exception):
    pass


class PasswordNeeded(Exception):
    """Approving this one needs the owner's password typed again (a command on a server)."""


def now() -> datetime:
    return datetime.now(UTC)


def path_of(approval_id: str):
    if not approval_id.isalnum():
        raise KeyError(approval_id)
    return APPROVALS / f"{approval_id}.json"


def create(
    skill: str,
    step: int,
    total: int,
    description: str,
    reason: str = "",
    values: dict | None = None,
    source: str = "",
    timeout_s: float = 3600,
    run: str | None = None,
    review: tuple[str, object] | None = None,
    owner_only: bool = False,
    show_me: dict | None = None,
) -> dict:
    """A question waiting for a person. With review=(title, value), the person also sees the
    value laid out (review.py) and may change it before approving."""
    while True:
        approval_id = secrets.token_hex(4)
        if not path_of(approval_id).exists():
            break
    created = now()
    approval = {
        "id": approval_id,
        "status": "pending",
        "skill": skill,
        "step": step,
        "total": total,
        "description": description,
        "reason": reason,
        "values": values or {},
        "source": source,
        "createdAt": created.isoformat(timespec="seconds"),
        "expiresAt": (created + timedelta(seconds=timeout_s)).isoformat(timespec="seconds"),
        "decidedAt": None,
        "decidedBy": None,
    }
    if owner_only:
        from walaa.core import accounts

        approval["ownerOnly"] = True  # e.g. an SSH command: members can't answer it
        if accounts.has_accounts():
            approval["stepUp"] = True  # and approving it needs the owner's password again
    if show_me:
        # "show me this step": you do it in Walaa's browser, approve = "I did it" (showme.py)
        approval["showMe"] = {"kind": show_me["kind"], "why": str(show_me.get("why") or "")[:300]}
        if show_me.get("url"):  # where to show it in Chrome instead (the extension opens it)
            approval["showMe"]["url"] = str(show_me["url"])[:2000]
            approval["showMe"]["hosts"] = [str(h) for h in show_me.get("hosts") or []][:20]
    if run:
        approval["run"] = run  # the bloc run asking (so the editor shows its own questions)
    if review is not None:
        from walaa.core import review as reviews

        title, value = review
        approval["review"] = reviews.prepare(title, value)
        approval["original"] = json.loads(json.dumps(value, ensure_ascii=False, default=str))
    write_json(path_of(approval_id), approval)
    return approval


def get(approval_id: str) -> dict | None:
    try:
        return read_json(path_of(approval_id))
    except KeyError:
        return None


def shown_in_chrome(approval_id: str, steps: list, elsewhere: int = 0) -> dict:
    """What you showed in Chrome for a "show me" question (the extension recorded it), then
    the question is answered: "I did it". The run reads the steps and learns from them."""
    approval = get(approval_id)
    if approval is None:
        raise KeyError(approval_id)
    if not approval.get("showMe"):
        raise ValueError("this question isn't a “show me”")
    if approval["status"] != "pending":
        raise NotPending(approval["status"])
    approval["shownInChrome"] = {"steps": steps, "elsewhere": int(elsewhere)}
    write_json(path_of(approval_id), approval)
    return decide(approval_id, "approve", by="chrome")


def list_all(status: str | None = None) -> list:
    APPROVALS.mkdir(parents=True, exist_ok=True)
    items = [read_json(f) for f in APPROVALS.glob("*.json")]
    items = [a for a in items if a and (status is None or a["status"] == status)]
    return sorted(items, key=lambda a: a["createdAt"])


def _close(approval_id: str, status: str, by: str) -> dict:
    approval = get(approval_id)
    if approval is None:
        raise KeyError(approval_id)
    if approval["status"] != "pending":
        raise NotPending(f"already {approval['status']}")
    approval.update(status=status, decidedAt=now().isoformat(timespec="seconds"), decidedBy=by)
    write_json(path_of(approval_id), approval)
    return approval


def decide(approval_id: str, decision: str, by: str = "cli", edited=None, password_checked: bool = False) -> dict:
    """Approve, skip or stop. For a review, `edited` is what the person left (checked
    against what was shown); approving without it keeps the value as it was. A question with
    "stepUp" is approved only after the server checked the owner's password again
    (password_checked); skipping or stopping it never needs one."""
    if decision not in DECISIONS:
        raise ValueError(f"decision must be one of {', '.join(DECISIONS)}")
    if decision == "approve" and not password_checked:
        asked = get(approval_id)
        if asked and asked.get("stepUp"):
            raise PasswordNeeded("approve it in the Walaa app: it needs your password")
    if edited is not None:
        approval = get(approval_id)
        if approval is None:
            raise KeyError(approval_id)
        if "review" not in approval:
            raise ValueError("there is nothing to change in this question")
        if decision == "approve":
            from walaa.core import review as reviews

            try:
                result = reviews.clean(approval["original"], edited)
            except reviews.ReviewError as err:
                raise ValueError(str(err)) from None
            if approval["status"] != "pending":
                raise NotPending(f"already {approval['status']}")
            approval["result"] = result
            write_json(path_of(approval_id), approval)
    return _close(approval_id, STATUS_OF[decision], by)


def outcome(approval_id: str):
    """What a decided review gives back: the edited value, or the value as it was."""
    a = get(approval_id) or {}
    return a["result"] if "result" in a else a.get("original")


def public(approval: dict) -> dict:
    """An approval as the dashboard sees it (without the original value it is checked against)."""
    return {k: v for k, v in approval.items() if k not in ("original", "result")}


def wait(approval_id: str, poll_s: float = 1.0, sleep=time.sleep, clock=now) -> str:
    """Block until the approval is decided. Returns approve / skip / stop, or
    "expired" when nobody answered in time."""
    while True:
        approval = get(approval_id)
        if approval is None:
            return "stop"  # the file was deleted: treat it as a no
        status = approval["status"]
        if status != "pending":
            return {v: k for k, v in STATUS_OF.items()}.get(status, "stop")
        if clock() >= datetime.fromisoformat(approval["expiresAt"]):
            try:
                _close(approval_id, "expired", "timeout")
                return "expired"
            except NotPending:
                continue  # decided at the last moment: read it again
        sleep(poll_s)
