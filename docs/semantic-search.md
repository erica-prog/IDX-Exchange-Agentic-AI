# Semantic search

Listings are found by meaning as well as by filters. The Python package
`python/idx/embeddings/` owns the index and the ranking; the TypeScript agent
`src/agents/semantic-search/agent.ts` calls it and formats the reply.

## The index

`npm run index:embeddings` (`python -m idx.cli.index_listings`):

1. reads every Active listing (capped by `--limit`, default 300);
2. builds the listing text (type, city, beds, baths, size, year, price, then
   the agent's remarks) and splits the remarks into sentences (25 to 300
   characters, at most 12 per listing);
3. embeds only what changed, by text hash, with `text-embedding-3-small`;
4. writes one row per listing vector and one per sentence into the MySQL
   table `listing_embeddings`, deletes off-market listings, and writes
   `data/embeddings/cache.npz` for a fast cold start.

The sample: 100 listings, 873 sentences, 973 inputs on the first run, zero
on a re-run.

## Searching

`python -m idx.cli.semantic_search --query ... [--filters JSON] [--exclude ids] [--seed id] [--top-k N]`:

1. **Filter in SQL.** Hard filters (city, price bounds, beds, baths, size,
   type, pool, view, HOA cap) become a parameterized query over
   `rets_property`, the same conditions as the TypeScript builder, capped at
   500 candidate IDs. Filters are never violated by the ranking.
2. **Rank in NumPy.** Cosine similarity between the query vector and the
   candidates' listing vectors.
3. **Blend with the best sentence.** A lifestyle query ("quiet among tall
   trees") scores about 0.28 against whole listings, which are diluted by
   price and bed counts, but 0.44 against the one sentence that says it.
   The shortlist's relevance is half listing, half best sentence, and that
   sentence is shown under the card as `Why: "..."`.
4. **Diversify.** Maximal marginal relevance (λ = 0.7) so three units of the
   same new-build plan do not fill one page.
5. **Exclude and seed.** IDs already shown are skipped ("more" never
   repeats); `--seed` ranks by similarity to a listing's stored vector
   ("more like #2").
6. **Cache query vectors** in `data/embeddings/query-cache.json` (LRU 500).

## Relevance floors

Measured on the sample (`docs/plans/agent-architecture-plan.md` has the
method): off-topic text ("what is the weather tomorrow", "how do I cook
pasta") scores 0.10 to 0.21 against listings and 0.12 to 0.24 blended; real
matches score 0.23+ and 0.29+. The agent keeps a match when the blended score
is at least 0.28 **and** the listing score at least 0.22 ("should I buy
Tesla stock" blends to 0.32 through one investment sentence but fails the
listing floor). Above 0.45 the heading says "Close matches", otherwise
"Loose matches".

## Evaluation

`eval/semantic/golden.jsonl` holds 38 queries written from the listing
remarks, each with the listing(s) it paraphrases; nine are marked
`no_shared_words` because they share no content words with their target.
`npm run eval:semantic` reports hit@5, MRR, and the no-shared-words hit@5,
and fails below 0.8 / 0.6.

| Variant | hit@5 | MRR | no-shared hit@5 |
| --- | --- | --- | --- |
| listing vectors only, MMR | 0.95 | 0.90 | 0.89 |
| blended with best sentence, MMR (current) | 1.00 | 0.96 | 1.00 |

Query embeddings are cached, so re-running the evaluation costs nothing.

## Ideas kept for later

- **Query templating** (`build_query_text`, `--template`): phrase the query
  like a listing when filters exist. Implemented behind a flag; not enabled
  because the golden set already saturates.
- **Lifestyle facets**: embed ~20 facet descriptions ("mountain retreat",
  "walkable urban", "entertainer's backyard", "fixer with potential") and
  score every listing once, so search can say "3 of these are mountain
  retreats" and the market agent can answer "which city has the most
  entertainer homes".
- **Scale**: at 228K listings a float32 matrix is 1.4 GB; move the cache to
  an approximate index (FAISS, hnswlib) or pgvector when a full scan exceeds
  about 300 ms (ADR-0004).
