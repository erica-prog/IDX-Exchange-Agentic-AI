# Operations

## Setup

Prerequisites: Node.js 20 or newer, Python 3.10 or newer, MySQL with the
dumps loaded, an OpenAI key (embeddings; chat only when `IDX_LLM` is set).

```bash
npm install
python3 -m venv venv && venv/bin/pip install -r requirements.txt
mysql -u root -p -e "CREATE DATABASE idx_exchange CHARACTER SET utf8mb4;"
mysql -u root -p idx_exchange < db/rets_property.sql
mysql -u root -p idx_exchange < db/california_sold.sql
cp .env.example .env     # then fill in the values
npm run index:embeddings # once, and after each MLS refresh
```

`.env` (never committed):

```bash
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=idx_user
MYSQL_PASSWORD=...
MYSQL_DATABASE=idx_exchange
OPENAI_API_KEY=sk-...
```

## Environment flags

| Variable | Default | Effect |
| --- | --- | --- |
| `IDX_LLM` | `off` | `fallback`: ask the model only for low-confidence turns. `on`: also narrate market replies (grounded). |
| `IDX_CHAT_MODEL` | `gpt-4o-mini` | chat model for the fallback and narration |
| `IDX_SESSION_DIR` | `.sessions/` | where per-user session files live |
| `IDX_TURN_LOG` | `data/logs/turns.jsonl` | per-turn log path; `off` disables it |
| `IDX_PYTHON` | `venv/bin/python` | Python interpreter for the workers |
| `IDX_EMBEDDINGS_CACHE` | `data/embeddings/cache.npz` | vector cache written by the indexer |
| `IDX_QUERY_CACHE` | `data/embeddings/query-cache.json` | query-embedding cache |

## Commands

```bash
npm run chat -- "homes in Pasadena under $1M"   # one turn as user local:dev, with intent debug on stderr
npm run demo                                     # scripted scenarios against the live database
npm test                                         # test-ID check + TypeScript suites (live tests self-skip without MySQL)
npm run test:py                                  # Python suites
npm run eval:semantic                            # golden-set evaluation (hit@5, MRR)
npm run typecheck
npm run latency                                  # OpenClaw turn timing and tool-call count
```

Call the skill exactly as OpenClaw does:

```bash
skills/idx-assistant/scripts/run.sh --user 'whatsapp:+15550001234' <<'IDX_MSG'
Find homes in Los Angeles
IDX_MSG
```

## Registering the skill with OpenClaw

```bash
openclaw config set skills.load.extraDirs '["/Users/ogheneatoma/IDX-Exchange-Agentic-AI/skills"]' --strict-json
openclaw skills info idx-assistant     # -> Ready, Visible to model: yes
# restart the gateway so the old three skills are forgotten
```

The latency configuration from the training work still applies:

```bash
openclaw config patch --file scripts/openclaw/latency.patch.json5
```

Then `npm run latency`: the target is first output under 8 s and one tool call
per turn (the `calls` column).

## WhatsApp demo checklist

1. Model credits on the configured provider.
2. `openclaw channels login --channel whatsapp` and scan the QR code.
3. Allow your number (`channels.whatsapp.dmPolicy` / `allowFrom`).
4. `openclaw gateway`, then send the prompts in `docs/test-prompts.md`.

## Logs and privacy

`data/logs/turns.jsonl` holds one line per turn: a hashed user ID, intent,
confidence, source (rules or llm), agent, elapsed ms, success, token usage,
and since 2026-10-23 two diagnostic blocks:

- `context`: `cityBefore`/`cityAfter`, `filtersBefore`/`filtersAfter` (the
  structured filters only), `pendingBefore`/`pendingAfter` (the open
  question or confirmation slot), and `focusAfter` ("listings:search Los
  Angeles", "market Glendale").
- `tools`: every data tool the turn called, in order, with its arguments
  and timing: `search_listings` (the filters and page), `list_cities`,
  `semantic_search` (filters, seed id, counts of excluded ids and terms;
  never the query text), `listing_details`, `listings_by_id`,
  `market_stats`/`market_monthly`/`price_trend`/`city_ranking`/`sold_comps`
  (city, window as `start..end`, segment).

Never the message text, an address, or a phone number: the record is built
from resolved state and arguments, not from the message. `IDX-LOG-001`
checks a message carrying both. The CLI prints the same record to stderr
under `--debug` (`npm run chat -- "..."`), so one run gives the trace the
reviewer deliverables ask for: resolved intent, context before and after,
and tool parameters.

Set `IDX_TURN_LOG=off` to disable the log or point it at another path. Session files are named by
the SHA-256 of the sender ID and expire after two hours of inactivity.
Sessions written by the training-week agent (no `version` field) are
discarded, not migrated.

## Welcome on a new chat (investigated 2026-10-23)

The brief asked for an introduction when a new chat opens. OpenClaw
2026.9.7, as installed here, runs the skill once per inbound message; the
install's config has only the internal `session-memory` hook, and the
documented hook events (`openclaw/docs/automation/hooks.md`) are gateway
lifecycle and agent-turn events, not a WhatsApp conversation-open event.
There is nothing for the skill to attach a greeting to before the first
message arrives, so the welcome rides on the first reply instead: shown
once per conversation (`conversationStep === 0`, no prior conversations),
skipped when the first message is already "help" or small talk, and never
repeated on a refresh because the session store, not the client, decides.
`help`, "What can you do?", and "How do I get started?" open the help text
without touching the database. If a later OpenClaw release adds a
conversation-start hook, wire `WELCOME` from
`src/orchestrator/orchestrate.ts` to it and drop the first-reply copy.

## Photos on the details card (D9-A, decided 2026-10-23)

`rets_property.L_Photos` holds feed URLs on `api.cotality.com` and
`api-trestle.corelogic.com`. `npx tsx scripts/check-photo-hosts.ts` sends
HEAD requests to a sample. On 2026-10-23 a first ad-hoc sample of 6 got 3
`200 image/jpeg` and 3 404s; the script's sample of 10 later that day got
10 of 10 `200 image/jpeg`. The hosts are public, but individual links do
fail. The details
card (`#2`) therefore shows the first https URL with "links can expire";
list cards stay text-only, and a listing without a usable URL says how many
photos the agent has. There is no listing-page URL in the data.
