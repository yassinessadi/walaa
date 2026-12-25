"""Pictures on this PC: see, read, find, detect and compare pictures, free and without an API key.

You choose the engine in Tools → Pictures on this PC (each action can also pick one):

- "ollama": the local vision model you already run (qwen3.5, llava, gemma3, moondream…).
  Describes a picture, reads its text, finds pictures in your folders by words, lists what
  it sees, and searches the web for what's in it (through SearXNG, never google.com).
- "onnx": small open models run by onnxruntime on the CPU: YOLOv10n finds objects with
  their boxes; CLIP turns pictures into vectors to find look-alike pictures, or pictures
  that match words. About 165 MB, downloaded when you press Install.
- "ultralytics": the YOLO11 package (with PyTorch, about 1 GB): objects, segmentation (the
  outline of each object, and cut-outs saved to your folder) and look-alike pictures.

Nothing is installed or downloaded until the owner presses Install, and only the fixed list
below: packages from PyPI, model files from Hugging Face (checked against the hash it gives)
or Ultralytics' own GitHub releases. Pictures never leave this computer, except the words
of a web search. Only pictures inside the folders you allowed are read."""

import base64
import hashlib
import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

import httpx

from walaa.core.addresses import url as address  # model files: walaa/addresses.json, changed in Tools → Addresses
from walaa.tools.registry import Action, Tool, ToolError, number, register

ENGINES = {
    "ollama": {
        "title": "Ollama (your local model)",
        "about": "Describes pictures, reads their text, finds pictures by words and searches the web for what's in them.",
        "size": "nothing to install: pull a vision model, like ollama pull qwen3.5:4b",
        "packages": [],
        "files": [],
        "can": ["describe", "read", "find", "detect", "web"],
    },
    "onnx": {
        "title": "ONNX (light, on the CPU)",
        "about": "YOLOv10n finds objects with boxes; CLIP finds look-alike pictures and pictures that match words.",
        "size": "about 165 MB (onnxruntime, numpy, pillow, tokenizers and three models)",
        "packages": ["onnxruntime>=1.18", "numpy>=1.26", "pillow>=10", "tokenizers>=0.19"],
        # (its address in walaa/addresses.json, the file it becomes in data/models/)
        "files": [
            ("models.yolov10n", "yolov10n.onnx"),
            ("models.yolov10n_labels", "yolov10n.json"),
            ("models.clip_vision", "clip-vision.onnx"),
            ("models.clip_text", "clip-text.onnx"),
            ("models.clip_tokenizer", "clip-tokenizer.json"),
        ],
        "can": ["detect", "find", "similar", "web"],  # web: YOLO's names are the search, CLIP sorts by look
        "license": "YOLOv10: AGPL-3.0; CLIP: MIT",
    },
    "ultralytics": {
        "title": "Ultralytics YOLO11 (with PyTorch)",
        "about": "Objects with boxes, segmentation (each object's outline and cut-outs) and look-alike pictures.",
        "size": "about 1 GB (PyTorch) and 15 MB of models",
        "packages": ["ultralytics>=8.3", "pillow>=10"],
        "files": [
            ("models.yolo11n", "yolo11n.pt"),
            ("models.yolo11n_seg", "yolo11n-seg.pt"),
            ("models.yolo11n_cls", "yolo11n-cls.pt"),
        ],
        "can": ["detect", "segment", "similar"],
        "license": "AGPL-3.0",
    },
}
IMPORTS = {"onnx": ["onnxruntime", "numpy", "PIL", "tokenizers"], "ultralytics": ["ultralytics", "PIL"]}
MAX_IMAGE = 20_000_000
MAX_PICTURES = 500
TIMEOUT = httpx.Timeout(300.0, connect=10.0)
JOBS: dict[str, dict] = {}  # engine -> {"state": "installing"|"done"|"failed", "step", "error", "log"}
_LOCK = threading.Lock()
_MODELS: dict = {}  # loaded sessions and models, kept while the server runs


def models_dir() -> Path:
    from walaa import DATA

    return DATA / "models"


def _settings() -> dict:
    from walaa.core import settings

    return settings.load()["pictures"]


# ------------------------------------------------------------------ engines: ready? install


