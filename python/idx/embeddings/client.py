"""OpenAI embedding client shared by indexing, search, and evals."""

from __future__ import annotations

from functools import lru_cache

from openai import OpenAI

from idx.db import load_env

EMBEDDING_MODEL = "text-embedding-3-small"
MAX_INPUT_CHARS = 8000


@lru_cache(maxsize=1)
def get_client() -> OpenAI:
    load_env()
    return OpenAI(timeout=20.0, max_retries=2)


def clean_text(text: str) -> str:
    return text.replace("\n", " ").strip()[:MAX_INPUT_CHARS]  # max token safety


def get_embedding(text: str, model: str = EMBEDDING_MODEL) -> list[float]:
    response = get_client().embeddings.create(model=model, input=clean_text(text))
    return response.data[0].embedding


def get_embeddings(texts: list[str], model: str = EMBEDDING_MODEL) -> list[list[float]]:
    """Batch variant for indexing: one API call for many listings."""
    response = get_client().embeddings.create(model=model, input=[clean_text(t) for t in texts])
    return [item.embedding for item in sorted(response.data, key=lambda item: item.index)]
