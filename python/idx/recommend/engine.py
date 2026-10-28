"""The recommendation engine: candidates -> hybrid rank -> comp validation -> JSON.

Seeds: a listing (vector from the cache, facts from rets_property), the user's
criteria (text embedded through the query cache, price/beds/city from filters), or
a sold home (`sold:<ListingKey>`, facts from california_sold, no vector: it has no
description, so it is scored with the structured profile; ADR-0007).
Feedback ("more like #1, less like #3") shifts the seed vector without a new
embedding call (a Rocchio update).
"""

from __future__ import annotations

import datetime as dt

import numpy as np
from sqlalchemy import bindparam, text
from sqlalchemy.engine import Engine

from idx.embeddings.search import best_sentence, candidate_ids, cosine_scores, mmr, query_vector
from idx.embeddings.store import EmbeddingIndex
from idx.recommend.comps import get_data_through, validate_with_comps
from idx.recommend.score import PROFILES, STRUCTURED_PROFILE, apply_comp_penalty, score_breakdown

FACTS_SQL = text(
    """SELECT L_ListingID, L_City, L_Zip, L_SystemPrice, L_Keyword2, LM_Int2_3, L_Type_
       FROM rets_property WHERE L_Status = 'Active' AND L_ListingID IN :ids"""
).bindparams(bindparam("ids", expanding=True))

SOLD_PREFIX = "sold:"
SOLD_FACTS_SQL = text(
    """SELECT ListingKey, City, PostalCode, ClosePrice, CloseDate, BedroomsTotal, LivingArea, PropertySubType
       FROM california_sold WHERE ListingKey = :key AND CloseDate <= :today
       ORDER BY CloseDate DESC LIMIT 1"""
)

FEEDBACK_WEIGHT = 0.5
COMP_SHORTLIST = 10