def _has(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


NO_RUNTIME = (
    "Windows is missing the Microsoft Visual C++ Redistributable that ONNX needs: install "
    "“Microsoft Visual C++ Redistributable (x64)” from Microsoft, then restart Walaa"
)
_LOADED: set[str] = set()


def _loads(module: str) -> str:
    """ "" if the package really loads (installed is not enough: onnxruntime also needs Microsoft's
    C++ runtime on Windows), else why it doesn't, in plain words."""
    if module in _LOADED:
        return ""
    try:
        importlib.import_module(module)
    except ImportError as err:
        return NO_RUNTIME if "DLL load failed" in str(err) else f"{module} doesn't load: press Install again"
    _LOADED.add(module)
    return ""


def vision_models(http=None) -> list[str]:
    """Ollama models that can see pictures (Ollama lists what each model can do)."""
    from walaa.ai.providers import reach
    from walaa.core import settings

    base = reach(settings.local_url()).rstrip("/").removesuffix("/v1")
    try:
        r = (http or httpx).get(f"{base}/api/tags", timeout=httpx.Timeout(5.0))
        r.raise_for_status()
        return sorted(m["name"] for m in r.json().get("models", []) if "vision" in (m.get("capabilities") or []))
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        return []


def ollama_model(http=None) -> str:
    chosen = str(_settings().get("model") or "").strip()
    return chosen or next(iter(vision_models(http)), "")


def engine_ready(name: str, http=None) -> tuple[bool, str]:
    if name == "ollama":
        if ollama_model(http):
            return True, ""
        return False, "start Ollama and pull a model that sees pictures (ollama pull qwen3.5:4b)"
    spec = ENGINES[name]
    missing = [m for m in IMPORTS[name] if not _has(m)]
    files = [f for *_, f in spec["files"] if not (models_dir() / f).exists()]
    if missing or files:
        return False, "press Install in Tools → Pictures on this PC"
    why = _loads("onnxruntime") if name == "onnx" else ""
    return (False, why) if why else (True, "")


def status(http=None) -> dict:
    engines = []
    for name, spec in ENGINES.items():
        ok, why = engine_ready(name, http)
        engines.append(
            {
                "name": name,
                **{k: spec[k] for k in ("title", "about", "size", "can")},
                "license": spec.get("license", ""),
                "ready": ok,
                "why": why,
                # installing again can't fix it: Windows needs Microsoft's C++ runtime first
                "needs": "vcredist" if why == NO_RUNTIME else "",
                "job": JOBS.get(name),
                "installable": bool(spec["packages"] or spec["files"]),
            }
        )
    return {
        "engine": _settings().get("engine") or "auto",
        "model": ollama_model(http),
        "visionModels": vision_models(http),
        "engines": engines,
    }


def choose(engine: str = "auto", model: str = "") -> dict:
    from walaa.core import settings

    if engine not in ("auto", *ENGINES):
        raise ToolError(f"there's no engine called {engine} (there are: auto, {', '.join(ENGINES)})")
    settings.update("pictures", engine=engine, model=str(model or "").strip()[:80])
    return status()


def _download(url: str, target: Path, sha256: str = ""):
    part = target.with_suffix(target.suffix + ".part")
    digest = hashlib.sha256()
    with httpx.stream("GET", url, follow_redirects=True, timeout=TIMEOUT) as r:
        if r.status_code >= 300:
            raise ToolError(f"couldn't download {target.name} ({r.status_code})")
        with part.open("wb") as out:
            for chunk in r.iter_bytes(1 << 20):
                out.write(chunk)
                digest.update(chunk)
    if sha256 and digest.hexdigest() != sha256:
        part.unlink(missing_ok=True)
        raise ToolError(f"{target.name} didn't match the file Hugging Face lists, so it wasn't kept")
    os.replace(part, target)


def hf_file(url: str) -> tuple[str, str] | None:
    """(repo, path) of a Hugging Face file address (…/owner/repo/resolve/main/onnx/model.onnx), else None."""
    hf = address("models.huggingface").rstrip("/")
    m = re.match(re.escape(hf) + r"/([\w.-]+/[\w.-]+)/resolve/[\w.-]+/(.+)$", url)
    return (m.group(1), m.group(2)) if m else None


def _hf_hashes(repo: str) -> dict:
    r = httpx.get(
        f"{address('models.huggingface').rstrip('/')}/api/models/{repo}", params={"blobs": "true"}, timeout=httpx.Timeout(30.0)
    )
    r.raise_for_status()
    return {s["rfilename"]: (s.get("lfs") or {}).get("sha256", "") for s in r.json().get("siblings", [])}


def _install(name: str, runner=subprocess.run, downloader=None):
    job = JOBS[name]
    spec = ENGINES[name]
    try:
        if spec["packages"]:
            job["step"] = "installing " + ", ".join(p.split(">")[0] for p in spec["packages"])
            done = runner(
                [sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *spec["packages"]],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=3600,
            )
            job["log"] = (done.stdout or "")[-2000:] + (done.stderr or "")[-2000:]
            if done.returncode != 0:
                raise ToolError("pip couldn't install it (see the log)")
            importlib.invalidate_caches()
        models_dir().mkdir(parents=True, exist_ok=True)
        hashes: dict[str, dict] = {}
        for name, local in spec["files"]:
            target = models_dir() / local
            if target.exists():
                continue
            job["step"] = f"downloading {local}"
            url, sha = address(name), ""
            on_hf = hf_file(url)
            if on_hf:  # Hugging Face lists each file's hash: the download must match it
                repo, path = on_hf
                if repo not in hashes:
                    hashes[repo] = _hf_hashes(repo)
                sha = hashes[repo].get(path, "")
            (downloader or _download)(url, target, sha)
        job.update(state="done", step="ready")
    except Exception as e:  # noqa: BLE001 (any failure is shown on the Tools page)
        job.update(state="failed", error=str(e) if isinstance(e, ToolError) else f"{type(e).__name__}: {e}"[:300])


def install(name: str, background: bool = True, **kw) -> dict:
    """Owner presses Install: pip-install the engine's fixed packages and download its fixed model files."""
    if name not in ENGINES or not (ENGINES[name]["packages"] or ENGINES[name]["files"]):
        raise ToolError(f"{name} has nothing to install")
    with _LOCK:
        if (JOBS.get(name) or {}).get("state") == "installing":
            return status()
        JOBS[name] = {"state": "installing", "step": "starting", "error": "", "log": "", "since": time.time()}
    if background:
        threading.Thread(target=_install, args=(name,), kwargs=kw, daemon=True).start()
    else:
        _install(name, **kw)
    return status()


# ------------------------------------------------------------------ pictures


def picture(values: dict, key: str = "path") -> Path:
    from walaa.tools import files

    p = files.resolve(values.get(key))
    if p.is_dir():
        raise ToolError(f"{files.shown(p)} is a folder: give one picture")
    if p.suffix.lower() not in files.IMAGES:
        raise ToolError(f"{p.name} isn't a picture")
    if p.stat().st_size > MAX_IMAGE:
        raise ToolError(f"{p.name} is bigger than {MAX_IMAGE // 1_000_000} MB")
    return p


def pictures_in(values: dict) -> list[Path]:
    from walaa.tools import files

    folder = files.resolve(values.get("folder"))
    if not folder.is_dir():
        raise ToolError(f"{files.shown(folder)} isn't a folder")
    limit = number(values.get("limit"), 100, 1, MAX_PICTURES)
    out = []
    for dirpath, dirnames, names in os.walk(folder):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for n in sorted(names):
            p = Path(dirpath) / n
            if p.suffix.lower() in files.IMAGES - {".svg", ".heic", ".avif"} and p.stat().st_size <= MAX_IMAGE:
                out.append(p)
                if len(out) >= limit:
                    return out
    return out


def row(p: Path, **extra) -> dict:
    from walaa.tools import files

    return {"name": p.name, "path": files.shown(p), "image": files.shown(p), "full": str(p), **extra}


def pick_engine(values: dict, action: str) -> str:
    """The engine asked for in this step, else the one chosen in Tools, else the first ready one that can."""
    wanted = str(values.get("engine") or _settings().get("engine") or "auto").strip().lower()
    if wanted != "auto":
        if wanted not in ENGINES:
            raise ToolError(f"there's no engine called {wanted} (there are: {', '.join(ENGINES)})")
        if action not in ENGINES[wanted]["can"]:
            others = [n for n, s in ENGINES.items() if action in s["can"]]
            raise ToolError(f"{ENGINES[wanted]['title']} can't {action}; use {' or '.join(others)}")
        ok, why = engine_ready(wanted)
        if not ok:
            raise ToolError(f"{ENGINES[wanted]['title']} isn't ready: {why}")
        return wanted
    for name, spec in ENGINES.items():
        if action in spec["can"] and engine_ready(name)[0]:
            return name
    others = [ENGINES[n]["title"] for n, s in ENGINES.items() if action in s["can"]]
    raise ToolError(f"to {action} pictures, get one of these ready in Tools → Pictures on this PC: {', '.join(others)}")


# ------------------------------------------------------------------ Ollama


def _small_bytes(p: Path) -> bytes:
    """Send at most about 1024 px to the local model when Pillow is here (it reads much faster)."""
    if _has("PIL"):
        from io import BytesIO

        from PIL import Image

        with Image.open(p) as im:
            im = im.convert("RGB")
            im.thumbnail((1024, 1024))
            buf = BytesIO()
            im.save(buf, "JPEG", quality=88)
            return buf.getvalue()
    return p.read_bytes()


def ask_picture(p: Path, task: str, schema: dict, model: str = "", http=None, max_tokens: int = 700) -> dict:
    from walaa.ai.core import AIUnavailable
    from walaa.ai.providers import local_request

    data = base64.b64encode(_small_bytes(p)).decode("ascii")
    kind = "jpeg" if _has("PIL") or p.suffix.lower() in (".jpg", ".jpeg") else p.suffix.lower().lstrip(".")
    content = [
        {"type": "text", "text": task},
        {"type": "image_url", "image_url": {"url": f"data:image/{kind};base64,{data}"}},
    ]
    system = "You look at one picture and answer only about what you see in it. Answer in the language of the question."
    try:
        out = local_request(system, content, schema=schema, http=http, max_tokens=max_tokens, model=model or ollama_model(http))
    except AIUnavailable as e:
        raise ToolError(f"the local model couldn't look at it: {e}") from e
    out.pop("_model", None)
    return out


def _describe(values: dict) -> dict:
    p = picture(values)
    q = str(values.get("question") or "").strip()
    schema = {
        "type": "object",
        "properties": {
            "summary": {"type": "string"},
            "things": {"type": "array", "items": {"type": "string"}},
            "text": {"type": "string"},
        },
        "required": ["summary", "things", "text"],
    }
    task = (q + "\n\n" if q else "") + (
        "Describe this picture in two or three sentences (summary), list the main things in it (things), "
        "and copy any text you can read in it exactly (text, empty if none)."
    )
    model = str(values.get("model") or "").strip()
    if model:  # one of the models Ollama says can see pictures, never just any name
        have = vision_models()
        if model not in have:
            raise ToolError(f"{model} isn't a local model that sees pictures (there are: {', '.join(have) or 'none'})")
    return {**row(p), **ask_picture(p, task, schema, model=model)}


def _read(values: dict) -> dict:
    p = picture(values)
    schema = {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}
    out = ask_picture(
        p, "Copy all the text you can read in this picture, line by line, exactly as written.", schema, max_tokens=1500
    )
    return {**row(p), "summary": out.get("text", ""), "text": out.get("text", "")}


def _ollama_find(values: dict, pics: list[Path], what: str) -> list[dict]:
    schema = {
        "type": "object",
        "properties": {"match": {"type": "boolean"}, "why": {"type": "string"}},
        "required": ["match", "why"],
    }
    out = []
    for p in pics:
        a = ask_picture(
            p, f"Does this picture show: {what}? Answer match true or false, and why in a few words.", schema, max_tokens=120
        )
        if a.get("match") is True:
            out.append(row(p, why=a.get("why", "")))
    return out


BOXES_SCHEMA = {
    "type": "object",
    "properties": {
        "objects": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "name": {"type": "string"},
                    "box": {"type": "array", "items": {"type": "number"}},
                },
                "required": ["label", "name", "box"],
            },
        }
    },
    "required": ["objects"],
}


