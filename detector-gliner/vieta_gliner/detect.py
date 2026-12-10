"""Entity detection with GLiNER: model spans, cleaned up, propagated to repeats, overlaps resolved.

Offsets are Python str indices (code points). Vieta itself matches on values, so offsets are a hint.
Nothing here logs text.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Any, Protocol

DEFAULT_MODEL = "urchade/gliner_multi_pii-v1"
DEFAULT_THRESHOLD = 0.5

# Vieta type -> GLiNER label. Any other type is asked for as its lower-cased words ("CREDIT_CARD" -> "credit card").
LABELS: dict[str, str] = {
    "PERSON": "person",
    "LOCATION": "location",
    "ADDRESS": "street address",
    "EMAIL": "email",
    "PHONE": "phone number",
    "ORGANIZATION": "organization",
    "ID_NUMBER": "identification number",
    "DATE_OF_BIRTH": "date of birth",
}
DEFAULT_TYPES = ["PERSON", "LOCATION", "ADDRESS", "EMAIL", "PHONE", "ID_NUMBER", "DATE_OF_BIRTH"]

# GLiNER often widens a person span over a greeting or sign-off ("Dear Anna", "Love, Peter").
SALUTATIONS = (
    "dear",
    "love",
    "from",
    "yours",
    "hi",
    "hello",
    "hey",
    "regards",
    "thanks",
    "cheers",
    "mr",
    "mrs",
    "ms",
    "dr",
)

# Lower-case words that can start or end a name ("van Gogh", "Ibn al").
NAME_PARTICLES = ("van", "von", "der", "de", "da", "di", "du", "del", "la", "le", "bin", "al", "ibn")

# Rough chunk size in characters: GLiNER truncates long inputs (~384 tokens).
CHUNK_CHARS = 1200

_WORD = re.compile(r"[^\W_]+")
_LETTERS = re.compile(r"[^\W\d_]+")


class Model(Protocol):
    """What we use of GLiNER; tests pass a stub."""

    def predict_entities(self, text: str, labels: list[str], threshold: float = ...) -> list[dict[str, Any]]: ...


@dataclass(frozen=True)
class Span:
    start: int
    end: int
    type: str
    score: float
    source: str  # "model" | "propagated"


def label_for(type_: str) -> str:
    return LABELS.get(type_, type_.lower().replace("_", " "))


def strip_marks(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.category(c).startswith("M"))


def normalize_value(s: str) -> str:
    """Same key as Vieta's normalizeValue: no marks, lower case, single spaces."""
    return re.sub(r"\s+", " ", strip_marks(s).lower()).strip()


def chunks(text: str, size: int = CHUNK_CHARS) -> list[tuple[int, str]]:
    """Split at paragraph, line or sentence ends near `size`; returns (offset, chunk)."""
    out: list[tuple[int, str]] = []
    start = 0
    while start < len(text):
        end = min(len(text), start + size)
        if end < len(text):
            window = text[start:end]
            cut = max(window.rfind("\n\n"), window.rfind("\n"), window.rfind(". "))
            if cut > size // 3:
                end = start + cut + 1
        out.append((start, text[start:end]))
        start = end
    return out


def _fold(text: str) -> tuple[str, list[int]]:
    out: list[str] = []
    index: list[int] = []
    for i, c in enumerate(text):
        for f in strip_marks(c).lower():
            out.append(f)
            index.append(i)
    return "".join(out), index


def occurrences(text: str, value: str) -> list[tuple[int, int]]:
    """Every whole-word occurrence of `value` in `text`, ignoring case and diacritics."""
    needle = normalize_value(value)
    if not needle:
        return []
    folded, index = _fold(text)
    pattern = r"(?<![^\W_])" + r"\s+".join(re.escape(w) for w in needle.split(" ")) + r"(?![^\W_])"
    return [(index[m.start()], index[m.end() - 1] + 1) for m in re.finditer(pattern, folded) if m.end() > m.start()]


def _trim(text: str, start: int, end: int) -> tuple[int, int]:
    while start < end and not text[start].isalnum():
        start += 1
    while end > start and text[end - 1] in " \t\r\n,;:":
        end -= 1
    return start, end


def _edge_word_to_drop(word: str) -> bool:
    """Greetings, and lower-case words that are not name particles ("name is Peter" -> "Peter")."""
    key = normalize_value(word)
    return key in SALUTATIONS or (word[:1].islower() and key not in NAME_PARTICLES)


def _trim_person(text: str, start: int, end: int) -> tuple[int, int] | None:
    """Cut greetings, sign-offs and stray lower-case words off a PERSON span; None if nothing name-like is left."""
    words = [m.span() for m in _WORD.finditer(text, start, end)]
    while words and _edge_word_to_drop(text[words[0][0] : words[0][1]]):
        words.pop(0)
    while words and _edge_word_to_drop(text[words[-1][0] : words[-1][1]]):
        words.pop()
    if not words:
        return None
    if not any(text[s].isupper() for s, _ in words):
        return None  # names are written with a capital; drops "anti-christ" and similar
    return words[0][0], words[-1][1]


def _model_spans(text: str, model: Model, types: list[str], threshold: float) -> list[Span]:
    by_label = {label_for(t): t for t in types}
    spans: list[Span] = []
    for offset, chunk in chunks(text):
        for e in model.predict_entities(chunk, list(by_label), threshold=threshold):
            kind = by_label.get(e.get("label", ""))
            if kind is None:
                continue
            start, end = _trim(text, offset + int(e["start"]), offset + int(e["end"]))
            if kind == "PERSON" and end > start:
                trimmed = _trim_person(text, start, end)
                if trimmed is None:
                    continue
                start, end = trimmed
            if end > start:
                spans.append(Span(start, end, kind, float(e.get("score", 0.0)), "model"))
    return spans


def _propagate(text: str, spans: list[Span]) -> list[Span]:
    """Tag every other occurrence of each value, and each 3+ letter word of a multi-word PERSON."""
    values: dict[tuple[str, str], float] = {}
    for s in spans:
        value = text[s.start : s.end]
        values[(s.type, value)] = max(values.get((s.type, value), 0.0), s.score)
        if s.type == "PERSON":
            parts = _LETTERS.findall(value)
            if len(parts) > 1:
                for part in parts:
                    if len(part) >= 3 and part[0].isupper():
                        values.setdefault(("PERSON", part), s.score)
    extra = [
        Span(start, end, kind, score, "propagated")
        for (kind, value), score in values.items()
        for start, end in occurrences(text, value)
    ]
    return spans + extra


def _resolve(spans: list[Span]) -> list[Span]:
    """Longer span wins, then higher score. Result sorted by start."""
    kept: list[Span] = []
    for s in sorted(spans, key=lambda s: (s.start - s.end, -s.score, s.start)):
        if all(s.end <= k.start or k.end <= s.start for k in kept):
            kept.append(s)
    return sorted(kept, key=lambda s: s.start)


def detect(
    text: str, model: Model, types: list[str] | None = None, threshold: float = DEFAULT_THRESHOLD
) -> list[dict[str, Any]]:
    """Entities in `text`, sorted by start, as Vieta's HttpDetector expects them."""
    types = types or DEFAULT_TYPES
    spans = _resolve(_propagate(text, _model_spans(text, model, types, threshold)))
    return [
        {"type": s.type, "text": text[s.start : s.end], "start": s.start, "end": s.end, "score": round(s.score, 3)}
        for s in spans
    ]
