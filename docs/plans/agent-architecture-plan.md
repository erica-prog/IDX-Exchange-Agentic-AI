# Plan: from week folders to a real-estate conversational agent

Status: **implemented** (2026-10-21). D1–D5 were accepted with the
recommended options and executed as slices S0–S7; the decisions are recorded
in `docs/decisions/ADR-0001` to `ADR-0005`. Two amendments during
implementation: the `db/` dumps stayed tracked (the untracked `sql/` copy is
ignored), and the embedding relevance floor became two-part (blended and
listing-only scores) after measurement. The text below is the plan as
accepted.

Inputs inspected: `document/AI_Agentic_Engineer_Training.pdf` (Weeks 0–12,
schema reference), every file under `src/`, `python/`, `skills/`, `scripts/`,
`test/`, `README.md`, `document/parser-update.md`, `document/conversation.md`,
and the `4n0nn43x/neurobase` repository (README, `docs/architecture.md`,
`docs/multi-agent-system.md`, `neurobase.semantic.example.yml`,
`src/agents/{intent-classifier,memory,explainer}.ts`).

Baseline evidence (run 2026-10-21 on `main` at `ce9cd7c` + uncommitted work):

| Check | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `npm test` | 78 pass, 0 fail, 0 skipped (live MySQL reachable) |
| `npm run test:py` | 6 pass |
| Working tree | `db/*.sql` deleted, `sql/` untracked (an uncommitted move) |

---

## 1. Outcome, scope, ownership

### Requested outcome

1. Re-arrange and rename the repository the way an AI engineer would structure
   a production real-estate conversational agent, instead of `week1…week6`.
2. Make the agent **semantic**: one assistant that understands intent and
   follow-ups, not a rigid "city → budget → type" property-search script.
3. Make it excel as a **Market Statistics agent** and at **Embeddings &
   Vector Search**, beyond what the handbook asks for.
4. Include new ideas and concrete **prompting guidance** for (a) data-analysis
   summaries and (b) follow-up language such as "show me more".
5. Borrow what fits from neurobase.

### Scope and exclusions

- In scope: layout, naming, scripts, docs; the conversation core (router,
  session, discourse); the market and semantic agents; LLM-assisted
  interpretation and narration behind a flag; test and eval structure.
- Out of scope for this plan: Weeks 7–12 features (recommendation engine,
  RAG, email). The layout reserves room for them. No new data sources. The
  handbook's safety rules stay fixed: ≤50 rows per query, parameterized SQL
  only, secrets in `.env`, approval before outbound actions.
- Not copied from neurobase: LLM-generated SQL executed against the MLS
  tables. The licensed-data rule and injection risk make typed, parameterized
  query builders the right boundary. "Ask the data anything" would be a
  separate decision with a read-only DB user, an AST validator, and the row
  cap, and is not recommended now.

### Requirements owner

There is no `docs/agent-engineering.md`, `CLAUDE.md`, or tracker. `README.md`
is the de facto authority; prior plans live in `document/` (git-ignored, with
the confidential handbook). Proposal: after slice S0, `docs/` becomes the
owner of architecture, decisions, and plans; `README.md` links to it. Until
then this file is the plan of record.

### Unresolved questions that change the plan

- D1–D5 in section 4.
- Is the `db/` → `sql/` move intentional? `git ls-files` still tracks `db/`,
  `README.md` still says `db/`, and `sql/` also contains `rets_openhouse.sql`,
  which no code reads.
- The README reports the configured OpenAI key has no credits
  (`insufficient_quota`). Slices S5 (re-index) and S6 (LLM) are blocked until
  that is fixed; everything else is not.

---

## 2. What the inspection established

### Observations (facts)

- **The week boundary is not a dependency boundary.** `week4` imports
  `week2` and `week3`; `week6` imports `week3` and `week5`
  (`pythonBin`); `openclaw/cli.ts` imports `week3` and `week4`. Python
  `week6/*` reaches `idx_common` through `sys.path` edits.
- **Three separate OpenClaw skills, three processes, one shared brain missing.**
  `idx-property-search`, `idx-market-stats`, and `idx-semantic-search` each
  `exec` their own `tsx` entry point. The OpenClaw model is the router. Only
  property search has session memory (`FileSessionStore`); market stats and
  semantic search are stateless. So "show me more" after a semantic or market
  reply has nothing to continue, and a city named in a market question is
  forgotten when the user then asks for homes.
- **Semantic and structured search are mutually exclusive by instruction.**
  `skills/idx-semantic-search/SKILL.md` says: if the message names a city,
  budget, beds, or type, use property search instead. "A cozy craftsman in
  Pasadena under $1.5M" therefore loses its description.
- **The market agent resolves a city and nothing else.** "Price per square
  foot in Pasadena" returns the full snapshot; there is no metric targeting,
  time window, segment (beds, type, price band), comparison, ranking, or comps
  list, although `getSoldComps` exists and is unused by any skill.
