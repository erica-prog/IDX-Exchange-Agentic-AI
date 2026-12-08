# IDX Exchange Agentic AI

A real estate assistant for California that you talk to in plain language, on the web or on WhatsApp. It finds
homes for sale, explains how a city's market is moving, shows what similar homes sold for, explains real estate
terms, and emails you a home or a market report. Every answer says where its numbers came from.

![The IDX Exchange landing page](assets/screenshots/01-landing.png)

> **Access is by invitation.** The hosted web chat at **https://chat.idxagentteamchat.com** is for invited team
> members. Each person gets a username and password from the site administrator; there is no public sign-up. Ask
> the administrator for access or a password reset. (Administrators: see "Everyday tasks" in
> [deploy/README.md](deploy/README.md) to add a person or change a password.)

This README has two parts:

- **[For real estate users](#for-real-estate-users)**: what you can ask, how to read an answer, a tour of the web
  chat, the emails, and WhatsApp.
- **[For developers](#for-developers)**: how it is built, how to run it, settings, deployment, and tests.

---

# For real estate users

## What you can ask

Type the way you would talk to a colleague. Follow-ups work without repeating yourself.

| You want to… | Try asking | What you get |
| --- | --- | --- |
| Find homes for sale | `Single-family homes in Hemet with a garage and no HOA` | Homes with their asking prices |
| Describe the feel of a place | `Somewhere quiet among tall trees, far from traffic` | Loose matches, each with the line from the listing that matched |
| Change one thing | `cheaper`, `more`, `never mind the pool`, `what about Glendale?` | The same search with that one change |
| Open a home | `#2`, or the address of a home on screen | Its details, photo, price changes, and listing description |
| Find a home on a map | `Where is it?` | The address, ZIP, county, and school district (and a map on the web) |
| Check a price | `Is it a good price?` | The asking price next to recent sales of similar homes nearby |
| Find similar homes | `More like #2 and less like #3` | Suggestions, each with the reason it was picked |
| Understand a market | `Give me the full analysis for Pasadena` | Median price, days to contract, sale-to-list, price cuts, a monthly chart, and a plain reading |
| Get the short version | `Give me the short version` | Just the main reading of the last market answer |
| Rank cities | `Which cities have the lowest days on market?` | Cities ranked on that figure |
| See what sold | `Three-bedroom homes that sold in Pasadena under $1.5 million` | Closed sales with their sale prices |
| Learn a term | `What is supply?` or `Which column holds the HOA fee?` | A short definition, its source, and how this assistant counts it |
| Email a home or a report | `Email me this listing` or `Email me a market report for Pasadena` | A preview first; nothing is sent until you reply `send` |
| Ask where a number came from | `Why?` | The data, period, and rules behind the last answer |

The **User prompt guide** on the website (**Guides → User prompt guide**) has more examples, each with a **Copy**
button.

## How to read an answer

- **Asking price or sale price.** Homes for sale show *asking* prices. Homes that sold show *sale* prices. The label
  is always there.
- **Source, place, period, and date.** Every answer ends with where the data came from and how current it is, for
  example *"MLS listing feed, asking prices; listings were active as of Apr 28, 2026."*
- **"Not reported" does not mean "no".** If the MLS record leaves a field blank, such as an HOA fee or a pool, the
  answer says *not reported*. It never assumes no.
- **Readings are labelled.** A line such as *"Los Angeles looks balanced"* is the assistant's own reading of the
  numbers, marked as such, and not a fact from the record.
- **Where this came from**, under an answer, lists the exact data and rules used.

> **About the data.** The listings are a snapshot of the MLS feed from April 28, 2026: a sample of active listings
> across California, not every home for sale. The closed sales run through August 14, 2026. A home shown as for
> sale may have sold since. The MLS has removed most photos after the first one since the snapshot, so most homes
> show a single photo. Always confirm a home with its listing agent before acting.

## A tour of the web chat

**1. Open the site.** The landing page above explains the assistant. **Open web chat** starts a conversation,
**Chat on WhatsApp** opens the same assistant on your phone, and **Guides** has the learning pages.

**2. Search.** Ask for homes in a city. If you leave out a budget, the assistant asks for one; say `show me` to see a
few first. The answer starts with **Where these homes are** (open each in Google Maps, or **Show map**), then a card
for each home with its photo, beds, baths, size, and asking price. On a card:

- **View details** opens the home, and **More like this** finds similar ones.
- **♡** saves it to your Saved list, and **×** hides it from this list.
- **Condo**, **Townhome**, and **Single-family** under the cards narrow the same list to one type.

<img src="assets/screenshots/02-search-results.png" alt="Search results: a map card, then one card per home" width="560">

**3. Open a home.** The details come from the MLS record, grouped as listing history, structure, layout, features
and fees, location and schools, and who represents the seller. Under them are the map card, an **Email me this
listing** button, the agent's own description, and buttons that ask about this home by its address, such as **Can I
offer less on 7745 Radford Ave?**

<img src="assets/screenshots/03-home-details.jpg" alt="A home's details, grouped, with the map card and buttons" width="560">

**4. Browse the photos.** When the MLS still has more than one photo of a home, **View photos** opens a gallery.
Use the arrows, the thumbnails, or your keyboard's arrow keys. Photos the MLS no longer has are left out, and the
gallery says how many.

![The photo gallery](assets/screenshots/04-photo-gallery.jpg)

**5. Ask about the market.** The full analysis is built from closed sales: the median sale price, how fast homes go
under contract, how close to asking they sell, and how many had a price cut. It ends with a plain reading. The chart
shows the figures month by month; switch between **Sale price**, **Price / sq ft**, and **Days to contract**, or
open **View data table**. **Email this report** sends it to you.

<img src="assets/screenshots/05-market-snapshot.png" alt="The Los Angeles market analysis with its monthly chart" width="560">

**6. Check the source.** **Where this came from** lists the sales, dates, and definitions behind the numbers, and
says what the data can't measure.

![The sources behind a market answer](assets/screenshots/06-where-this-came-from.png)

**7. Keep a shortlist.** **Saved** at the top right opens the homes you saved with ♡. From there you can open a home
again, email it to yourself, or remove it. The list stays in your browser (up to 50 homes).

![The Saved homes drawer](assets/screenshots/12-saved-homes.png)

**8. Ask the primer.** Turn on **Ask the primer** to have that chat answer only from the *Real Estate Data Analyst
Primer*. The answer puts the primer's definition next to the way this assistant calculates the figure. A chip shows
the source until you choose **Clear**.

![A definition answered from the primer](assets/screenshots/07-ask-the-primer.png)

**9. Learn the basics.** **Guides → Real estate data primer** turns the primer into eleven short lessons, from MLS
basics to the analyst mindset.

![The primer's lessons](assets/screenshots/08-primer-overview.png)

Each lesson shows its source, the MLS (Trestle) field names, and a key takeaway. **Ask the primer →** opens a chat
with that lesson's question ready to send.

![A primer lesson](assets/screenshots/09-primer-lesson.png)

**10. Borrow a prompt.** **Guides → User prompt guide** has example questions for every task, the buttons you'll
see in the chat, and three complete conversations to try. The sidebar marks the section you are reading.

![The user prompt guide](assets/screenshots/10-prompt-guide.png)

**11. On your phone.** The same chat works on a phone; the sidebar becomes a menu.

<img src="assets/screenshots/11-phone-chat.png" alt="The web chat on a phone" width="300">

Your list of chats is saved in your browser. Deleting a chat, or **Clear history**, also clears it on the server.

## The emails

Ask for an email in either chat. You type the address, confirm it, see a preview, and reply `send`. Nothing goes
out before that.

- **A listing email** has each home's full details in the same groups as the web chat, and the agent's description,
  marked as the agent's own words. It has no photos; they are in the chat.
- **A market report** has the main figures, a month-by-month table, and the assistant's reading. The chart is in
  the chat.

Both end with two buttons that pick the conversation back up:

- **Open WhatsApp** starts a WhatsApp chat with a message about that home or city already typed. You still press
  send. A listing message carries the home's MLS number, so the assistant finds the home even in a new chat.
- **Open web** opens the web chat on that home's details or that city's full analysis, chart included, ready for
  your next question.

<img src="assets/screenshots/13-listing-email.png" alt="A listing email ending with Open WhatsApp and Open web" width="380"> <img src="assets/screenshots/14-market-email.png" alt="A market report email ending with Open WhatsApp and Open web" width="380">

## On WhatsApp

The same assistant answers on WhatsApp (+1 202 914 8570), with the same data and rules. Lists come as numbered text,
so you reply `#2`, `more`, or `cheaper` as you would on the web. A few things are different:

- Send `audio on` for short spoken summaries (voice notes) and `audio off` to stop them. You can also send a voice
  note instead of typing.
- Send `enable the primer always` to have explanations come from the primer first, and `primer off` to stop.
- A message that names an MLS number, such as `Tell me about MLS# 1137643640`, opens that home. This is what the
  **Open WhatsApp** button in an email sends.

The picture below is a self-test run: the owner messaging the assistant from their own WhatsApp ("My notes"), not
a conversation with a real client. It shows a voice-note question about Irvine, `Audio off`, and a market report
emailed after `send`. The profile photos, name, and email address are hidden.

<img src="assets/screenshots/15-whatsapp-chat.png" alt="A self-test conversation with the assistant on WhatsApp" width="420">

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

One orchestrator serves both channels, so the web chat and WhatsApp give the same answers from the same data. The
channel only changes how a reply is drawn: the web gets cards, charts, and buttons; WhatsApp gets plain text.

### What happens to one message

1. **A message arrives** from the browser (`POST /api/chat`) or from WhatsApp, through OpenClaw and the skill script
   `skills/idx-assistant/scripts/run.sh`.
2. **The router reads it** (`src/orchestrator/router.ts`). Rules handle almost every message. An OpenAI chat model
   is asked only when the rules are unsure and `IDX_LLM` allows it.
3. **The orchestrator picks the agent** (`src/orchestrator/orchestrate.ts`) and carries the conversation forward:
   the last search, the homes on screen, and any question still waiting for an answer. That is what makes `#2`,
   `cheaper`, and `what about Glendale?` work.
4. **The agent fetches the facts**, with parameterized SQL in `src/data/` or a Python worker for embedding search,
   recommendations, and knowledge retrieval.
5. **The reply is written from those facts** (`src/presentation/`), with the source, place, period, and date. When
   the model rewrites a reply, every number is checked against the facts, and the template is sent instead if
   anything doesn't match.
6. **The turn is logged** (`data/logs/turns.jsonl`) with the resolved intent, filters, and tool arguments. The log
   never holds the message text, addresses, or phone numbers.

### The agents

| Agent | Answers | How |
| --- | --- | --- |
| Property search | Homes for sale by city, price, beds, baths, type, features | SQL on `rets_property`; when nothing matches it relaxes one filter at a time and says which |
| Market analytics | Snapshots, full analyses, trends, comparisons, rankings, price checks, comparable sales | SQL on `california_sold`; fixed metric definitions; date windows anchored to the data, not to today |
| Semantic search | "Somewhere quiet among tall trees" | Python: an SQL pre-filter, cosine ranking of listing and sentence embeddings, and the best-matching sentence as the reason |
| Recommendations | "More like #2", "less like #3", "similar sales" | Python: a mixed score (price, beds, city, embedding), checked against comparable sales |
| Knowledge (RAG) | Definitions, data fields, the assistant's own methods | Python: chunks of the primer, the Trestle field list, the schema, and method notes; cosine plus exact-term retrieval. It cites the source or says the topic isn't covered |
| Email | Selected listings or a market report | Draft, preview, an explicit `send`, an outbox, then Gmail |

### Rules the code keeps

- SQL is parameterized only, returns at most 50 rows, and is never written by a language model.
- Secrets live in `.env` (or the server's settings files) and never in logs or replies.
- Sessions are files named by a hash of the sender ID.
- Every reply names its source, place, period, and data date. It keeps asking prices apart from sale prices,
  estimates apart from facts, and "not reported" apart from "no".

## Run it locally

**You need:** Node.js 20.19 or newer (24 is used), Python 3.12, MySQL 8 or newer, and an OpenAI API key for the
embeddings and the knowledge index. `pdftotext` (Poppler) is only needed to rebuild the knowledge index.

```bash
npm install
python3 -m venv venv && venv/bin/pip install -r requirements.txt
cp .env.example .env    # then fill in the MySQL and OpenAI settings
```

Load the data. The SQL dumps are in `db/`. The migrations add the sales indexes and the email outbox; the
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
npm run chat -- 'homes in Los Angeles under $1M'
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

After editing a source, run `knowledge:chunks` and `index:knowledge` again. `npm run index:knowledge -- --check`
says whether the index is current.

### WhatsApp

The OpenClaw skill is `skills/idx-assistant/` (`SKILL.md` and `scripts/run.sh`). Register it with your OpenClaw
gateway and link a WhatsApp account there. Each message runs `run.sh`, which calls `src/app/cli.ts`.

After changing `SKILL.md`, restart the gateway and check that it read the whole description:

```bash
openclaw gateway restart
openclaw skills info idx-assistant --json
```

OpenClaw cuts a skill description at the first " #" (a space, then a hash), even inside quotes, so the description
avoids that pair of characters.

To try a conversation without a phone, run the skill script yourself. Any user ID that doesn't start with `web:`
is treated as WhatsApp; use a new ID for each fresh conversation.

```bash
skills/idx-assistant/scripts/run.sh --user local:try-1 --message "homes in Los Angeles under 1.5 million"
```

### Voice notes with ElevenLabs

On WhatsApp the assistant can answer with a voice note as well as text, and it can understand voice notes people
send. The OpenClaw gateway does both through ElevenLabs:

- **Text to speech:** model `eleven_multilingual_v2`.
- **Speech to text:** model `scribe_v2`. The gateway shows the person what it heard before the answer arrives.

**How it works.** IDX writes the spoken script itself; it doesn't ask a model to summarize the reply. The script goes
in a `[[tts:text]] … [[/tts:text]]` block at the end of the reply (`src/channels/whatsapp/voice.ts`). The gateway
runs in `tagged` mode:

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

4. Confirm the gateway sees the key: `openclaw models status` should list `elevenlabs`.
5. Test it on WhatsApp: send `audio on`, then ask a question. The answer arrives as text, then a voice note.

**Control it:**

| To | Do this |
| --- | --- |
| Limit how long a spoken reply can be | Set `IDX_SPOKEN_MAX` (600 characters by default). ElevenLabs charges per character, so a lower limit makes the monthly credits last longer. |
| Turn voice off for everyone | Set `IDX_VOICE=off`. This removes both the audio offer and the spoken block. The web chat always runs with voice off. |
| Remove the gateway settings | `openclaw config patch --file scripts/openclaw/voice.revert.patch.json5`, then restart the gateway. |

`npm run voice:check` checks the spoken scripts without calling ElevenLabs. It runs every agent's real reply against
the live database and checks each script's length, that it has no markup or links, and that every figure it says is
also in the written reply. It needs MySQL, the Python venv, and the OpenAI key.

### Email

Emails go out through Gmail with `nodemailer`.

1. Set `EMAIL_USER` and `EMAIL_PASSWORD` (a Gmail app password, not the account password).
2. Set `EMAIL_ALLOWED_RECIPIENTS` to the addresses that may receive email, separated by commas. Left empty, any
   address is allowed, so always set it outside a test.
3. `EMAIL_DAILY_TOTAL` caps how many emails all senders together can send in a day (20 by default).

**The buttons at the end of each email.** **Open WhatsApp** is a `wa.me` link to the WhatsApp number in
`src/config/channels.ts` (the landing page has the same number in `web/src/site.tsx`), with a short message typed in.
**Open web** points at the web chat:

- `/chat?home=<listing ID>` opens a new chat on that home's details.
- `/chat?market=<city>` opens a new chat on that city's full analysis.

These links run once, and the page only accepts a plain listing ID or city name. A free-text `?ask=` link only fills
the message box; it never sends anything on its own.

The web address comes from `PUBLIC_WEB_URL`. Left empty, it is the hosted site, https://chat.idxagentteamchat.com,
which asks anyone who isn't on the team to sign in. Set it to `http://127.0.0.1:8787` to try the buttons against
your local web chat. A value that isn't a plain `http` or `https` address falls back to the hosted site.

`npm run email:preview` writes sample emails to `data/email-preview/` without touching the database or sending
anything. Open them in a browser to check the layout. `npm run email:flush` clears outbox rows older than 30 days;
it never sends or retries an email.

## Configuration

Settings are read from `.env` at the repository root. The names are below; the values are yours.

| Setting | Purpose |
| --- | --- |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | The database |
| `OPENAI_API_KEY` | Embeddings, and the optional chat model |
| `IDX_LLM` | `off` (rules only), `fallback` (the model only when the rules are unsure), or `on` (also rewrites replies, with every number checked) |
| `IDX_CHAT_MODEL` | The chat model (default `gpt-4o-mini`) |
| `IDX_VOICE`, `IDX_SPOKEN_MAX` | WhatsApp voice notes (on by default) and their maximum length. The ElevenLabs key, `ELEVENLABS_API_KEY`, belongs to the OpenClaw gateway, not to this file; see [Voice notes with ElevenLabs](#voice-notes-with-elevenlabs) |
| `IDX_RECOMMEND_PROFILE` | The recommendation weighting (`baseline` by default) |
| `IDX_SESSION_DIR`, `IDX_TURN_LOG`, `IDX_PYTHON` | Where sessions and the turn log go (`IDX_TURN_LOG=off` turns the log off), and which Python to run |
| `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_ALLOWED_RECIPIENTS`, `EMAIL_DAILY_TOTAL` | Sending email, who may receive it, and the daily cap |
| `PUBLIC_WEB_URL` | The web chat address used by the **Open web** button in emails (default https://chat.idxagentteamchat.com) |
| `GOOGLE_MAPS_BROWSER_KEY`, `GOOGLE_MAPS_MAP_ID` | Optional: the map behind **Show map** in the web chat. Without them, the map card still links each home to Google Maps |
| `IDX_WEB_PORT`, `IDX_WEB_HOST`, `IDX_WEB_SECURE_COOKIE`, `IDX_WEB_TRUST_PROXY_USER`, `IDX_WEB_DAILY_MESSAGES` | The web server. The defaults keep it on this machine; the team deployment sets the rest |

## Deploy for a team

[deploy/README.md](deploy/README.md) is the runbook for hosting the web chat on one AWS Lightsail server for a small
team. It uses Docker Compose with three containers:

- **caddy:** HTTPS and one sign-in per person;
- **app:** the image built from `Dockerfile`;
- **mysql:** the data, with no internet access.

It also sets a daily message limit per person and an OpenAI budget. Your local data is copied over with
`scripts/deploy/export-data.sh` (without the email outbox), so nothing has to be embedded again.

The web chat has no sign-in of its own. It refuses to listen beyond `127.0.0.1` unless it sits behind that proxy.

## Tests and quality

| Command | What it checks |
| --- | --- |
| `npm run typecheck` | TypeScript types (for the page: `cd web && npx tsc --noEmit -p .`) |
| `npm test` | The test IDs, then every TypeScript suite (4,840 tests on 2026-12-07). Tests that need the live database skip themselves without MySQL |
| `npm run test:py` | The Python analytics, embedding, and knowledge code (39 tests) |
| `cd web && npx playwright test` | The web pages in a real browser, against the sample demo (71 tests) |
| `npm run eval:semantic`, `npm run eval:recommend`, `npm run eval:knowledge` | Retrieval and ranking quality on the test sets in `eval/` |

Each behavior test has a stable ID such as `IDX-WEB-014` or `IDX-SOLD-026`; `npm run test:ids` lists them and
rejects duplicates.

To refresh the screenshots in this README, start the web chat (`npm run web`), run `npm run email:preview` and serve
`data/email-preview/` on port 8791 (for example `python3 -m http.server 8791 --directory data/email-preview`), then
run this from `web/`:

```bash
node scripts/capture-readme.mjs
```

The script covers the listing agent's name with a grey box. The photo gallery picture is only retaken when the feed
still has a home with more than one photo.

## Project layout

```text
src/
  app/            cli.ts (what WhatsApp runs), web.ts (the web chat server), demo.ts
  channels/       web/ (HTTP server and API), whatsapp/ (formatting and voice)
  orchestrator/   router.ts, orchestrate.ts, discourse.ts
  nlu/            filters, prices, places, market and knowledge questions, commands
  agents/         property-search, market-analytics, semantic-search, recommendation, knowledge, email
  data/           db.ts and the parameterized queries (listings, sales, sold homes)
  memory/         sessions (a hashed file per sender)
  presentation/   cards, market facts, the web views, spoken text
  llm/            the optional model: provider, intent fallback, narrators, number checks
  email/          drafts, outbox, templates, sending
  config/         settings (environment, Python, web server, channel links)
  observability/  the turn log
python/idx/       db, analytics, embeddings, recommend, knowledge, cli
web/              React + Vite website and chat (see web/README.md)
skills/           the OpenClaw skill for WhatsApp
knowledge/        method notes, dated market summaries, chunks (the PDFs and their text are not committed)
db/               MySQL dumps and migrations
deploy/           the team deployment (Compose, Caddy, runbook); scripts/deploy/ holds its scripts
prompts/          the model prompts
eval/             test sets for the evaluations
test/, python/tests/   tests that mirror the source
assets/screenshots/    the pictures in this README
```
