"""Where the knowledge index lives (ADR-0008, D16-A): the MySQL table
knowledge_chunks (source of truth) plus an .npz cache for a fast cold start,
with the source manifest stored alongside so a stale index is detectable.
The indexer (`idx.cli.index_knowledge`) is the only writer."""

from __future__ import annotations

import json
import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from sqlalchemy import text
from sqlalchemy.engine import Engine

from idx.db import REPO_ROOT
from idx.knowledge.chunk import Chunk, read_manifest, stale_chunk_files, stale_sources

TABLE = "knowledge_chunks"
SOURCES_TABLE = "knowledge_sources"
CACHE_PATH = Path(os.environ.get("IDX_KNOWLEDGE_CACHE", REPO_ROOT / "data" / "embeddings" / "knowledge.npz"))
REFERENCE_PATH = Path(os.environ.get("IDX_KNOWLEDGE_REFERENCE", REPO_ROOT / "data" / "embeddings" / "knowledge-reference.json"))

TABLE_DDL = f"""
CREATE TABLE IF NOT EXISTS {TABLE} (
  chunk_id VARCHAR(96) NOT NULL,
  source VARCHAR(16) NOT NULL,
  title VARCHAR(128) NOT NULL,
  section VARCHAR(255) NOT NULL,
  term VARCHAR(128) NOT NULL,
  aliases JSON NOT NULL,
  text TEXT NOT NULL,
  meta JSON NOT NULL,
  model VARCHAR(64) NOT NULL,
  text_hash CHAR(16) NOT NULL,
  source_hash CHAR(16) NULL,
  vector JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (chunk_id),
  KEY idx_source (source),
  KEY idx_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
"""

SOURCES_DDL = f"""
CREATE TABLE IF NOT EXISTS {SOURCES_TABLE} (
  name VARCHAR(128) NOT NULL,
  path VARCHAR(255) NOT NULL,
  sha256 CHAR(16) NULL,
  built_at VARCHAR(32) NOT NULL,
  indexed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
"""


@dataclass
class ChunkRow:
    chunk: Chunk
    model: str
    text_hash: str
    source_hash: str | None
    vector: list[float]


@dataclass
class KnowledgeIndex:
    model: str
    chunks: list[Chunk] = field(default_factory=list)
    hashes: list[str] = field(default_factory=list)
    matrix: np.ndarray = field(default_factory=lambda: np.zeros((0, 0), dtype=np.float32))
    # The chunk manifest the index was built from.
    manifest: dict = field(default_factory=dict)

    @property
    def chunk_ids(self) -> list[str]:
        return [c.chunk_id for c in self.chunks]

    def by_id(self) -> dict[str, int]:
        return {c.chunk_id: i for i, c in enumerate(self.chunks)}