- **Date windows are anchored to `CURDATE()`, not to the data.**
  `CITY_MARKET_SUMMARY_SQL`, `buildCityMarketSummaryQuery`,
  `buildSoldCompsQuery`, and `price_trend.py::_window` all use today's date.
  The sold data ends 2026-08-14. A "last 3 months" window asked today
  (2026-10-21) covers only Jul 21–Aug 14, and from April 2027 the default
  12-month window silently loses March 2026, until by August 2027 every city
  reads "no sales". Windows must anchor to `MAX(CloseDate)` and the reply
  must state "data through Aug 14, 2026".
- **Property-type vocabulary is narrower than the data.** The parser emits
  five types; `property-cards.ts` already labels `Cabin` and
  `ManufacturedOnLand` because the dump contains them. "Cabin" cannot be
  searched.
- **Embedding index:** `data/embeddings/listings.jsonl`, 100 vectors (the
  sample's entire Active set), `text-embedding-3-small`, cosine ranking in
  NumPy, one Python process per message (≈1.8 s per reply). Query embeddings
  are never cached. The listing text template and the query text are
  asymmetric (listing = structured facts + remarks; query = raw user words).
- **Tests:** 78 TS + 6 Python, no stable case IDs, live tests self-skip when
  MySQL is down. Week 2 fixtures are a `cases[]` array, which is the right
  shape to add IDs to.
- **Housekeeping:** `.gitignore` lists `document/` and the backup tarball
  twice; `README.md` says 66 tests (now 78) and still points at `db/`; a 70 MB
  `*-openclaw-backup.tar.gz` sits in the root (ignored).

### Hypotheses (not verified here)

- The OpenClaw model will reliably call a single skill for every real-estate
  turn once the SKILL.md says so. Checked by the latency log's tool-call count
  in S2 verification, not by this plan.
- `text-embedding-3-small` scores stay separable (0.3 floor) once queries are
  rewritten with session context. Checked by the S5 eval set.

---

## 3. Target layout and the move map

### Principles

Fold by **role in the agent**, not by week. The Week 1 building blocks are the
top-level names: channel, orchestrator, agents, tools (data access), memory.
Language understanding (`nlu`) and presentation are their own layers because
every agent shares them. Python stays Python, but becomes an importable
package with CLI modules instead of `sys.path` hacks.

### Target tree

```text
.
├── README.md                       short: what it is, run it, link to docs/
├── docs/
│   ├── architecture.md             building blocks + request flow diagram (Week 1)
│   ├── data-schema.md              field map, join pattern, data quirks ("1" flags, future dates, data window)
│   ├── conversation-design.md      intents, discourse state, follow-up grammar (section 5)
│   ├── market-analytics.md         metric registry, caveat policy, analysis-summary contract (section 6)
│   ├── semantic-search.md          index, hybrid ranking, eval set (section 7)
│   ├── prompting.md                prompt contracts (section 8)
│   ├── operations.md               OpenClaw registration, WhatsApp link, latency tuning
│   ├── decisions/ADR-0001..0005.md one per D1–D5
│   └── plans/                      this plan; parser-update plan
├── sql/                            MySQL dumps (already moved from db/)
├── skills/
│   └── idx-assistant/              ONE OpenClaw skill: SKILL.md + scripts/run.sh
├── src/
│   ├── app/
│   │   ├── cli.ts                  the entry OpenClaw executes: --user, message on stdin
│   │   └── demo.ts                 replays scripted conversations (replaces week demos)
│   ├── config/env.ts
│   ├── channels/whatsapp/format.ts bold, 5-card cap, paragraph chunking
│   ├── orchestrator/
│   │   ├── router.ts               intent classification: rules first, optional LLM fallback
│   │   ├── orchestrate.ts          Week 9 shape: switch on intent; "mixed" runs agents in parallel
│   │   └── discourse.ts            resolves "more", "#2", "cheaper", "what about Glendale"
│   ├── nlu/
│   │   ├── interpretation.ts       the shared Interpretation type
│   │   ├── normalize.ts            whitespace, curly quotes, abbreviations, number words
│   │   ├── money.ts                amounts, units, bounds, ranges, "no max"
│   │   ├── location.ts             city resolution, aliases, suggestions (from market-stats.ts)
│   │   ├── property-filters.ts     the Week 2 parser, type vocabulary from the DB
│   │   ├── market-question.ts      metric, window, segment, comparison, ranking
│   │   └── commands.ts             reset, more, back, details, sort
│   ├── agents/
│   │   ├── property-search/agent.ts, questions.ts
│   │   ├── market-analytics/agent.ts, metrics.ts, trend.ts, narrative.ts
│   │   ├── semantic-search/agent.ts, hybrid.ts
│   │   └── (reserved) recommendation/, knowledge/, email/
│   ├── data/                       "tools": typed, parameterized access only
│   │   ├── db.ts
│   │   ├── listings.ts             rets_property queries
│   │   ├── sold.ts                 california_sold: comps, aggregates, median, rankings
│   │   ├── embeddings.ts           listing_embeddings table / index file access
│   │   └── types.ts
│   ├── memory/
│   │   ├── session.ts              UserSession v2 (versioned) + getSession/updateSession/clearSession
│   │   └── stores/memory.ts, file.ts
│   ├── llm/
│   │   ├── provider.ts             interface: complete(json-schema), embed
│   │   ├── openai.ts, stub.ts      stub returns canned JSON for tests
│   │   └── grounding.ts            number-grounding check for narratives
│   ├── presentation/
│   │   ├── property-cards.ts, comps.ts, market-summary.ts
│   └── observability/turn-log.ts   structured per-turn log (intent, timings, tool count, no PII)
├── python/
│   ├── pyproject.toml              package "idx"; `python -m idx.cli.<name>`
│   ├── idx/
│   │   ├── db.py                   (idx_common.py)
│   │   ├── analytics/trend.py      (week5/price_trend.py)
│   │   ├── embeddings/client.py, text.py, index.py, search.py, facets.py
│   │   └── cli/price_trend.py, index_listings.py, semantic_search.py, sanity_check.py
│   └── tests/
├── eval/
│   ├── semantic/golden.jsonl       query → expected listing ids (hit@5, MRR)
│   ├── conversations/*.jsonl       multi-turn transcripts with expected intents/filters
│   └── market/questions.jsonl      question → expected MarketQuestion
├── prompts/                        versioned prompt files read by src/llm
│   ├── intent-and-slots.md
│   └── analysis-summary.md
├── scripts/
│   ├── db/load-dumps.sh            documents the sql/ import
│   ├── latency/turn-timing.py
│   └── openclaw/latency.patch.json5
├── examples/time-tool.ts           the Week 1 handbook sample (kept for the deliverable record)
└── test/                           mirrors src/: nlu/, orchestrator/, agents/, data/, memory/, live/
```

### Move map (every existing file)

| Today | Target | Notes |
| --- | --- | --- |
| `src/env.ts` | `src/config/env.ts` | path fix only |
| `src/week1/time-example.ts`, `test/week1.test.ts` | `examples/time-tool.ts`, `test/examples/time-tool.test.ts` | add `examples/` to `tsconfig.include` |
| `src/week2/property-query-parser.ts` | `src/nlu/property-filters.ts` (+ `money.ts`, `normalize.ts` split out) | keep `parsePropertyQuery` export |
| `src/week2/demo.ts`, `week3/demo.ts`, `week4/demo.ts` | `src/app/demo.ts` with `--scenario parser\|search\|conversation` | one demo runner |
| `src/week3/db.ts` | `src/data/db.ts` | |
| `src/week3/listings.ts` | `src/data/listings.ts` (active) + `src/data/sold.ts` (`getSoldComps`) | |
| `src/week3/property-cards.ts` | `src/presentation/property-cards.ts`; `WHATSAPP_MAX_CARDS` → `src/channels/whatsapp/format.ts` | |
| `src/week4/session.ts` | `src/memory/session.ts` + `stores/` | |
| `src/week4/conversation.ts` | `src/agents/property-search/agent.ts` | questions → `questions.ts` |
| `src/week5/market-stats.ts` | SQL → `src/data/sold.ts`; `resolveCity`/`suggestCities` → `src/nlu/location.ts` | |
| `src/week5/summary.ts` | `src/agents/market-analytics/trend.ts` (trend reading) + `src/presentation/market-summary.ts` | |
| `src/week5/price-trend.ts` | `src/agents/market-analytics/python-bridge.ts`; `pythonBin` → `src/config/python.ts` | |
| `src/week5/cli.ts`, `src/week6/cli.ts`, `src/openclaw/cli.ts` | `src/app/cli.ts` (single entry) | old CLIs deleted in S2, not S1 |
| `src/week6/semantic-search.ts` | `src/agents/semantic-search/agent.ts` | |
| `python/idx_common.py` | `python/idx/db.py` | |
| `python/week5/price_trend.py` | `python/idx/analytics/trend.py` + `python/idx/cli/price_trend.py` | |
| `python/week6/embeddings.py` | `python/idx/embeddings/client.py` + `text.py` | |
| `python/week6/index_listings.py` | `python/idx/embeddings/index.py` + `cli/index_listings.py` | |
| `python/week6/search.py` | `python/idx/embeddings/search.py` + `cli/semantic_search.py` | |
| `python/week6/sanity_check.py`, `test_search.py` | `python/idx/cli/sanity_check.py`, `python/tests/test_search.py` | |
| `skills/idx-*/` | `skills/idx-assistant/` in S2; the three old skills stay as thin aliases for one release, then are removed | |
| `scripts/turn-timing.py`, `scripts/openclaw-latency.patch.json5` | `scripts/latency/turn-timing.py`, `scripts/openclaw/latency.patch.json5` | |
| `test/week{2..6}.test.ts` | `test/nlu/property-filters.test.ts`, `test/data/listings.test.ts`, `test/agents/property-search.test.ts`, `test/agents/market-analytics.test.ts`, `test/agents/semantic-search.test.ts`; live blocks → `test/live/*.test.ts` | |
| `document/*.md` | `docs/plans/` | `document/` keeps only the PDF |
| `db/` (tracked) vs `sql/` (untracked) | `sql/` | commit the move (pending your confirmation) |

`package.json` scripts: `week1..week6` → `demo`, `chat` (the CLI for local
turns), `index:embeddings`, `eval:semantic`, `eval:conversations`, `latency`,
`test`, `test:live`, `test:py`, `typecheck`.

---

## 4. Decisions (alternatives, tradeoffs, recommendation)

**D1 — Layout.** (A) Role-based layers as in section 3. (B) Feature-first
(`features/search`, `features/market`, each with its own nlu/data/format).
(C) Keep week folders, add an `index.ts` facade per concept. Recommendation:
**A**. The agents share nlu, memory, and presentation; B duplicates them, C
keeps the problem. Routine renames inside A are authorized once A is accepted.

**D2 — One entry point with an in-process router.** (A) Keep three OpenClaw
skills and let the OpenClaw model route. (B) One skill `idx-assistant`; the
model only relays; `src/orchestrator/router.ts` classifies intent and
`orchestrate.ts` dispatches, exactly the Week 9 shape. Recommendation: **B**.
It is the only way "show me more", "what about Glendale", and mixed questions
can see one shared session. A costs nothing now but caps the design.

**D3 — Where the LLM is allowed.** (A) Deterministic only (today). (B) LLM
everywhere (classify, extract, narrate). (C) **Deterministic first, LLM as a
gated fallback**: rules classify ≥85 % of turns at zero cost (neurobase's
two-tier classifier); the LLM is called only for low-confidence turns and for
optional narration, behind `IDX_LLM=off|fallback|on`, with a stub provider in
tests, and never generates SQL. Recommendation: **C**.

**D4 — Vector storage.** (A) Keep `listings.jsonl` + NumPy scan. (B) A
`listing_embeddings` MySQL table (listing_id, model, text_hash, vector JSON,
updated_at) as the source of truth, plus an `.npy` + ids cache for fast
process start; pre-filter candidates in SQL, rank in NumPy. (C) A long-running
local vector service (FAISS/hnswlib) that the CLI calls over HTTP.
Recommendation: **B** now; it enables hybrid search and survives the move
from 100 to 228K listings with a documented step to C (or pgvector) when a
full scan exceeds ~300 ms.

**D5 — Clarification policy.** (A) Keep the fixed sequence (city → budget →
type, each asked once). (B) **Search as soon as the request is searchable**
(a city, ZIP, or description), ask at most one question only when the result
would be useless (statewide with no constraints, or zero results after an
automatic relaxation), and otherwise answer and invite refinement.
Recommendation: **B**, keeping `document/parser-update.md`'s rule that the
budget question is asked at most once.

---

## 5. Conversation core: semantic instead of scripted

### Intent set

`search` (structured), `describe` (semantic), `hybrid` (both),
`market` (statistics), `comps` (recent sales), `price_check` ("is $950k fair
for a 3bd in Pasadena?"), `continue` ("more"), `reference` ("#2", "the
cabin"), `refine` ("cheaper", "with a pool"), `pivot` (same scope, other
agent: "how's the market there"), `explain` ("why?", "what is that based
on?"), `undo`, `reset`, `help`, `smalltalk`, `mixed`, `unknown`.

Rule tier: ordered regex and keyword scoring with the pending question and
the last intent as features. LLM tier (D3): one JSON-schema call that returns
`{intent, slots, references, confidence}`; prompt in section 8.

### Discourse state (what makes "show me more" work)

Add to `UserSession` (version 2):

```ts
interface Discourse {
  lastIntent: Intent;
  focus?: {
    kind: "listings" | "market" | "comps";
    query: string;                 // text that produced the focus
    filters?: Partial<PropertyFilters>;
    scope?: MarketScope;           // city list, window, segment
    itemIds: string[];             // what was shown, in order
    page: number;
  };
  shownIds: string[];              // across pages and agents, for dedupe
  pendingQuestion?: { slot: "city" | "budget" | "type"; askedTurn: number };
  turns: Array<{ user: string; summary: string }>;  // last 6, summaries not replies
}
```

### Follow-up grammar and resolution rules

| User says | Resolves to |
| --- | --- |
| more / next / what else / keep going / any others | `continue`: listings → next page of the same filters; semantic → next ranked batch excluding `shownIds`; market → the secondary metrics and a comps sample for the same scope; comps → next 5 |
| the second one / #2 / the Topanga one / that cabin | `reference` against `focus.itemIds` by index, then city word, then type word; ambiguity → one short question listing the candidates |
| cheaper / bigger / newer / fewer stairs / with a pool / no HOA | `refine`: delta on filters; "cheaper" sets `maxPrice` below the median shown price; unsupported attributes are acknowledged, not silently dropped |
| what about Glendale / and in Pasadena? / how about condos | `refine` of one slot, same intent, page reset |
| how's the market there / what do homes go for there | `pivot` to `market` with the focus city |
| show me homes there / anything for sale like that | `pivot` to `search`/`hybrid` with the market city and, for "like that", the top listing as a seed |
| more like this / similar to #2 | `describe` seeded by that listing's vector (the bridge to Week 7) |
| why / how do you know / based on what | `explain`: render the facts JSON (section 6) as provenance |
| never mind the pool / go back / undo | `undo`: pop the last filter change or page |

A `continue` with no focus answers "I haven't shown you anything yet; tell me
a city or describe the home." Prefix matching is avoided ("more bedrooms" is
a refinement, from the parser plan).

### Mixed turns

"Find affordable homes in Pasadena and tell me whether prices are rising":
`mixed` runs `search` and `market` with `Promise.all` and renders both; the
listings become the focus so "more" pages listings, while "why" explains the
market half.

---

## 6. Market Statistics agent, version 2

### A semantic layer, not a single query

Borrowing neurobase's `semantic.yml`, define a **metric registry** in
`src/agents/market-analytics/metrics.ts`:

```ts
{
  id: "ppsf",
  aliases: ["price per square foot", "per sq ft", "$/sqft", "ppsf"],
  sql: "AVG(ClosePrice / NULLIF(LivingArea, 0))",
  unit: "usd_per_sqft",
  definition: "Close price divided by living area; compares homes of different sizes on equal footing.",
  minSales: 10,
  higherMeans: "pricier per foot",
}
```

Registry entries: `median_price`, `avg_price`, `ppsf`, `dom`,
`sale_to_list`, `sold_count`, `inventory` (active count, with the sample
caveat), `trend` (Python), `price_band` distribution, `new_vs_resale`
(`YearBuilt`), `over_asking_share` (`ClosePrice > ListPrice`). The
`definition` text doubles as the Week 8 RAG source later.

### Question model

```ts
interface MarketQuestion {
  metrics: MetricId[];              // empty = the standard snapshot
  scope: { cities: string[]; segment?: { beds?: number; type?: string; priceBand?: [number, number] } };
  window: { start: string; end: string; label: string; anchoredTo: "data" };
  comparison?: "cities" | "periods";
  ranking?: { by: MetricId; order: "asc" | "desc"; limit: number; minSales: number };
  depth: "quick" | "analysis";      // "give me the full picture" → analysis
}
```

`src/nlu/market-question.ts` fills it from phrases such as "last 3 months",
"this summer", "since May", "Pasadena vs Glendale", "which cities are
heating up", "fastest-selling cities", "3-bedroom condos", "under $1M".
Windows are relative to `MAX(CloseDate)`, and the reply always prints the
real range. "Year over year" is answered honestly: the data covers Mar–Aug
2026 only.

### Query builder

One parameterized aggregate builder in `src/data/sold.ts` with dynamic
`GROUP BY` (city, month, type, bed bucket), reused for snapshot, comparison,
ranking, and segment questions. Median via the existing window-function
query. Comps via `getSoldComps` extended with a ±20 % sqft band (the Week 7
band) and bed/type filters. `price_check` compares a target price with the
segment median and ppsf and reports the delta.

### Data-analysis summary

The agent always computes a **facts JSON** first; narration comes second.

```json
{
  "scope": {"city": "San Diego", "segment": null},
  "window": {"start": "2026-03-31", "end": "2026-08-13", "label": "Mar 31 – Aug 13, 2026", "dataThrough": "2026-08-14"},
  "n": 3517,
  "metrics": {"median_price": 950000, "avg_price": 1181767, "ppsf": 726, "dom": 27, "sale_to_list": 99.5},
  "trend": {"direction": "up", "changePct": 2.8, "recent": "Jun-Jul", "prior": "Apr-May"},
  "flags": ["partial_last_month_dropped"],
  "verdict": "balanced",
  "comparison": null
}
```

Two renderers consume it: the deterministic template (today's
`formatMarketSummary`, moved to `presentation/market-summary.ts`) and, when
`IDX_LLM=on`, the narrative prompt in section 8. The LLM output passes
`src/llm/grounding.ts`: every number in the reply (after normalizing `$950k`,
`950,000`, `2.8%`) must exist in the facts within rounding, or the template
is sent instead and the mismatch is logged. "Why?" renders the facts JSON as
a provenance list.

Analysis depth ("give me the full picture", "analysis", "break it down")
adds: price-band distribution, the month-by-month table in words, the share
sold over asking, and one "what to ask next" line.

### Caveat policy (kept and extended)

Minimum sales thresholds per metric, partial-month exclusion, low-volume
wording, inventory shown only when active count ≥ 20 in the city, and an
explicit statement when a requested window has fewer than `minSales`.

---

## 7. Embeddings & vector search, version 2

1. **Template symmetry.** Build the query embedding text with the same
   template as `build_listing_text` when the session has constraints:
   `"{type or 'home'} in {city}, CA. {beds} beds. Price around {budget}. {user words}"`.
   Measured on the golden set before adoption; kept only if hit@5 improves.
2. **Hybrid search (filter, then rank).** Hard constraints go to SQL
   (`buildActiveListingsQuery` without `LIMIT`, capped at 500 candidate IDs),
   the candidate vectors are ranked by cosine, the 0.3 floor applies, and
   MMR (λ≈0.7) removes near-duplicate results. Filters are never violated.
3. **Continuation and seeds.** "More" returns the next ranked batch excluding
   `shownIds`. "More like #2" uses that listing's stored vector as the query.
4. **Storage (D4).** `listing_embeddings` table + `.npy`/ids cache; the
   indexer keeps its text-hash diffing and atomic writes.
5. **Query embedding cache.** A small JSON/SQLite LRU keyed on the normalized
   query text saves the 0.4 s API call on repeats and makes evals free.
6. **Explain the match.** Embed each listing's remarks sentence by sentence
   (≈800 vectors for the sample); show the best-scoring sentence as `Why:` under
   each card. Cheap, and it makes "cosine similarity is a tool, not a
   guarantee" visible to the user.
7. **Lifestyle facets (new idea, later slice).** Embed ~20 facet
   descriptions ("mountain retreat", "walkable urban", "entertainer's
   backyard", "fixer with potential", "multigenerational"); score every
   listing; store the top facets. Search can say "3 of these are mountain
   retreats", and the market agent can answer "which city has the most
   entertainer homes".
8. **Eval harness.** `eval/semantic/golden.jsonl` (≥30 queries, each with
   accepted listing IDs and at least five with no shared words), metrics
   hit@5 and MRR, run by `npm run eval:semantic` with cached query vectors.
   The 0.3 floor and the template-symmetry choice are tuned against it.
9. **Scale note.** At 228K listings a float32 matrix is 1.4 GB; the plan's
   exit from NumPy is a documented switch to FAISS/hnswlib or pgvector,
   triggered by a measured full-scan time, not guessed now.

---

## 8. Prompting guidance

### 8.1 The OpenClaw skill prompt (`skills/idx-assistant/SKILL.md`)

Keep the current shape (run first, relay stdout verbatim, no own queries),
with these changes: the description names every intent in section 5 so the
model calls the skill for follow-ups, references, and "why"; it states that
the skill keeps the conversation and that the model must call it again for
every reply in a real-estate thread, including one-word replies; and it
forbids repeating the call after an error. The `--user` and quoted-heredoc
rules stay.

### 8.2 Intent and slot extraction (`prompts/intent-and-slots.md`)

Used only for low-confidence turns (D3). System prompt, abbreviated:

```text
You classify one message in a real-estate chat about California homes for sale
and recent sales. Reply with JSON matching the schema. Never answer the user.

Context you are given: the last 6 turns as one-line summaries, what is in
focus (listings, a market snapshot, or comps; its city, filters, and the
items shown), and the question the assistant asked last, if any.

Intents: search, describe, hybrid, market, comps, price_check, continue,
reference, refine, pivot, explain, undo, reset, help, smalltalk, mixed.

Rules:
- "more", "next", "what else", "others", "keep going" → continue (needs a focus).
- An ordinal or "#n" or a city/type word matching a shown item → reference.
- A comparative ("cheaper", "bigger", "closer to the beach") → refine with a
  delta, not an absolute value.
- A question about prices, trends, days on market, or what things sold for → market.
- "like that", "similar", "more like #2" → describe with a seed reference.
- If two intents are clearly present → mixed, listing both.
- Put unsupported requirements (schools, commute, lot size) in
  `unsupported`, never into filters.
- confidence < 0.6 when you are guessing.
```

Few-shot examples live in the prompt file and double as router fixtures.

### 8.3 Data-analysis summary (`prompts/analysis-summary.md`)

```text
You write a short market analysis for a WhatsApp reader from FACTS. Use only
numbers that appear in FACTS; if a number you want is missing, leave it out
rather than estimate. Do not give investment advice; describe conditions.

Structure, ≤120 words, no headings:
1. Headline: the one-sentence verdict (balanced / buyer-friendly / seller's).
2. Evidence: two or three sentences, each tying a number to its meaning
   (sale-to-list → negotiating room; DOM → speed; trend → direction).
3. Caveat: the window (quote FACTS.window.label), sample size, and any flag.
4. One suggested next question the reader could ask.

Format: WhatsApp bold with *asterisks* for the headline only. Write prices as
$950,000 and percentages as 2.8%.
```

The grounding check in section 6 makes this prompt safe to run on a cheap
model. The same FACTS/prompt pair, with `comparison` filled, produces
"Pasadena vs Glendale" narratives without a second prompt.

### 8.4 How users can phrase things (goes in `docs/conversation-design.md`)

Examples the agent should handle, which also become the conversation eval
set: "What's selling in Pasadena?", "Compare Pasadena and Glendale on price
per square foot.", "Which cities moved fastest this summer?", "Is $950k fair
for a 3-bedroom in Pasadena?", "What sold near 2,000 sq ft in La Jolla
lately?", "Give me the full analysis.", "Why?", "Show me homes there under
$1.2M.", "A quiet place among trees, no HOA.", "More.", "Cheaper.", "The
second one.", "More like that.", "Never mind the pool.", "Start over."

### 8.5 Ideas carried from neurobase, and where each lands

| neurobase component | Here |
| --- | --- |
| Intent classifier (rules → cheap LLM) | `orchestrator/router.ts` (D3) |
| Value explorer (check "Electronics" exists) | `nlu/location.ts` already does cities; extend to `L_Type_` and ZIP values loaded from the DB |
| Semantic model YAML | metric registry (section 6) |
| Explainer agent | facts JSON → narrative with grounding (section 6, 8.3) |
| Memory agent, corrections | "I said million, not thousand" stored as a per-user alias/correction log that the parser consults |
| Self-correction loop | zero results → relax one constraint automatically and say which ("no 3-bed under $1.2M; here are 4-bed up to $1.3M") |
| Permission ladder | read-only DB user for the agent + the 50-row cap, enforced in `data/` |
| Audit log + cost tracker | `observability/turn-log.ts`: intent, confidence, tool calls, LLM tokens, timings; no message text or phone numbers |
| Text-to-SQL, multi-candidate, schema pruner | not adopted (two tables; licensed data) |

---

## 9. Acceptance criteria

| ID | Criterion (observable) | Basis |
| --- | --- | --- |
| AC-1 | No path under `src/`, `python/`, `test/`, `skills/`, `scripts/` contains `week`; `npm run typecheck`, `npm test` (78 pass), `npm run test:py` (6 pass) hold after the move; `skills/*/scripts/run.sh` still answer the handbook's three messages | baseline above |
| AC-2 | `README.md` project tree, scripts, and `db/`→`sql/` references match the repo; `docs/` exists with the files in section 3 | inspection |
| AC-3 | Router fixtures: ≥8 examples per intent in section 5 classify correctly by rules alone; the stub LLM path is exercised for ≥5 low-confidence cases | section 5 |
| AC-4 | After each of a structured search, a semantic search, a market snapshot, and a comps list, "more" continues that focus; after a market snapshot, "show me homes there" searches that city; "#2" and "the Topanga one" resolve to the shown item | section 5 table |
| AC-5 | A hybrid query returns only listings satisfying its hard filters, ranked by similarity; paging never repeats an ID | section 7 |
| AC-6 | Market questions for metric, window, segment, comparison, ranking, comps, and price check return the expected `MarketQuestion` (fixtures) and a reply that prints the real data range; every window anchors to `MAX(CloseDate)` | section 6 |
| AC-7 | With `IDX_LLM=on` and the stub provider returning a narrative with one foreign number, the template is sent and the mismatch is logged; with a grounded narrative, the narrative is sent | section 6 |
| AC-8 | No user text reaches SQL text (existing injection test retained for every new builder); every listing query is capped at 50 rows; no LLM output is executed | handbook Week 3/11 |
| AC-9 | `npm run latency` median first-output ≤ 8 s on WhatsApp; semantic reply ≤ 2.5 s on the sample index | README target |
| AC-10 | `npm run eval:semantic` reports hit@5 ≥ 0.8 and the no-shared-words subset ≥ 0.6 on the golden set | section 7 |
| AC-11 | Session files from version 1 load as a fresh version-2 session without error | section 5 |

Exclusions: Weeks 7–12 features; rentals; non-California data; currency
conversion (per the parser plan).

---

## 10. Slices, verification, documentation

Dependencies: S0 → S1 → S2 → {S3, S4, S5, S6 in any order; S4 and S5 may run
in parallel} → S7.

**S0 — Housekeeping (small).** Resolve `db/`→`sql/` (commit or revert),
dedupe `.gitignore`, fix README paths and test count, create `docs/` and
move `document/*.md` there. Tests: existing suites unchanged. Risk: none.

**S1 — Pure restructure.** `git mv` per the move map, update imports,
`package.json` scripts, `run.sh` paths, `tsconfig.include`, Python package
with `pyproject.toml` and `-m` entry points, `IDX_EMBEDDINGS_PATH` default.
No behavior change. Tests: the moved suites pass with identical counts; the
three skills answer the handbook messages; `openclaw skills info` shows Ready.
Risk: Python `sys.path` hacks → assumption that `python -m idx.cli.*` from the
`python/` directory resolves; disproved by running `npm run test:py` and one
skill end to end.

**S2 — Conversation core.** `Interpretation` type, session v2 with
`version` and discourse, `router.ts` (rules), `orchestrate.ts`, `app/cli.ts`,
`skills/idx-assistant`, old skills become aliases, `turn-log.ts`. Tests:
router fixtures (AC-3), session migration (AC-11), orchestrator dispatch with
stubbed agents, one live end-to-end run through `run.sh` across processes
(existing pattern in `test/week4.test.ts`). Risk: the OpenClaw model stops
calling the skill for one-word replies → check the gateway log's tool-call
count per turn with the latency script extended to count calls (the parser
plan already asks for this).

**S3 — Follow-up language.** `discourse.ts` resolution rules, `commands.ts`,
refinement deltas, undo, pivot, references. Tests: conversation transcripts in
`eval/conversations/` replayed with an injected search (AC-4), ambiguity
questions, "more" without focus.

**S4 — Market analytics v2.** Metric registry, `market-question.ts`, dynamic
aggregate builder, data-anchored windows, comparisons, rankings, comps band,
price check, facts JSON, template renderer, "why". Tests: question fixtures
(AC-6), builder unit tests with placeholder-order assertions (AC-8), live
checks for San Diego, Winters, a two-city comparison, and the trend. Risk:
MySQL version supports window functions (already used, so yes); data-anchored
windows change today's numbers slightly → golden outputs re-baselined once,
with the diff reviewed.

**S5 — Embeddings v2.** `listing_embeddings` table + migration script in
`sql/`, `.npy` cache, hybrid ranking, continuation and seeds, query cache,
`Why:` sentence, golden set and `eval:semantic`. Tests: offline ranking tests
(existing Python suite extended), hybrid constraint test with a fake index
(AC-5), eval thresholds (AC-10). Blocked by: OpenAI credits for re-indexing
(100 listings + ~800 sentences; cents). Facets are a follow-on slice.

**S6 — LLM fallback and narration.** `llm/provider.ts`, OpenAI JSON-schema
client, stub, `prompts/`, grounding check, `IDX_LLM` flag, cost fields in the
turn log. Tests: grounding (AC-7), router fallback with stub, prompt files
load. Blocked by: OpenAI credits for the live smoke test only.

**S7 — Docs and demo.** `docs/*.md` from sections 5–8, ADRs for D1–D5, a
demo script that chains: mixed question → refinement → "more" → pivot to
market → "why" → semantic → "more like #2". Verification: run the script twice
through `npm run demo`.

### Test infrastructure gaps and proposals

- **Stable case IDs:** none exist. Proposal (bounded): add `id: "IDX-NLU-001"`
  to fixture arrays and name `test()` cases with their ID; a 30-line
  `scripts/test-ids.ts` lists IDs, fails on duplicates, and is run by
  `npm test`. IDs are never reused; retired cases are listed in
  `docs/test-cases.md`. Criterion IDs (AC-n) stay separate from case IDs.
- **Eval runners:** `eval:semantic` and `eval:conversations` do not exist;
  S3 and S5 add them.
- **Tool-call counting:** `scripts/latency/turn-timing.py` reports timings
  only; S2 extends it to count `exec` calls per turn.
- **Stub LLM provider:** added in S6; S2's router tests use rules only.

### Independent review and specialists

- Security: user text in LLM prompts (prompt injection via listing remarks
  and messages), the read-only DB boundary, no PII in logs. Reviewer for S2,
  S5, S6.
- Statistics correctness: median, weighted trend windows, data-anchored
  ranges, minimum-sales thresholds. Reviewer for S4.
- Architecture: D1–D5 and the discourse model. Reviewer for S2.

---

## 11. Readiness and next action

Readiness: **pending decision**. D1–D5 are recommended, not accepted; S0 and
S1 are routine once D1 is accepted; S2 onward depends on D2–D5.

Blockers: confirmation of the `db/`→`sql/` move; OpenAI credits before S5
re-indexing and S6 live checks.

Next action: accept or amend D1–D5. Then S0 and S1 can be implemented as one
no-behavior-change pull request, verified by the unchanged test counts.
