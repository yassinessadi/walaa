"""Find by picture, live and step by step (the page drives it, a few cards at a time):

1. describe: the model that thinks (local, Claude or Gemini) says what kind of thing the picture
   shows and writes a few web searches you can change. Pictures of people are not searched for.
2. candidates: your search engine runs those searches (all at once) and gives the results.
3. check: one result at a time (the page asks for a few together, as many as you chose): its
   photo is compared with yours (CLIP or YOLO vectors) and the model that sees (ONNX, YOLO, the
   local model, Claude or Gemini) finds the things in it. The page may first have your Chrome
   (the extension) open the result's page for its real photo and price.
4. finish: the results, closest first, and the similarity map, saved like any picture search.

Vectors are kept in memory while the search runs, so finishing doesn't fetch anything again."""

import threading
import time
from datetime import UTC, datetime

from walaa.core.store import read_json, write_json
from walaa.find import bypicture
from walaa.tools.registry import ToolError

KINDS = ("auto", "product", "place", "plant or animal", "thing")  # never people: no face search
SEE = {"onnx": "onnx", "ultralytics": "ultralytics", "local": "ollama", "claude": "claude", "gemini": "gemini"}
MAX_SEARCHES = 6
MAX_SESSIONS = 20
MAX_PARTS = 6  # things in one photo compared one by one
MIN_PART = 0.08  # a thing smaller than this share of the side is too small to compare
_LOCK = threading.Lock()
SESSIONS: dict[str, dict] = {}  # pid -> {"q", "engine", "v": {url: vector}, "at"}

DESCRIBE_SCHEMA = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": ["product", "place", "plant or animal", "thing", "person"]},
        "summary": {"type": "string"},
        "searches": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["kind", "summary", "searches"],
}


def models() -> dict:
    """What can think (describe the picture), what can see (find the things in each photo) and what
    compares pictures, as ready on this PC (Claude and Gemini need their key in Settings)."""
    from walaa.find import imagesearch
    from walaa.tools import pictures

    ready = bypicture.engines()
    think = pictures.lookers()
    see = [n for n in ("onnx", "ultralytics") if n in ready["objects"]] + think
    return {
        "think": think,
        "see": see,
        "compare": ready["vectors"],
        "kinds": list(KINDS),
        "webSearch": bool(ready.get("webSearch")),
        "imageSources": imagesearch.sources(),
    }


def _box(box) -> tuple | None:
    """The part you picked (fractions 0..1), or None for the whole picture."""
    if not box:
        return None
    try:
        x1, y1, x2, y2 = (round(min(1.0, max(0.0, float(v))), 3) for v in box)
    except (TypeError, ValueError):
        raise ToolError("the part to look for is four numbers between 0 and 1") from None
    if x2 - x1 < 0.02 or y2 - y1 < 0.02:
        raise ToolError("that part is too small")
    return (x1, y1, x2, y2)


def picture(pid: str, box=None):
    """The file to look at: your picture, or the part you picked (cut out once, kept beside it)."""
    b = _box(box)
    if b is None:
        return bypicture.source_of(pid)
    target = bypicture.folder_of(pid) / ("part-" + "-".join(f"{v:.3f}" for v in b) + ".png")
    return target if target.exists() else bypicture._crop(pid, b, target.name)


LEARN_SCHEMA = {
    "type": "object",
    "properties": {"learned": {"type": "string"}, "searches": {"type": "array", "items": {"type": "string"}}},
    "required": ["searches"],
}


def learn(pid: str, thinker: str, titles: list[str], tried: list[str], words: str = "", box=None) -> dict:
    """{learned, searches}: from the pictures you kept, better searches that weren't done yet (the
    model that thinks looks at your picture and their titles; without one, the words they share)."""
    from walaa.tools import pictures

    titles = [" ".join(str(t).split())[:160] for t in titles if str(t).strip()][:8]
    done = {str(t).lower() for t in tried}
    if not titles:
        return {"learned": "", "searches": []}
    if thinker in pictures.lookers():
        task = (
            "These are titles of web pictures that look most like this one:\n- "
            + "\n- ".join(titles)
            + "\nSearches already done: "
            + "; ".join(sorted(done))
            + "\nSay in one sentence what you learned about this thing (learned), then write up to 3 new, more "
            "exact searches for it (a brand, a model name or number, a better word) that weren't done. Never a "
            "person's name."
        )
        got = pictures.look_with(thinker, picture(pid, box), task, LEARN_SCHEMA, max_tokens=300)
        return {
            "learned": str(got.get("learned") or "")[:300],
            "searches": bypicture._clean_queries(got.get("searches"), done, 3),
        }
    found = bypicture._keywords(titles, words, done)
    return {"learned": f"The closest pictures share: {found[0]}" if found else "", "searches": found}


