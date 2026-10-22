"""Pairwise evaluation of the recommendation ranking.

  npm run eval:recommend              # both profiles, agreement with eval/recommend/pairs.jsonl
  ... -- --profile tuned --no-check

A pair agrees when the engine scores `better` above `worse` for the seed
(both scored as candidates; comps on, so the tuned profile's penalty applies).
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from idx.db import REPO_ROOT, get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.embeddings.store import load_index
from idx.recommend.engine import recommend
from idx.recommend.score import PROFILES

PAIRS_PATH = REPO_ROOT / "eval" / "recommend" / "pairs.jsonl"
THRESHOLD = 0.8


def load_pairs(path: Path = PAIRS_PATH) -> list[dict]:
    return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")]


def evaluate(pairs: list[dict], profile: str) -> dict:
    engine = get_engine()
    index = load_index(get_engine, EMBEDDING_MODEL)
    rows = []
    cache: dict[str, dict[str, float]] = {}
    for pair in pairs:
        seed = pair["seed"]
        if seed not in cache:
            out = recommend(engine, index, seed_id=seed, top_k=len(index.listing_ids), profile=profile)
            cache[seed] = {r["listing_id"]: r["score"] for r in out["results"]}
        scores = cache[seed]
        b, w = scores.get(pair["better"]), scores.get(pair["worse"])
        ok = b is not None and w is not None and b > w
        rows.append({"id": pair["id"], "ok": ok, "better": b, "worse": w, "note": pair.get("note", "")})
    agreement = sum(1 for r in rows if r["ok"]) / max(1, len(rows))
    return {"profile": profile, "rows": rows, "agreement": agreement, "n": len(rows)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate recommendation profiles against pairwise judgments")
    parser.add_argument("--profile", choices=PROFILES)
    parser.add_argument("--no-check", action="store_true")
    args = parser.parse_args()
    pairs = load_pairs()
    best = 0.0
    for profile in [args.profile] if args.profile else PROFILES:
        report = evaluate(pairs, profile)
        for r in report["rows"]:
            print(f"{r['id']:<8} {'ok ' if r['ok'] else 'MISS'} better={r['better']!s:>6} worse={r['worse']!s:>6}  {r['note'][:70]}")
        print(f"\n{profile:<9} agreement = {report['agreement']:.2f} ({report['n']} pairs)\n")
        best = max(best, report["agreement"])
    if best < THRESHOLD:
        print(f"Below threshold {THRESHOLD}.", file=sys.stderr)
    return 0 if best >= THRESHOLD or args.no_check else 1


if __name__ == "__main__":
    raise SystemExit(main())
