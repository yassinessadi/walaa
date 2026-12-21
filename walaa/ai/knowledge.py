"""An agent's knowledge: notes and files you give it, that it looks things up in (RAG).

They are plain text files in data/agents/<name>.knowledge/ (.md, .txt, .csv, .json), which
you can open and change. Before an agent starts, the parts of its notes closest to the task
are put in front of it, and while it works it can look up more ("look up" in its steps).

The search runs on this computer, with no model and nothing to install: the notes are cut
into short pieces and ranked with BM25 (the classic way search engines rank text by the words
it shares with the question). Arabic letters are evened out first (أ إ آ → ا, ة → ه, ى → ي,
no tashkeel), so "المدرسة" finds "مدرسه".

Your notes guide the agent (facts, how you like things done), but they never give it new
tools or approvals: what it may do and what asks you first stay the same."""

import math
import re
from collections import Counter
from pathlib import Path

KINDS = (".md", ".txt", ".csv", ".json")
MAX_FILE = 512_000  # characters in one note
MAX_ALL = 5_000_000  # characters in all of an agent's notes
PIECE = 700  # characters in one piece
OVERLAP = 120
FILE_RE = re.compile(r"^[\w\- .()\u0600-\u06FF]{1,80}\.(md|txt|csv|json)$", re.IGNORECASE)

ARABIC = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا", "ة": "ه", "ى": "ي", "ؤ": "و", "ئ": "ي", "ـ": None})
TASHKEEL = re.compile(r"[\u064B-\u065F\u0670]")
STOP = set(
    "a an the and or of to in on at for is are was were be it this that with as by from you your i my we our "
    "في من على الى إلى عن ما ماذا هذا هذه ذلك التي الذي و او أو ثم مع كل هل لا ان أن كان".split()
)


class KnowledgeError(Exception):
    """Something wrong with a note; the message is for a person."""


PREFIXES = ("وال", "بال", "كال", "فال", "لل", "ال")  # "and the", "with the", "the"…: والتسجيل → تسجيل


def word(w: str) -> str:
    for p in PREFIXES:
        if w.startswith(p) and len(w) - len(p) >= 3:
            return w[len(p) :]
    return w


def words(text: str) -> list[str]:
    text = TASHKEEL.sub("", (text or "").lower()).translate(ARABIC)
    return [word(w) for w in re.findall(r"\w+", text) if w not in STOP and (len(w) > 1 or w.isdigit())]


# ---------------------------------------------------------------------- files


def folder(agent: str) -> Path:
    from walaa.ai import agents

    agents.path_of(agent)  # checks the name
    return agents.AGENTS / f"{agent}.knowledge"


def note_path(agent: str, file: str) -> Path:
    if not FILE_RE.match(file or "") or file.startswith("."):
        raise KnowledgeError("A note's name: letters, digits, spaces and - _ ( ), ending in .md, .txt, .csv or .json")
    return folder(agent) / file


def list_notes(agent: str) -> list[dict]:
    f = folder(agent)
    if not f.is_dir():
        return []
    out = []
    for p in sorted(f.iterdir()):
        if p.is_file() and p.suffix.lower() in KINDS:
            text = p.read_text(encoding="utf-8", errors="replace")
            out.append({"file": p.name, "chars": len(text), "start": " ".join(text.split())[:160]})
    return out


def save_note(agent: str, file: str, text: str) -> dict:
    p = note_path(agent, file)
    text = (text or "").replace("\r\n", "\n")
    if not text.strip():
        raise KnowledgeError("The note is empty")
    if len(text) > MAX_FILE:
        raise KnowledgeError(f"A note can be at most {MAX_FILE:,} characters: split it in parts")
    others = sum(n["chars"] for n in list_notes(agent) if n["file"] != p.name)
    if others + len(text) > MAX_ALL:
        raise KnowledgeError(f"An agent's notes can be at most {MAX_ALL:,} characters in all")
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(p)
    return {"file": p.name, "chars": len(text), "start": " ".join(text.split())[:160]}


def read_note(agent: str, file: str) -> str:
    p = note_path(agent, file)
    if not p.is_file():
        raise KnowledgeError(f"No note called {file}")
    return p.read_text(encoding="utf-8", errors="replace")


def delete_note(agent: str, file: str) -> bool:
    from walaa.core.store import to_trash

    p = note_path(agent, file)
    if not p.is_file():
        return False
    to_trash(p, "note", f"{agent}/{file}")
    return True


# ---------------------------------------------------------------------- search


def pieces(text: str) -> list[str]:
    """Short overlapping pieces, cut at a paragraph or a sentence when one is near."""
    text = text.strip()
    out, start = [], 0
    while start < len(text):
        end = min(len(text), start + PIECE)
        if end < len(text):
            cut = max(text.rfind("\n\n", start + PIECE // 2, end), text.rfind(". ", start + PIECE // 2, end))
            if cut > start:
                end = cut + 1
        piece = text[start:end].strip()
        if piece:
            out.append(piece)
        if end >= len(text):
            break
        start = max(end - OVERLAP, start + 1)
    return out


def search(agent: str, question: str, count: int = 4) -> list[dict]:
    """The pieces of an agent's notes closest to the question: [{"file", "text", "score"}], best first."""
    asked = words(question)
    if not asked:
        return []
    docs = []
    for n in list_notes(agent):
        for piece in pieces(read_note(agent, n["file"])):
            docs.append((n["file"], piece, Counter(words(piece))))
    if not docs:
        return []
    k1, b = 1.5, 0.75
    avg = sum(sum(c.values()) for _, _, c in docs) / len(docs) or 1
    has = Counter(w for _, _, c in docs for w in c)
    found = []
    for file, piece, c in docs:
        length = sum(c.values()) or 1
        score = 0.0
        for w in set(asked):
            if w in c:
                idf = math.log(1 + (len(docs) - has[w] + 0.5) / (has[w] + 0.5))
                score += idf * c[w] * (k1 + 1) / (c[w] + k1 * (1 - b + b * length / avg))
        if score > 0:
            found.append({"file": file, "text": piece, "score": round(score, 3)})
    found.sort(key=lambda f: -f["score"])
    return found[: max(1, min(count, 10))]


def as_context(found: list[dict]) -> str:
    return "\n\n".join(f"[{f['file']}]\n{f['text']}" for f in found)
