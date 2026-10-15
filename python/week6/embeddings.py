"""Week 6: turn listing text into embeddings with OpenAI."""

from __future__ import annotations

import sys
from functools import lru_cache
from pathlib import Path

from openai import OpenAI

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from idx_common import load_env  # noqa: E402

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


def build_listing_text(row: dict) -> str:
    text = f"""
    {row["L_Type_"]} in {row["L_City"]}, CA.
    {row["L_Keyword2"]} beds, {row["LM_Dec_3"]} baths.
    {row["LM_Int2_3"]} sq ft. Built {row["YearBuilt"]}.
    Price: ${row["L_SystemPrice"]:,}.
    {row.get("L_Remarks", "")}
    """.strip()
    return text


def build_listing_embedding(row: dict) -> list[float]:
    return get_embedding(build_listing_text(row))
