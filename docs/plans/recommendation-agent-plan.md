# Plan: the recommendation agent (Week 7 and beyond)

Status: **ready within authorized scope** (planning only; no code changed).
Owner of the requirements: this document plus the handbook's Week 7 chapter;
accepted decisions in `docs/decisions/`. Routine choices below follow
ADR-0001 (layout), ADR-0003 (model use), ADR-0004 (vector storage), and
ADR-0005 (conversation policy).

## 1. Outcome and scope

Add the third agent the handbook's registry names: `recommendationAgent`,
"surfaces similar listings with comp validation". Given a seed listing the
user likes, it returns the top 5 similar active listings ranked by a hybrid
score (structured facts plus embedding similarity), each annotated with a
comp-validated price assessment from `california_sold`.

In scope: `src/agents/recommendation/`, the Python scoring it reuses, router
intents, orchestrator wiring, tests, docs, and the registry naming the user
asked for. Out of scope: Weeks 8 (RAG) and 11 (email); learning from user
feedback beyond the session (listed as a later idea); any change to the
licensed-data rules (≤50 rows, parameterized SQL only).

Unresolved questions that could change the plan are in section 4 (D6, D7).
Everything else is routine under the accepted decisions.

## 2. What the inspection established

- **What exists.** "More like #2" already ranks active listings by cosine
  similarity to the seed's stored vector (`python/idx/embeddings/search.py`,
  `--seed`), excluding the seed and anything shown. That is the
  semantic 40 % of the handbook's score with no structured part and no comp
  check. The negotiation handler (`src/orchestrator/orchestrate.ts`) already
  computes a comp range for one listing with the ±20 % size band the
  handbook uses; `getComps` and `getMarketStats` in `src/data/sold.ts`
  accept a `sqftRange` segment.
- **Handbook contract (items 32–35).** `calculate_similarity_score`: price
  tiers (<$50k +20, <$150k +12, <$300k +5), same bed count +15, same city
  +15, cosine ×40. `validate_with_comps(city, sqft, price)`: average price
  per sq ft of residential sales within ±20 % of the size, over 6 months,
  times the size, with `delta_pct` = (list − comp) / comp. Deliverable: top
  5 by hybrid score, each annotated; a deliberately overpriced and an
  underpriced candidate must show the right sign.
- **Data facts that shape the design.** 100 active listings in 42 cities;
  only Los Angeles (7), Hemet (4), Walnut (3), Mountain House (3) and
  Beverly Hills (3) have more than two. A "same city" bonus therefore pays
  out rarely; the handbook rubric at this sample size ranks mostly by
  semantics and price. `california_sold` has 74,000 sales, March 31 to
  August 14, 2026, so the "6 months" window must anchor to the data-through
  date (as every other window does), and comps are plentiful in most cities.
  `L_ListingID` ↔ `ListingKey` matches only for homes that sold, so a seed
  rarely has its own sale; comps are by city, size band, and type.
- **The agent registry the user wants.** `propertySearchAgent`,
  `marketStatsAgent`, `recommendationAgent`. Today the modules are named
  `property-search`, `market-analytics`, `semantic-search`, with no exported
  registry object. Routing is by intent in `orchestrate.ts`.
- **Neurobase shapes worth borrowing** (`src/agents/`, `src/rag/`): a
  per-agent `process(input) → output` contract; a `candidate-selector`
  that generates several candidates and ranks them by a measured cost; a
  `feedback-loop` with temporal decay; an `explainer` that narrates the
  result after it is computed. Not borrowed: fork/sandbox machinery and
  text-to-SQL.

Hypotheses, not verified: that the handbook weights produce useful rankings
on this sample (the eval in slice R4 measures it); that users will phrase
"recommend" the ways listed in R2 (fixtures cover the phrasings I expect).

## 3. Acceptance criteria

