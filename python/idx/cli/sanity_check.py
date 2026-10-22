"""Manual check: run descriptive queries and show whether the top match
shares any content words with the query, plus its description to read by eye.

Run: PYTHONPATH=python venv/bin/python -m idx.cli.sanity_check ["your own query" ...]
"""

from __future__ import annotations

import re
import sys

import pandas as pd

from idx.db import get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.embeddings.search import query_vector, rank_listings
from idx.embeddings.store import load_index

DEFAULT_QUERIES = [
    "charming craftsman with mountain views and character",
    "somewhere to unplug among tall evergreens, far from traffic",
    "glamorous estate made for entertaining guests poolside",
    "starter place for a young couple on a tight budget",
]
STOPWORDS = {"a", "an", "and", "the", "with", "for", "to", "from", "on", "of", "in", "far", "made", "somewhere"}


def content_words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]+", text.lower()) if w not in STOPWORDS and len(w) > 2}


def main() -> int:
    queries = sys.argv[1:] or DEFAULT_QUERIES
    listing_embeddings = load_index(get_engine, EMBEDDING_MODEL).listing_pairs()
    for query in queries:
        top_id, score = rank_listings(query_vector(query), listing_embeddings, top_k=1)[0]
        row = pd.read_sql(
            "SELECT L_City, L_Type_, L_Remarks FROM rets_property WHERE L_ListingID = %s",
            get_engine(),
            params=(top_id,),
        ).iloc[0]
        shared = sorted(content_words(query) & content_words(row.L_Remarks or ""))
        print(f"\nQuery: {query}")
        print(f"Top:   {top_id} ({row.L_Type_} in {row.L_City}), score {score:.3f}")
        print(f"Shared content words: {', '.join(shared) if shared else 'none'}")
        print(f"Description: {(row.L_Remarks or '')[:400]}...")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
