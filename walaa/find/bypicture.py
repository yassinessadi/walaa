"""Find by picture: give a picture (a file of your folders, one you drop in the page, or a web
address), pick one thing in it if you like, add words ("but red, under 500"), and Walaa looks for
it where you chose:

- in your folders: pictures that look like it (CLIP or YOLO vectors, on this PC);
- on the web, privately: the local vision model names it and your search engine (SearXNG or
  Brave, from Settings) finds pages; never google.com;
- on the web with Google Cloud Vision (official API, your key): the same picture, parts of it,
  look-alikes and pages that show it. The picture goes to Google, so the app asks you first.

Then every result with a picture is compared with yours (the thumbnails are fetched from their
public addresses, kept in memory only), so the closest come first, and the similarity map links
the pictures that look alike. Pictures you give are kept with the search in
data/finds/pictures/<id>/, and go to the trash with it."""

import base64
import io
import re
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

import httpx

from walaa import __version__
from walaa.core.store import read_json, to_trash, write_json
from walaa.find.finder import FINDS
from walaa.tools.registry import ToolError

PICS = FINDS / "pictures"
ID = re.compile(r"^[0-9]{14}-[0-9a-f]{6}$")
MAX_IMAGE = 10_000_000
MAX_THUMB = 3_000_000
MAX_THUMBS = 30
MAX_FOLDER = 300
KINDS = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif"}
TIMEOUT = httpx.Timeout(8.0, connect=5.0)
# Says what is asking, with the project's public page (Wikimedia and others refuse a bare name).
USER_AGENT = f"Walaa/{__version__} (+https://github.com/yassinessadi/walaa)"


def _step(text: str):
    from walaa.find import jobs

    jobs.step(text)


def folder_of(pid: str) -> Path:
    if not ID.match(pid or ""):
        raise ToolError("there's no such picture search")
    return PICS / pid


def source_of(pid: str) -> Path:
    for f in sorted(folder_of(pid).glob("source.*")):
        return f
    raise ToolError("that picture is gone: give it again")


def _sniff(data: bytes) -> tuple[str, int, int]:
    """Without Pillow: the kind from the file's first bytes, and the size when the header says it."""
    import struct

    if data[:8] == b"\x89PNG\r\n\x1a\n" and len(data) >= 24:
        w, h = struct.unpack(">II", data[16:24])
        return ".png", w, h
    if data[:6] in (b"GIF87a", b"GIF89a") and len(data) >= 10:
        w, h = struct.unpack("<HH", data[6:10])
        return ".gif", w, h
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg", 0, 0
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp", 0, 0
    raise ToolError("that isn't a picture Walaa can read (JPG, PNG, WEBP or GIF)")


def _pillow() -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec("PIL") is not None
    except (ImportError, ValueError):
        return False


def _check_picture(data: bytes) -> str:
    """The picture's kind, after Pillow opened it: a file that only says it is a picture is refused.
    Without Pillow (it comes with the picture engines), its first bytes must say which kind it is."""
    if not _pillow():
        return _sniff(data)[0]
    from PIL import Image

    try:
        with Image.open(io.BytesIO(data)) as im:
            im.verify()
            fmt = (im.format or "").lower()
    except Exception:  # noqa: BLE001 - anything Pillow can't read
        raise ToolError("that isn't a picture Walaa can read (JPG, PNG, WEBP or GIF)") from None
    ext = {"jpeg": ".jpg", "png": ".png", "webp": ".webp", "gif": ".gif", "mpo": ".jpg"}.get(fmt)
    if not ext:
        raise ToolError("give a JPG, PNG, WEBP or GIF picture")
    return ext


def _fetch(url: str, limit: int, http=None) -> bytes | None:
    """A picture from a public web address (never this computer or the home network), or None."""
    from walaa.find.websearch import public_url

    if not url or not public_url(url):
        return None
    client = http or httpx
    try:
        with client.stream("GET", url, timeout=TIMEOUT, follow_redirects=False, headers={"User-Agent": USER_AGENT}) as r:
            if r.status_code != 200 or not r.headers.get("content-type", "").startswith("image/"):
                return None
            data = b""
            for chunk in r.iter_bytes():
                data += chunk
                if len(data) > limit:
                    return None
            return data
    except httpx.HTTPError:
        return None


def take(upload: str = "", name: str = "", url: str = "", path: str = "", http=None) -> dict:
    """Keep the picture to search with: dropped in the page (base64), from a web address, or a
    file of your folders. Returns its search id and where the page can show it."""
    if path:
        from walaa.tools import files

        p = files.resolve(path)
        if p.is_dir() or p.suffix.lower() not in files.IMAGES or p.stat().st_size > MAX_IMAGE:
            raise ToolError("give one picture of your folders, at most 10 MB")
        data = p.read_bytes()
    elif upload:
        try:
            data = base64.b64decode(upload.split(",", 1)[-1], validate=True)
        except ValueError:
            raise ToolError("that file didn't arrive whole: try again") from None
    elif url:
        data = _fetch(url.strip(), MAX_IMAGE, http) or b""
        if not data:
            raise ToolError("Walaa couldn't get a picture at that address (a public https:// picture, at most 10 MB)")
    else:
        raise ToolError("give a picture: drop one in, paste its address, or pick one of your folders")
    if len(data) > MAX_IMAGE:
        raise ToolError("that picture is bigger than 10 MB")
    ext = _check_picture(data)
    pid = datetime.now(UTC).strftime("%Y%m%d%H%M%S") + "-" + secrets.token_hex(3)
    folder = folder_of(pid)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / f"source{ext}").write_bytes(data)
    if _pillow():
        from PIL import Image

        with Image.open(folder / f"source{ext}") as im:
            width, height = im.size
    else:
        width, height = _sniff(data)[1:]
    given = {"name": (name or path or url)[:200], "from": "folder" if path else "url" if url else "upload"}
    write_json(folder / "picture.json", {**given, "width": width, "height": height})
    return {"id": pid, "width": width, "height": height, "image": f"/finds/picture/{pid}/image", **given}


