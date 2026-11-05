"""The prescribed pipeline end to end (week 8, ADR-0008 D15): retrieve over the
reference index and answer with the chat model, exactly as `rag_answer` does.

Usage:
  PYTHONPATH=python venv/bin/python -m idx.cli.rag_answer --query "What does DOM mean?"
  PYTHONPATH=python venv/bin/python -m idx.cli.rag_answer --samples      # the three week-8 questions

Needs data/embeddings/knowledge-reference.json (`npm run index:knowledge -- --reference`)
and an OpenAI key. Prints the answer and the sources of the retrieved windows.
The production path is the knowledge agent with its grounded rewrite; this is
the baseline under the original names.
"""

from __future__ import annotations

import argparse
import json
import sys

from idx.knowledge.pipeline import rag_answer, retrieve
from idx.knowledge.store import REFERENCE_PATH

SAMPLES = ["What does DOM mean?", "What columns are in california_sold?", "What is a list-to-close ratio?"]


def load_reference_index() -> list[dict]:
    if not REFERENCE_PATH.exists():
        raise SystemExit("reference index missing: run npm run index:knowledge -- --reference")
    return json.loads(REFERENCE_PATH.read_text(encoding="utf-8"))["index"]


def main() -> int:
    parser = argparse.ArgumentParser(description="Answer with the prescribed RAG pipeline")
    parser.add_argument("--query")
    parser.add_argument("--samples", action="store_true", help="run the three week-8 sample questions")
    parser.add_argument("--top-k", type=int, default=4)
    args = parser.parse_args()
    questions = SAMPLES if args.samples else [args.query] if args.query else []
    if not questions:
        parser.error("give --query or --samples")
    index = load_reference_index()
    for q in questions:
        chunks = retrieve(q, index, top_k=args.top_k)
        answer = rag_answer(q, index)
        print(f"Q: {q}")
        print(f"A: {answer.strip()}")
        print("Retrieved: " + "; ".join(f"{c['source']} ({len(c['chunk'])} chars)" for c in chunks))
        print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
