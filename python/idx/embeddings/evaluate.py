"""Offline evaluation of semantic search against a golden query set.

  npm run eval:semantic            # table of hit@5 / MRR, exit 1 below thresholds
  ... -- --template                # compare the query-template variant
  ... -- --no-mmr

Golden file: eval/semantic/golden.jsonl, one JSON object per line:
  {"id": "SEM-001", "query": "...", "expected": ["<listing_id>", ...], "no_shared_words": true, "note": "..."}
A query counts as a hit when any expected listing appears in the top 5.
Query embeddings come from the on-disk query cache after the first run, so
re-running the evaluation is free.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from idx.db import REPO_ROOT, get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.embeddings.search import search
from idx.embeddings.store import load_index

GOLDEN_PATH = REPO_ROOT / "eval" / "semantic" / "golden.jsonl"
HIT_AT_5_THRESHOLD = 0.8
NO_SHARED_THRESHOLD = 0.6


def load_golden(path: Path = GOLDEN_PATH) -> list[dict]:
    cases = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            cases.append(json.loads(line))
    return cases


def evaluate(cases: list[dict], *, template: bool = False, use_mmr: bool = True, k: int = 5) -> dict:
    index = load_index(get_engine, EMBEDDING_MODEL)
    rows = []
    for case in cases:
        result = search(index, case["query"], top_k=k, use_mmr=use_mmr, template=template)
        ranked = [r["listing_id"] for r in result["results"]]
        expected = set(case["expected"])
        rank = next((i + 1 for i, lid in enumerate(ranked) if lid in expected), None)
        rows.append({"id": case["id"], "query": case["query"], "rank": rank, "top": ranked[0] if ranked else None, "no_shared_words": bool(case.get("no_shared_words"))})
    hit = sum(1 for r in rows if r["rank"] is not None) / max(1, len(rows))
    mrr = sum(1 / r["rank"] for r in rows if r["rank"]) / max(1, len(rows))
    hard = [r for r in rows if r["no_shared_words"]]
    hard_hit = sum(1 for r in hard if r["rank"] is not None) / max(1, len(hard))
    return {"rows": rows, "hit_at_k": hit, "mrr": mrr, "no_shared_hit_at_k": hard_hit, "n": len(rows), "n_no_shared": len(hard)}


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate semantic search on the golden set")
    parser.add_argument("--golden", default=str(GOLDEN_PATH))
    parser.add_argument("--template", action="store_true")
    parser.add_argument("--no-mmr", action="store_true")
    parser.add_argument("--no-check", action="store_true", help="never exit non-zero")
    args = parser.parse_args()

    cases = load_golden(Path(args.golden))
    report = evaluate(cases, template=args.template, use_mmr=not args.no_mmr)
    for r in report["rows"]:
        flag = " *" if r["no_shared_words"] else ""
        print(f"{r['id']:<8} rank={r['rank'] or '-':<3} top={r['top'] or '-':<11} {r['query'][:70]}{flag}")
    print()
    print(f"hit@5 = {report['hit_at_k']:.2f} ({report['n']} queries)   MRR = {report['mrr']:.2f}   "
          f"no-shared-words hit@5 = {report['no_shared_hit_at_k']:.2f} ({report['n_no_shared']} queries, marked *)")
    ok = report["hit_at_k"] >= HIT_AT_5_THRESHOLD and report["no_shared_hit_at_k"] >= NO_SHARED_THRESHOLD
    if not ok:
        print(f"Below thresholds (hit@5 >= {HIT_AT_5_THRESHOLD}, no-shared >= {NO_SHARED_THRESHOLD}).", file=sys.stderr)
    return 0 if ok or args.no_check else 1


if __name__ == "__main__":
    raise SystemExit(main())