# ------------------------------------------------------------------ engines


def engines() -> dict:
    """Which engines are ready for each part: vectors (look-alikes), naming (the local model), Google."""
    from walaa.core import settings as _s
    from walaa.tools import images, pictures

    checked = {n: pictures.engine_ready(n) for n in pictures.ENGINES}
    ready = {n: ok for n, (ok, _) in checked.items()}
    return {
        "whyNot": {n: why for n, (ok, why) in checked.items() if not ok and n != "ollama"},
        "vectors": [n for n in ("onnx", "ultralytics") if ready.get(n)],
        "naming": bool(ready.get("ollama")),
        "objects": [n for n in ("onnx", "ultralytics", "ollama") if ready.get(n)]
        + [n for n in ("claude", "gemini") if _s.api_key(n)],  # only when chosen (the picture leaves)
        "words": bool(ready.get("onnx")),  # only CLIP puts words and pictures in one space
        "webSearch": bool(_s.search_engine()),
        "google": bool(images._key()),
        "folders": sorted(_folders()),
    }


def _folders() -> dict:
    from walaa.tools import files

    return files.folders()


# Vectors of your folders' pictures, kept while Walaa runs: a second search of the same folder is quick.
VECTORS: dict[tuple, object] = {}
MAX_VECTORS = 20_000
_VLOCK = threading.Lock()


def cached(vector, engine: str, f: Path):
    st = f.stat()
    key = (engine, str(f), st.st_size, st.st_mtime_ns)
    with _VLOCK:
        v = VECTORS.get(key)
    if v is None:
        v = vector(f)
        with _VLOCK:
            if len(VECTORS) >= MAX_VECTORS:
                VECTORS.clear()
            VECTORS[key] = v
    return v


def _vectors(engine: str):
    """A function picture -> unit vector, for the engine asked (auto: CLIP, else YOLO), or None."""
    from walaa.tools import pictures

    ready = engines()["vectors"]
    if engine in ("onnx", "ultralytics") and engine not in ready:
        raise ToolError(f"{engine} isn't ready: press Install in Tools → Pictures on this PC")
    pick = engine if engine in ready else (ready[0] if ready else None)
    if pick == "onnx":
        return "onnx", pictures.clip_picture
    if pick == "ultralytics":
        return "ultralytics", pictures.yolo_vector
    return None, None


def objects(pid: str, engine: str = "auto") -> list[dict]:
    """The things in the picture, each with its box as fractions of the picture (to pick one)."""
    from walaa.tools import pictures

    p = source_of(pid)
    ready = engines()["objects"]
    pick = engine if engine in ready else next((n for n in ("onnx", "ultralytics", "ollama") if n in ready), None)
    # never Claude unless chosen: "auto" stays on this computer
    if pick is None:
        raise ToolError(
            "to find the things in a picture, get onnx or ultralytics ready in Tools → Pictures on this PC, "
            "or a local vision model in Ollama"
        )
    kept = folder_of(pid) / "objects.json"  # a picture's things are found once (a local model is slow)
    saved = read_json(kept, {}) or {}
    if isinstance(saved.get(pick), list):
        return saved[pick]
    if pick in ("ollama", "claude", "gemini"):  # boxes come as fractions, with a search for each thing
        boxes = {"ollama": pictures.ollama_boxes, "claude": pictures.claude_boxes, "gemini": pictures.gemini_boxes}[pick](p)
        out = sorted(boxes, key=lambda o: -(o["box"][2] - o["box"][0]) * (o["box"][3] - o["box"][1]))
        write_json(kept, {**saved, pick: out})
        return out
    found = pictures.onnx_detect(p) if pick == "onnx" else pictures.yolo_detect(p)
    meta = read_json(folder_of(pid) / "picture.json", {}) or {}
    w, h = meta.get("width") or 1, meta.get("height") or 1
    out = []
    for o in found:
        if not o.get("box"):
            continue
        x1, y1, x2, y2 = o["box"]
        box = [max(0.0, x1 / w), max(0.0, y1 / h), min(1.0, x2 / w), min(1.0, y2 / h)]
        out.append({"label": o["label"], "confidence": o.get("confidence"), "box": [round(v, 4) for v in box]})
    out = sorted(out, key=lambda o: -(o["box"][2] - o["box"][0]) * (o["box"][3] - o["box"][1]))[:20]
    write_json(kept, {**saved, pick: out})
    return out


