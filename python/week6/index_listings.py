"""Week 6: embed Active listings into data/embeddings/listings.jsonl.

Usage:
  venv/bin/python python/week6/index_listings.py [--limit 300] [--rebuild]

Re-running only re-embeds listings whose text changed and drops listings that
are no longer Active, so the index can be refreshed cheaply after each MLS pull.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import tempfile
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from idx_common import REPO_ROOT, get_engine  # noqa: E402
from week6.embeddings import EMBEDDING_MODEL, build_listing_text, get_embeddings  # noqa: E402

INDEX_PATH = Path(os.environ.get("IDX_EMBEDDINGS_PATH", REPO_ROOT / "data" / "embeddings" / "listings.jsonl"))
BATCH_SIZE = 100

LISTINGS_SQL = """
SELECT L_ListingID, L_Type_, L_City, L_Keyword2, LM_Dec_3, LM_Int2_3, YearBuilt,
       L_SystemPrice, L_Remarks
FROM rets_property
WHERE L_Status = 'Active' AND L_SystemPrice IS NOT NULL
ORDER BY L_ListingID
LIMIT %s
"""


def load_index(path: Path = INDEX_PATH) -> dict[str, dict]:
    if not path.exists():
        return {}
    entries = {}
    with path.open(encoding="utf-8") as fh:
        for line in fh:
            if line.strip():
                entry = json.loads(line)
                entries[entry["listing_id"]] = entry
    return entries


def write_index(entries: list[dict], path: Path = INDEX_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Write to a temp file and rename so a crash never leaves a half-written index.
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".listings-", suffix=".jsonl")
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        for entry in entries:
            fh.write(json.dumps(entry) + "\n")
    os.replace(tmp, path)


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def main() -> int:
    parser = argparse.ArgumentParser(description="Embed Active listings")
    parser.add_argument("--limit", type=int, default=300, help="max listings to embed (dev safety cap)")
    parser.add_argument("--rebuild", action="store_true", help="ignore the existing index")
    args = parser.parse_args()

    rows = pd.read_sql(LISTINGS_SQL, get_engine(), params=(max(1, args.limit),))
    rows = rows.astype(object).where(rows.notna(), None)
    existing = {} if args.rebuild else load_index()

    entries, pending = [], []
    for row in rows.to_dict("records"):
        row["L_Remarks"] = row.get("L_Remarks") or ""
        text = build_listing_text(row)
        entry = {"listing_id": str(row["L_ListingID"]), "model": EMBEDDING_MODEL, "text_hash": text_hash(text)}
        cached = existing.get(entry["listing_id"])
        if cached and cached.get("model") == EMBEDDING_MODEL and cached.get("text_hash") == entry["text_hash"]:
            entry["vector"] = cached["vector"]
        else:
            pending.append((entry, text))
        entries.append(entry)

    for start in range(0, len(pending), BATCH_SIZE):
        batch = pending[start : start + BATCH_SIZE]
        vectors = get_embeddings([text for _, text in batch])
        for (entry, _), vector in zip(batch, vectors, strict=True):
            entry["vector"] = vector

    write_index(entries)
    dropped = len(set(existing) - {e["listing_id"] for e in entries})
    print(
        f"Indexed {len(entries)} Active listings into {INDEX_PATH.relative_to(REPO_ROOT)} "
        f"({len(pending)} embedded, {len(entries) - len(pending)} reused, {dropped} dropped)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
