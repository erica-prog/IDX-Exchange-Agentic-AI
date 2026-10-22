# ADR-0004: Embeddings in a MySQL table with an .npz cache; filter in SQL, rank in NumPy

Status: accepted (2026-10-21)

## Context

Week 6 stored 100 listing vectors in `data/embeddings/listings.jsonl` and
ranked them with a NumPy scan in a fresh Python process per message. That
cannot combine with hard filters, cannot explain a match, and will not
survive the move from 100 to 228K listings.

## Decision

- `listing_embeddings` (MySQL) is the source of truth: one row per listing
  vector and one per sentence of the agent's remarks, keyed by
  (listing_id, kind, seq), with the model name and a text hash. The indexer
  (`python -m idx.cli.index_listings`) re-embeds only changed text, deletes
  off-market listings, and writes `data/embeddings/cache.npz` for a fast
  cold start.
- Search (`python -m idx.cli.semantic_search`) applies the hard filters as a
  parameterized SQL query over `rets_property` (the same conditions as the
  TypeScript builder), ranks the candidates by cosine similarity, blends the
  whole-listing score with the best remark sentence, diversifies with maximal
  marginal relevance, skips IDs already shown, and can rank by similarity to
  a seed listing ("more like #2").
- Query embeddings are cached on disk, so repeats and evaluations are free.
- `eval/semantic/golden.jsonl` and `npm run eval:semantic` guard quality
  (hit@5 and MRR, with a subset of paraphrases that share no words).

## Alternatives

- Keep the JSONL scan. Rejected: no hybrid search, no explanations.
- A long-running vector service (FAISS or hnswlib over HTTP). Deferred: the
  sample is 100 listings. The switch is a documented step triggered by a
  measured full-scan time above about 300 ms, not a guess.

## Consequences

At 228K listings a float32 matrix is 1.4 GB; the cache will need to move to
an approximate index or pgvector at that point. The relevance floor is now
two-part (blended score and whole-listing score) because lifestyle queries
score low against listing vectors diluted by price and bed counts.
