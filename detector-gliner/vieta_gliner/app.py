"""HTTP sidecar for Vieta: POST /detect {"text", "types"?, "threshold"?} -> {"entities": [...]}.

Runs on CPU. Keep it inside your trust boundary: it sees raw text.
"""

from __future__ import annotations

import os
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from vieta_gliner.detect import DEFAULT_MODEL, DEFAULT_THRESHOLD, DEFAULT_TYPES, Model, detect

MAX_CHARS = int(os.environ.get("VIETA_GLINER_MAX_CHARS", "100000"))


class DetectRequest(BaseModel):
    text: str
    types: list[str] | None = None
    threshold: float | None = Field(default=None, ge=0.0, le=1.0)


class DetectResponse(BaseModel):
    entities: list[dict[str, Any]]


def load_gliner(name: str) -> Model:
    from gliner import GLiNER

    model = GLiNER.from_pretrained(name)
    # The first predict is slow (lazy init); pay for it at startup, not on the first request.
    model.predict_entities("My name is Anna Novak.", ["person"], threshold=DEFAULT_THRESHOLD)
    return model


def create_app(model: Model | None = None) -> FastAPI:
    state: dict[str, Model] = {}

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        state["model"] = model or load_gliner(os.environ.get("VIETA_GLINER_MODEL", DEFAULT_MODEL))
        yield

    app = FastAPI(title="vieta-gliner", lifespan=lifespan)
    threshold = float(os.environ.get("VIETA_GLINER_THRESHOLD", DEFAULT_THRESHOLD))

    @app.get("/healthz")
    def healthz() -> dict[str, Any]:
        return {"ok": "model" in state, "default_types": DEFAULT_TYPES}

    @app.post("/detect", response_model=DetectResponse)
    def detect_route(req: DetectRequest) -> DetectResponse:
        if len(req.text) > MAX_CHARS:
            raise HTTPException(413, f"text longer than {MAX_CHARS} characters")
        entities = detect(
            req.text, state["model"], req.types, req.threshold if req.threshold is not None else threshold
        )
        return DetectResponse(entities=entities)

    return app


def main() -> None:
    import uvicorn

    uvicorn.run(
        create_app(),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8001")),
        log_level="warning",  # access logs stay off: request bodies are personal data
        access_log=False,
    )


if __name__ == "__main__":
    main()