| ID | Criterion | Basis |
| --- | --- | --- |
| AC-R1 | `calculate_similarity_score(target, candidate, sim)` returns the handbook's points exactly for the tier boundaries ($49,999 vs $50,000, same vs different beds and city, sim 0 and 1). | handbook item 32 |
| AC-R2 | `validate_with_comps(city, sqft, price)` returns `comp_count`, `comp_price`, `delta_pct` from sales within ±20 % of the size in the 6 months before the data-through date; a listing priced 30 % above its comp price has `delta_pct ≈ +30`, one 20 % below ≈ −20. | handbook items 33, 35 |
| AC-R3 | Given a seed listing ID, the agent returns at most 5 active listings, seed excluded, ranked by hybrid score descending, each with its score breakdown and comp assessment. | handbook item 34 |
| AC-R4 | Every recommendation card states the asking price, the comp-implied price labelled as an estimate, the delta, the number of comps, and the window; a candidate with fewer than 3 comps says "not enough comparable sales" instead of a delta. | conversation standards (`docs/conversation-design.md`) |
| AC-R5 | Phrasings route correctly: "recommend something like #2", "what else would I like", "similar to the Topanga one but cheaper", "homes like this with a pool", "why this one?", "more recommendations". "More like #2" keeps working. | router fixtures |
| AC-R6 | A seed can be a shown listing, the last opened listing, or the user's own criteria when nothing is shown ("recommend me something": the agent asks for a city and one of budget or description, then recommends from a synthetic seed). | section 5 |
| AC-R7 | "Why this one?" explains the score (price band, beds, city, similarity sentence) and the comp check in plain words. | provenance pattern already used by "why?" |
| AC-R8 | "Not this one" / "more like the first, less like the third" re-ranks without a new embedding call. | section 5, feedback |
| AC-R9 | Hard filters carried from the conversation (budget, type, beds) are never violated by a recommendation. | ADR-0004 hybrid rule |
| AC-R10 | `npm run eval:recommend` reports a pairwise agreement score against a small human-labelled set and fails below a threshold set after the first run. | eval pattern from `eval/semantic` |
| AC-R11 | An exported `AGENT_REGISTRY` names `propertySearchAgent`, `marketStatsAgent`, `recommendationAgent` (and `semanticSearchAgent`) with their intents, and `orchestrate.ts` dispatches through it. | user request |

Exclusions: no learned weights across users; no email; no new data sources.

## 4. Decisions

**D6 — Where the score is computed.** (A) In Python next to the vectors:
`idx/recommend/score.py` takes a seed ID, pulls the candidates' structured
fields with one parameterized query, computes cosine from the cache, applies
the rubric, and returns the top N with breakdowns. (B) In TypeScript, calling
Python only for cosine scores. Recommendation: **A**. The vectors and the
candidate rows are both one process away in Python, the handbook's
functions are Python, and the comp check is one more SQLAlchemy query. The
TypeScript agent formats and remembers, which is the existing split.

**D7 — Recommend from criteria when there is no seed.** (A) Refuse until a
listing is in focus. (B) Build a synthetic seed from the session: the
remembered filters plus the description text, embedded once, scored against
candidates with the same rubric (price tier against the budget midpoint,
beds against the asked minimum, city against the asked city).
Recommendation: **B**, because "recommend me something" is the most natural
first message and the handbook's `lastResults?.[0]` fallback is weaker.

**D8 — Weights.** Keep the handbook's rubric as the default and expose a
second profile tuned on this sample: because 42 of 100 listings are alone
in their city, "same city" earns 15 points only for a handful, so the
tuned profile spends those points on a "same region" bonus (city of the
seed, else the same county inferred from the sold table's `PostalCode`
prefix, else 0) and on a size tier (±10 % / ±25 % of sq ft). The eval in
R4 decides which profile is default; both are selectable (`--profile`).
Routine: no decision needed, the handbook explicitly invites tuning.

## 5. Design

### Module layout (ADR-0001)

