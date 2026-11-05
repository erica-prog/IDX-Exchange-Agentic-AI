"""Embed the knowledge chunks into MySQL and the cache (ADR-0008, slice S3).

Usage:
  PYTHONPATH=python venv/bin/python -m idx.cli.index_knowledge [--rebuild] [--force] [--reference] [--check]

Reads knowledge/chunks/*.jsonl and manifest.json (from `npm run knowledge:chunks`).
Refuses to index when a source file changed after the chunks were built
(week 8's common mistake) unless --force. Re-embeds only chunks whose text
changed, drops chunks no longer in the files, records the source hashes, and
writes data/embeddings/knowledge.npz.

--reference also builds the prescribed pipeline's index (index_documents over
chunk_text windows of the whole source documents) into
data/embeddings/knowledge-reference.json, for the evaluation to score against.
--check only reports whether the current index is fresh.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

from idx.db import get_engine
from idx.embeddings.client import EMBEDDING_MODEL, get_embeddings
from idx.knowledge.chunk import (
    CHUNK_DIR,
    MANIFEST_PATH,
    METHOD_PATH,
    SCHEMA_DOC,
    SUMMARY_DIR,
    TEXT_DIR,
    Chunk,
    read_chunks,
    read_manifest,
    stale_sources,
)
from idx.knowledge.store import (
    CACHE_PATH,
    REFERENCE_PATH,
    ChunkRow,
    delete_chunks,
    ensure_tables,
    freshness,
    index_from_rows,
    load_cache,
    load_index,
    load_rows,
    replace_chunks,
    write_cache,
    write_sources,
)

BATCH_SIZE = 100


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]


def read_corpus(chunk_dir: Path = CHUNK_DIR) -> list[Chunk]:
    chunks: list[Chunk] = []
    for path in sorted(chunk_dir.glob("*.jsonl")):
        chunks.extend(read_chunks(path))
    return chunks


def plan_changes(chunks: list[Chunk], existing: dict[str, str], stored: dict[str, Chunk] | None = None) -> tuple[list[tuple[Chunk, str]], list[str], int, list[Chunk]]:
    """(chunks to embed with their text hash, chunk ids to drop, reused count,
    chunks whose text is unchanged but whose aliases or metadata changed)."""
    pending: list[tuple[Chunk, str]] = []
    refreshed: list[Chunk] = []
    reused = 0
    seen: set[str] = set()
    for c in chunks:
        seen.add(c.chunk_id)
        h = text_hash(c.embedding_text())
        if existing.get(c.chunk_id) == h:
            reused += 1
            old = (stored or {}).get(c.chunk_id)
            if old is not None and old.to_json() != c.to_json():
                refreshed.append(c)
        else:
            pending.append((c, h))
    dropped = sorted(set(existing) - seen)
    return pending, dropped, reused, refreshed


def source_hash_for(chunk: Chunk, manifest: dict) -> str | None:
    sources = manifest.get("sources", {})
    name = {"primer": "primer", "trestle": "trestle", "method": "method", "metric": "metrics", "schema": "schema_doc"}.get(chunk.source)
    if chunk.source == "summary":
        name = f"summary:{chunk.meta.get('file', '')}"
    entry = sources.get(name or "")
    return entry.get("sha256") if entry else None


def reference_documents() -> list[dict]:
    """The whole source documents, for the prescribed index_documents."""
    docs = []
    for title, path in (("Real Estate Data Analyst Primer", TEXT_DIR / "primer.txt"), ("Trestle Property field list", TEXT_DIR / "trestle.txt"), ("IDX Exchange database schema", SCHEMA_DOC), ("Method rules", METHOD_PATH)):
        if path.exists():
            docs.append({"title": title, "content": path.read_text(encoding="utf-8").replace("\x0c", "")})
    if SUMMARY_DIR.exists():
        for path in sorted(SUMMARY_DIR.glob("*.md")):
            docs.append({"title": f"Market summary {path.stem}", "content": path.read_text(encoding="utf-8")})
    return docs


def build_reference(path: Path = REFERENCE_PATH) -> int:
    from idx.knowledge.pipeline import chunk_text

    docs = reference_documents()
    # index_documents embeds one chunk per call; the same windows are embedded in batches here and stored in its shape.
    windows = [(doc["title"], w) for doc in docs for w in chunk_text(doc["content"])]
    vectors: list[list[float]] = []
    for start in range(0, len(windows), BATCH_SIZE):
        vectors.extend(get_embeddings([w for _, w in windows[start : start + BATCH_SIZE]]))
    indexed = [{"source": title, "chunk": w, "embedding": v} for (title, w), v in zip(windows, vectors, strict=True)]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"model": EMBEDDING_MODEL, "documents": [d["title"] for d in docs], "index": indexed}), encoding="utf-8")
    return len(indexed)


def main() -> int:
    parser = argparse.ArgumentParser(description="Embed the knowledge chunks into MySQL and the cache")
    parser.add_argument("--rebuild", action="store_true", help="re-embed every chunk")
    parser.add_argument("--force", action="store_true", help="index even when a source changed after the chunks were built")
    parser.add_argument("--reference", action="store_true", help="also build the prescribed pipeline's window index")
    parser.add_argument("--check", action="store_true", help="only report whether the index is fresh")
    args = parser.parse_args()

    if args.check:
        started = time.perf_counter()
        index = load_cache() or load_index(get_engine, EMBEDDING_MODEL)
        elapsed = time.perf_counter() - started
        problems = freshness(index)
        print(f"{len(index.chunks)} chunks ({index.model}) loaded in {elapsed:.2f}s from {CACHE_PATH.name if CACHE_PATH.exists() else 'MySQL'}")
        for p in problems:
            print(f"stale: {p}")
        print("index is current" if not problems else "run npm run knowledge:chunks (if a source changed) and npm run index:knowledge")
        return 1 if problems else 0

    manifest = read_manifest(MANIFEST_PATH)
    if manifest is None:
        print("knowledge/chunks/manifest.json missing: run npm run knowledge:chunks first", file=sys.stderr)
        return 2
    stale = stale_sources(manifest)
    for p in stale:
        print(f"stale: {p}", file=sys.stderr)
    if stale and not args.force:
        print("sources changed after the chunks were built; run npm run knowledge:chunks (or --force)", file=sys.stderr)
        return 1

    chunks = read_corpus()
    if not chunks:
        print("no chunks under knowledge/chunks/", file=sys.stderr)
        return 2
    engine = get_engine()
    ensure_tables(engine)
    stored_rows = [] if args.rebuild else load_rows(engine, EMBEDDING_MODEL)
    existing = {r.chunk.chunk_id: r.text_hash for r in stored_rows}
    stored = {r.chunk.chunk_id: r for r in stored_rows}
    pending, dropped, reused, refreshed = plan_changes(chunks, existing, {cid: r.chunk for cid, r in stored.items()})

    texts = [c.embedding_text() for c, _ in pending]
    vectors: list[list[float]] = []
    for start in range(0, len(texts), BATCH_SIZE):
        vectors.extend(get_embeddings(texts[start : start + BATCH_SIZE]))
    rows = [ChunkRow(c, EMBEDDING_MODEL, h, source_hash_for(c, manifest), v) for (c, h), v in zip(pending, vectors, strict=True)]
    # Aliases or metadata changed without the text: rewrite the row with its stored vector, no API call.
    rows.extend(ChunkRow(c, EMBEDDING_MODEL, stored[c.chunk_id].text_hash, source_hash_for(c, manifest), stored[c.chunk_id].vector) for c in refreshed)
    for start in range(0, len(rows), BATCH_SIZE):
        replace_chunks(engine, rows[start : start + BATCH_SIZE])
    delete_chunks(engine, dropped)
    write_sources(engine, manifest)

    index = index_from_rows(load_rows(engine, EMBEDDING_MODEL), EMBEDDING_MODEL, manifest)
    write_cache(index)
    by_source: dict[str, int] = {}
    for c in index.chunks:
        by_source[c.source] = by_source.get(c.source, 0) + 1
    print(
        f"Indexed {len(index.chunks)} knowledge chunks into MySQL table knowledge_chunks and {CACHE_PATH.name} "
        f"({len(pending)} embedded, {reused} reused of which {len(refreshed)} refreshed without embedding, {len(dropped)} dropped; {', '.join(f'{k} {v}' for k, v in sorted(by_source.items()))})."
    )
    if args.reference:
        n = build_reference()
        print(f"Reference index: {n} windows of the whole documents (chunk_text 600/100) -> {REFERENCE_PATH.name}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
