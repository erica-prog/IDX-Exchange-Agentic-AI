"""Retrieve knowledge chunks for one question (ADR-0008, slice S4).

Usage:
  PYTHONPATH=python venv/bin/python -m idx.cli.knowledge_search --query "What does DOM mean?" [--top-k 3] [--sources primer,method] [--no-mmr]

Prints JSON: the hits (chunk id, source, section, term, text, cosine, lexical
score), whether to abstain and why, the floors, and any freshness problems
with the index. The TypeScript agent (slice S5) reads this output.
"""

from __future__ import annotations

import argparse
import json
import sys

from idx.db import get_engine
from idx.embeddings.client import EMBEDDING_MODEL
from idx.knowledge.search import retrieve_knowledge
from idx.knowledge.store import freshness, load_index


def main() -> int:
    parser = argparse.ArgumentParser(description="Knowledge retrieval")
    parser.add_argument("--query", required=True)
    parser.add_argument("--top-k", type=int, default=3)
    parser.add_argument("--sources", help="comma-separated sources to search instead of the wording-based filter")
    parser.add_argument("--no-mmr", action="store_true")
    args = parser.parse_args()

    index = load_index(get_engine, EMBEDDING_MODEL)
    if not index.chunks:
        print(json.dumps({"error": "knowledge index is empty: run npm run knowledge:chunks and npm run index:knowledge", "abstain": True, "results": []}))
        return 0
    sources = [s.strip() for s in args.sources.split(",")] if args.sources else None
    result = retrieve_knowledge(index, args.query, top_k=max(1, args.top_k), sources=sources, use_mmr=not args.no_mmr)
    out = result.to_json()
    out["model"] = index.model
    out["indexed"] = len(index.chunks)
    out["stale"] = freshness(index)
    json.dump(out, sys.stdout, ensure_ascii=False)
    print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
