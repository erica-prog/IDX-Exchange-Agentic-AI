"""Hybrid retrieval over the knowledge index (ADR-0008, D17-A).

Two signals, fused into one relevance: cosine similarity over the chunk
vectors plus a bonus for an exact term-or-alias match on the question
(acronyms such as DOM retrieve unevenly by embedding alone). Reciprocal-rank
fusion was tried first and dropped: it compresses every non-matching chunk
into a narrow band, so maximal marginal relevance then filled the second and
third slots with unrelated chunks (ADR-0008, implementation note). A source filter narrows the
candidates when the wording names a field or column, asks how a number is
computed, or asks for a saved summary. Maximal marginal relevance picks the
top chunks; two floors decide abstention: the best cosine must clear an
absolute floor and stand out from the corpus average, unless an exact term
matched.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

import numpy as np

from idx.embeddings.search import cosine_scores, mmr, query_vector
from idx.knowledge.chunk import STOP_WORDS, Chunk
from idx.knowledge.store import KnowledgeIndex

TOP_K = 3
SHORTLIST = 20
LEXICAL_BONUS_PER_WORD = 0.15
LEXICAL_BONUS_CAP = 0.4
MMR_LAMBDA = 0.85
# Floors, calibrated on eval/knowledge/golden.jsonl (see `npm run eval:knowledge`).
ABS_FLOOR = 0.27
GAP_FLOOR = 0.12
LEXICAL_MIN_COSINE = 0.15

FIELD_WORDS = re.compile(r"\b(field|fields|column|columns|reso|trestle|schema|table|rets_property|california_sold|listing_embeddings)\b", re.I)
METHOD_WORDS = re.compile(r"\b(how (do|does|did) (you|the assistant|it) (compute|calculate|measure|count|decide|pick|define)|your (numbers?|method|verdict|window|trend)|this assistant|computed|calculated)\b", re.I)
SUMMARY_WORDS = re.compile(r"\b(your [a-z ]*summary|what (did|do) you say about|you said about|your (take|analysis|report) on|summary (of|for))\b", re.I)


@dataclass
class Hit:
    chunk: Chunk
    cosine: float
    lexical: float
    fused: float

    def to_json(self) -> dict:
        return {**self.chunk.to_json(), "score": round(self.cosine, 4), "lexical": round(self.lexical, 3), "fused": round(self.fused, 4)}


@dataclass
class Retrieval:
    query: str
    hits: list[Hit]
    abstain: bool
    reason: str
    best_cosine: float
    mean_cosine: float
    sources: list[str]
    candidates: int
    floors: dict = field(default_factory=dict)

    def to_json(self) -> dict:
        return {
            "query": self.query,
            "abstain": self.abstain,
            "reason": self.reason,
            "best_cosine": round(self.best_cosine, 4),
            "mean_cosine": round(self.mean_cosine, 4),
            "sources": self.sources,
            "candidates": self.candidates,
            "floors": self.floors,
            "results": [] if self.abstain else [h.to_json() for h in self.hits],
            "shortlist": [{"chunk_id": h.chunk.chunk_id, "score": round(h.cosine, 4), "lexical": round(h.lexical, 3)} for h in self.hits],
        }


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[-_/,:;()?!.'\"]+", " ", text.lower())).strip()


def source_filter(query: str) -> list[str] | None:
    """Which sources the wording points at; None means every source."""
    if SUMMARY_WORDS.search(query):
        return ["summary"]
    if METHOD_WORDS.search(query):
        return ["method", "metric"]
    if FIELD_WORDS.search(query):
        return ["trestle", "schema"]
    return None


def lexical_score(query_norm: str, chunk: Chunk) -> float:
    """Longest term or alias of the chunk that appears whole in the question, in words; 0 when none."""
    best = 0.0
    phrases = [(chunk.term, 1.0)] + [(a, 0.95) for a in chunk.aliases]
    for phrase, weight in phrases:
        p = normalize(phrase)
        words = [w for w in p.split() if w not in STOP_WORDS]
        if not p or len(p) < 3 or not words:
            continue
        if re.search(rf"(?<![a-z0-9]){re.escape(p)}(?![a-z0-9])", query_norm):
            best = max(best, weight * len(p.split()))
    return best


def retrieve_knowledge(index: KnowledgeIndex, query: str, *, top_k: int = TOP_K, sources: list[str] | None = None, use_mmr: bool = True, query_vec: list[float] | None = None) -> Retrieval:
    wanted = sources if sources is not None else source_filter(query)
    keep = [i for i, c in enumerate(index.chunks) if wanted is None or c.source in wanted]
    floors = {"abs": ABS_FLOOR, "gap": GAP_FLOOR, "lexical_min": LEXICAL_MIN_COSINE}
    if not keep:
        return Retrieval(query, [], True, "no chunks in the requested sources", 0.0, 0.0, wanted or [], 0, floors)
    qv = np.asarray(query_vec if query_vec is not None else query_vector(query), dtype=np.float32)
    matrix = index.matrix[keep]
    cos = cosine_scores(qv, matrix)
    qn = normalize(query)
    lex = np.array([lexical_score(qn, index.chunks[i]) for i in keep], dtype=np.float32)

    fused = cos + np.minimum(lex * LEXICAL_BONUS_PER_WORD, LEXICAL_BONUS_CAP).astype(np.float32)

    # Only chunks that clear the absolute floor on their own may fill a slot; MMR diversifies among those.
    shortlist = [int(i) for i in np.argsort(-fused)[:SHORTLIST] if fused[i] >= ABS_FLOOR] or [int(np.argmax(fused))]
    ids = [index.chunks[keep[i]].chunk_id for i in shortlist]
    if use_mmr:
        ranked = mmr(qv, ids, matrix[shortlist], top_k, lam=MMR_LAMBDA, relevance=fused[shortlist])
        picked = [shortlist[ids.index(cid)] for cid, _ in ranked]
    else:
        picked = shortlist[:top_k]
    hits = [Hit(index.chunks[keep[i]], float(cos[i]), float(lex[i]), float(fused[i])) for i in picked]

    best = float(cos.max())
    mean = float(cos.mean())
    top = hits[0] if hits else None
    if top and top.lexical > 0 and top.cosine >= LEXICAL_MIN_COSINE:
        abstain, reason = False, f"exact match on '{top.chunk.term}'"
    elif best < ABS_FLOOR:
        abstain, reason = True, f"best cosine {best:.2f} is under the floor {ABS_FLOOR}"
    elif best - mean < GAP_FLOOR:
        abstain, reason = True, f"best cosine {best:.2f} is only {best - mean:.2f} above the corpus average (floor {GAP_FLOOR})"
    else:
        abstain, reason = False, f"best cosine {best:.2f} clears both floors"
    return Retrieval(query, hits, abstain, reason, best, mean, wanted or sorted({c.source for c in index.chunks}), len(keep), floors)
