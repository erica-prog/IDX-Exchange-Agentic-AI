"""Week 6: semantic listing search with cosine similarity.

CLI (used by the idx-semantic-search skill):
  venv/bin/python python/week6/search.py --query "charming craftsman with mountain views" [--top-k 5]
prints JSON: {"model", "results": [{"listing_id", "score"}]}
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from week6.embeddings import EMBEDDING_MODEL, get_embedding  # noqa: E402
from week6.index_listings import INDEX_PATH, load_index  # noqa: E402


def find_similar_listings(query, listing_embeddings, top_k=5, query_vec=None):
    # Imported here: scikit-learn adds ~1.3 s to every CLI start, and the
    # WhatsApp path uses rank_listings instead.
    from sklearn.metrics.pairwise import cosine_similarity

    query_vec = np.array(query_vec if query_vec is not None else get_embedding(query)).reshape(1, -1)
    scores = []
    for listing_id, emb in listing_embeddings:
        sim = cosine_similarity(query_vec, np.array(emb).reshape(1, -1))[0][0]
        scores.append((listing_id, float(sim)))
    scores.sort(key=lambda x: x[1], reverse=True)
    return [lid for lid, _ in scores[:top_k]]


def rank_listings(query_vec, listing_embeddings, top_k=5) -> list[tuple[str, float]]:
    """Same cosine ranking as find_similar_listings, as one NumPy matrix product, with scores."""
    if not listing_embeddings:
        return []
    ids = [listing_id for listing_id, _ in listing_embeddings]
    matrix = np.array([emb for _, emb in listing_embeddings], dtype=float)
    query = np.array(query_vec, dtype=float)
    norms = np.linalg.norm(matrix, axis=1) * np.linalg.norm(query)
    sims = (matrix @ query) / np.where(norms == 0, 1.0, norms)
    order = np.argsort(-sims)[:top_k]
    return [(ids[i], float(sims[i])) for i in order]


def load_listing_embeddings(model: str = EMBEDDING_MODEL) -> list[tuple[str, list[float]]]:
    entries = load_index(INDEX_PATH).values()
    # Vectors from different embedding models are not comparable to each other.
    return [(e["listing_id"], e["vector"]) for e in entries if e.get("model") == model and e.get("vector")]


def main() -> int:
    parser = argparse.ArgumentParser(description="Semantic listing search")
    parser.add_argument("--query", required=True)
    parser.add_argument("--top-k", type=int, default=5)
    args = parser.parse_args()

    listing_embeddings = load_listing_embeddings()
    if not listing_embeddings:
        print(f"No embeddings for {EMBEDDING_MODEL} in {INDEX_PATH}; run index_listings.py first.", file=sys.stderr)
        return 3

    results = rank_listings(get_embedding(args.query), listing_embeddings, max(1, min(20, args.top_k)))
    json.dump(
        {
            "model": EMBEDDING_MODEL,
            "indexed": len(listing_embeddings),
            "results": [{"listing_id": lid, "score": round(score, 4)} for lid, score in results],
        },
        sys.stdout,
    )
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