def load_facts(engine: Engine, ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    out: dict[str, dict] = {}
    with engine.connect() as conn:
        for start in range(0, len(ids), 500):
            for r in conn.execute(FACTS_SQL, {"ids": ids[start : start + 500]}):
                out[str(r.L_ListingID)] = {
                    "L_ListingID": str(r.L_ListingID),
                    "L_City": r.L_City,
                    "L_Zip": r.L_Zip,
                    "L_SystemPrice": int(r.L_SystemPrice) if r.L_SystemPrice is not None else None,
                    "L_Keyword2": int(r.L_Keyword2) if r.L_Keyword2 is not None else None,
                    "LM_Int2_3": int(r.LM_Int2_3) if r.LM_Int2_3 is not None else None,
                    "L_Type_": r.L_Type_,
                }
    return out


def sold_seed_facts(row: dict) -> dict:
    """A sale as seed facts in the listing vocabulary: the close price stands in for a price."""
    beds, sqft = row.get("BedroomsTotal"), row.get("LivingArea")
    return {
        "L_ListingID": f"{SOLD_PREFIX}{int(row['ListingKey'])}",
        "L_City": row.get("City"),
        "L_Zip": row.get("PostalCode"),
        "L_SystemPrice": int(row["ClosePrice"]) if row.get("ClosePrice") else None,
        "L_Keyword2": int(beds) if beds else None,
        "LM_Int2_3": int(sqft) if sqft else None,
        "L_Type_": row.get("PropertySubType"),
        "close_date": str(row.get("CloseDate")) if row.get("CloseDate") else None,
    }


def load_sold_seed(engine: Engine, seed_id: str) -> dict | None:
    key = seed_id[len(SOLD_PREFIX):]
    if not (key.isascii() and key.isdigit()):
        return None
    with engine.connect() as conn:
        row = conn.execute(SOLD_FACTS_SQL, {"key": int(key), "today": dt.date.today().isoformat()}).mappings().first()
    return sold_seed_facts(dict(row)) if row else None


def criteria_seed(criteria: dict, vector: np.ndarray) -> tuple[dict, np.ndarray]:
    """A seed built from what the user asked for rather than a listing they saw."""
    max_price, min_price = criteria.get("maxPrice"), criteria.get("minPrice")
    price = None
    if max_price and min_price:
        price = (max_price + min_price) / 2
    elif max_price:
        price = max_price * 0.9
    elif min_price:
        price = min_price * 1.1
    facts = {
        "L_ListingID": None,
        "L_City": criteria.get("city"),
        "L_Zip": None,
        "L_SystemPrice": price,
        "L_Keyword2": criteria.get("beds"),
        "LM_Int2_3": criteria.get("sqft"),
        "L_Type_": criteria.get("type"),
    }
    return facts, vector


def shift_vector(vector: np.ndarray, index: EmbeddingIndex, like: list[str], dislike: list[str]) -> np.ndarray:
    """Rocchio: move the seed toward liked listings and away from disliked ones."""
    out = vector.astype(np.float64).copy()
    for ids, sign in ((like, 1.0), (dislike, -1.0)):
        rows = [index.listing_ids.index(i) for i in ids if i in index.listing_ids]
        if rows:
            out += sign * FEEDBACK_WEIGHT * index.listing_matrix[rows].astype(np.float64).mean(axis=0)
    return out


def recommend(
    engine: Engine,
    index: EmbeddingIndex,
    *,
    seed_id: str | None = None,
    criteria: dict | None = None,
    criteria_text: str | None = None,
    filters: dict | None = None,
    exclude: set[str] | None = None,
    like: list[str] | None = None,
    dislike: list[str] | None = None,
    top_k: int = 5,
    profile: str = "baseline",
    with_comps: bool = True,
) -> dict:
    if profile not in PROFILES:
        profile = "baseline"
    exclude = set(exclude or ())
    like, dislike = list(like or ()), list(dislike or ())
    seed_vec: np.ndarray | None

    if seed_id and seed_id.startswith(SOLD_PREFIX):
        seed_facts = load_sold_seed(engine, seed_id)
        if not seed_facts:
            return {"error": f"no recorded sale for {seed_id}", "results": []}
        seed_vec = None
        profile = STRUCTURED_PROFILE
        exclude.add(seed_id[len(SOLD_PREFIX):])  # the same home, if it is listed again
        seed_kind = "sold"
    elif seed_id:
        if seed_id not in index.listing_ids:
            return {"error": f"listing {seed_id} is not in the index", "results": []}
        seed_vec = index.listing_matrix[index.listing_ids.index(seed_id)].astype(np.float64)
        seed_facts = load_facts(engine, [seed_id]).get(seed_id)
        if not seed_facts:
            return {"error": f"listing {seed_id} is no longer active", "results": []}
        exclude.add(seed_id)
        seed_kind = "listing"
    else:
        text_for_vec = criteria_text or describe_criteria(criteria or {})
        seed_facts, seed_vec = criteria_seed(criteria or {}, np.asarray(query_vector(text_for_vec), dtype=np.float64))
        seed_kind = "criteria"
    if like or dislike:
        if seed_vec is not None:
            seed_vec = shift_vector(seed_vec, index, like, dislike)
        exclude.update(dislike)

    allowed = candidate_ids(filters or {})
    keep = [i for i, lid in enumerate(index.listing_ids) if lid not in exclude and (allowed is None or lid in allowed)]
    if not keep:
        return {"seed": {"kind": seed_kind, "id": seed_id}, "profile": profile, "candidates": 0, "results": []}
    ids = [index.listing_ids[i] for i in keep]
    matrix = index.listing_matrix[keep]
    facts = load_facts(engine, ids)
    sims = cosine_scores(seed_vec, matrix) if seed_vec is not None else np.zeros(len(ids))

    breakdowns: dict[str, object] = {}
    relevance = np.zeros(len(ids))
    for i, lid in enumerate(ids):
        f = facts.get(lid)
        if not f:
            relevance[i] = -1
            continue
        b = score_breakdown(seed_facts, f, float(sims[i]), profile)
        breakdowns[lid] = b
        relevance[i] = b.total / 100.0

    # Comps are one SQL query each, so only the strongest candidates get checked.
    shortlist = [i for i in np.argsort(-relevance)[: max(COMP_SHORTLIST, min(top_k * 2, 2 * COMP_SHORTLIST))] if relevance[i] >= 0]
    data_through = get_data_through(engine) if with_comps else None
    comps: dict[str, dict] = {}
    for i in shortlist:
        lid = ids[i]
        f = facts[lid]
        if with_comps and f.get("LM_Int2_3") and f.get("L_SystemPrice") and f.get("L_City"):
            comps[lid] = validate_with_comps(engine, f["L_City"], f["LM_Int2_3"], f["L_SystemPrice"], data_through=data_through, sub_type=f.get("L_Type_"))
            apply_comp_penalty(breakdowns[lid], comps[lid]["delta_pct"], profile)  # type: ignore[arg-type]
            relevance[i] = breakdowns[lid].total / 100.0  # type: ignore[union-attr]
        else:
            comps[lid] = {"comp_count": 0, "comp_price": None, "delta_pct": None, "verdict": "not enough comparable sales", "list_price": f.get("L_SystemPrice")}

    # Everything outside the comp shortlist keeps its score, so a full ranking (evals) is still complete.
    rest = [i for i in np.argsort(-relevance) if i not in set(shortlist) and relevance[i] >= 0]
    pool = shortlist + rest[: max(0, top_k - len(shortlist))] if top_k > len(shortlist) else shortlist
    short_ids = [ids[i] for i in pool]
    # With relevance given, MMR only uses the vectors to keep near-duplicates apart.
    query = seed_vec if seed_vec is not None else np.zeros(matrix.shape[1])
    ranked = mmr(query, short_ids, matrix[pool], top_k, lam=0.75, relevance=relevance[pool])

    results = []
    for lid, rel in ranked:
        b = breakdowns[lid]
        why = best_sentence(seed_vec, index, lid) if seed_vec is not None else None
        results.append(
            {
                "listing_id": lid,
                "score": round(rel * 100, 1),
                "breakdown": b.to_dict(),  # type: ignore[union-attr]
                "why": why[0] if why else None,
                "comps": comps.get(lid),
            }
        )
    return {
        "seed": {"kind": seed_kind, "id": seed_id, "facts": seed_facts},
        "profile": profile,
        "candidates": len(ids),
        "data_through": data_through,
        "results": results,
    }


def describe_criteria(criteria: dict) -> str:
    parts = []
    t = criteria.get("type")
    parts.append({"Condominium": "Condo", "Townhouse": "Townhome", "SingleFamilyResidence": "Single family home"}.get(t or "", "Home"))
    if criteria.get("city"):
        parts[-1] += f" in {criteria['city']}, CA."
    if criteria.get("beds"):
        parts.append(f"{criteria['beds']} beds.")
    if criteria.get("maxPrice"):
        parts.append(f"Price around ${int(criteria['maxPrice'] * 0.9):,}.")
    if criteria.get("description"):
        parts.append(str(criteria["description"]))
    return " ".join(parts)