```text
src/agents/recommendation/
  agent.ts         recommendationAgent: seed resolution, filters, formatting, focus
  seed.ts          seed from a listing, the last opened listing, or the session's criteria
  feedback.ts      "not this one" / "more like #1, less like #3": in-session re-ranking
  explain.ts       "why this one?" from the score breakdown and comp facts
  python-bridge.ts runs `python -m idx.cli.recommend`
src/agents/registry.ts   AGENT_REGISTRY = { propertySearchAgent, marketStatsAgent, recommendationAgent, semanticSearchAgent }
python/idx/recommend/
  score.py         calculate_similarity_score (handbook) + profiles
  comps.py         validate_with_comps (handbook, data-anchored window)
  engine.py        candidates → hybrid rank → comp validation → JSON
python/idx/cli/recommend.py
eval/recommend/pairs.jsonl       human-labelled "A is a better recommendation than B for seed S"
prompts/recommendation-explainer.md   optional narration (IDX_LLM=on), grounded like the market narrator
```

`market-analytics` and `property-search` keep their folder names;
`registry.ts` gives them the handbook's agent names without a rename churn.

### The pipeline (`idx.recommend.engine`)

1. **Seed.** A listing ID (vector from the cache, facts from `rets_property`),
   or a synthetic seed: criteria text embedded through the query cache, with
   price = budget midpoint (or the cap × 0.9), beds, city, type.
2. **Candidates.** All active listings except the seed and the shown IDs,
   through the same SQL pre-filter as semantic search when hard filters exist
   (AC-R9); capped at 500.
3. **Score.** Cosine for all candidates in one matrix product; the rubric per
   candidate; profile chosen by flag. Ties broken by cosine.
4. **Diversify.** The same MMR used by semantic search, so five units of one
   new-build plan do not fill the list.
5. **Validate with comps.** For each of the top 5: comps in the candidate's
   city within ±20 % of its size, same `PropertySubType` when ≥3 exist,
   otherwise any residential; window = 6 months before the data-through
   date; `comp_price`, `delta_pct`, `comp_count`; verdict words: "in line"
   (|delta| ≤ 5), "above comps" (+5 to +15), "well above comps" (> +15),
   "below comps" / "well below comps". Fewer than 3 comps → "not enough
   comparable sales" and no delta (AC-R4).
6. **Return JSON.** `{seed, profile, results: [{listing_id, score, breakdown:{price, beds, city|region, size, semantic}, why_sentence, comps:{count, comp_price, delta_pct, window}}]}`.

### The agent (`recommendationAgent`)

