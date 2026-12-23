"""Search the web by a picture: where it appears, and pictures like it — Google Cloud Vision.

This is Google's official Vision API (Web Detection), with your own API key (Tools → Image
search; the first 1000 pictures a month are free). Walaa never automates google.com.

A picture from one of your folders is sent to Google to be searched, so that asks you first;
a picture already on the web (an https:// address) doesn't. What comes back is a list you can
review: each row has its title, the page or picture address, a thumbnail (image) and its kind:
"same" (the same picture), "part" (a crop or part of it), "like" (looks like it) or "page"
(a page that shows it)."""

import base64

import httpx

from walaa.core.addresses import url as address  # web addresses: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, number, register

KEY = "vision_key"
MAX_IMAGE = 10_000_000
TIMEOUT = httpx.Timeout(60.0, connect=10.0)


def _key() -> str:
    from walaa.core import vault

    return (vault.get(KEY) or "").strip()


def ready() -> tuple[bool, str]:
    if not _key():
        return False, "paste a Google Cloud Vision API key here (Cloud Console → APIs → Cloud Vision API → Credentials)"
    return True, ""


def image_of(values: dict) -> dict:
    if values.get("path"):
        from walaa.tools import files

        p = files.resolve(values["path"])
        if p.is_dir() or p.stat().st_size > MAX_IMAGE:
            raise ToolError(f"give one picture of at most {MAX_IMAGE // 1_000_000} MB")
        if p.suffix.lower() not in files.IMAGES:
            raise ToolError(f"{p.name} isn't a picture")
        return {"content": base64.b64encode(p.read_bytes()).decode("ascii")}
    url = str(values.get("url") or "").strip()
    if not url.startswith("https://"):
        raise ToolError("give a picture: path = a file of your folders, or url = its https:// address")
    from walaa.find.websearch import public_url

    if not public_url(url):
        raise ToolError("that picture's address isn't a public web address")
    return {"source": {"imageUri": url}}


def question(values: dict) -> str:
    return f"Send the picture {values.get('path')} to Google Cloud Vision to find it on the web?"


def similar(values: dict) -> dict:
    return web_detection(image_of(values), number(values.get("count"), 20, 1, 50))


def web_detection(image: dict, count: int = 20) -> dict:
    """Google's Web Detection for one picture ({"content": base64} or {"source": {"imageUri": …}})."""
    if not _key():
        raise ToolError("add your Google Cloud Vision key first, in Tools → Image search")
    body = {"requests": [{"image": image, "features": [{"type": "WEB_DETECTION", "maxResults": count}]}]}
    try:
        r = httpx.post(address("google.vision"), params={"key": _key()}, json=body, timeout=TIMEOUT)
        data = r.json()
    except (httpx.HTTPError, ValueError) as e:
        raise ToolError(f"Google Cloud Vision didn't answer: {type(e).__name__}") from e
    if r.status_code >= 300:
        why = (data.get("error") or {}).get("message", "") if isinstance(data, dict) else ""
        raise ToolError(f"Google Cloud Vision said no ({r.status_code}){': ' + why if why else ''}")
    answer = (data.get("responses") or [{}])[0]
    if answer.get("error"):
        raise ToolError(f"Google Cloud Vision couldn't read it: {answer['error'].get('message', '')}")
    web = answer.get("webDetection") or {}
    results, seen = [], set()

    def add(kind, url, title="", image=""):
        if url and url not in seen and url.startswith("http"):
            seen.add(url)
            results.append({"title": title or url.rsplit("/", 1)[-1][:80], "url": url, "image": image or url, "kind": kind})

    for m in web.get("fullMatchingImages") or []:
        add("same", m.get("url"))
    for m in web.get("partialMatchingImages") or []:
        add("part", m.get("url"))
    for page in web.get("pagesWithMatchingImages") or []:
        pic = ((page.get("fullMatchingImages") or page.get("partialMatchingImages") or [{}])[0]).get("url", "")
        add("page", page.get("url"), str(page.get("pageTitle") or "").replace("<b>", "").replace("</b>", ""), pic)
    for m in web.get("visuallySimilarImages") or []:
        add("like", m.get("url"))
    guess = ((web.get("bestGuessLabels") or [{}])[0]).get("label", "")
    words = [e.get("description") for e in web.get("webEntities") or [] if e.get("description")][:10]
    for i, row in enumerate(results, 1):
        row["rank"] = i
    return {"summary": guess, "guess": guess, "words": words, "count": len(results), "results": results[: count * 3]}


register(
    Tool(
        "images",
        "Image search",
        "Find where a picture is on the web and pictures like it, with Google Cloud Vision (official API, your key).",
        ready,
        key={
            "name": KEY,
            "label": "Google Cloud Vision API key",
            "help": "https://cloud.google.com/vision/docs/setup",
        },
    ).add(
        Action(
            "similar",
            "search the web by a picture: the same picture, parts of it, pictures like it and pages that show it",
            {
                "path": "a picture of your folders, like pictures/cat.png (asks you first: it goes to Google)",
                "url": "or a picture's https:// address",
                "count": "how many of each kind (20)",
            },
            similar,
            needs_ok=lambda v: bool(v.get("path")),
            question=question,
        )
    )
)
