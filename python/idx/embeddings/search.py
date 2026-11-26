"""Semantic listing search: filter in SQL, rank by cosine in NumPy, diversify, explain.

CLI (used by the semantic-search agent):
  PYTHONPATH=python venv/bin/python -m idx.cli.semantic_search --query "charming craftsman" [--top-k 5]
      [--filters '{"city":"Pasadena","maxPrice":1500000}'] [--exclude id1,id2] [--seed <listing_id>] [--no-mmr]
prints JSON: {"model", "indexed", "candidates", "results": [{"listing_id", "score", "why"}]}
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np
from sqlalchemy import bindparam
from sqlalchemy import text as sql_text

from idx.db import REPO_ROOT, get_engine
from idx.embeddings.client import EMBEDDING_MODEL, get_embedding
from idx.embeddings.store import CACHE_PATH, EmbeddingIndex, load_index
from idx.embeddings.text import build_query_text

QUERY_CACHE_PATH = Path(os.environ.get("IDX_QUERY_CACHE", REPO_ROOT / "data" / "embeddings" / "query-cache.json"))
QUERY_CACHE_SIZE = 500
MAX_CANDIDATES = 500
MMR_LAMBDA = 0.7
TRUE_FLAGS = ("True", "1")


# --------------------------------------------------------------------------
# Ranking
# --------------------------------------------------------------------------


def find_similar_listings(query, listing_embeddings, top_k=5, query_vec=None):
    """The reference implementation (scikit-learn), kept for comparison and tests."""
    from sklearn.metrics.pairwise import cosine_similarity

    query_vec = np.array(query_vec if query_vec is not None else get_embedding(query)).reshape(1, -1)
    scores = []
    for listing_id, emb in listing_embeddings:
        sim = cosine_similarity(query_vec, np.array(emb).reshape(1, -1))[0][0]
        scores.append((listing_id, float(sim)))
    scores.sort(key=lambda x: x[1], reverse=True)
    return [lid for lid, _ in scores[:top_k]]


def cosine_scores(query_vec, matrix: np.ndarray) -> np.ndarray:
    if matrix.size == 0:
        return np.zeros(0)
    query = np.asarray(query_vec, dtype=np.float64)
    m = matrix.astype(np.float64)
    norms = np.linalg.norm(m, axis=1) * np.linalg.norm(query)
    return (m @ query) / np.where(norms == 0, 1.0, norms)


def rank_listings(query_vec, listing_embeddings, top_k=5) -> list[tuple[str, float]]:
    """Same cosine ranking as find_similar_listings, as one NumPy matrix product, with scores."""
    if not listing_embeddings:
        return []
    ids = [listing_id for listing_id, _ in listing_embeddings]
    matrix = np.array([emb for _, emb in listing_embeddings], dtype=float)
    sims = cosine_scores(query_vec, matrix)
    order = np.argsort(-sims)[:top_k]
    return [(ids[i], float(sims[i])) for i in order]


def mmr(query_vec, ids: list[str], matrix: np.ndarray, top_k: int, lam: float = MMR_LAMBDA, relevance: np.ndarray | None = None) -> list[tuple[str, float]]:
    """Maximal marginal relevance: relevant results that are not near-duplicates
    of each other (three units of one new-build plan would otherwise fill the page).
    `relevance` overrides the plain cosine relevance (used for the combined
    listing + sentence score). Returns (id, relevance score) in selection order."""
    if matrix.size == 0 or not ids:
        return []
    rel = relevance if relevance is not None else cosine_scores(query_vec, matrix)
    normed = matrix.astype(np.float64)
    norms = np.linalg.norm(normed, axis=1, keepdims=True)
    normed = normed / np.where(norms == 0, 1.0, norms)
    selected: list[int] = []
    remaining = list(range(len(ids)))
    while remaining and len(selected) < top_k:
        if not selected:
            best = max(remaining, key=lambda i: rel[i])
        else:
            sel = normed[selected]
            best = max(remaining, key=lambda i: lam * rel[i] - (1 - lam) * float(np.max(sel @ normed[i])))
        selected.append(best)
        remaining.remove(best)
    return [(ids[i], float(rel[i])) for i in selected]


def best_sentence(query_vec, index: EmbeddingIndex, listing_id: str) -> tuple[str, float] | None:
    rows = index.sentences_for(listing_id)
    if not rows:
        return None
    sims = cosine_scores(query_vec, index.sentence_matrix[rows])
    i = int(np.argmax(sims))
    return index.sentence_texts[rows[i]], float(sims[i])


# --------------------------------------------------------------------------
# Query vectors (with a small on-disk cache so repeats and evals are free)
# --------------------------------------------------------------------------


def _query_key(query: str) -> str:
    return hashlib.sha256(f"{EMBEDDING_MODEL}\n{query.strip().lower()}".encode()).hexdigest()[:24]


def _load_query_cache() -> dict[str, list[float]]:
    try:
        return json.loads(QUERY_CACHE_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save_query_cache(cache: dict[str, list[float]]) -> None:
    QUERY_CACHE_PATH.parent.mkdir(parents=True, exist_ok=True)
    trimmed = dict(list(cache.items())[-QUERY_CACHE_SIZE:])
    fd, tmp = tempfile.mkstemp(dir=QUERY_CACHE_PATH.parent, prefix=".query-cache-", suffix=".json")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(trimmed, fh)
    os.replace(tmp, QUERY_CACHE_PATH)


def query_vector(query: str) -> list[float]:
    cache = _load_query_cache()
    key = _query_key(query)
    if key in cache:
        return cache[key]
    vector = get_embedding(query)
    cache[key] = vector
    _save_query_cache(cache)
    return vector


# --------------------------------------------------------------------------
# Hard filters: the same parameterized conditions as the TypeScript builder
# --------------------------------------------------------------------------


def candidate_conditions(filters: dict) -> tuple[list[str], dict[str, object]]:
    """WHERE conditions and bound parameters for the hard filters (same meaning as the TypeScript builder)."""
    conditions = ["L_Status = 'Active'"]
    params: dict[str, object] = {}
    if filters.get("city"):
        conditions.append("L_City = :city")
        params["city"] = filters["city"]
    if filters.get("minPrice"):
        conditions.append("L_SystemPrice >= :min_price")
        params["min_price"] = filters["minPrice"]
    if filters.get("maxPrice"):
        conditions.append("L_SystemPrice <= :max_price")
        params["max_price"] = filters["maxPrice"]
    if filters.get("beds"):
        conditions.append("L_Keyword2 >= :beds")
        params["beds"] = filters["beds"]
    if filters.get("maxBeds"):
        conditions.append("L_Keyword2 <= :max_beds")
        params["max_beds"] = filters["maxBeds"]
    if filters.get("baths"):
        # The feed's total counts a half bath as one; BathroomsHalf says how many were half baths.
        conditions.append("(LM_Dec_3 - 0.5 * LEAST(COALESCE(BathroomsHalf, 0), LM_Dec_3)) >= :baths")
        params["baths"] = filters["baths"]
    if filters.get("sqft"):
        conditions.append("LM_Int2_3 >= :sqft")
        params["sqft"] = filters["sqft"]
    if filters.get("type"):
        conditions.append("L_Type_ = :type")
        params["type"] = filters["type"]
    if filters.get("pool"):
        conditions.append("PoolPrivateYN IN :flags")
    if filters.get("view"):
        conditions.append("ViewYN IN :flags")
    if filters.get("maxHoa") is not None:
        conditions.append("COALESCE(AssociationFee, 0) <= :max_hoa")
        params["max_hoa"] = filters["maxHoa"]
    # The sold-homes plan's filters (ADR-0007, D14-A); waterfront and basement have no column here.
    if filters.get("minLotSqft"):
        conditions.append("LotSizeSquareFeet >= :min_lot")
        params["min_lot"] = filters["minLotSqft"]
    if filters.get("minYearBuilt"):
        conditions.append("YearBuilt >= :min_year")
        params["min_year"] = filters["minYearBuilt"]
    if filters.get("maxYearBuilt"):
        conditions.append("YearBuilt <= :max_year")
        params["max_year"] = filters["maxYearBuilt"]
    if filters.get("schoolDistrict"):
        conditions.append("HighSchoolDistrict LIKE :district")
        escaped = str(filters["schoolDistrict"]).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        params["district"] = f"%{escaped}%"
    if filters.get("fireplace"):
        conditions.append("FireplaceYN IN :flags")
    if filters.get("newConstruction"):
        conditions.append("NewConstructionYN IN :flags")
    if any(filters.get(k) for k in ("pool", "view", "fireplace", "newConstruction")):
        params["flags"] = TRUE_FLAGS
    return conditions, params


def candidate_ids(filters: dict) -> set[str] | None:
    """Active listing IDs that satisfy the hard filters, or None when there are no filters."""
    if not filters:
        return None
    conditions, params = candidate_conditions(filters)
    if len(conditions) == 1:
        return None
    sql = sql_text(f"SELECT L_ListingID FROM rets_property WHERE {' AND '.join(conditions)} LIMIT {MAX_CANDIDATES}")
    if "flags" in params:
        sql = sql.bindparams(bindparam("flags", expanding=True))
    with get_engine().connect() as conn:
        return {str(r[0]) for r in conn.execute(sql, params)}



# --------------------------------------------------------------------------
# Search
# --------------------------------------------------------------------------


def search(
    index: EmbeddingIndex,
    query: str | None,
    *,
    seed: str | None = None,
    filters: dict | None = None,
    exclude: set[str] | None = None,
    top_k: int = 5,
    use_mmr: bool = True,
    template: bool = False,
    terms: list[str] | None = None,
) -> dict:
    exclude = exclude or set()
    allowed = candidate_ids(filters or {})

    if seed:
        if seed not in index.listing_ids:
            return {"error": f"listing {seed} is not in the index", "results": [], "candidates": 0}
        qv = index.listing_matrix[index.listing_ids.index(seed)]
        exclude = exclude | {seed}
    else:
        qv = np.asarray(query_vector(build_query_text(query or "", filters) if template else (query or "")), dtype=np.float32)

    keep = [i for i, lid in enumerate(index.listing_ids) if lid not in exclude and (allowed is None or lid in allowed)]
    ids = [index.listing_ids[i] for i in keep]
    matrix = index.listing_matrix[keep] if keep else np.zeros((0, 0), dtype=np.float32)
    if not ids:
        return {"model": index.model, "indexed": len(index.listing_ids), "candidates": 0, "results": []}

    # Relevance: the whole-listing vector is diluted by price and bed counts, so a
    # lifestyle query ("quiet among tall trees") scores ~0.28 against listings but
    # ~0.44 against the one sentence that says it. Blend the two for the shortlist.
    listing_scores = cosine_scores(qv, matrix)
    shortlist = np.argsort(-listing_scores)[: max(top_k * 4, 20)]
    relevance = listing_scores.copy()
    why_by_id: dict[str, str | None] = {}
    if not seed:
        for i in shortlist:
            bs = best_sentence(qv, index, ids[i])
            why_by_id[ids[i]] = bs[0] if bs else None
            if bs:
                relevance[i] = 0.5 * listing_scores[i] + 0.5 * bs[1]
    short_ids = [ids[i] for i in shortlist]
    short_matrix = matrix[shortlist]
    short_rel = relevance[shortlist]
    if use_mmr:
        ranked = mmr(qv, short_ids, short_matrix, top_k, relevance=short_rel)
    else:
        order = np.argsort(-short_rel)[:top_k]
        ranked = [(short_ids[i], float(short_rel[i])) for i in order]

    listing_by_id = dict(zip(ids, listing_scores.tolist()))
    results = []
    for lid, score in ranked:
        row = {"listing_id": lid, "score": round(score, 4), "listing_score": round(listing_by_id[lid], 4), "why": why_by_id.get(lid)}
        if terms:
            # Which requested feature words the listing's own description mentions (sentences are indexed per listing).
            text_blob = " ".join(index.sentence_texts[i] for i in index.sentences_for(lid)).lower()
            row["matched_terms"] = [t for t in terms if t.lower() in text_blob]
        results.append(row)
    return {"model": index.model, "indexed": len(index.listing_ids), "candidates": len(ids), "results": results}


def main() -> int:
    parser = argparse.ArgumentParser(description="Semantic listing search")
    parser.add_argument("--query")
    parser.add_argument("--seed", help="rank by similarity to this listing instead of a query")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--filters", help="JSON object of hard filters (city, maxPrice, beds, type, ...)")
    parser.add_argument("--exclude", help="comma-separated listing IDs to skip")
    parser.add_argument("--no-mmr", action="store_true")
    parser.add_argument("--template", action="store_true", help="phrase the query like a listing when filters exist")
    parser.add_argument("--terms", help="comma-separated feature words to confirm in each description")
    args = parser.parse_args()
    if not args.query and not args.seed:
        parser.error("--query or --seed is required")

    index = load_index(get_engine, EMBEDDING_MODEL)
    if not index.listing_ids:
        print(f"No embeddings for {EMBEDDING_MODEL} in MySQL or {CACHE_PATH}; run `npm run index:embeddings` first.", file=sys.stderr)
        return 3

    filters = json.loads(args.filters) if args.filters else None
    exclude = {x.strip() for x in args.exclude.split(",") if x.strip()} if args.exclude else set()
    terms = [t.strip() for t in args.terms.split(",") if t.strip()] if args.terms else None
    result = search(index, args.query, seed=args.seed, filters=filters, exclude=exclude, top_k=max(1, min(50, args.top_k)), use_mmr=not args.no_mmr, template=args.template, terms=terms)
    json.dump(result, sys.stdout)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