def describe(pid: str, thinker: str, kind: str = "auto", words: str = "", box=None) -> dict:
    """{kind, summary, searches}: what the picture (or the part you picked) shows and how to search
    for it. A thing a person wears or holds is searched for; a portrait isn't (no face search)."""
    from walaa.tools import pictures

    if thinker not in pictures.lookers():
        raise ToolError("choose a model that thinks: a local vision model (Ollama), or Claude or Gemini in Settings")
    if kind not in KINDS:
        raise ToolError("the kind is one of: " + ", ".join(KINDS))
    hint = "" if kind == "auto" else f" It is a {kind}."
    task = (
        "Find the main thing in this picture that someone would want to find on the web: a product, "
        "clothes, shoes, a bag, a place, a plant, an animal, a car, food, art. When a person is in it, the "
        "thing is what they wear or hold, never who they are. Say its kind (person only when the picture is "
        "a portrait: a face or a person with nothing else to look for), describe the thing in one sentence "
        "(summary: kind, brand, model, colour, material, style; never a person's name or looks), and write "
        f"up to {MAX_SEARCHES} different web searches to find this exact thing or very close ones (searches: "
        "the exact name, a plain description, other words people use, other languages)." + hint
    )
    if words:
        task += f" The person adds: {words[:300]}"
    got = pictures.look_with(thinker, picture(pid, box), task, DESCRIBE_SCHEMA, max_tokens=500)
    said = str(got.get("kind") or "thing")
    if said == "person" and kind == "auto":
        raise ToolError(
            "this looks like a portrait: Walaa doesn't search the web for people from their photo. Looking "
            "for what they wear or hold? Draw a box around it, or choose Product or Something else"
        )
    searches = bypicture._clean_queries(got.get("searches"), set(), MAX_SEARCHES)
    if words and words.lower() not in {s.lower() for s in searches}:
        searches.insert(0, words[:120])
    return {
        "kind": kind if kind != "auto" else (said if said in KINDS else "thing"),
        "summary": str(got.get("summary") or "")[:300],
        "searches": searches[:MAX_SEARCHES],
    }


