# Architecture

The assistant is one OpenClaw skill (`idx-assistant`) that answers WhatsApp
messages about California homes for sale and the housing market, using two
MLS tables: `rets_property` (active listings) and `california_sold` (closed
sales). It is built from the five building blocks the handbook names.

| Building block | In this project |
| --- | --- |
| Channel | OpenClaw's WhatsApp plugin; formatting rules in `src/channels/whatsapp/` |
| Runtime | The OpenClaw gateway runs `skills/idx-assistant/scripts/run.sh` once per message |
| Orchestrator | `src/orchestrator/`: the router classifies the intent, `orchestrate.ts` dispatches and remembers |
| Skill (agents) | `src/agents/property-search`, `market-analytics`, `semantic-search` |
| Tool | Typed, parameterized database access in `src/data/` and the Python workers in `python/idx/` |
| Session | `src/memory/session.ts`: filters plus discourse state, one file per user, hashed names |

## Request flow

```mermaid
flowchart LR
    U["WhatsApp user"] --> CH["Channel<br/>OpenClaw WhatsApp plugin"]
    CH --> RT["Runtime<br/>Gateway + model relays to the skill"]
    RT --> EX["exec<br/>skills/idx-assistant/scripts/run.sh"]
    EX --> CLI["src/app/cli.ts"]
    CLI --> R["Router<br/>rules, optional LLM fallback"]
    R --> O["Orchestrator<br/>dispatch, mixed intents in parallel"]
    O --> PS["Property search"]
    O --> MA["Market analytics"]
    O --> SS["Semantic search"]
    O --> D["Discourse<br/>more, #2, cheaper, why, undo"]
    PS --> DB[("MySQL<br/>rets_property")]
    MA --> DB2[("MySQL<br/>california_sold")]
    MA --> PY["python -m idx.cli.price_trend"]
    SS --> PY2["python -m idx.cli.semantic_search"]
    PY2 --> EMB[("listing_embeddings<br/>+ cache.npz")]
    O <--> SM[(".sessions/<br/>filters + discourse")]
    O --> N["Narrator (IDX_LLM=on)<br/>facts -> text, grounding check"]
    N --> CH
```

One turn, in order:

1. `cli.ts` reads the sender ID and the message, loads the user's session.
2. `router.ts` resolves "there" and "that city" against the focus, parses
   filters, a description, and market terms, and returns an `Interpretation`
   (`src/nlu/interpretation.ts`) with an intent and a confidence. Below 0.6,
   with `IDX_LLM` set, the model is asked and its answer merged.
3. `orchestrate.ts` dispatches: structured search, semantic or hybrid search,
   market questions, comps, price checks, or the follow-up handlers
   (continue, reference, refine, explain, undo). Mixed messages run two
   agents with `Promise.all`.
4. Each agent returns a reply plus a **focus** (what was shown and how),
   provenance lines (for "why?"), the next pending question, and session
   changes. The orchestrator updates the session's discourse state and
   appends one line to the turn log.
5. With `IDX_LLM=on`, a market reply is rewritten from its facts record and
   sent only if every number is grounded in those facts.

## Module map

```text
src/
  app/            cli.ts (the entry OpenClaw runs), demo.ts
  channels/       whatsapp/format.ts
  orchestrator/   router.ts, orchestrate.ts, discourse.ts
  nlu/            interpretation.ts, property-filters.ts, market-question.ts, description.ts, commands.ts, location.ts
  agents/         property-search/, market-analytics/ (agent, metrics, facts, trend, python-bridge), semantic-search/
  data/           db.ts, listings.ts, sold.ts
  memory/         session.ts
  llm/            provider.ts, openai.ts, stub.ts, intent.ts, narrative.ts, market-narrator.ts, grounding.ts
  presentation/   property-cards.ts, market-summary.ts, market-facts.ts
  observability/  turn-log.ts
python/idx/       db.py, analytics/trend.py, embeddings/{client,text,store,index,search,evaluate}.py, cli/
```

Boundaries worth keeping:

- User text never reaches SQL text. Every query is a builder with `?`
  placeholders (TypeScript) or bound parameters (SQLAlchemy); the builders
  are unit tested for placeholder counts and injection strings.
- No query returns more than 50 rows (licensed MLS data).
- The model never writes SQL and never sees raw replies or phone numbers.
- Numbers are computed before they are narrated.

See the decision records in `docs/decisions/` for why the layout, routing,
model use, vector storage, and conversation policy look this way.
