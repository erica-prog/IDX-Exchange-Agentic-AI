# IDX Exchange Agentic AI

A real-estate conversational agent for California MLS data, reachable over
WhatsApp through OpenClaw. One assistant finds homes for sale (by filters or
by describing the feel of a place), explains any city's housing market from
closed sales, shows recent comparable sales, checks whether a price is fair,
lays out the negotiating evidence for a listing, remembers earlier
conversations, and keeps the thread going: "more", "#2", "more like that",
"cheaper", "what about Glendale", "how's the market there", "why?", "never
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
  -> optional narration from the facts, every number checked against them
```

- [docs/architecture.md](docs/architecture.md): building blocks, request flow, module map.
- [docs/conversation-design.md](docs/conversation-design.md): intents, discourse state, how "more", "#2", "cheaper", and "there" resolve.
- [docs/market-analytics.md](docs/market-analytics.md): the metric registry, question model, windows, facts record, caveats.
- [docs/semantic-search.md](docs/semantic-search.md): the index, hybrid ranking, relevance floors, the golden evaluation.
- [docs/recommendation.md](docs/recommendation.md): the hybrid score, comp validation, seeds, feedback, the pairwise evaluation.
- [docs/prompting.md](docs/prompting.md): the three prompts and how to ask the assistant.
- [docs/data-schema.md](docs/data-schema.md): field map and the data quirks the code accounts for.
- [docs/test-prompts.md](docs/test-prompts.md): prompts to test market analysis, embeddings, and conversation beyond the handbook.
- [docs/decisions/](docs/decisions/): the five decisions (layout, single entry point, model use, vector storage, answer-first policy).
- [docs/handbook-deliverables.md](docs/handbook-deliverables.md): where each training-week deliverable lives now.

## Project structure

```text
src/
  app/            cli.ts (entry OpenClaw runs), demo.ts
  channels/       WhatsApp formatting
  orchestrator/   router.ts, orchestrate.ts, discourse.ts
  nlu/            filters, market questions, descriptions, commands, locations
  agents/         registry.ts; property-search/, market-analytics/, semantic-search/, recommendation/
  data/           db.ts, listings.ts, sold.ts (parameterized queries only)
  memory/         session.ts (filters + discourse, hashed file per user)
  llm/            provider, OpenAI client, stub, intent fallback, narrator, grounding
  presentation/   cards and market summaries
  observability/  turn log
python/idx/       db, analytics/trend, embeddings/{client,text,store,index,search,evaluate}, cli/
test/, python/tests/   mirror the source; IDs IDX-<AREA>-<NNN> (npm run test:ids)
eval/semantic/    golden.jsonl
prompts/          intent-and-slots.md, analysis-summary.md
skills/idx-assistant/  SKILL.md, scripts/run.sh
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

Safety rules kept from the handbook: parameterized SQL only, at most 50 rows
per query, secrets in `.env`, no model-generated SQL, no message text or
phone numbers in logs.