def ensure_tables(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(text(TABLE_DDL))
        conn.execute(text(SOURCES_DDL))


def _chunk_from_row(r) -> Chunk:
    aliases = r.aliases if isinstance(r.aliases, list) else json.loads(r.aliases)
    meta = r.meta if isinstance(r.meta, dict) else json.loads(r.meta)
    return Chunk(str(r.chunk_id), str(r.source), str(r.title), str(r.section), str(r.term), str(r.text), aliases, meta)


def load_rows(engine: Engine, model: str) -> list[ChunkRow]:
    with engine.connect() as conn:
        result = conn.execute(
            text(f"SELECT chunk_id, source, title, section, term, aliases, text, meta, model, text_hash, source_hash, vector FROM {TABLE} WHERE model = :model ORDER BY chunk_id"),
            {"model": model},
        )
        rows = []
        for r in result:
            vector = r.vector if isinstance(r.vector, list) else json.loads(r.vector)
            rows.append(ChunkRow(_chunk_from_row(r), str(r.model), str(r.text_hash), r.source_hash, vector))
        return rows


def load_hashes(engine: Engine, model: str) -> dict[str, str]:
    with engine.connect() as conn:
        result = conn.execute(text(f"SELECT chunk_id, text_hash FROM {TABLE} WHERE model = :model"), {"model": model})
        return {str(r.chunk_id): str(r.text_hash) for r in result}


def replace_chunks(engine: Engine, rows: list[ChunkRow]) -> None:
    """Upserts the given chunks in one transaction."""
    if not rows:
        return
    with engine.begin() as conn:
        for row in rows:
            c = row.chunk
            conn.execute(
                text(
                    f"REPLACE INTO {TABLE} (chunk_id, source, title, section, term, aliases, text, meta, model, text_hash, source_hash, vector) "
                    "VALUES (:id, :source, :title, :section, :term, :aliases, :text, :meta, :model, :hash, :source_hash, :vector)"
                ),
                {
                    "id": c.chunk_id,
                    "source": c.source,
                    "title": c.title[:128],
                    "section": c.section[:255],
                    "term": c.term[:128],
                    "aliases": json.dumps(c.aliases, ensure_ascii=False),
                    "text": c.text,
                    "meta": json.dumps(c.meta, ensure_ascii=False),
                    "model": row.model,
                    "hash": row.text_hash,
                    "source_hash": row.source_hash,
                    "vector": json.dumps(row.vector),
                },
            )


def delete_chunks(engine: Engine, chunk_ids: list[str]) -> None:
    if not chunk_ids:
        return
    with engine.begin() as conn:
        for cid in chunk_ids:
            conn.execute(text(f"DELETE FROM {TABLE} WHERE chunk_id = :id"), {"id": cid})


def write_sources(engine: Engine, manifest: dict) -> None:
    with engine.begin() as conn:
        conn.execute(text(f"DELETE FROM {SOURCES_TABLE}"))
        for name, entry in manifest.get("sources", {}).items():
            conn.execute(
                text(f"INSERT INTO {SOURCES_TABLE} (name, path, sha256, built_at) VALUES (:name, :path, :sha, :built)"),
                {"name": name[:128], "path": entry["path"][:255], "sha": entry.get("sha256"), "built": manifest.get("built_at", "")[:32]},
            )


def index_from_rows(rows: list[ChunkRow], model: str, manifest: dict | None = None) -> KnowledgeIndex:
    index = KnowledgeIndex(model=model, manifest=manifest or {})
    index.chunks = [r.chunk for r in rows]
    index.hashes = [r.text_hash for r in rows]
    index.matrix = np.array([r.vector for r in rows], dtype=np.float32) if rows else np.zeros((0, 0), dtype=np.float32)
    return index


def write_cache(index: KnowledgeIndex, path: Path = CACHE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".knowledge-", suffix=".npz")
    os.close(fd)
    np.savez(
        tmp,
        model=np.array(index.model),
        chunks=np.array([json.dumps(c.to_json(), ensure_ascii=False) for c in index.chunks]),
        hashes=np.array(index.hashes),
        matrix=index.matrix,
        manifest=np.array(json.dumps(index.manifest)),
    )
    os.replace(tmp if tmp.endswith(".npz") else tmp + ".npz", path)


def load_cache(path: Path = CACHE_PATH) -> KnowledgeIndex | None:
    if not path.exists():
        return None
    try:
        with np.load(path, allow_pickle=False) as data:
            index = KnowledgeIndex(model=str(data["model"]), manifest=json.loads(str(data["manifest"])))
            chunks = []
            for raw in data["chunks"]:
                d = json.loads(str(raw))
                d.pop("header", None)
                chunks.append(Chunk(**d))
            index.chunks = chunks
            index.hashes = [str(x) for x in data["hashes"]]
            index.matrix = data["matrix"]
            return index
    except (OSError, ValueError, KeyError, TypeError):
        return None


def load_index(engine_factory, model: str, cache_path: Path = CACHE_PATH) -> KnowledgeIndex:
    """The cache when present (fast), else the table (and refresh the cache)."""
    cached = load_cache(cache_path)
    if cached is not None and cached.model == model:
        return cached
    engine = engine_factory()
    ensure_tables(engine)
    manifest = {}
    with engine.connect() as conn:
        rows = conn.execute(text(f"SELECT name, path, sha256, built_at FROM {SOURCES_TABLE}")).all()
    if rows:
        manifest = {"built_at": str(rows[0].built_at), "sources": {str(r.name): {"path": str(r.path), "sha256": r.sha256} for r in rows}}
    index = index_from_rows(load_rows(engine, model), model, manifest)
    if index.chunks:
        write_cache(index, cache_path)
    return index


def freshness(index: KnowledgeIndex, root: Path = REPO_ROOT) -> list[str]:
    """Why the index may be stale: chunk files rebuilt since it was written, or
    sources edited since the chunks were built. Empty means current."""
    problems = []
    manifest = index.manifest or {}
    if not manifest:
        problems.append("the index records no source manifest; run npm run knowledge:chunks and npm run index:knowledge")
        return problems
    if manifest.get("chunks"):
        problems.extend(stale_chunk_files(manifest, root))
    current = read_manifest(root / "knowledge" / "chunks" / "manifest.json")
    if current and current.get("built_at") != manifest.get("built_at"):
        problems.append(f"the chunks were rebuilt at {current.get('built_at')} after the index was written from the build of {manifest.get('built_at')}")
    problems.extend(stale_sources(manifest, root))
    return sorted(set(problems))
