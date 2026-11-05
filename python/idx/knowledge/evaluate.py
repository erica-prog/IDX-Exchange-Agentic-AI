"""Offline evaluation of knowledge retrieval against the golden set (D20).

  npm run eval:knowledge            # hit@3, MRR, abstention for the production retriever and the prescribed pipeline
  ... -- --no-mmr                   # production without diversification
  ... -- --k 4

Golden file: eval/knowledge/golden.jsonl (see its header). Query embeddings
come from the on-disk query cache after the first run. The reference pipeline
is scored over data/embeddings/knowledge-reference.json (`npm run
index:knowledge -- --reference`): a hit when a top-k window contains the
case's needle. Exit 1 when the production retriever misses AC-K11.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import sys
from pathlib import Path

import numpy as np

from idx.db import REPO_ROOT, get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.embeddings.search import cosine_scores, query_vector
from idx.knowledge.search import ABS_FLOOR, retrieve_knowledge
from idx.knowledge.store import REFERENCE_PATH, load_index

GOLDEN_PATH = REPO_ROOT / "eval" / "knowledge" / "golden.jsonl"
HIT_AT_3_THRESHOLD = 0.9


def load_golden(path: Path = GOLDEN_PATH) -> list[dict]:
    cases = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            cases.append(json.loads(line))
    return cases


def matches(chunk_id: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(chunk_id, p) for p in patterns)


def rank_of(ranked: list[str], expected: list[str]) -> int | None:
    return next((i + 1 for i, cid in enumerate(ranked) if matches(cid, expected)), None)


def load_reference(path: Path = REFERENCE_PATH) -> tuple[list[dict], np.ndarray] | None:
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data["index"]
    return rows, np.array([r["embedding"] for r in rows], dtype=np.float32)


def evaluate(cases: list[dict], *, use_mmr: bool = True, k: int = 3) -> dict:
    index = load_index(get_engine, EMBEDDING_MODEL)
    reference = load_reference()
    rows = []
    for case in cases:
        qv = query_vector(case["query"])
        result = retrieve_knowledge(index, case["query"], top_k=k, use_mmr=use_mmr, query_vec=qv)
        ranked = [h.chunk.chunk_id for h in result.hits]
        row = {
            "id": case["id"],
            "kind": case.get("kind", "plain"),
            "query": case["query"],
            "abstain_expected": bool(case.get("abstain")),
            "abstained": result.abstain,
            "best": result.best_cosine,
            "gap": result.best_cosine - result.mean_cosine,
            "reason": result.reason,
            "top": ranked[0] if ranked else None,
            "rank": None if case.get("abstain") else (None if result.abstain else rank_of(ranked, case["expected"])),
            "ref_rank": None,
            "ref_best": None,
        }
        if reference is not None:
            ref_rows, ref_matrix = reference
            sims = cosine_scores(np.asarray(qv, dtype=np.float32), ref_matrix)
            order = np.argsort(-sims)[:k]
            row["ref_best"] = float(sims[order[0]]) if len(order) else 0.0
            needle = (case.get("needle") or "").lower()
            if not case.get("abstain") and needle:
                row["ref_rank"] = next((r + 1 for r, i in enumerate(order) if needle in ref_rows[int(i)]["chunk"].lower()), None)
            row["ref_abstained"] = row["ref_best"] < ABS_FLOOR
        rows.append(row)

    answerable = [r for r in rows if not r["abstain_expected"]]
    abstain = [r for r in rows if r["abstain_expected"]]
    hit = sum(1 for r in answerable if r["rank"] is not None) / max(1, len(answerable))
    mrr = sum(1 / r["rank"] for r in answerable if r["rank"]) / max(1, len(answerable))
    false_abstain = sum(1 for r in answerable if r["abstained"])
    abstained = sum(1 for r in abstain if r["abstained"])
    out = {
        "rows": rows,
        "k": k,
        "n": len(answerable),
        "hit_at_k": hit,
        "mrr": mrr,
        "false_abstain": false_abstain,
        "abstain_n": len(abstain),
        "abstained": abstained,
        "min_best_answerable": min((r["best"] for r in answerable), default=0.0),
        "max_best_abstain": max((r["best"] for r in abstain), default=0.0),
        "by_kind": {},
    }
    for kind in sorted({r["kind"] for r in answerable}):
        subset = [r for r in answerable if r["kind"] == kind]
        out["by_kind"][kind] = {"n": len(subset), "hit": sum(1 for r in subset if r["rank"] is not None)}
    if reference is not None:
        out["ref_hit_at_k"] = sum(1 for r in answerable if r["ref_rank"] is not None) / max(1, len(answerable))
        out["ref_mrr"] = sum(1 / r["ref_rank"] for r in answerable if r["ref_rank"]) / max(1, len(answerable))
        out["ref_abstained"] = sum(1 for r in abstain if r.get("ref_abstained"))
        out["ref_false_abstain"] = sum(1 for r in answerable if r.get("ref_abstained"))
    return out


def print_report(result: dict) -> None:
    k = result["k"]
    print(f"{'id':7} {'kind':10} {'rank':>4} {'ref':>4} {'best':>5} {'gap':>5}  top / reason")
    for r in result["rows"]:
        rank = "abst" if r["abstained"] else (str(r["rank"]) if r["rank"] else ("-" if not r["abstain_expected"] else "ANS!"))
        ref = "abst" if r.get("ref_abstained") else (str(r["ref_rank"]) if r.get("ref_rank") else "-")
        flag = "" if (r["abstain_expected"] == r["abstained"] and (r["abstain_expected"] or r["rank"])) else "  <-- miss"
        print(f"{r['id']:7} {r['kind']:10} {rank:>4} {ref:>4} {r['best']:5.2f} {r['gap']:5.2f}  {r['top'] or r['reason']}{flag}")
    print()
    print(f"production: hit@{k} {result['hit_at_k']:.2f}  MRR {result['mrr']:.2f}  on {result['n']} answerable; abstained {result['abstained']}/{result['abstain_n']} off-topic; false abstentions {result['false_abstain']}")
    for kind, v in result["by_kind"].items():
        print(f"  {kind:10} {v['hit']}/{v['n']}")
    print(f"  floors: lowest best-cosine on an answerable question {result['min_best_answerable']:.2f}; highest on an off-topic one {result['max_best_abstain']:.2f}")
    if "ref_hit_at_k" in result:
        print(f"reference (chunk_text 600/100 + cosine): hit@{k} {result['ref_hit_at_k']:.2f}  MRR {result['ref_mrr']:.2f}; abstained {result['ref_abstained']}/{result['abstain_n']} by the absolute floor alone; false abstentions {result['ref_false_abstain']}")
    else:
        print("reference index not built: npm run index:knowledge -- --reference")


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate knowledge retrieval on the golden set")
    parser.add_argument("--golden", default=str(GOLDEN_PATH))
    parser.add_argument("--no-mmr", action="store_true")
    parser.add_argument("--k", type=int, default=3)
    parser.add_argument("--no-check", action="store_true", help="never exit non-zero")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    result = evaluate(load_golden(Path(args.golden)), use_mmr=not args.no_mmr, k=args.k)
    if args.json:
        json.dump({k: v for k, v in result.items()}, sys.stdout, indent=1)
        print()
    else:
        print_report(result)
    ok = result["hit_at_k"] >= HIT_AT_3_THRESHOLD and result["abstained"] == result["abstain_n"] and result["false_abstain"] == 0
    if not ok and not args.no_check:
        print(f"\nAC-K11 not met (hit@3 >= {HIT_AT_3_THRESHOLD}, every off-topic question abstained, no false abstention).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