def box_of(box) -> list[float] | None:
    """[x1, y1, x2, y2] as fractions of the picture, from fractions or thousandths (what the model is asked for)."""
    try:
        v = [float(x) for x in box][:4]
    except (TypeError, ValueError):
        return None
    if len(v) != 4 or min(v) < 0:
        return None
    scale = 1.0 if max(v) <= 1.0 else 1000.0
    x1, y1, x2, y2 = (min(1.0, x / scale) for x in v)
    x1, x2 = sorted((x1, x2))
    y1, y2 = sorted((y1, y2))
    if x2 - x1 < 0.03 or y2 - y1 < 0.03:
        return None
    return [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)]


BOXES_TASK = (
    "Find each separate main thing in this picture (up to 8; not the background). For each: label (one or two "
    "English words), name (a short web search to find that exact thing: brand, model, colour, kind) and box: "
    "[x1, y1, x2, y2] in thousandths of the picture's width and height (0 to 1000, top left is 0, 0)."
)


def ollama_boxes(p: Path, limit: int = 8) -> list[dict]:
    """The separate things in the picture, as your local vision model sees them: a label, a short web
    search (name) and a box as fractions. Boxes from a language model are rough: good to pick and crop."""
    return _boxes(ask_picture(p, BOXES_TASK, BOXES_SCHEMA, max_tokens=900), limit)


