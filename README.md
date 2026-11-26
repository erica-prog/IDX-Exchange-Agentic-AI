# IDX Exchange Agentic AI

A real estate assistant for California that you talk to in plain language, on the web or on WhatsApp. It finds
homes for sale, explains how a city's market is moving, shows what similar homes sold for, and explains real
estate terms. Every answer says where its numbers came from.

![Searching for homes in the web chat](assets/screenshots/02-search-results.png)

> **Access is by invitation.** The hosted web chat at **https://chat.idxagentteamchat.com** is limited to
> invited team members. Each person gets their own username and password from the site administrator; there is no
> public sign-up. To request access, or to reset a password, contact the administrator.
> (Administrators: see "Everyday tasks" in [deploy/README.md](deploy/README.md) to add a person or change a password.)

This README has two parts:

- **[For real estate users](#for-real-estate-users)**: what you can ask, how to read an answer, and a guided tour
  of the web chat.
- **[For developers](#for-developers)**: the architecture, setup, configuration, deployment, and tests.

---

# For real estate users

## What you can ask

Type the way you would talk to a colleague. You can follow up on any answer without repeating yourself.

| You want to… | Try asking | What you get |
| --- | --- | --- |
| Find homes for sale | `3 bedroom homes in Pasadena under $1.2 million` | A list of homes with their asking prices |
| Describe the feel of a place | `somewhere quiet among tall trees, far from traffic` | Loose matches, each with the sentence from the listing that matched |
| Look at one home | `#2`, or the address of a home on screen | The home's details, photos, and price changes |
| Adjust a search | `cheaper`, `more`, `never mind the pool`, `what about Glendale?` | The same search with one thing changed |
| Understand a market | `How is the market in Los Angeles?` | Median price, price per sq ft, days on market, sale-to-list, and a plain reading |
| See what sold | `homes that sold in Irvine for under $1.5M` | Closed sales, with their sale prices |
| Check a price | `is $950k fair for a 3 bed in Pasadena?` | The price compared with similar recent sales |
| Learn a term | `What does days on market mean?` | A short definition, the source it came from, and how this assistant counts it |
| Email a selection | `email me listings #1 and #3` | A preview first; nothing is sent until you reply `send` |
| Ask where a number came from | `why?` | The data, period, and rules behind the last answer |

The **User prompt guide** on the web site (**Guides → User prompt guide**) has many more examples, each with a
**Copy** button.

## How to read an answer

The assistant is built to make the source and the certainty of every number clear:

- **Asking price vs. sale price.** Homes for sale show *asking* prices; homes that sold show *sale* prices. The label
  is always shown.
- **Source, place, period, and freshness.** Every answer ends with where the data came from and how current it is,
  for example *"MLS listing feed, asking prices; listings were active as of Apr 28, 2026."*
- **"Not reported" is not "no".** If the MLS record leaves a field blank (an HOA fee, a pool), the assistant says
  *not reported*. It never assumes no.
- **Estimates are labelled.** Readings such as *"Los Angeles looks balanced"* are marked as the assistant's own read
  of the numbers, not facts from the record.
- **"Where this came from"** under an answer lists the exact data and rules used.

> **About the data.** The listings are a snapshot of the MLS feed taken on April 28, 2026 (a sample of active
> listings across California), and the closed sales run through August 14, 2026. A home shown as for sale may have
> sold since. Most listing photos after the first have been removed from the MLS servers since the snapshot, so many
> homes show only one photo. Always confirm availability with the listing agent before acting.

## A tour of the web chat

**1. Open the site.** The landing page explains the assistant. **Open web chat** starts a conversation, and
**Guides** opens the learning pages.

![The landing page](assets/screenshots/01-landing.png)

**2. Search.** Ask for homes in a city. If you don't give a budget, the assistant asks for one; say `show me` to
see a few first. Each result is a card with its photo, beds, baths, size, and asking price. Click a card, or type
its number (`#3`), to open it.

![Search results as cards](assets/screenshots/02-search-results.png)

**3. Open a home.** You get the details from the MLS record: price and any price change, days on market, HOA,
year built, and the MLS number. When the MLS still has more than one photo, **View photos** opens them.

![A home's details with its first photo](assets/screenshots/03-home-details.jpg)

**4. Browse the photos.** Use the arrows, the thumbnails, or your keyboard's arrow keys. Photos the MLS no longer
has are left out, and the gallery says how many.

![The photo gallery](assets/screenshots/04-photo-gallery.jpg)

**5. Ask about the market.** The snapshot is built from closed sales: the median price, price per square foot,
how fast homes go under contract, how close to asking they sell, and which way prices moved. It ends with a plain
reading.

![A market snapshot for Los Angeles](assets/screenshots/05-market-snapshot.png)

**6. Check the source.** **Where this came from** shows the exact sales, dates, and definitions behind the numbers.

![The sources behind a market answer](assets/screenshots/06-where-this-came-from.png)

**7. Ask the primer.** Turn on **Ask the primer** to have that chat answer only from the *Real Estate Data Analyst
Primer*. A chip shows the source until you choose **Clear**.

![A definition answered from the primer](assets/screenshots/07-ask-the-primer.png)

**8. Learn the basics.** **Guides → Real estate data primer** turns the primer into eleven short lessons, from MLS
fundamentals to the analyst mindset.

![The primer's lessons](assets/screenshots/08-primer-overview.png)

Each lesson shows its source, the MLS (Trestle) field names, and a key takeaway. **Ask the primer →** opens a chat
with that lesson's question ready to send.

![A primer lesson](assets/screenshots/09-primer-lesson.png)

**9. Borrow a prompt.** **Guides → User prompt guide** has example questions for every task. The sidebar marks the
section you are reading.

![The user prompt guide](assets/screenshots/10-prompt-guide.png)

**10. On your phone.** The same chat works on a phone; the sidebar becomes a menu.

<img src="assets/screenshots/11-phone-chat.png" alt="The web chat on a phone" width="300">

Your list of chats is saved in your browser. Deleting a chat, or **Clear history**, also clears it on the server.

## On WhatsApp

The same assistant answers on WhatsApp, with the same data and rules. Two extras there: send `audio on` for short
spoken summaries (voice notes) and `audio off` to stop them, and `enable the primer always` to have explanations
come from the primer first (`primer off` turns it off).

---

# For developers

## Architecture

```mermaid
flowchart LR
  subgraph Channels
    WEB["Web chat<br/>web/ (React)"]
    WA["WhatsApp"]
  end
  WEB -->|POST /api/chat| SRV["Web server<br/>src/channels/web"]
  WA --> OC["OpenClaw gateway"] --> SKILL["Skill<br/>skills/idx-assistant"] --> CLI["src/app/cli.ts"]
  SRV --> ORCH
  CLI --> ORCH["Orchestrator<br/>router · session memory · discourse"]
  ORCH --> PS["Property search"]
  ORCH --> MA["Market analytics"]
  ORCH --> SS["Semantic search"]
  ORCH --> RC["Recommendations"]
  ORCH --> KN["Knowledge (RAG)"]
  ORCH --> EM["Email"]
  PS --> DB[("MySQL<br/>listings · sales · embeddings · knowledge")]
  MA --> DB
  SS --> PY["Python workers<br/>python/idx"]
  RC --> PY
  KN --> PY
  PY --> DB
  PY -. embeddings .-> OAI["OpenAI"]
  ORCH -. optional fallback and narration .-> OAI
  EM --> GMAIL["Gmail"]
```

One orchestrator serves both channels, so the web chat and WhatsApp give the same answers from the same data.

### What happens to one message

1. **A message arrives** from the browser (`POST /api/chat`) or from WhatsApp, through OpenClaw and the skill script
   `skills/idx-assistant/scripts/run.sh`.
2. **The router reads it** (`src/orchestrator/router.ts`). Rules handle almost every message. An OpenAI chat model is
   consulted only when the rules are unsure and `IDX_LLM` allows it.
3. **The orchestrator picks the agent or agents** (`src/orchestrator/orchestrate.ts`). It also carries the
   conversation forward: the last search, the homes on screen, and pending questions. That is what makes `#2`,
   `cheaper`, and `what about Glendale?` work.
4. **The agent fetches facts.** It uses parameterized SQL in `src/data/`, or a Python worker for embedding search,
   recommendations, and knowledge retrieval.
5. **The reply is written from those facts** (`src/presentation/`), with the source, place, period, and freshness.
   When the model rewrites a reply, every number is checked against the facts, and the template is sent instead if
   anything was invented.
6. **The turn is logged** (`data/logs/turns.jsonl`) with the resolved intent, filters, and tool arguments. The log
   never contains the message text, addresses, or phone numbers.

### The agents

| Agent | Answers | How |
| --- | --- | --- |
| Property search | Homes for sale by city, price, beds, baths, type, features | SQL on `rets_property`; relaxes one filter at a time when nothing matches, and says so |
| Market analytics | Market snapshots, trends, comparisons, price checks, comparable sales | SQL on `california_sold`; a metric registry with fixed definitions; data-anchored date windows |
| Semantic search | "Somewhere quiet among tall trees" | Python: SQL pre-filter, cosine ranking of listing and remark-sentence embeddings, and the best-matching sentence as the "why" |
| Recommendations | "More like #2", "similar sales" | Python: a hybrid score (price, beds, city, embedding), checked against comparable sales |
| Knowledge (RAG) | Definitions, data fields, the assistant's own methods | Python: chunks of the primer, the Trestle field list, the schema, and method notes; cosine plus exact-term retrieval with floors. It cites the source, or says "not covered" |
| Email | Selected listings or a market report | Draft, preview, an explicit `send`, an outbox, then Gmail |

### Rules the code keeps

- SQL is parameterized only, returns at most 50 rows, and is never written by a language model.
- Secrets live in `.env` (or the server's settings files) and never in logs or replies.
- Sessions are files named by a hash of the sender ID.
- Every reply names its source, place, period, and freshness. It tells asking prices from sale prices, estimates
  from facts, and "not reported" from "no".

## Run it locally

**You need:** Node.js 20.19 or newer (24 is used), Python 3.12, MySQL 8 or newer, and an OpenAI API key (for embeddings
and the knowledge index). `pdftotext` (Poppler) is needed only to rebuild the knowledge index.

```bash
npm install
python3 -m venv venv && venv/bin/pip install -r requirements.txt
cp .env.example .env    # then fill in the MySQL and OpenAI settings
```

Load the data. The SQL dumps are in `db/`; the migrations add the sales indexes and the email outbox. The
embedding and knowledge tables are created by the indexers.

```bash
mysql -u root -p -e "CREATE DATABASE idx_exchange CHARACTER SET utf8mb4;"
mysql -u root -p idx_exchange < db/rets_property.sql
mysql -u root -p idx_exchange < db/california_sold.sql
mysql -u root -p idx_exchange < db/migrations/002_sold_indexes.sql
mysql -u root -p idx_exchange < db/migrations/004_email_outbox.sql
npm run index:embeddings
```

Ask something from the terminal:

```bash
npm run chat -- "homes in Pasadena under $1M"
```

Start the web chat at http://127.0.0.1:8787. This builds `web/` and serves the page and the chat API together, on
this machine only:

```bash
npm run web
```

### The knowledge index (for definitions)

Put the two source PDFs in `knowledge/raw/`: the *Real Estate Data Analyst Primer* and the *Trestle Property*
field list. Then:

```bash
pdftotext -layout knowledge/raw/Real_Estate_Data_Analys_Primer.pdf knowledge/text/primer.txt
pdftotext -layout "knowledge/raw/Trestle Property MetaData.pdf" knowledge/text/trestle.txt
npm run knowledge:summaries && npm run knowledge:chunks && npm run index:knowledge -- --reference
```

After editing a source, re-run `knowledge:chunks` and `index:knowledge`; `npm run index:knowledge -- --check` says
whether the index is current.

### WhatsApp

The OpenClaw skill is `skills/idx-assistant/` (`SKILL.md` and `scripts/run.sh`). Register it with your OpenClaw
gateway and link a WhatsApp account there. Each message runs `run.sh`, which calls `src/app/cli.ts`.

### Voice notes with ElevenLabs (text to speech)

On WhatsApp the assistant can answer with a voice note as well as text, and it can understand voice notes people
send. The OpenClaw gateway does both through ElevenLabs:

- **Text to speech:** model `eleven_multilingual_v2`.
- **Speech to text:** model `scribe_v2`. The gateway shows the person what it heard before the answer arrives.

**How it works.** IDX writes the spoken script itself. It doesn't ask a model to summarize the reply. The script goes
in a `[[tts:text]] … [[/tts:text]]` block at the end of the reply (`src/channels/whatsapp/voice.ts`). The gateway
runs in `tagged` mode, which means:

- The block is removed from the visible message, and only the block is spoken.
- A reply without a block gets no audio.
- The written reply is always sent in full.

Each person chooses once in the chat, by replying `audio on` or `audio off`.

**Set it up:**

1. Create an ElevenLabs account and an API key. The Starter plan includes 30,000 credits a month.
2. Make `ELEVENLABS_API_KEY` available to the OpenClaw gateway's environment. Keep the key out of this repository
   and out of the patch file.
3. Check, then apply, the voice settings, and restart the gateway:

   ```sh
   openclaw config patch --file scripts/openclaw/voice.patch.json5 --dry-run
   openclaw config patch --file scripts/openclaw/voice.patch.json5
   openclaw gateway restart
   ```

4. Confirm the gateway sees the key. The output of `openclaw models status` should include an `elevenlabs` line.
5. Test it on WhatsApp: send `audio on`, then ask a question. The answer arrives as text followed by a voice note.

**Control it:**

| To | Do this |
| --- | --- |
| Limit how long a spoken reply can be | Set `IDX_SPOKEN_MAX` (600 characters by default). Synthesis uses credits per character, so a shorter limit makes the monthly credits last longer. |
| Turn voice off for everyone | Set `IDX_VOICE=off`. This removes both the audio offer and the spoken block. The web chat always runs with voice off. |
| Remove the gateway settings | `openclaw config patch --file scripts/openclaw/voice.revert.patch.json5`, then restart the gateway. |

`npm run voice:check` checks the spoken scripts without calling ElevenLabs. It runs every agent's real reply against
the live database and checks each spoken script: its length, that it has no markup or links, and that every figure
it says also appears in the written reply. It needs MySQL, the Python venv, and the OpenAI key.

### Email

Selected listings and market reports are sent through Gmail with `nodemailer`. Set `EMAIL_USER` and
`EMAIL_PASSWORD` (an app password). Always set `EMAIL_ALLOWED_RECIPIENTS` as well: left empty, any address is
allowed. `npm run email:preview` renders sample emails into `data/email-preview/`.

## Configuration

Settings are read from `.env` at the repository root. The names are below; the values are yours.

| Setting | Purpose |
| --- | --- |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | The database |
| `OPENAI_API_KEY` | Embeddings, and the optional chat model |
| `IDX_LLM` | `off` (rules only), `fallback` (model only when the rules are unsure), or `on` (also rewrites replies, with every number checked) |
| `IDX_CHAT_MODEL` | The chat model (default `gpt-4o-mini`) |
| `IDX_VOICE`, `IDX_SPOKEN_MAX` | WhatsApp voice notes (on by default) and their maximum length. The ElevenLabs key itself, `ELEVENLABS_API_KEY`, belongs to the OpenClaw gateway, not to this file; see [Voice notes with ElevenLabs](#voice-notes-with-elevenlabs-text-to-speech) |
| `IDX_RECOMMEND_PROFILE` | The recommendation weighting (`baseline` by default) |
| `IDX_SESSION_DIR`, `IDX_TURN_LOG`, `IDX_PYTHON` | Where sessions and the turn log go (`IDX_TURN_LOG=off` disables the log), and which Python to run |
| `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_ALLOWED_RECIPIENTS`, `EMAIL_DAILY_TOTAL` | Email sending, its allowed recipients, and the daily cap |
| `IDX_WEB_PORT`, `IDX_WEB_HOST`, `IDX_WEB_SECURE_COOKIE`, `IDX_WEB_TRUST_PROXY_USER`, `IDX_WEB_DAILY_MESSAGES` | The web server. The defaults keep it on this machine; the team deployment sets the rest |

## Deploy for a team

`deploy/README.md` is the runbook for hosting the web chat on one AWS Lightsail server for a small team. It uses
Docker Compose with three containers:

- **Caddy:** HTTPS and one sign-in per person;
- **app:** the image built from `Dockerfile`;
- **MySQL:** no internet access.

It also sets per-person message limits and an OpenAI budget. Your local data is copied over with
`scripts/deploy/export-data.sh` (without the email outbox), so nothing has to be embedded again.

The web chat has no sign-in of its own. It refuses to listen beyond `127.0.0.1` unless it sits behind that proxy.

## Tests and quality

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | TypeScript types |
| `npm test` | Stable test IDs, then every TypeScript suite (3,664 tests on 2026-11-25). Live-database tests skip themselves without MySQL |
| `npm run test:py` | The Python analytics, embedding, and knowledge code (39 tests) |
| `cd web && npm test` | The web pages in a real browser (Playwright, against the sample demo) |
| `npm run eval:semantic`, `npm run eval:recommend`, `npm run eval:knowledge` | Retrieval and ranking quality on golden sets in `eval/` |

Each behavioural test has a stable ID such as `IDX-WEB-014` or `IDX-SOLD-026`; `npm run test:ids` lists them and
rejects duplicates. To refresh the screenshots in this README, start the web chat and run
`node scripts/capture-readme.mjs` from `web/`.

## Project layout

```text
src/
  app/            cli.ts (what WhatsApp runs), web.ts (the web chat server), demo.ts
  channels/       web/ (HTTP server and API), whatsapp/ (formatting and voice)
  orchestrator/   router.ts, orchestrate.ts, discourse.ts
  nlu/            filters, prices, locations, market and knowledge questions, commands
  agents/         property-search, market-analytics, semantic-search, recommendation, knowledge, email
  data/           db.ts and the parameterized queries (listings, sales, sold homes)
  memory/         sessions (hashed file per sender)
  presentation/   cards, market facts, spoken text
  llm/            the optional model: provider, intent fallback, narrators, grounding checks
  email/          drafts, outbox, templates, sending
  config/         settings (environment, Python, web server)
  observability/  the turn log
python/idx/       db, analytics, embeddings, recommend, knowledge, cli
web/              React + Vite web site and chat (see web/README.md)
skills/           the OpenClaw skill for WhatsApp
knowledge/        method notes, dated market summaries, chunks (the PDFs and their text are not committed)
db/               MySQL dumps and migrations
deploy/           the team deployment (Compose, Caddy, runbook); scripts/deploy/ holds its scripts
prompts/          the model prompts
eval/             golden sets for the evaluations
test/, python/tests/   tests that mirror the source
assets/screenshots/    the images in this README
```

Design notes, decision records, and the test catalogues are kept in a local `docs/` folder that is not committed.
`CLAUDE.md` and `.claude/` describe how the project is developed with Claude Code.
