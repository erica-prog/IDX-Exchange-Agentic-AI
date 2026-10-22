"""Embed Active listings (and the sentences of their remarks) into MySQL and the cache.

Usage:
  PYTHONPATH=python venv/bin/python -m idx.cli.index_listings [--limit 300] [--rebuild] [--no-sentences]

Re-running only re-embeds listings whose text changed and drops listings that
are no longer Active, so the index can be refreshed cheaply after each MLS pull.
"""

from __future__ import annotations

import argparse
import hashlib

import pandas as pd

from idx.db import get_engine
from idx.embeddings.client import EMBEDDING_MODEL, get_embeddings
from idx.embeddings.store import (
    CACHE_PATH,
    EmbeddingRow,
    delete_listings,
    ensure_table,
    index_from_rows,
    load_rows,
    replace_listing,
    write_cache,
)
from idx.embeddings.text import build_listing_text, split_sentences

BATCH_SIZE = 100

LISTINGS_SQL = """
SELECT L_ListingID, L_Type_, L_City, L_Keyword2, LM_Dec_3, LM_Int2_3, YearBuilt,
       L_SystemPrice, L_Remarks
FROM rets_property
WHERE L_Status = 'Active' AND L_SystemPrice IS NOT NULL
ORDER BY L_ListingID
LIMIT %s
"""


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def plan_listing(row: dict, with_sentences: bool) -> tuple[str, list[tuple[str, int, str]]]:
    """Returns (listing text hash, [(kind, seq, text)]) for one listing."""
    row["L_Remarks"] = row.get("L_Remarks") or ""
    listing_text = build_listing_text(row)
    items = [("listing", 0, listing_text)]
    if with_sentences:
        items.extend(("sentence", i + 1, s) for i, s in enumerate(split_sentences(row["L_Remarks"])))
    return text_hash(listing_text), items


def main() -> int:
    parser = argparse.ArgumentParser(description="Embed Active listings into MySQL and the cache")
    parser.add_argument("--limit", type=int, default=300, help="max listings to embed (dev safety cap)")
    parser.add_argument("--rebuild", action="store_true", help="re-embed everything")
    parser.add_argument("--no-sentences", action="store_true", help="skip sentence embeddings (no 'why' matches)")
    args = parser.parse_args()

    engine = get_engine()
    ensure_table(engine)
    rows = pd.read_sql(LISTINGS_SQL, engine, params=(max(1, args.limit),))
    rows = rows.astype(object).where(rows.notna(), None)

    existing = {} if args.rebuild else {}
    if not args.rebuild:
        for r in load_rows(engine, EMBEDDING_MODEL):
            if r.kind == "listing":
                existing[r.listing_id] = r.text_hash

    active_ids: list[str] = []
    pending: list[tuple[str, list[tuple[str, int, str]]]] = []
    reused = 0
    for row in rows.to_dict("records"):
        listing_id = str(row["L_ListingID"])
        active_ids.append(listing_id)
        h, items = plan_listing(row, not args.no_sentences)
        if existing.get(listing_id) == h:
            reused += 1
            continue
        pending.append((listing_id, items))

    texts = [(lid, kind, seq, t) for lid, items in pending for kind, seq, t in items]
    vectors: list[list[float]] = []
    for start in range(0, len(texts), BATCH_SIZE):
        vectors.extend(get_embeddings([t for _, _, _, t in texts[start : start + BATCH_SIZE]]))

    by_listing: dict[str, list[EmbeddingRow]] = {}
    for (lid, kind, seq, t), vector in zip(texts, vectors, strict=True):
        by_listing.setdefault(lid, []).append(EmbeddingRow(lid, kind, seq, EMBEDDING_MODEL, text_hash(t), t if kind == "sentence" else None, vector))
    for lid, embedded_rows in by_listing.items():
        replace_listing(engine, lid, embedded_rows)

    dropped = sorted(set(existing) - set(active_ids))
    delete_listings(engine, dropped)

    index = index_from_rows(load_rows(engine, EMBEDDING_MODEL), EMBEDDING_MODEL)
    write_cache(index)
    print(
        f"Indexed {len(index.listing_ids)} Active listings and {len(index.sentence_texts)} sentences into "
        f"MySQL table listing_embeddings and {CACHE_PATH.name} "
        f"({len(pending)} listings embedded, {reused} reused, {len(dropped)} dropped, {len(texts)} API inputs)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