def claude_boxes(p: Path, limit: int = 8, client=None) -> list[dict]:
    """The same, by Claude (your key in Settings). The picture is sent to Anthropic: only when you ask."""
    return _boxes(look_with("claude", p, BOXES_TASK, BOXES_SCHEMA, client=client), limit)


def gemini_boxes(p: Path, limit: int = 8) -> list[dict]:
    """The same, by Gemini (your key in Settings). The picture is sent to Google: only when you ask."""
    return _boxes(look_with("gemini", p, BOXES_TASK, BOXES_SCHEMA), limit)


SEEING = "You look at one picture and answer only about what you see in it."
LOOKERS = {"local": "the local model", "claude": "Claude", "gemini": "Gemini"}


def lookers() -> list[str]:
    """The models that can look at a picture here: the local one (Ollama), and Claude or Gemini with a key."""
    from walaa.core import settings

    ready = ["local"] if engine_ready("ollama")[0] else []
    return ready + [n for n in ("claude", "gemini") if settings.api_key(n)]


def look_with(model: str, p: Path, task: str, schema: dict, max_tokens: int = 900, client=None) -> dict:
    """One model looks at the picture and answers in `schema`: local (Ollama, on this PC), claude or
    gemini (the picture is sent to Anthropic or Google: callers ask the person first)."""
    from walaa.ai.core import AIUnavailable

    if model == "local":
        return ask_picture(p, task, schema, max_tokens=max_tokens)
    data = base64.b64encode(_small_bytes(p)).decode("ascii")
    kind = "image/jpeg" if _has("PIL") or p.suffix.lower() in (".jpg", ".jpeg") else f"image/{p.suffix.lower().lstrip('.')}"
    try:
        if model == "claude":
            from walaa.ai.core import call_json, make_client

            content = [
                {"type": "image", "source": {"type": "base64", "media_type": kind, "data": data}},
                {"type": "text", "text": task},
            ]
            return call_json(make_client(client), SEEING, schema, content)
        if model == "gemini":
            from walaa.ai.providers import gemini_request

            parts = [{"inline_data": {"mime_type": kind, "data": data}}, {"text": task}]
            return gemini_request(SEEING, parts, schema)
    except AIUnavailable as e:
        raise ToolError(f"{LOOKERS[model]} couldn't look at it: {e}") from e
    raise ToolError(f"no such model: {model} (local, claude or gemini)")