- Intents: `recommend` (new) plus the existing `reference` with
  `wantsSimilar`, which now routes here instead of to plain seeded
  similarity. "More like #2" therefore becomes a recommendation with comp
  validation (the handbook's deliverable) while "a quiet cabin among pines"
  stays a semantic search.
- Reply shape: heading "Homes like #2 (621 Brian Street, Hemet), ranked by
  how closely they match and checked against recent sales"; five cards; under
  each: `Match: price within $50k, same beds, reads alike ("…sentence…")`
  and `Comps: 12 similar sales suggest about $415,000 (estimate); asking
  $409,900 is in line` or `Comps: not enough comparable sales`; footer with
  the window, "asking prices vs sale prices", the source line, and the
  follow-ups ("why #3?", "not this one", "more", "can I offer less on #1?").
- Focus: `kind: "listings", mode: "recommend", seedId`, so "more", "#n",
  "cheaper", "can I offer less?", and "why?" keep working through the
  existing discourse machinery. "More" asks the engine for the next five
  with the shown IDs excluded.
- Provenance for "why?": the profile, the weights, the comp window, and the
  caveat that comps are by city and size, not by condition.

### New ideas beyond the handbook

1. **Criteria seeds (D7).** Recommend without a liked listing.
2. **In-session feedback (`feedback.ts`).** "Not this one" removes it and
   re-ranks; "more like #1, less like #3" adds +0.5 × and −0.5 × of those
   listings' vectors to the seed vector (the classic Rocchio update) and
   re-scores without a new embedding call. Kept in the session, forgotten
   with it. This is neurobase's feedback-loop idea scaled down to one
   conversation.
3. **Comp verdicts as a ranking tie-breaker.** With `--profile tuned`, a
   candidate "well above comps" loses 5 points, so two equally similar homes
   rank the fairly-priced one first. The handbook validates after ranking;
   this lets the validation inform it, and the eval tells whether it helps.
4. **"Why this one?"** A score breakdown in words, plus the best-matching
   remark sentence already produced by semantic search.
5. **Trade-off hints.** When the top candidate is in a different city, the
   reply says "closest match is in Chico, 1 of 5; say 'same city only' to
   stay in Hemet", turning a weak "same city" bonus into a user choice.
6. **Pairwise eval set.** Twenty "for seed S, A beats B" judgments written
   by hand from the remarks; `npm run eval:recommend` reports agreement for
   each profile. This is how D8 gets settled with evidence.
7. **Grounded narration (IDX_LLM=on).** An optional one-paragraph "why these
   five" from the facts JSON, through the same grounding check as the market
   narrator. Off by default (ADR-0003).

## 6. Slices and verification

Dependencies: R1 → R2 → R3; R4 and R5 after R3; R6 last.

**R1 — Python engine (handbook core).** `score.py`, `comps.py`, `engine.py`,
`cli/recommend.py`. Tests (`python/tests/test_recommend.py`): rubric tier
boundaries (AC-R1); comp math on a fake frame with an overpriced and an
underpriced candidate (AC-R2, item 35); engine ranking on a small in-memory
index with filters (AC-R3, AC-R9); window anchored to the data-through
date. Risk: the sold table's `PropertySubType` is null for 120 rows; the
assumption is that falling back to "any residential" below 3 typed comps is
safe, checked by a test with a null-typed seed.

**R2 — Router and registry.** `recommend` intent patterns (AC-R5), reference
`wantsSimilar` routed to the agent, `src/agents/registry.ts` (AC-R11),
`orchestrate.ts` dispatch through the registry. Tests: router fixtures
(≥8 per phrasing family, IDs `IDX-RTR-15x`), one dispatch test per registry
entry. Risk: "like" is common ("I'd like 3 beds"); the pattern requires a
reference or "similar/like this/like that/recommend", checked by negative
fixtures.

**R3 — Agent, seed, cards.** `agent.ts`, `seed.ts`, `python-bridge.ts`,
cards and footer (AC-R4, AC-R6), focus mode `recommend`, "more" paging.
Tests (`test/agents/recommendation.test.ts`, `IDX-REC-0xx`): with a stub
engine: five cards with breakdown and comp lines; "not enough comparable
sales"; synthetic seed asks for a city then a budget or description;
filters passed to the engine; the live skill test gains one turn ("more like
#2") against MySQL. Documentation: `docs/recommendation.md`; the Week 7 row
in `docs/handbook-deliverables.md`.

**R4 — Eval and weight profiles.** `eval/recommend/pairs.jsonl` (20 pairs),
`python -m idx.cli.evaluate_recommend`, `npm run eval:recommend`, the tuned
profile, the comp tie-breaker. Pass condition: both profiles reported; the
default is whichever scores higher, recorded in `docs/recommendation.md`
with the numbers. Risk: 20 pairs is small; the plan states agreement as a
guide, not a guarantee, and keeps the handbook profile selectable.

**R5 — Feedback and explanation.** `feedback.ts` (Rocchio re-rank, "not this
one"), `explain.ts` ("why #3?"), optional narration. Tests: re-rank changes
order without an embedding call (stub counts calls); "why #3?" names the
tiers and the comp verdict; narration grounded (reuse `grounding.ts`).

**R6 — Docs and prompts.** `docs/recommendation.md`, a section F in
`docs/test-prompts.md`, SKILL.md intent list, README registry line, ADR-0006
recording D6–D8 once accepted.

Test infrastructure: the ID scheme exists (`npm run test:ids`); new areas
`REC` and `RTR-15x`. The Python suite needs a small in-memory
`EmbeddingIndex` fixture, already available from `test_search.py`. No new
tooling.

Independent review: statistics (comp window, delta sign, tier boundaries)
and conversation design (seed resolution, feedback semantics). No security
specialist needed beyond the existing parameterized-SQL review, which the
builder tests enforce.

## 7. Readiness and next action

Ready within authorized scope once D6 and D7 are accepted (D8 is routine).
Blockers: none; OpenAI is needed only for criteria seeds (one embedding per
new criteria text, cached) and optional narration. Next action: accept D6
and D7, then implement R1–R3 as one change (the handbook deliverable), R4–R6
as a second.
