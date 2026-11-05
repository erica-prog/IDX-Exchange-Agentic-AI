# IDX Exchange Agentic AI

A real-estate conversational agent for California MLS data, reachable over
WhatsApp through OpenClaw. One assistant finds homes for sale (by filters or
by describing the feel of a place), explains any city's housing market from
closed sales, shows recent comparable sales, checks whether a price is fair,
lays out the negotiating evidence for a listing, explains real-estate terms,
data fields, and its own methods from indexed reference documents (RAG,
cited and never guessed), remembers earlier conversations, and keeps the
thread going: "more", "#2", "more like that", "cheaper", "what about
Glendale", "how's the market there", "what does DOM mean?", "why?", "never
mind the pool", "what did we talk about?".

```text
👤 somewhere quiet among tall trees, far from traffic
🤖 Loose matches for "somewhere quiet among tall trees, far from traffic":
   *621 Brian Street, Hemet*  $409,900 | 2bd/2ba | 1,046 sqft ...
   Why: "Welcome to this beauty located in a very quiet and tranquil community away from the buzzle of the city."
   ...
👤 cheaper
🤖 Capped the price at $400,000. Loose matches ... among homes, under $400,000: ...
👤 how's the market there?
🤖 *Campo market snapshot* Based on 43 closed residential sales from Apr 3 to Aug 11, 2026. ...
👤 why?
🤖 *Where that came from* • Closed residential sales in california_sold for Campo ... • median sale price: the middle closed price ...
👤 what does DOM mean?
🤖 *DOM* DOM: Days on Market. Days from listing date to Pending or Close for a single listing period
   From the Real Estate Data Analyst Primer, section 8 Days on Market (DOM).
   *How this assistant counts it* ... the feed's DaysOnMarket column over closed sales, which counts listing to accepted contract ...
   Where the two definitions differ, the numbers I quote follow my own rule.
```

Built in TypeScript (the agent) and Python (analytics and embeddings) on
MySQL, with OpenAI embeddings and an optional, grounded use of a chat model.

## Quick start

```bash
npm install
python3 -m venv venv && venv/bin/pip install -r requirements.txt
cp .env.example .env                       # MySQL + OpenAI settings
mysql -u root -p -e "CREATE DATABASE idx_exchange CHARACTER SET utf8mb4;"
mysql -u root -p idx_exchange < db/rets_property.sql
mysql -u root -p idx_exchange < db/california_sold.sql
npm run index:embeddings                   # embeds active listings and their remark sentences
npm run chat -- "homes in Pasadena under $1M"
npm run chat -- "how's the market in San Diego?"
npm test && npm run test:py && npm run eval:semantic
```

The knowledge agent (RAG) needs its own index. Put the two source PDFs in
`knowledge/raw/` (the Real Estate Data Analyst Primer and the Trestle
Property field list), then:

```bash
pdftotext -layout knowledge/raw/Real_Estate_Data_Analys_Primer.pdf knowledge/text/primer.txt
pdftotext -layout "knowledge/raw/Trestle Property MetaData.pdf" knowledge/text/trestle.txt
npm run knowledge:summaries                # dated market summaries for six cities
npm run knowledge:chunks                   # one chunk per term, field, column, rule, metric, summary
npm run index:knowledge -- --reference     # embeds the chunks (and the prescribed pipeline's windows)
npm run chat -- "What does DOM mean?"
npm run eval:knowledge                     # hit@3, MRR, abstention for both retrievers
```

After editing a source, re-run `knowledge:chunks` and `index:knowledge`;
the indexer refuses stale sources and `index:knowledge -- --check` says
whether the index is current. Details: [docs/knowledge-agent.md](docs/knowledge-agent.md).

The OpenClaw skill is `skills/idx-assistant/`; registration, WhatsApp
linking, flags, and logs are in [docs/operations.md](docs/operations.md).

## How it works