def _boxes(a: dict, limit: int) -> list[dict]:
    out = []
    for o in a.get("objects") or []:
        box = box_of(o.get("box"))
        label = " ".join(str(o.get("label") or "").lower().split())[:40]
        if box and label:
            out.append({"label": label, "name": " ".join(str(o.get("name") or "").split())[:120], "box": box})
    return out[:limit]


def _ollama_detect(p: Path) -> list[dict]:
    schema = {
        "type": "object",
        "properties": {
            "objects": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"label": {"type": "string"}, "count": {"type": "integer"}},
                    "required": ["label", "count"],
                },
            }
        },
        "required": ["objects"],
    }
    a = ask_picture(p, "List each kind of object you see in this picture (label, in English) and how many.", schema)
    return [
        {"label": str(o.get("label", "")).lower(), "count": int(o.get("count") or 1)}
        for o in a.get("objects") or []
        if o.get("label")
    ]


def _web(values: dict) -> dict:
    """Find by picture (walaa/find/bypicture.py), the same search as Find for me → By picture: the local
    model names it, your search engine finds it (never google.com), the results are compared with
    your picture, and, when asked, the best pages are read for price and stock, and each thing of the
    picture gets its own search. Saved with the picture: the link opens it in the app."""
    from walaa.find import bypicture

    picture(values)  # one of your folders' pictures, and a picture
    hint = str(values.get("hint") or "").strip()[:300]
    count = number(values.get("count"), 10, 1, 30)
    try:
        engine = pick_engine(values, "web")
    except ToolError:
        if values.get("engine"):
            raise
        engine = ""  # nothing ready: the hint alone is searched
    onnx = engine == "onnx"  # no local model: ONNX names the things, nothing is too long for it
    given = bypicture.take(path=str(values["path"]))
    found = bypicture.search(
        given["id"],
        {
            "words": hint,
            "web": True,
            "deep": _yes(values.get("deep"), True) and not onnx,
            **({"namer": "onnx", "engine": "onnx"} if onnx else {}),
            "rounds": 2,
            "read": _yes(values.get("read"), False),
            "readCount": 6,
            "everything": _yes(values.get("everything"), False),
            "count": max(count, 12),
        },
    )
    keep = ("title", "url", "image", "score", "price", "currency", "stock", "brand", "thing")
    results = [
        {"rank": i, **{k: r[k] for k in keep if r.get(k) not in (None, "")}, "snippet": r.get("description", "")}
        for i, r in enumerate((r for r in found["results"] if r.get("url")), 1)
    ][:count]
    if onnx and found.get("summary") == "A person is in this picture":
        raise ToolError("there's a person in this picture: Walaa doesn't look for people on the web by their picture")
    if not found["query"] and not results:
        if onnx:
            raise ToolError('ONNX didn\'t recognise anything in it: add a hint = "a few words"')
        raise ToolError("nothing to search for: add a hint, or get a local vision model in Ollama")
    return {
        "summary": found.get("summary") or "",
        "query": found.get("query") or "",
        "count": len(results),
        "results": results,
        "things": [{"label": x["label"], "query": x["query"]} for x in found.get("things") or []],
        "link": f"/app/find?by=picture&picture={found['id']}",
    }