def candidates(queries: list[str], count: int = 24, http=None) -> list[dict]:
    """The results of your searches (all at once), with a picture first; at most 3 from one site."""
    queries = bypicture._clean_queries(queries, set(), MAX_SEARCHES)
    if not queries:
        raise ToolError("add at least one search")
    rows: list[dict] = []
    bypicture._web_round(queries, rows, set(), {}, 0, max(6, count // max(1, len(queries)) + 2), http)
    rows.sort(key=lambda r: not r.get("image"))  # results with a picture can be compared at once
    keep = ("title", "url", "image", "description", "query", "match")
    return [{k: r[k] for k in keep if r.get(k)} for r in rows[: max(1, min(count, 60))]]


def _key(pid: str, box=None) -> str:
    b = _box(box)
    return pid if b is None else f"{pid}|{b}"


def _session(pid: str, engine: str = "auto", box=None) -> dict:
    """Your picture's vector (or the part's you picked), and the vectors of what was compared."""
    key = _key(pid, box)
    with _LOCK:
        s = SESSIONS.get(key)
        if s is not None:
            s["at"] = time.time()
            return s
    name, vector = bypicture._vectors(engine)
    q = vector(picture(pid, box)) if vector else None
    with _LOCK:
        if len(SESSIONS) >= MAX_SESSIONS:
            del SESSIONS[min(SESSIONS, key=lambda k: SESSIONS[k]["at"])]
        s = SESSIONS.setdefault(key, {"q": q, "engine": name, "vector": vector, "v": {}, "at": time.time()})
    return s


def _parts(data: bytes, objects: list[dict], vector, q) -> list[tuple[int, float]]:
    """[(index, score)]: each thing found in the photo, cut out and compared with your picture (a
    shop photo with the thing among others still counts when the thing itself is alike)."""
    if not objects or not bypicture._pillow():
        return []
    import io

    from PIL import Image

    out = []
    with Image.open(io.BytesIO(data)) as im:
        im = im.convert("RGB")
        w, h = im.size
        for k, o in enumerate(objects[:MAX_PARTS]):
            try:
                x1, y1, x2, y2 = (min(1.0, max(0.0, float(v))) for v in o["box"])
            except (KeyError, TypeError, ValueError):
                continue
            if x2 - x1 < MIN_PART or y2 - y1 < MIN_PART:
                continue
            buf = io.BytesIO()
            im.crop((round(x1 * w), round(y1 * h), round(x2 * w), round(y2 * h))).save(buf, "PNG")
            try:
                v = bypicture._vector_of(buf.getvalue(), vector)
            except Exception:  # noqa: BLE001 - one part that can't be read
                continue
            out.append((k, round(float(v @ q), 3)))
    return out


def check(pid: str, item: dict, see: str = "", engine: str = "auto", http=None, parts: bool = True, box=None) -> dict:
    """One result: {score, objects, image}. image is the photo compared (the page's real one when the
    extension read it, else the search's picture, else its thumbnail). With parts, each thing the
    model that sees finds is compared too: score is the best of the whole photo and its things
    (whole keeps the whole photo's, best says which thing)."""
    bypicture.source_of(pid)  # a picture that is there
    s = _session(pid, engine, box)
    out: dict = {"score": None, "objects": [], "image": ""}
    raw = item.get("page") if isinstance(item.get("page"), dict) else {}
    if raw and not raw.get("error"):
        from walaa.find import productpage

        landed = str(raw.get("landed") or item.get("url") or "")
        page = productpage.clean({k: str(v)[:600] for k, v in raw.items() if k != "text"}, landed)
        out["page"] = page  # the same checks as pages read by Walaa: https photo, a real price, 3-letter currency
        item = {**item, "photo": page.get("photo", "")}
    # the page's real photo first; else the thumbnail (light and quick, enough to compare), else the picture
    order = (item.get("photo"), item.get("thumb"), item.get("image"))
    photos = [u for u in order if isinstance(u, str) and u.startswith("http")]
    data = None
    for u in dict.fromkeys(photos):
        data = bypicture._fetch(u, bypicture.MAX_THUMB, http)
        if data:
            out["image"] = u
            break
    if not data:
        out["why"] = "no picture to compare"
        return out
    if s["vector"] is not None and s["q"] is not None:
        try:
            v = bypicture._vector_of(data, s["vector"])
        except Exception:  # noqa: BLE001 - a picture that can't be read
            v = None
        if v is not None:
            row = {"_v": v}
            bypicture._score([row], s["q"])
            out["score"] = row["score"]
            with _LOCK:
                s["v"][str(item.get("url") or out["image"])] = v
    seer = bypicture._seer(SEE.get(see, "auto")) if see else None
    if seer is not None:
        try:
            out["objects"] = seer[1](data)
        except Exception as e:  # noqa: BLE001 - the card goes on without boxes
            out["why"] = f"{bypicture.SEERS.get(seer[0], seer[0])} couldn't see it ({type(e).__name__})"
    if parts and out["objects"] and s["vector"] is not None and s["q"] is not None:
        scored = _parts(data, out["objects"], s["vector"], s["q"])
        for k, sc in scored:
            out["objects"][k]["score"] = sc
        if scored:
            k, best = max(scored, key=lambda t: t[1])
            out["whole"] = out["score"]
            if out["score"] is None or best > out["score"]:
                out["score"], out["best"] = best, k
    return out


def finish(pid: str, request: dict, items: list[dict]) -> dict:
    """Save the checked results, closest first, with the similarity map (from the vectors of check)."""
    folder = bypicture.folder_of(pid)
    meta = read_json(folder / "picture.json", {}) or {}
    with _LOCK:
        s = SESSIONS.get(_key(pid, request.get("box"))) or {}
    vs = s.get("v") or {}
    keep = ("title", "url", "image", "description", "query", "score", "price", "currency", "stock", "brand", "objects")
    rows = []
    for it in items[:200]:
        r = {"where": "web", "match": "web picture", **{k: it[k] for k in keep if it.get(k) not in (None, "")}}
        if it.get("read"):
            r["read"] = True
        v = vs.get(str(it.get("url") or it.get("image") or ""))
        if v is not None:
            r["_v"] = v
        rows.append(r)
    rows.sort(key=lambda r: (r.get("score") is None, -(r.get("score") or 0)))
    you = {"image": f"/finds/picture/{pid}/image", "name": meta.get("name")}
    q = s.get("q")
    graph = (
        bypicture.similarity_map(you, rows, q) if q is not None and any("_v" in r for r in rows) else {"nodes": [], "links": []}
    )
    found = {
        "id": pid,
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
        "request": {
            k: request.get(k)
            for k in ("words", "kind", "think", "see", "atOnce", "tries", "close", "searches", "pages", "sources", "box")
        },
        "picture": {**meta, "image": you["image"]},
        "engine": s.get("engine"),
        "query": (request.get("searches") or [""])[0],
        "summary": str(request.get("summary") or "")[:300],
        "live": True,
        "results": bypicture._ranked(rows),
        "map": graph,
    }
    write_json(folder / "result.json", found)
    return found
