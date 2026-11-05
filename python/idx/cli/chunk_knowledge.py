"""Build the knowledge chunk files from the extracted sources (ADR-0008, S1).

Usage:
  PYTHONPATH=python venv/bin/python -m idx.cli.chunk_knowledge [--no-db] [--out knowledge/chunks]

Sources: knowledge/text/primer.txt and trestle.txt (from pdftotext), docs/data-schema.md
(when present) and the column lists of both tables (from MySQL, or the saved
knowledge/text/columns.json with --no-db), knowledge/text/metrics.json (from
`npx tsx scripts/knowledge/export-metrics.ts`), knowledge/method.md, and
knowledge/summaries/*.md. Writes one JSONL file per source and reports counts.
Fails when the corpus has a duplicate id, an empty chunk, or training-document text.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from datetime import datetime, timezone

from idx.knowledge.chunk import (
    CHUNK_DIR,
    METHOD_PATH,
    METRICS_PATH,
    SCHEMA_DOC,
    SUMMARY_DIR,
    TEXT_DIR,
    check_corpus,
    chunk_columns,
    chunk_method,
    chunk_metrics,
    chunk_primer,
    chunk_schema_doc,
    build_manifest,
    chunk_summaries,
    chunk_trestle,
    read_columns,
    source_files,
    write_chunks,
    write_manifest,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Write knowledge chunk files")
    parser.add_argument("--no-db", action="store_true", help="read column lists from knowledge/text/columns.json instead of MySQL")
    parser.add_argument("--out", type=Path, default=CHUNK_DIR)
    args = parser.parse_args()

    files: dict[str, list] = {}
    notes: list[str] = []

    primer = TEXT_DIR / "primer.txt"
    trestle = TEXT_DIR / "trestle.txt"
    if primer.exists():
        files["primer"] = chunk_primer(primer.read_text(encoding="utf-8"))
    else:
        notes.append(f"missing {primer.relative_to(TEXT_DIR.parent.parent)}: run pdftotext -layout on the primer PDF")
    if trestle.exists():
        files["trestle"] = chunk_trestle(trestle.read_text(encoding="utf-8"))
    else:
        notes.append(f"missing {trestle.relative_to(TEXT_DIR.parent.parent)}: run pdftotext -layout on the Trestle PDF")

    schema = []
    if SCHEMA_DOC.exists():
        schema.extend(chunk_schema_doc(SCHEMA_DOC.read_text(encoding="utf-8")))
    else:
        notes.append("docs/data-schema.md not found (docs/ is local); schema chunks come from the column lists only")
    engine = None
    if not args.no_db:
        try:
            from idx.db import get_engine

            engine = get_engine()
            engine.connect().close()
        except Exception as error:  # noqa: BLE001 - report and fall back to the saved file
            notes.append(f"MySQL unavailable ({type(error).__name__}); using saved column lists if present")
            engine = None
    columns = read_columns(engine)
    if columns:
        schema.extend(chunk_columns(columns))
    else:
        notes.append("no column lists: start MySQL or keep knowledge/text/columns.json")
    files["schema"] = schema

    method = chunk_method(METHOD_PATH.read_text(encoding="utf-8")) if METHOD_PATH.exists() else []
    if METRICS_PATH.exists():
        method.extend(chunk_metrics(json.loads(METRICS_PATH.read_text(encoding="utf-8"))))
    else:
        notes.append("knowledge/text/metrics.json missing: run `npx tsx scripts/knowledge/export-metrics.ts`")
    files["method"] = method

    summaries = sorted(SUMMARY_DIR.glob("*.md")) if SUMMARY_DIR.exists() else []
    files["summaries"] = chunk_summaries(summaries)
    if not summaries:
        notes.append("no saved summaries in knowledge/summaries/: run `npm run knowledge:summaries`")

    everything = [c for chunks in files.values() for c in chunks]
    problems = check_corpus(everything)
    written: dict[str, Path] = {}
    for name, chunks in files.items():
        path = write_chunks(name, chunks, args.out)
        written[f"{name}.jsonl"] = path
        words = [len(c.text.split()) for c in chunks]
        span = f"{min(words)}-{max(words)} words" if words else "empty"
        print(f"{name:10} {len(chunks):4} chunks  ({span})  -> {path.relative_to(Path.cwd()) if path.is_relative_to(Path.cwd()) else path}")
    print(f"total      {len(everything):4} chunks")
    if not problems:
        manifest = build_manifest(source_files(), written, datetime.now(timezone.utc).isoformat(timespec="seconds"))
        write_manifest(manifest, args.out / "manifest.json")
        print(f"manifest   {len(manifest['sources'])} sources hashed -> {args.out / 'manifest.json'}")
    for note in notes:
        print(f"note: {note}")
    for problem in problems:
        print(f"error: {problem}", file=sys.stderr)
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