def _yes(v, default: bool) -> bool:
    if v is None or str(v).strip() == "":
        return default
    return str(v).strip().lower() in ("1", "yes", "true", "on", "y")


# ------------------------------------------------------------------ ONNX


def _onnx(name: str):
    if name not in _MODELS:
        why = _loads("onnxruntime")
        if why:
            raise ToolError(why)
        import onnxruntime as ort

        _MODELS[name] = ort.InferenceSession(str(models_dir() / name), providers=["CPUExecutionProvider"])
    return _MODELS[name]


def _rgb(p: Path):
    from PIL import Image

    with Image.open(p) as im:
        return im.convert("RGB")


def onnx_detect(p: Path, threshold: float = 0.35) -> list[dict]:
    import numpy as np

    im = _rgb(p)
    w, h = im.size
    scale = 640 / max(w, h)
    small = im.resize((max(1, round(w * scale)), max(1, round(h * scale))))
    canvas = np.zeros((640, 640, 3), dtype=np.float32)
    canvas[: small.height, : small.width] = np.asarray(small, dtype=np.float32) / 255.0
    session = _onnx("yolov10n.onnx")
    out = session.run(None, {session.get_inputs()[0].name: canvas.transpose(2, 0, 1)[None]})[0][0]
    labels = (json.loads((models_dir() / "yolov10n.json").read_text(encoding="utf-8")).get("id2label")) or {}
    found = []
    for x1, y1, x2, y2, score, cls in out:
        if score >= threshold:
            box = [round(float(v) / scale) for v in (x1, y1, x2, y2)]
            found.append({"label": labels.get(str(int(cls)), str(int(cls))), "confidence": round(float(score), 2), "box": box})
    return found


def _clip_pixels(p: Path):
    import numpy as np
    from PIL import Image

    im = _rgb(p)
    w, h = im.size
    s = 224 / min(w, h)
    im = im.resize((max(224, round(w * s)), max(224, round(h * s))), Image.BICUBIC)
    left, top = (im.width - 224) // 2, (im.height - 224) // 2
    a = np.asarray(im.crop((left, top, left + 224, top + 224)), dtype=np.float32) / 255.0
    a = (a - np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)) / np.array(
        [0.26862954, 0.26130258, 0.27577711], dtype=np.float32
    )
    return a.transpose(2, 0, 1)[None].astype(np.float32)


def _unit(v):
    import numpy as np

    v = np.asarray(v, dtype=np.float32).reshape(-1)
    return v / (np.linalg.norm(v) or 1.0)


def clip_picture(p: Path):
    session = _onnx("clip-vision.onnx")
    return _unit(session.run(None, {session.get_inputs()[0].name: _clip_pixels(p)})[0])


def clip_words(text: str):
    import numpy as np
    from tokenizers import Tokenizer

    if "clip-tokenizer" not in _MODELS:
        t = Tokenizer.from_file(str(models_dir() / "clip-tokenizer.json"))
        # tokenizers 1.0 encodes only with a compiled tokenizer; 0.x encodes with the tokenizer itself
        _MODELS["clip-tokenizer"] = t.compile() if hasattr(t, "compile") else t
    ids = _MODELS["clip-tokenizer"].encode(text).ids[:77]
    session = _onnx("clip-text.onnx")
    feed = {}
    for i in session.get_inputs():
        feed[i.name] = np.array([ids], dtype=np.int64) if "ids" in i.name else np.ones((1, len(ids)), dtype=np.int64)
    outs = session.run(None, feed)
    names = [o.name for o in session.get_outputs()]
    return _unit(outs[names.index("text_embeds")] if "text_embeds" in names else outs[0])


