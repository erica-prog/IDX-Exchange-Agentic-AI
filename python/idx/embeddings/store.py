"""Where embeddings live: a MySQL table (source of truth) plus an .npz cache
that makes a cold process start fast. The indexer is the only writer."""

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

TABLE = "listing_embeddings"
CACHE_PATH = Path(os.environ.get("IDX_EMBEDDINGS_CACHE", REPO_ROOT / "data" / "embeddings" / "cache.npz"))

# Vectors are stored as JSON arrays: portable across MySQL versions, and the
# whole table is loaded into NumPy once per process anyway.
TABLE_DDL = f"""
CREATE TABLE IF NOT EXISTS {TABLE} (
  listing_id VARCHAR(32) NOT NULL,
  kind ENUM('listing', 'sentence') NOT NULL,
  seq SMALLINT NOT NULL DEFAULT 0,
  model VARCHAR(64) NOT NULL,
  text_hash CHAR(16) NOT NULL,
  text TEXT NULL,
  vector JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (listing_id, kind, seq),
  KEY idx_model (model)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
"""


@dataclass
class EmbeddingRow:
    listing_id: str
    kind: str  # "listing" | "sentence"
    seq: int
    model: str
    text_hash: str
    text: str | None
    vector: list[float]


@dataclass
class EmbeddingIndex:
    model: str
    listing_ids: list[str] = field(default_factory=list)
    listing_matrix: np.ndarray = field(default_factory=lambda: np.zeros((0, 0)))
    listing_hashes: list[str] = field(default_factory=list)
    sentence_listing_ids: list[str] = field(default_factory=list)
    sentence_texts: list[str] = field(default_factory=list)
    sentence_matrix: np.ndarray = field(default_factory=lambda: np.zeros((0, 0)))

    def listing_pairs(self) -> list[tuple[str, list[float]]]:
        return [(lid, self.listing_matrix[i].tolist()) for i, lid in enumerate(self.listing_ids)]

    def sentences_for(self, listing_id: str) -> list[int]:
        return [i for i, lid in enumerate(self.sentence_listing_ids) if lid == listing_id]


def ensure_table(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(text(TABLE_DDL))


def load_rows(engine: Engine, model: str) -> list[EmbeddingRow]:
    with engine.connect() as conn:
        result = conn.execute(
            text(f"SELECT listing_id, kind, seq, model, text_hash, text, vector FROM {TABLE} WHERE model = :model ORDER BY listing_id, kind, seq"),
            {"model": model},
        )
        rows = []
        for r in result:
            vector = r.vector if isinstance(r.vector, list) else json.loads(r.vector)
            rows.append(EmbeddingRow(str(r.listing_id), str(r.kind), int(r.seq), str(r.model), str(r.text_hash), r.text, vector))
        return rows


def replace_listing(engine: Engine, listing_id: str, rows: list[EmbeddingRow]) -> None:
    """Replaces every row for one listing in a single transaction."""
    with engine.begin() as conn:
        conn.execute(text(f"DELETE FROM {TABLE} WHERE listing_id = :lid"), {"lid": listing_id})
        for row in rows:
            conn.execute(
                text(
                    f"INSERT INTO {TABLE} (listing_id, kind, seq, model, text_hash, text, vector) "
                    "VALUES (:lid, :kind, :seq, :model, :hash, :text, :vector)"
                ),
                {
                    "lid": row.listing_id,
                    "kind": row.kind,
                    "seq": row.seq,
                    "model": row.model,
                    "hash": row.text_hash,
                    "text": row.text,
                    "vector": json.dumps(row.vector),
                },
            )


def delete_listings(engine: Engine, listing_ids: list[str]) -> None:
    if not listing_ids:
        return
    with engine.begin() as conn:
        for lid in listing_ids:
            conn.execute(text(f"DELETE FROM {TABLE} WHERE listing_id = :lid"), {"lid": lid})


def index_from_rows(rows: list[EmbeddingRow], model: str) -> EmbeddingIndex:
    listings = [r for r in rows if r.kind == "listing"]
    sentences = [r for r in rows if r.kind == "sentence"]
    index = EmbeddingIndex(model=model)
    index.listing_ids = [r.listing_id for r in listings]
    index.listing_hashes = [r.text_hash for r in listings]
    index.listing_matrix = np.array([r.vector for r in listings], dtype=np.float32) if listings else np.zeros((0, 0), dtype=np.float32)
    index.sentence_listing_ids = [r.listing_id for r in sentences]
    index.sentence_texts = [r.text or "" for r in sentences]
    index.sentence_matrix = np.array([r.vector for r in sentences], dtype=np.float32) if sentences else np.zeros((0, 0), dtype=np.float32)
    return index


def write_cache(index: EmbeddingIndex, path: Path = CACHE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".cache-", suffix=".npz")
    os.close(fd)
    np.savez(
        tmp,
        model=np.array(index.model),
        listing_ids=np.array(index.listing_ids),
        listing_hashes=np.array(index.listing_hashes),
        listing_matrix=index.listing_matrix,
        sentence_listing_ids=np.array(index.sentence_listing_ids),
        sentence_texts=np.array(index.sentence_texts),
        sentence_matrix=index.sentence_matrix,
    )
    # np.savez appends .npz when the name lacks it; mkstemp already gave us one.
    os.replace(tmp if tmp.endswith(".npz") else tmp + ".npz", path)


def load_cache(path: Path = CACHE_PATH) -> EmbeddingIndex | None:
    if not path.exists():
        return None
    try:
        with np.load(path, allow_pickle=False) as data:
            index = EmbeddingIndex(model=str(data["model"]))
            index.listing_ids = [str(x) for x in data["listing_ids"]]
            index.listing_hashes = [str(x) for x in data["listing_hashes"]]
            index.listing_matrix = data["listing_matrix"]
            index.sentence_listing_ids = [str(x) for x in data["sentence_listing_ids"]]
            index.sentence_texts = [str(x) for x in data["sentence_texts"]]
            index.sentence_matrix = data["sentence_matrix"]
            return index
    except (OSError, ValueError, KeyError):
        return None


def load_index(engine_factory, model: str, cache_path: Path = CACHE_PATH) -> EmbeddingIndex:
    """The cache when present (fast), else the table (and refresh the cache)."""
    cached = load_cache(cache_path)
    if cached is not None and cached.model == model:
        return cached
    engine = engine_factory()
    ensure_table(engine)
    index = index_from_rows(load_rows(engine, model), model)
    if index.listing_ids:
        write_cache(index, cache_path)
    return index
