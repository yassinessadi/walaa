"""Walaa's language: English (the default) or Arabic, for the app, the server's messages and Telegram.

The words are English in the code; walaa/i18n/<language>.json gives each English text its
translation, a file a person can read and change:

    {"Only the owner can do this": "المالك وحده يستطيع فعل هذا",
     "couldn't reach {host}": "تعذّر الوصول إلى {host}"}

- tr("couldn't reach {host}", host="x.com"): a text in the code, with its values.
- translate("couldn't reach x.com: ConnectError"): a message already made (an error from deep in
  Walaa): an exact match, or a line with {values} that fits it (the values are kept, and translated
  too when they are known words). A text without a translation stays in English: nothing breaks.

The language is chosen in Settings (settings "ui" → "language"); the app reads it from /health."""

import json
import re
from functools import lru_cache

from walaa import ROOT

LANGUAGES = {"en": "English", "ar": "العربية"}
RTL = {"ar"}
FOLDER = ROOT / "walaa" / "i18n"
SLOT = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


def language() -> str:
    from walaa.core import settings

    lang = (settings.load().get("ui") or {}).get("language")
    return lang if lang in LANGUAGES else "en"


@lru_cache(maxsize=8)
def words(lang: str) -> dict:
    """The translations of one language (English text -> its translation)."""
    if lang == "en" or lang not in LANGUAGES:
        return {}
    f = FOLDER / f"{lang}.json"
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(k): str(v) for k, v in data.items() if isinstance(v, str) and v.strip() and not k.startswith("_")}


@lru_cache(maxsize=8)
def _patterns(lang: str) -> list:
    """The translations with {values}, as patterns that find them in a message: longest first."""
    out = []
    for en, there in words(lang).items():
        if "{" not in en:
            continue
        parts = SLOT.split(en)  # text, name, text, name, …
        rx = "".join(re.escape(p) if i % 2 == 0 else f"(?P<{p}>.+?)" for i, p in enumerate(parts))
        try:
            out.append((len(en), re.compile(f"^{rx}$", re.S), there))
        except re.error:
            continue
    return [(p, t) for _, p, t in sorted(out, key=lambda x: -x[0])]


def tr(text: str, lang: str | None = None, **values) -> str:
    """A text of the code in the chosen language, with its {values} filled in."""
    lang = lang or language()
    out = words(lang).get(text, text)
    if values:
        try:
            out = out.format(**values)
        except (KeyError, IndexError, ValueError):
            out = text.format(**values)
    return out


def translate(message: str, lang: str | None = None, _depth: int = 0) -> str:
    """A message already made, in the chosen language when a translation fits it; else as it is."""
    if not isinstance(message, str) or not message:
        return message
    lang = lang or language()
    known = words(lang)
    if not known:
        return message
    if message in known:
        return known[message]
    for pattern, there in _patterns(lang):
        m = pattern.match(message)
        if m:
            vals = {k: (translate(v, lang, _depth + 1) if _depth < 2 else v) for k, v in m.groupdict().items()}
            try:
                return there.format(**vals)
            except (KeyError, IndexError, ValueError):
                return message
    return message


def reload():
    """After a translation file changed."""
    words.cache_clear()
    _patterns.cache_clear()
