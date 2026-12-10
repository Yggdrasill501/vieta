from typing import Any

from fastapi.testclient import TestClient

from vieta_gliner.app import create_app
from vieta_gliner.detect import chunks, detect, label_for


class StubGliner:
    """Finds only the first occurrence of each (substring, label), like a GLiNER that misses repeats."""

    def __init__(self, *finds: tuple[str, str]) -> None:
        self.finds = finds
        self.calls: list[list[str]] = []

    def predict_entities(self, text: str, labels: list[str], threshold: float = 0.5) -> list[dict[str, Any]]:
        self.calls.append(labels)
        out = []
        for needle, label in self.finds:
            start = text.find(needle)
            if start >= 0 and label in labels:
                out.append({"start": start, "end": start + len(needle), "text": needle, "label": label, "score": 0.9})
        return out


LETTER = "Dear Santa My name is Peter Theil I am 7 years old. I live on the west st. Love, Peter"


def test_trims_salutations_and_propagates_name_parts():
    model = StubGliner(("Dear Santa", "person"), ("name is Peter Theil", "person"), ("west st.", "street address"))
    found = detect(LETTER, model, ["PERSON", "ADDRESS"])
    assert [(e["type"], e["text"]) for e in found] == [
        ("PERSON", "Santa"),
        ("PERSON", "Peter Theil"),
        ("ADDRESS", "west st."),
        ("PERSON", "Peter"),
    ]


def test_drops_lowercase_person_spans():
    model = StubGliner(("anti-christ", "person"))
    assert detect("I talked about anti-christ a little", model, ["PERSON"]) == []


def test_unknown_types_become_labels():
    assert label_for("CREDIT_CARD") == "credit card"
    model = StubGliner(("4111 1111", "credit card"))
    found = detect("card 4111 1111 here", model, ["CREDIT_CARD"])
    assert found[0]["type"] == "CREDIT_CARD"
    assert model.calls == [["credit card"]]


def test_chunks_keep_offsets():
    text = ("Sentence number one. " * 200).strip()
    parts = chunks(text, size=300)
    assert "".join(p for _, p in parts) == text
    assert all(text[o : o + len(p)] == p for o, p in parts)


def test_offsets_survive_chunking():
    text = "x. " * 600 + "Contact Anna Novak today."
    model = StubGliner(("Anna Novak", "person"))
    found = detect(text, model, ["PERSON"])
    first = found[0]
    assert text[first["start"] : first["end"]] == "Anna Novak"


def test_http_api():
    model = StubGliner(("Eva Kovac", "person"))
    with TestClient(create_app(model)) as client:
        assert client.get("/healthz").json()["ok"] is True
        res = client.post("/detect", json={"text": "Ask Eva Kovac.", "types": ["PERSON"]})
        assert res.status_code == 200
        assert res.json()["entities"][0]["text"] == "Eva Kovac"
        assert client.post("/detect", json={"text": "x", "threshold": 2}).status_code == 422


def test_keeps_name_particles():
    model = StubGliner(("painter van Gogh", "person"))
    found = detect("the painter van Gogh", model, ["PERSON"])
    assert [e["text"] for e in found] == ["van Gogh"]
