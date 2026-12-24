"""Send an email from your Gmail, through Google's official Gmail API: always with your yes.

It uses your Google account (Tools → Accounts), with one permission only, gmail.send:
Walaa can send mail as you but can't read your mailbox. Every email shows you who it goes to,
its subject, its text and its attachment, and waits for your yes; with nobody to answer it waits.
An attachment must be a file in one of your folders (Tools → Files), at most 20 MB."""

import base64
import mimetypes
import re
from email.message import EmailMessage
from email.utils import getaddresses

import httpx

from walaa.core import connections
from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, register

EMAIL = re.compile(r"[^@\s<>,;\"]+@[^@\s<>,;\"]+\.[A-Za-z]{2,}")
MAX_TO = 20
MAX_ATTACH = 20_000_000
TIMEOUT = httpx.Timeout(60.0, connect=10.0)


def ready() -> tuple[bool, str]:
    return connections.has("google", (connections.GMAIL_SEND,))


def addresses(value) -> list[str]:
    items = value if isinstance(value, list) else [value]
    out = []
    for _, addr in getaddresses([str(x) for x in items if x]):
        addr = addr.strip()
        if not EMAIL.fullmatch(addr):
            raise ToolError(f"“{addr or value}” isn't an email address")
        out.append(addr)
    if not out:
        raise ToolError("who is it for? give an email address in “to”")
    if len(out) > MAX_TO:
        raise ToolError(f"at most {MAX_TO} people at a time")
    return list(dict.fromkeys(out))


def _text(v) -> str:
    if isinstance(v, str):
        return v
    from walaa.blocs.lang import to_text

    return to_text(v)


def shown(v) -> str:
    """The addresses as they will be sent (the same parsing as message()), or the raw text if they don't parse."""
    try:
        return ", ".join(addresses(v))
    except ToolError:
        return ", ".join(str(x) for x in (v if isinstance(v, list) else [v]))


def question(values: dict) -> str:
    to = shown(values.get("to"))
    # every address the email goes to is in the question: Cc was left out, so it could go to someone unseen
    cc = f"\nCc: {shown(values.get('cc'))}" if values.get("cc") else ""
    attach = f"\nAttached: {values.get('attach')}" if values.get("attach") else ""
    body = _text(values.get("text") or "")
    body = body if len(body) <= 800 else body[:800] + "…"
    return f"Send this email from your Gmail?\nTo: {to}{cc}\nSubject: {values.get('subject') or '(none)'}{attach}\n\n{body}"


def message(values: dict) -> EmailMessage:
    msg = EmailMessage()
    msg["To"] = ", ".join(addresses(values.get("to")))
    if values.get("cc"):
        msg["Cc"] = ", ".join(addresses(values.get("cc")))
    subject = str(values.get("subject") or "").strip().replace("\r", " ").replace("\n", " ")
    msg["Subject"] = subject[:250]
    msg.set_content(_text(values.get("text") or ""))
    if values.get("attach"):
        from walaa.tools import files

        p = files.resolve(values["attach"])
        if p.is_dir() or p.stat().st_size > MAX_ATTACH:
            raise ToolError(f"attach one file of at most {MAX_ATTACH // 1_000_000} MB")
        kind = (mimetypes.guess_type(p.name)[0] or "application/octet-stream").split("/", 1)
        msg.add_attachment(p.read_bytes(), maintype=kind[0], subtype=kind[1], filename=p.name)
    return msg


def send(values: dict) -> dict:
    msg = message(values)
    try:
        token = connections.access_token("google", (connections.GMAIL_SEND,))
    except connections.AccountError as e:
        raise ToolError(str(e)) from None
    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")
    try:
        r = httpx.post(
            address("google.gmail_send"),
            json={"raw": raw},
            headers={"Authorization": f"Bearer {token}"},
            timeout=TIMEOUT,
        )
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise ToolError(f"Gmail didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        why = (data.get("error") or {}).get("message") if isinstance(data.get("error"), dict) else ""
        raise ToolError(f"Gmail said no ({r.status_code}){': ' + why if why else ''}")
    return {"sent": True, "id": data.get("id"), "to": msg["To"], "subject": msg["Subject"]}


register(
    Tool(
        "gmail",
        "Gmail",
        "Send an email from your Gmail (official API, send only: it can't read your mail). Every email waits for your yes.",
        ready,
        account=("google", (connections.GMAIL_SEND,)),
    ).add(
        Action(
            "send",
            "send an email, with a file of your folders attached if you like",
            {
                "to": "the email address (or a list)",
                "subject": "its subject",
                "text": "what it says",
                "attach": "a file to attach, like docs/report.docx (optional)",
                "cc": "copy to (optional)",
            },
            send,
            required=("to", "subject"),
            risky=True,
            question=question,
        )
    )
)