```text
WhatsApp -> OpenClaw gateway -> skills/idx-assistant/scripts/run.sh -> src/app/cli.ts
  -> router (rules; model fallback below 0.6 confidence)
  -> orchestrator (dispatch, mixed intents in parallel, discourse memory)
     -> property-search   rets_property, answer first, relax on zero results
     -> market-analytics  california_sold, metric registry, data-anchored windows, facts -> text
     -> semantic-search   python: SQL pre-filter, cosine rank, best-sentence "why", MMR, seeds
     -> recommendation    python: hybrid score (price, beds, city, embedding) + comp validation; feedback re-ranking
     -> knowledge (RAG)   python: unit chunks of the primer, Trestle fields, schema, method rules, dated summaries;
                          cosine + exact-term retrieval with floors; replies cite the source; "not covered" is said, not guessed
  -> optional narration from the facts, every number checked against them (knowledge: every sentence cited)
```

## Project structure

```text
src/
  app/            cli.ts (entry OpenClaw runs), demo.ts
  channels/       WhatsApp formatting
  orchestrator/   router.ts, orchestrate.ts, discourse.ts
  nlu/            filters, market questions, descriptions, commands, locations, knowledge questions
  agents/         registry.ts; property-search/, market-analytics/, semantic-search/, recommendation/, knowledge/ (ragAgent)
  data/           db.ts, listings.ts, sold.ts, sold-homes.ts (parameterized queries only)
  memory/         session.ts (filters + discourse, hashed file per user)
  llm/            provider, OpenAI client, stub, intent fallback, market and knowledge narrators, grounding
  presentation/   cards and market summaries
  observability/  turn log
python/idx/       db, analytics/trend, embeddings/{client,text,store,index,search,evaluate},
                  knowledge/{pipeline (the four prescribed functions),chunk,store,search,evaluate}, cli/
knowledge/        method.md (hand-written rules), summaries/ (dated), chunks/ (JSONL + manifest); raw/ and text/ are ignored
test/, python/tests/   mirror the source; IDs IDX-<AREA>-<NNN> (npm run test:ids)
eval/semantic/, eval/knowledge/   golden.jsonl
prompts/          intent-and-slots.md, analysis-summary.md, knowledge-answer.md
skills/idx-assistant/  SKILL.md, scripts/run.sh (the OpenClaw skill)
CLAUDE.md, .claude/  instructions, settings, reviewer agents, and skills for working on the repo with Claude Code
db/               MySQL dumps and migrations/
docs/             architecture, design, decisions, plans
scripts/          latency/, openclaw/, test-ids.ts
examples/         the handbook's time-tool sample
```

## Verification

| Check | Result (2026-10-21, local sample) |
| --- | --- |
| `npm run typecheck` | pass |
| `npm test` | 494 TypeScript tests (200 with stable IDs), including live MySQL and skill-process checks |
| `npm run test:py` | 12 Python tests |
| `npm run eval:semantic` | hit@5 1.00, MRR 0.96, no-shared-words hit@5 1.00 (38 queries) |
| `npm run eval:recommend` | pairwise agreement 0.95 for both weight profiles (20 pairs) |
| Live narration (`IDX_LLM=on`) | grounded summary sent; an invented number was caught and the template sent instead |

| Check | Result (2026-11-04, knowledge agent) |
| --- | --- |
| `npm test` | 1596 TypeScript tests |
| `npm run test:py` | 39 Python tests |
| `npm run eval:knowledge` | hit@3 0.97, MRR 0.95, 6/6 off-topic questions abstained (46 questions); the prescribed `chunk_text`/`retrieve` baseline 0.78 / 0.72 |
| Live knowledge rewrite (`IDX_LLM=on`) | a cited rewrite sent; an uncited sentence was caught and the template sent instead |

Safety rules kept from the handbook: parameterized SQL only, at most 50 rows
per query, secrets in `.env`, no model-generated SQL, no message text or
phone numbers in logs.
