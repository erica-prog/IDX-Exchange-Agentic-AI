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
confidence, source (rules or llm), agent, elapsed ms, success, and token
usage. Never the message text or a phone number. Session files are named by
the SHA-256 of the sender ID and expire after two hours of inactivity.
Sessions written by the training-week agent (no `version` field) are
discarded, not migrated.