def _crop(pid: str, box, name: str = "part.png") -> Path:
    """The part of the picture you picked (fractions 0..1), saved next to it."""
    if not _pillow():
        raise ToolError("to look for one part of a picture, press Install for ONNX in Tools → Pictures on this PC")
    from PIL import Image

    p = source_of(pid)
    try:
        x1, y1, x2, y2 = (min(1.0, max(0.0, float(v))) for v in box)
    except (TypeError, ValueError):
        raise ToolError("the part to look for is four numbers between 0 and 1") from None
    if x2 - x1 < 0.02 or y2 - y1 < 0.02:
        raise ToolError("that part is too small")
    with Image.open(p) as im:
        w, h = im.size
        part = im.convert("RGB").crop((round(x1 * w), round(y1 * h), round(x2 * w), round(y2 * h)))
        target = folder_of(pid) / name
        part.save(target)
    return target


# ------------------------------------------------------------------ the search


def _name_it(p: Path, words: str) -> tuple[str, str]:
    """The local vision model says what it is and writes the search: (query, what it is)."""
    from walaa.tools import pictures

    a = pictures.ask_picture(
        p,
        "Write the best web search (query, a few words: brand, model, name, kind of thing, colour) to find this exact "
        "thing to buy or learn about online, and one sentence on what it is (summary)."
        + (f" The person adds: {words}" if words else ""),
        {"type": "object", "properties": {"query": {"type": "string"}, "summary": {"type": "string"}}, "required": ["query"]},
        max_tokens=200,
    )
    return str(a.get("query") or "").strip()[:200], str(a.get("summary") or "").strip()[:300]


def _onnx_words(p: Path, words: str) -> tuple[str, str, bool]:
    """The search from ONNX alone: your words and the names of what YOLO sees (no model, no prompt).
    The third value is True when a person is in it: then nothing is searched (no people search)."""
    from walaa.tools import pictures

    _step("ONNX looks at it (YOLO)")
    try:
        found = sorted(pictures.onnx_detect(p), key=lambda o: -(o.get("confidence") or 0))
    except Exception as e:  # noqa: BLE001 - your words still work
        _step(f"ONNX couldn't read it ({type(e).__name__})")
        found = []
    seen = list(dict.fromkeys(o["label"] for o in found))[:3]
    if any(o["label"] == "person" for o in found):
        return "", "A person is in this picture", True
    if seen:
        _step(f"ONNX sees: {', '.join(seen)}")
    have = words.lower()
    query = " ".join([words, *(x for x in seen if x.lower() not in have)]).strip()[:200]
    return query, (f"ONNX sees: {', '.join(seen)}" if seen else ""), False


def _thumb_vectors(rows: list[dict], vector, http=None, each=None) -> None:
    """Fetch each result's picture (in memory, 8 at a time) and put its vector on the row; `each(row)`
    is called as soon as one is ready, so the page can re-sort while the others still come."""
    import tempfile

    todo = [r for r in rows if r.get("image", "").startswith("http") and not r.get("_tried")][:MAX_THUMBS]
    for r in todo:
        r["_tried"] = True
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(max_workers=8) as pool:
        waiting = {pool.submit(_fetch, r["image"], MAX_THUMB, http): (i, r) for i, r in enumerate(todo)}
        for done in as_completed(waiting):
            i, r = waiting[done]
            data = done.result()
            if not data:
                continue
            try:
                _check_picture(data)
                f = Path(tmp) / f"{i}.img"
                f.write_bytes(data)
                r["_v"] = vector(f)
            except Exception:  # noqa: BLE001 - one picture that can't be read doesn't stop the rest
                continue
            if each:
                each(r)


def _score(rows: list[dict], q, words_v=None):
    for r in rows:
        v = r.get("_v")
        if v is None:
            continue
        s = float(v @ q)
        if words_v is not None:
            s = 0.75 * s + 0.25 * (float(v @ words_v) + 0.55)  # words sit lower in CLIP: brought up to compare
        r["score"] = round(s, 3)