# ------------------------------------------------------------------ Ultralytics


def _yolo(file: str):
    if file not in _MODELS:
        from ultralytics import YOLO

        _MODELS[file] = YOLO(str(models_dir() / file))
    return _MODELS[file]


def yolo_detect(p: Path, threshold: float = 0.35) -> list[dict]:
    r = _yolo("yolo11n.pt").predict(str(p), conf=threshold, verbose=False)[0]
    return [
        {"label": r.names[int(c)], "confidence": round(float(s), 2), "box": [round(float(v)) for v in b]}
        for b, s, c in zip(r.boxes.xyxy.tolist(), r.boxes.conf.tolist(), r.boxes.cls.tolist(), strict=False)
    ]


def _segment(values: dict) -> dict:
    from walaa.tools import files

    pick_engine({**values, "engine": "ultralytics"}, "segment")
    p = picture(values)
    threshold = number(values.get("confidence"), 35, 5, 95) / 100
    r = _yolo("yolo11n-seg.pt").predict(str(p), conf=threshold, verbose=False)[0]
    w, h = r.orig_shape[1], r.orig_shape[0]
    outlines = r.masks.xy if r.masks is not None else []
    objects = []
    for i, (poly, s, c) in enumerate(zip(outlines, r.boxes.conf.tolist(), r.boxes.cls.tolist(), strict=False)):
        pts = [(round(float(x)), round(float(y))) for x, y in poly]
        area = abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1], strict=False))) / 2
        step = max(1, len(pts) // 60)
        objects.append(
            {
                "n": i + 1,
                "label": r.names[int(c)],
                "confidence": round(float(s), 2),
                "area": round(100 * area / (w * h), 1),
                "outline": pts[::step],
            }
        )
    saved = []
    if values.get("cutouts"):
        from PIL import Image, ImageDraw

        folder = files.resolve(values["cutouts"], must_exist=False)
        folder.mkdir(parents=True, exist_ok=True)
        im = _rgb(p).convert("RGBA")
        for o, poly in zip(objects, outlines, strict=False):
            mask = Image.new("L", im.size, 0)
            ImageDraw.Draw(mask).polygon([(float(x), float(y)) for x, y in poly], fill=255)
            cut = Image.new("RGBA", im.size)
            cut.paste(im, mask=mask)
            box = mask.getbbox()
            if box:
                target = folder / f"{p.stem}-{o['n']}-{o['label'].replace(' ', '_')}.png"
                cut.crop(box).save(target)
                saved.append(row(target, label=o["label"]))
    names = ", ".join(f"{o['label']} ({o['area']}%)" for o in objects) or "nothing"
    return {**row(p), "summary": f"Found {len(objects)}: {names}", "count": len(objects), "objects": objects, "cutouts": saved}


def yolo_vector(p: Path):
    return _unit(_yolo("yolo11n-cls.pt").embed(str(p), verbose=False)[0].cpu().numpy())


# ------------------------------------------------------------------ the actions


def _detect(values: dict) -> dict:
    p = picture(values)
    engine = pick_engine(values, "detect")
    threshold = number(values.get("confidence"), 35, 5, 95) / 100
    if engine == "ollama":
        objects = _ollama_detect(p)
    elif engine == "onnx":
        objects = onnx_detect(p, threshold)
    else:
        objects = yolo_detect(p, threshold)
    counts: dict[str, int] = {}
    for o in objects:
        counts[o["label"]] = counts.get(o["label"], 0) + int(o.get("count", 1))
    names = ", ".join(f"{n} {k}" for k, n in counts.items()) or "nothing it knows"
    return {**row(p), "summary": f"I see {names}", "engine": engine, "counts": counts, "count": len(objects), "objects": objects}


def _find(values: dict) -> list[dict]:
    what = str(values.get("what") or "").strip()
    if not what:
        raise ToolError('say what to look for: what = "a red car"')
    pics = pictures_in(values)
    engine = pick_engine(values, "find")
    if engine == "ollama":
        return _ollama_find(values, pics, what)
    words = clip_words(f"a photo of {what}")
    scored = sorted(((float(clip_picture(p) @ words), p) for p in pics), key=lambda t: t[0], reverse=True)
    keep = number(values.get("count"), 10, 1, MAX_PICTURES)
    return [row(p, score=round(s, 3)) for s, p in scored[:keep] if s >= 0.2]


def _similar(values: dict) -> list[dict]:
    """Pictures in a folder that look like this one: both become vectors, the closest come first."""
    target = picture(values)
    pics = [p for p in pictures_in(values) if p.resolve() != target.resolve()]
    engine = pick_engine(values, "similar")
    vector = clip_picture if engine == "onnx" else yolo_vector
    v = vector(target)
    scored = sorted(((float(vector(p) @ v), p) for p in pics), key=lambda t: t[0], reverse=True)
    keep = number(values.get("count"), 10, 1, MAX_PICTURES)
    return [row(p, score=round(s, 3)) for s, p in scored[:keep]]


def ready() -> tuple[bool, str]:
    from walaa.tools import files

    if not files.folders():
        return False, "allow a folder first in Tools → Files (Walaa reads pictures only there)"
    if not any(engine_ready(n)[0] for n in ENGINES):
        return False, "get an engine ready in Tools → Pictures on this PC (Ollama with a vision model, or press Install)"
    return True, ""


def _choices(param: str, values: dict) -> dict:
    """The editor's list of engines (the ready ones) or of the local models that see pictures."""
    if param == "model":
        return {"choices": [{"value": m, "label": m} for m in vision_models()]}
    ready_ones = [{"value": n, "label": e["title"]} for n, e in ENGINES.items() if engine_ready(n)[0]]
    return {"choices": [{"value": "auto", "label": "auto (the one chosen in Tools)"}, *ready_ones]}


ENGINE = "auto (the one chosen in Tools), ollama, onnx or ultralytics"
register(
    Tool(
        "pictures",
        "Pictures on this PC",
        "See, read, find, detect and compare pictures with free local models: no API key, nothing leaves this PC.",
        ready,
        choices=_choices,
        choice_params=("engine", "model"),
    )
    .add(
        Action(
            "describe",
            "say what's in a picture and read its text (local model)",
            {
                "path": "a picture of your folders, like pictures/cat.png",
                "question": "what you want to know about it (optional)",
                "model": "a local model that sees pictures, like qwen3.5:4b (optional: the one chosen in Tools)",
            },
            _describe,
            required=("path",),
        )
    )
    .add(
        Action(
            "read",
            "read the text in a picture: a receipt, a screenshot, a sign (local model)",
            {"path": "a picture of your folders"},
            _read,
            required=("path",),
        )
    )
    .add(
        Action(
            "find",
            "find the pictures in a folder that show something (CLIP vectors, or the local model looks at each one)",
            {
                "folder": "a folder of yours, like pictures",
                "what": "what to look for, like a red car",
                "count": "how many at most (10)",
                "limit": "how many pictures to look at (100)",
                "engine": ENGINE,
            },
            _find,
            required=("folder", "what"),
        )
    )
    .add(
        Action(
            "detect",
            "list the objects in a picture, with their boxes (YOLO) or counts (local model)",
            {"path": "a picture of your folders", "confidence": "the lowest sureness to keep, in % (35)", "engine": ENGINE},
            _detect,
            required=("path",),
        )
    )
    .add(
        Action(
            "segment",
            "outline each object in a picture and save each one cut out (Ultralytics)",
            {
                "path": "a picture of your folders",
                "cutouts": "a folder of yours to save each object cut out (optional)",
                "confidence": "the lowest sureness, in % (35)",
            },
            _segment,
            required=("path",),
        )
    )
    .add(
        Action(
            "similar",
            "the pictures in a folder that look like this one, closest first (picture vectors)",
            {
                "path": "the picture to compare",
                "folder": "where to look, like pictures",
                "count": "how many (10)",
                "limit": "how many pictures to look at (100)",
                "engine": ENGINE,
            },
            _similar,
            required=("path", "folder"),
        )
    )
    .add(
        Action(
            "web",
            "find what's in a picture on the web (Find by picture): the local model names it, your search engine "
            "finds it (never google.com), results compared with the picture, closest first",
            {
                "path": "a picture of your folders",
                "hint": "a few words that help (optional)",
                "count": "how many results (10)",
                "deep": "yes: search in rounds, learning from the closest (yes)",
                "read": "yes: open the closest pages for the real photo, price and stock (no)",
                "everything": "yes: one search for each thing in the picture (no)",
                "engine": "auto, ollama (the local model names it) or onnx (YOLO names it, CLIP sorts: no model)",
            },
            _web,
            required=("path",),
        )
    )
)
