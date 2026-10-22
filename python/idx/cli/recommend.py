"""CLI entry: python -m idx.cli.recommend

  --seed <listing_id> | --criteria '{"city":"Hemet","maxPrice":500000,"beds":3,"description":"quiet"}'
  [--filters JSON] [--exclude a,b] [--like a,b] [--dislike c] [--top-k 5] [--profile handbook|tuned] [--no-comps]
"""

from __future__ import annotations

import argparse
import json
import sys

from idx.db import get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.embeddings.store import load_index
from idx.recommend.engine import recommend


def _csv(value: str | None) -> list[str]:
    return [x.strip() for x in value.split(",") if x.strip()] if value else []


def main() -> int:
    parser = argparse.ArgumentParser(description="Recommend similar active listings with comp validation")
    parser.add_argument("--seed")
    parser.add_argument("--criteria", help="JSON: city, minPrice, maxPrice, beds, sqft, type, description")
    parser.add_argument("--filters")
    parser.add_argument("--exclude")
    parser.add_argument("--like")
    parser.add_argument("--dislike")
    parser.add_argument("--top-k", type=int, default=5)
    parser.add_argument("--profile", default="handbook")
    parser.add_argument("--no-comps", action="store_true")
    args = parser.parse_args()
    if not args.seed and not args.criteria:
        parser.error("--seed or --criteria is required")

    engine = get_engine()
    index = load_index(get_engine, EMBEDDING_MODEL)
    if not index.listing_ids:
        print("No embeddings; run `npm run index:embeddings` first.", file=sys.stderr)
        return 3
    criteria = json.loads(args.criteria) if args.criteria else None
    result = recommend(
        engine,
        index,
        seed_id=args.seed,
        criteria=criteria,
        criteria_text=(criteria or {}).get("description") and None,
        filters=json.loads(args.filters) if args.filters else None,
        exclude=set(_csv(args.exclude)),
        like=_csv(args.like),
        dislike=_csv(args.dislike),
        top_k=max(1, min(20, args.top_k)),
        profile=args.profile,
        with_comps=not args.no_comps,
    )
    json.dump(result, sys.stdout, default=float)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