def similarity_map(query: dict, rows: list[dict], q) -> dict:
    """Nodes (your picture and each result with a picture) and links between the ones that look
    alike (each picture to its two closest, when close enough), and groups of look-alikes."""
    import numpy as np

    kept = [r for r in rows if r.get("_v") is not None][:80]
    vs = [q] + [r["_v"] for r in kept]
    m = np.stack(vs) @ np.stack(vs).T
    nodes = [{"id": "you", "kind": "you", "image": query["image"], "title": query.get("name") or "Your picture", "score": 1}]
    nodes += [
        {
            "id": f"r{i}",
            "kind": r["where"],
            "image": r.get("thumb") or r.get("image"),
            "title": r.get("title"),
            "url": r.get("url"),
            "score": r.get("score"),
        }
        for i, r in enumerate(kept)
    ]
    links, seen = [], set()
    for i in range(len(vs)):
        order = [j for j in np.argsort(-m[i]) if j != i][:2]
        for j in order:
            w = float(m[i, j])
            key = (min(i, j), max(i, j))
            if w >= 0.6 and key not in seen:
                seen.add(key)
                links.append({"a": nodes[key[0]]["id"], "b": nodes[key[1]]["id"], "w": round(w, 3)})
    # groups: pictures joined by close links (the same thing, or nearly)
    parent = list(range(len(vs)))

    def root(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for i in range(len(vs)):
        for j in range(i + 1, len(vs)):
            if m[i, j] >= 0.85:
                parent[root(i)] = root(j)
    names: dict[int, int] = {}
    for i, n in enumerate(nodes):
        n["group"] = names.setdefault(root(i), len(names))
    return {"nodes": nodes, "links": links}


def _ranked(rows: list[dict]) -> list[dict]:
    """Best look-alikes first (results not compared yet after them), without the vectors."""
    order = sorted(rows, key=lambda r: (r.get("score") is None, -(r.get("score") or 0)))
    return [{k: v for k, v in r.items() if not k.startswith("_")} for r in order]


class _Live:
    """Sends what has been found so far to the page (at most every 0.4 s, unless forced)."""

    def __init__(self, image: str):
        self.image, self.at = image, 0.0
        self.keep: dict = {}  # sent every time (the deep search's rounds)

    def __call__(self, rows: list[dict], force: bool = True, **extra):
        from walaa.find import jobs

        if not force and time.monotonic() - self.at < 0.4:
            return
        self.at = time.monotonic()
        jobs.live({"picture": self.image, "count": len(rows), "results": _ranked(rows)[:60], **self.keep, **extra})


MAX_ROUNDS = 3
PER_HOST = 3  # results kept from one site: a shop with 20 pages of the same thing doesn't fill the list
STOP = set(
    "the a an and or of for with to in on by at from new used best buy sale price free shipping online shop "
    "store official cheap top 2024 2025 2026 de la le les et pour avec du des en un une".split()
)
SEEN_SCHEMA = {
    "type": "object",
    "properties": {
        "what": {"type": "string"},
        "kind": {"type": "string"},
        "brand": {"type": "string"},
        "model": {"type": "string"},
        "colour": {"type": "string"},
        "material": {"type": "string"},
        "queries": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["what", "queries"],
}
LEARN_SCHEMA = {
    "type": "object",
    "properties": {"learned": {"type": "string"}, "queries": {"type": "array", "items": {"type": "string"}}},
    "required": ["queries"],
}


def _close(req: dict) -> float:
    """From how alike a result counts as close (you set it: Close match from, 50 to 99%)."""
    try:
        return max(0.5, min(0.99, float(req.get("close") or 70) / 100))
    except (TypeError, ValueError):
        return 0.7


def _host(url: str) -> str:
    from urllib.parse import urlsplit

    return urlsplit(url).netloc.lower().removeprefix("www.")


def _web_round(queries: list[str], rows, seen: set, hosts: dict, n: int, count: int, http=None) -> dict:
    """Run each search (and SearXNG's picture results), keep what is new: {query: how many new}."""
    from walaa.find.websearch import SearchError, engine_results

    found = dict.fromkeys(queries, 0)
    kinds = [("", "web")] + ([("images", "web picture")] if _searxng() else [])
    todo = [(query, category, label) for query in queries for category, label in kinds]

    def ask(job):
        query, category, _ = job
        try:
            return engine_results(query, http=http, category=category, limit=count * 2)
        except SearchError as e:
            return e

    # all at once (a round has up to 10 searches), then kept in the same order as asked
    with ThreadPoolExecutor(max_workers=max(1, min(6, len(todo)))) as pool:
        answers = list(pool.map(ask, todo))
    for (query, _category, label), got in zip(todo, answers, strict=True):
        if isinstance(got, SearchError):
            _step(f"The {label} search for “{query}” didn't work: {got}")
            continue
        for r in got:
            url, host = r.get("url", ""), _host(r.get("url", ""))
            if not url or url in seen or hosts.get(host, 0) >= PER_HOST:
                continue
            seen.add(url)
            hosts[host] = hosts.get(host, 0) + 1
            found[query] += 1
            rows.append(
                {
                    "where": "web",
                    "match": label,
                    "title": r.get("title", ""),
                    "url": url,
                    "image": r.get("image") or "",
                    "description": r.get("snippet", ""),
                    "query": query,
                    **({"round": n} if n else {}),
                }
            )
    return found


def _clean_queries(qs, tried: set, limit: int = 5) -> list[str]:
    out = []
    for q in qs or []:
        q = " ".join(str(q).split())[:120]
        if len(q) >= 3 and q.lower() not in tried and q.lower() not in {o.lower() for o in out}:
            out.append(q)
    return out[:limit]


def _keywords(titles: list[str], words: str, tried: set) -> list[str]:
    """Without a model: the words most of the closest results share make the next search."""
    from collections import Counter

    seen, first = Counter(), {}
    for t in titles:  # closest first: ties keep the order the words have in the closest titles
        for w in dict.fromkeys(re.findall(r"[^\W_]{3,}", t.lower())):
            if w not in STOP and not w.isdigit():
                seen[w] += 1
                first.setdefault(w, len(first))
    common = sorted((w for w, c in seen.items() if c >= 2), key=lambda w: (-seen[w], first[w]))[:4]
    if not common:
        return []
    return _clean_queries([" ".join([*common, words]).strip()], tried, 1)


def _deep(p, words, q, vector, words_v, rows, seen, hosts, rounds, req, publish, http=None):
    """Several rounds: look and plan searches, search, compare, learn from the closest, search again."""
    from walaa.tools import pictures

    count = max(1, min(int(req.get("count") or 12), 40))
    most = max(1, min(int(req.get("rounds") or 2), MAX_ROUNDS))
    naming = engines()["naming"]
    tried: set[str] = set()
    seen_thing: dict = {}
    summary, best = "", 0.0
    for n in range(1, most + 1):
        info: dict = {"n": n, "queries": {}, "learned": "", "best": None}
        if n == 1:
            queries = []
            if naming:
                _step("Round 1: the local model looks at your picture and plans the searches")
                try:
                    seen_thing = pictures.ask_picture(
                        p,
                        "Say what this is (what, one short phrase), its kind (product, place, plant, animal, art, "
                        "vehicle, food or other), and when you can see them its brand, model, colour and material. "
                        "Then write 4 different web searches to find this exact thing: the most exact name, a plain "
                        "description, one in Arabic and one in French." + (f" The person adds: {words}" if words else ""),
                        SEEN_SCHEMA,
                        max_tokens=400,
                    )
                except Exception as e:  # noqa: BLE001 - the words still work
                    _step(f"The local model didn't answer ({type(e).__name__})")
                seen_thing = {k: str(v)[:120] for k, v in (seen_thing or {}).items() if k != "queries" and v} | {
                    "queries": seen_thing.get("queries") if isinstance(seen_thing, dict) else []
                }
                queries = _clean_queries(seen_thing.pop("queries", []), tried)
                summary = seen_thing.get("what", "")
                info["saw"] = seen_thing
            if words and words.lower() not in {x.lower() for x in queries}:
                queries.insert(0, words)
            if not queries:
                _step("To search the web, add a few words (or get a local vision model in Ollama)")
                break
        else:
            close = sorted(
                (r for r in rows if r["where"] != "folder" and (r.get("score") or 0) >= _close(req)),
                key=lambda r: -(r.get("score") or 0),
            )[:6]
            if not close:
                rounds.append({**info, "queries": {}, "stop": "No close look-alikes to learn from: stopped"})
                publish(rows)
                break
            titles = [r["title"] for r in close if r.get("title")]
            queries, learned, answered = [], "", False
            if naming:
                _step(f"Round {n}: the local model learns from the {len(close)} closest look-alikes")
                try:
                    got = pictures.ask_picture(
                        p,
                        "These are titles of web results whose pictures look most like this one:\n- "
                        + "\n- ".join(titles)
                        + "\nSearches already done: "
                        + "; ".join(sorted(tried))
                        + "\nSay in one sentence what you learned about this thing (learned), then write up to 3 "
                        "new, more exact searches (a brand, a model name or number, a better word) that weren't done.",
                        LEARN_SCHEMA,
                        max_tokens=300,
                    )
                    learned = str(got.get("learned") or "")[:300]
                    queries = _clean_queries(got.get("queries"), tried, 3)
                    answered = True
                except Exception as e:  # noqa: BLE001
                    _step(f"The local model didn't answer ({type(e).__name__})")
            if not queries and not answered:  # no model: the words the closest share
                queries = _keywords(titles, words, tried)
                learned = learned or (f"The closest results share: {queries[0]}" if queries else "")
            info["learned"] = learned
            if not queries:
                rounds.append({**info, "queries": {}, "stop": "Nothing new to search for: stopped"})
                publish(rows)
                break
        tried |= {x.lower() for x in queries}
        info["queries"] = {x: None for x in queries}
        rounds.append(info)
        _step(f"Round {n}: searching for " + ", ".join(f"“{x}”" for x in queries))
        publish(rows, query=queries[0])
        info["queries"] = _web_round(queries, rows, seen, hosts, n, count, http)
        publish(rows, query=queries[0])
        if q is None:
            continue  # nothing to compare with: every round is planned from words only
        _step(f"Round {n}: comparing the new pictures with yours")
        publish(rows, query=queries[0], comparing=True)

        def scored(r, first=queries[0]):
            _score([r], q, words_v)
            publish(rows, force=False, query=first, comparing=True)

        _thumb_vectors([r for r in rows if r["where"] == "web"], vector, http, each=scored)
        _score([r for r in rows if r.get("round") == n], q, words_v)
        now = max((r.get("score") or 0 for r in rows if r["where"] == "web"), default=0.0)
        info["best"] = round(now, 3)
        info["better"] = now > best + 0.005
        publish(rows, query=queries[0])
        if n > 1 and not info["better"]:
            info["stop"] = "This round found nothing closer: stopped"
            publish(rows)
            break
        best = max(best, now)
    return (next(iter(rounds[0]["queries"]), "") if rounds and rounds[0]["queries"] else ""), summary, seen_thing


MAX_READ = 10


def _vector_of(data: bytes, vector):
    """A picture fetched into memory, as a vector (through a temporary file, removed at once)."""
    import tempfile

    _check_picture(data)
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "photo.img"
        f.write_bytes(data)
        return vector(f)


def _read_pages(rows, req, q, vector, words_v, publish, query="", http=None):
    """Open the closest results' pages (hidden, no cookies, read only) for the real photo, price,
    currency, stock and brand; the real photo is compared with yours and its score kept if closer.
    Watched: a card per page, live, and the things in each photo found by the engine you chose."""
    from concurrent.futures import wait

    from walaa.find import jobs, productpage
    from walaa.find.websearch import public_url

    most = max(1, min(int(req.get("readCount") or 6), MAX_READ))
    best = sorted(
        (r for r in rows if r["where"] != "folder" and r.get("url", "").startswith("http")),
        key=lambda r: (r.get("score") is None, -(r.get("score") or 0)),
    )
    pick = [r for r in best if public_url(r["url"])][:most]
    if not pick:
        return
    by_url = {r["url"]: r for r in pick}
    _step(f"Reading the {len(pick)} closest pages in a hidden browser (no cookies, nothing clicked)")
    publish(rows, query=query, reading=True)
    done = [0]
    watching = bool(req.get("watch"))
    see = _seer(str(req.get("seeWith") or "auto")) if watching else None
    screens: list[dict] = []  # the live view: a card per page read, newest first
    if watching:
        publish.keep["screens"] = screens
    mu = threading.RLock()  # pages come back on several threads at once
    seeing: list = []
    pool = ThreadPoolExecutor(max_workers=2 if see and see[0] == "ollama" else 4) if see else None

    def card(url):
        return next((s for s in screens if s["url"] == url), None)

    def look(url, shot, rect):
        with mu:
            screens.insert(0, {"url": url, "host": _host(url), "shot": _data_url(shot), "rect": rect, "state": "comparing"})
            del screens[MAX_SCREENS:]
            publish(rows, query=query, reading=True)

    def see_it(url, data):
        try:
            found = see[1](data)
        except Exception as e:  # noqa: BLE001 - the card goes on without boxes
            found = []
            _step(f"Couldn't see the things on {_host(url)} ({type(e).__name__})")
        with mu:
            s = card(url)
            if s is not None:
                s.update(objects=found, state="done")
            publish(rows, query=query, reading=True)

    def each(url, info):
        r = by_url.get(url)
        if r is None:
            return
        with mu:
            r["read"] = True
            for k in ("price", "currency", "stock", "brand"):
                if info.get(k):
                    r[k] = info[k]
            if info.get("title") and not r.get("title"):
                r["title"] = info["title"]
        photo = info.get("photo")
        mine = r.get("_q") if r.get("_q") is not None else q  # a thing's result: compared with that thing
        data = v = None
        if photo and (mine is not None or see):
            data = _fetch(photo, MAX_THUMB, http)  # the slow part: outside the lock
            if data and mine is not None:
                try:
                    v = _vector_of(data, vector)
                except Exception:  # noqa: BLE001 - a photo that can't be read: keep the thumbnail
                    v = None
        with mu:
            s = card(url)
            if v is not None:
                checked = {"_v": v}
                _score([checked], mine, None if r.get("_q") is not None else words_v)
                r["photoChecked"] = True
                r["image"] = photo
                if checked["score"] >= (r.get("score") or 0):
                    r["score"], r["_v"] = checked["score"], v
                if s is not None:
                    s["photoScore"] = checked["score"]
            elif photo and not r.get("image"):
                r["image"] = photo
            if s is not None:
                s.update(title=r.get("title", ""), price=r.get("price"), currency=r.get("currency"), stock=r.get("stock"))
                s["photo"] = photo or ""
                s["state"] = "seeing" if see and data else "done" if photo else "no photo"
            if s is not None and see and data:
                seeing.append(pool.submit(jobs.carry(see_it), url, data))
            done[0] += 1
            bits = [f"{r['price']:g} {r.get('currency', '')}".strip() if r.get("price") else "", r.get("stock") or ""]
            _step(f"Read {done[0]}/{len(pick)}: {_host(url)}" + (f" ({', '.join(b for b in bits if b)})" if any(bits) else ""))
            publish(rows, query=query, reading=True)

    try:
        got = productpage.read(
            list(by_url),
            each=jobs.carry(each),
            show=bool(req.get("window")),
            look=jobs.carry(look) if watching else None,
        )
    except Exception as e:  # noqa: BLE001 - no browser here, or it closed: the results stay as they were
        _step(f"Couldn't read the pages ({type(e).__name__}): the results stay as found")
        got = None
    if seeing:
        late = [f for f in seeing if not f.done()]
        if late:
            _step(f"Waiting for {SEERS[see[0]]} to see the last {len(late)} page(s)")
        wait(seeing, timeout=SEE_WAIT.get(see[0], 30))
        with mu:
            for s in screens:
                if s.get("state") == "seeing":
                    s["state"] = "done"
            publish(rows, query=query, reading=True)
    if pool:
        pool.shutdown(wait=False, cancel_futures=True)
    if got is not None:
        _ai_prices(got, by_url, publish, rows, query)


SEERS = {"onnx": "ONNX", "ultralytics": "YOLO", "ollama": "the local model", "claude": "Claude", "gemini": "Gemini"}
SEE_WAIT = {"onnx": 15, "ultralytics": 20, "ollama": 120, "claude": 60, "gemini": 60}  # seconds, after the last page


def _seer(want: str):
    """What finds the things in each page's photo, live: (name, see(data) -> [{label, box}]) or None.
    auto: ONNX or YOLO (fast); the local model and Claude only when chosen."""
    from walaa.tools import pictures

    ready = engines()["objects"]
    if want == "auto":
        want = next((n for n in ("onnx", "ultralytics") if n in ready), "")
    if want not in ready or not _pillow():
        return None

    def see(data: bytes) -> list[dict]:
        import tempfile

        from PIL import Image

        with Image.open(io.BytesIO(data)) as im:
            w, h = im.size
            with tempfile.TemporaryDirectory() as tmp:
                f = Path(tmp) / "photo.png"
                im.convert("RGB").save(f)
                if want in ("ollama", "claude", "gemini"):  # fractions already, with a name for each thing
                    found = {"ollama": pictures.ollama_boxes, "claude": pictures.claude_boxes, "gemini": pictures.gemini_boxes}[
                        want
                    ](f, 6)
                    return [{"label": o["label"], "name": o.get("name", ""), "box": o["box"]} for o in found]
                found = pictures.onnx_detect(f) if want == "onnx" else pictures.yolo_detect(f)
        out = []
        for o in found[:8]:
            if o.get("box"):
                x1, y1, x2, y2 = o["box"]
                out.append({"label": o["label"], "box": [round(x1 / w, 4), round(y1 / h, 4), round(x2 / w, 4), round(y2 / h, 4)]})
        return out

    return want, see


MAX_SCREENS = 8


def _data_url(jpeg: bytes) -> str:
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


MAX_AI_READ = 6
MAX_THINGS = 4  # "Every thing at once": the biggest things each get their own search


def _things(pid, req, vector, rows, seen, hosts, publish, count, http=None) -> list[dict]:
    """One search per thing in the picture, side by side: each thing is cut out, named, searched, and
    its results compared with that thing only. Returns the things, with their searches."""
    want = str(req.get("finder") or "auto")
    try:
        found = objects(pid, want)
    except ToolError as e:
        _step(f"Couldn't find the things in it: {e}")
        return []
    except Exception as e:  # noqa: BLE001 - the model is away or slow: search the whole picture
        _step(f"Couldn't find the things in it ({type(e).__name__})")
        return []
    found = [o for o in found if (o["box"][2] - o["box"][0]) * (o["box"][3] - o["box"][1]) < 0.97][:MAX_THINGS]
    if not found:
        _step("Walaa found no separate things in it")
        return []
    _step("Found " + ", ".join(o["label"] for o in found) + ": one search for each")
    naming = engines()["naming"]
    words = str(req.get("words") or "").strip()
    per = max(4, count // len(found) + 2)
    things = []
    for i, o in enumerate(found):
        thing = {"label": o["label"], "box": o["box"], "query": "", "count": 0}
        things.append(thing)
        part = None
        if _pillow():
            try:
                part = _crop(pid, o["box"], f"thing{i}.png")
                thing["image"] = f"/finds/picture/{pid}/thing{i}"
            except (ToolError, OSError):
                part = None
        query = o.get("name") or ""
        if not query and naming and part is not None:
            try:
                query = _name_it(part, words)[0]
            except Exception as e:  # noqa: BLE001 - the label still searches
                _step(f"The local model didn't name the {o['label']} ({type(e).__name__})")
        query = query or (f"{o['label']} {words}".strip() if words else o["label"])
        thing["query"] = query
        publish.keep["things"] = things
        _step(f"Thing {i + 1}/{len(found)}: searching for “{query}”")
        lane: list[dict] = []
        _web_round([query], lane, seen, hosts, 0, per, http)
        for r in lane:
            r["thing"] = i
        rows.extend(lane)
        thing["count"] = len(lane)
        publish(rows, query=query)
        if vector is None or part is None or not lane:
            continue
        qi = vector(part)
        for r in lane:
            r["_q"] = qi
        _step(f"Thing {i + 1}: comparing {min(len(lane), MAX_THUMBS)} pictures with the {o['label']}")

        def scored(r, qi=qi, query=query):
            _score([r], qi)
            publish(rows, force=False, query=query, comparing=True)

        _thumb_vectors(lane, vector, http, each=scored)
        _score(lane, qi)
        publish(rows, query=query)
    return things


def _ai_prices(got: dict, by_url: dict, publish, rows, query=""):
    """Pages without product data: the AI chosen in Settings reads their text for price and stock only."""
    from walaa.core import settings
    from walaa.find import productpage

    plain = [(u, i["text"]) for u, i in got.items() if i.get("text") and u in by_url][:MAX_AI_READ]
    if not plain:
        return
    if not settings.ai_ready():
        _step(f"{len(plain)} page(s) show no product data; an AI in Settings could read their price")
        return
    _step(f"The AI reads {len(plain)} page(s) that show no product data (price and stock only)")
    for url, text in plain:
        try:
            info = productpage.ai_read(url, text)
        except Exception as e:  # noqa: BLE001 - the AI is busy or away: keep what the page said
            _step(f"The AI couldn't read {_host(url)} ({type(e).__name__})")
            continue
        r = by_url[url]
        for k in ("price", "currency", "stock", "brand"):
            if info.get(k) and not r.get(k):
                r[k] = info[k]
        if info.get("price"):
            r["priceByAI"] = True
            _step(f"AI read {_host(url)}: {r['price']:g} {r.get('currency', '')}".strip())
        publish(rows, query=query, reading=True)


def search(pid: str, req: dict, http=None) -> dict:
    """The whole search, step by step (the page follows the steps live). Saved with the picture."""
    from walaa.tools import images, pictures

    folder = folder_of(pid)
    p = source_of(pid)
    meta = read_json(folder / "picture.json", {}) or {}
    words = str(req.get("words") or "").strip()[:300]
    count = max(1, min(int(req.get("count") or 12), 40))
    if req.get("box"):
        _step("Cutting out the part you picked")
        p = _crop(pid, req["box"])
    engine, vector = _vectors(str(req.get("engine") or "auto"))
    q = words_v = None
    if vector:
        _step(f"Reading your picture ({'CLIP' if engine == 'onnx' else 'YOLO'})")
        q = vector(p)
        if words and engine == "onnx":
            try:
                words_v = pictures.clip_words(f"a photo of {words}")
            except Exception as e:  # noqa: BLE001 - the picture still works without the words
                _step(f"Your words won't change the order ({e})")
    else:
        _step("No picture engine is ready, so results aren't sorted by look (Tools → Pictures on this PC → Install)")
    rows: list[dict] = []
    summary, query = "", ""
    publish = _Live(f"/finds/picture/{pid}/{'part' if req.get('box') else 'image'}")

    for name in req.get("folders") or []:
        _step(f"Looking through your folder {name}")
        if q is None:
            break
        try:
            pics = pictures.pictures_in({"folder": name, "limit": MAX_FOLDER})
        except ToolError as e:
            _step(f"Skipped {name}: {e}")
            continue
        scored = []
        for f in pics:
            try:
                scored.append(({"_v": cached(vector, engine, f)}, f))
            except Exception:  # noqa: BLE001 - a picture that can't be read is skipped
                continue
        for r, f in scored:
            shown = pictures.row(f)["path"]
            r.update(where="folder", title=f.name, url="", path=shown, image=f"/files/picture?path={quote(shown)}")
        part = [r for r, _ in scored]
        _score(part, q, words_v)
        rows += sorted(part, key=lambda r: -r.get("score", 0))[:count]
        publish(rows)

    seen: set[str] = set()
    hosts: dict[str, int] = {}
    rounds: list[dict] = []
    seen_thing: dict = {}
    things: list[dict] = []
    if req.get("web") and req.get("everything") and not req.get("box"):
        things = _things(pid, req, vector, rows, seen, hosts, publish, count, http)
    if things:
        query = things[0]["query"]
    elif req.get("web") and req.get("deep") and req.get("namer") != "onnx":
        publish.keep["rounds"] = rounds
        query, summary, seen_thing = _deep(p, words, q, vector, words_v, rows, seen, hosts, rounds, req, publish, http)
    elif req.get("web"):
        person = False
        if req.get("namer") == "onnx":
            query, summary, person = _onnx_words(p, words)
        elif engines()["naming"]:
            _step("The local model looks at it and writes the search")
            try:
                query, summary = _name_it(p, words)
            except Exception as e:  # noqa: BLE001 - the model is off or slow: the words still work
                _step(f"The local model didn't answer ({type(e).__name__})")
        if not query and words and not person:
            query = words
        if person:
            _step("There's a person in it: Walaa doesn't look for people on the web by their picture")
        elif query:
            _step(f"Searching the web for “{query}”")
            _web_round([query], rows, seen, hosts, 0, count, http)  # 0: not a deep search, no rounds
            publish(rows, query=query)
        else:
            _step("To search the web, add a few words (or get a local vision model in Ollama)")

    if req.get("google"):
        _step("Asking Google Cloud Vision (your key)")
        try:
            got = images.web_detection({"content": base64.b64encode(p.read_bytes()).decode("ascii")}, min(count * 2, 50))
            summary = summary or got.get("guess", "")
            for r in got["results"]:
                rows.append({"where": "google", "match": r["kind"], "title": r["title"], "url": r["url"], "image": r["image"]})
            publish(rows, query=query)
        except ToolError as e:
            _step(f"Google Cloud Vision: {e}")

    if q is not None:
        web = [r for r in rows if r["where"] != "folder" and r.get("_q") is None]
        if web:
            _step(f"Comparing {min(len(web), MAX_THUMBS)} pictures from the web with yours")

            def scored(r):
                _score([r], q, words_v)
                publish(rows, force=False, query=query, comparing=True)

            publish(rows, query=query, comparing=True)
            _thumb_vectors(web, vector, http, each=scored)
            _score(web, q, words_v)
    if req.get("read"):
        _read_pages(rows, req, q, vector, words_v, publish, query, http)
    rows.sort(key=lambda r: (r.get("score") is None, -(r.get("score") or 0)))
    you = {"image": f"/finds/picture/{pid}/{'part' if req.get('box') else 'image'}", "name": meta.get("name")}
    graph = similarity_map(you, rows, q) if q is not None else {"nodes": [], "links": []}
    results = _ranked(rows)
    found = {
        "id": pid,
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
        "request": {
            k: req.get(k)
            for k in (
                "words",
                "folders",
                "web",
                "deep",
                "rounds",
                "read",
                "readCount",
                "watch",
                "window",
                "google",
                "engine",
                "box",
                "everything",
                "finder",
                "seeWith",
                "close",
                "count",
            )
        },
        "picture": {**meta, "image": you["image"]},
        "engine": engine,
        "query": query,
        "summary": summary,
        "seen": seen_thing,
        "rounds": rounds,
        "things": things,
        "results": results,
        "map": graph,
    }
    write_json(folder / "result.json", found)
    return found


def _searxng() -> bool:
    from walaa.core import settings

    return settings.search_engine() == "searxng"


def get(pid: str) -> dict | None:
    return read_json(folder_of(pid) / "result.json", None)


def list_searches() -> list[dict]:
    if not PICS.is_dir():
        return []
    out = []
    for f in PICS.glob("*/result.json"):
        r = read_json(f, None)
        if isinstance(r, dict):
            title = r.get("summary") or r.get("query") or (r.get("picture") or {}).get("name") or "Picture search"
            out.append({"id": r["id"], "at": r["at"], "summary": title, "count": len(r.get("results") or [])})
    return sorted(out, key=lambda r: r["at"], reverse=True)


def remove(pid: str) -> bool:
    folder = folder_of(pid)
    if not folder.is_dir():
        return False
    to_trash(folder, "picture search", pid)
    return True


def image_file(pid: str, which: str) -> Path:
    """image, part (the box you drew) or thing0..thing5 (each thing of "Every thing at once")."""
    if which == "part" or re.fullmatch(r"thing[0-5]", which):
        p = folder_of(pid) / ("part.png" if which == "part" else f"{which}.png")
        if p.is_file():
            return p
    return source_of(pid)
