# Plan: resolving the AI IDXExchange issues brief (`docs/debug.md`)

Status: **implemented 2026-10-23** (B1–B4, B6; D9-A accepted; B5
investigated and documented in `docs/operations.md`: no conversation-open
event in OpenClaw 2026.9.7, the welcome stays on the first reply).
Verification: `IDX-NLU-010`–`013`, `IDX-REV-013`/`014`, `IDX-LOG-001`,
`IDX-MKT-021`, the listings builder and card tests, and the live script in
`docs/test-prompts.md` §G13–G17.

Owner of the requirements: `docs/debug.md` (the brief) and this plan. The
brief overlaps the review delivered in commit `aa98032` on 2026-10-23; that
work is reused, not redone. Section 2 says what is already fixed and
verified, section 3 what remains.

## 1. Outcome and scope

Close every item in the brief with a verified behavior, a documented
limitation, or an accepted decision. In scope: the remaining defects (a
bedroom **range**, word-number ranges, buy-vs-rent handling, mixed-signal
market explanations, diagnostic records, photos in details), the host
question for the welcome, and the regression checklist at the end of the
brief. Out of scope: anything the brief does not raise; changes to the
licensed-data rules; new data sources.

## 2. Already fixed and verified (commit `aa98032`)

Each row was reproduced live through `skills/idx-assistant/scripts/run.sh`
before the fix and re-run after; the regression tests are in
`test/orchestrator/review-regressions.test.ts` (IDs `IDX-REV-001`–`012`).

| Brief item | Status | Where the behavior diverged, and the fix |
| --- | --- | --- |
| 1 Explicit city vs "there" | Fixed, REV-001 | `router.ts` substituted "there" even when a city was named; now an explicitly named city disables pronoun resolution. |
| 2 "The full analysis" wrong subject | Fixed, REV-002 | `lastReferencedCity` (an opened listing) outranked the market focus; a market or comps focus now wins, and opened-listing state is cleared when the focus moves. |
| 4 Old requirements contaminate new tasks | Fixed, REV-003/004 | "check" was not a search action; descriptive text kept the old city; no city-discovery path. Now: search actions start a new task, `retargetDescription` swaps the city, and "which cities …" runs a grouped query. |
| 5 Phrase variants, "yes, please" | Fixed, REV-006/007 | `YES_PATTERN` required the message to end after the affirmative; `RECALL_PATTERN` lacked "last conversation". |
| 6 Redundant confirmation; statewide request | Fixed by 1 and 4 | Confirmation only triggers on an unresolved pronoun; discovery answers the statewide request. |
| 7 Strict vs inclusive budgets | Fixed, REV-005 | Every maximum compiled to `<=`; `maxPriceExclusive` now drives `<` and the wording "below $X (strictly less)" vs "up to $X". |
| 8 Freshness and statistic labels | Partly fixed | Snapshot labels, "average sale prices were up … (complete months only; not appreciation)", partial-month marks, metric definitions and the verdict rule under "why?". **Remaining:** mixed-signal explanations (section 3, B3). |
| 9 Welcome and help | Partly fixed, REV-010 | One-time welcome on the first reply; "How do I get started?" is help; help uses no data tools. **Remaining:** a true on-open event (B5). |
| 10 Numbering, labels, evidence | Fixed, REV-011/012 | Cards numbered per page; plain recap labels; source line names the feed and snapshot date; unconfirmed requested features flagged. **Remaining:** photos and links (D9). |

Not reproduced in the code: the confirmation prompt after an explicitly
named Los Angeles (the WhatsApp screenshots predate `aa98032`; the router
rule that caused it is the one fixed under item 1).

## 3. What the inspection established for the remaining items

Reproduced live on 2026-10-23 (`run.sh`, user `p`):

```text
I am searching for homes in Los Angeles.        -> asks for a price range (one question)
My budget is under $3M.                          -> Los Angeles, up to $3,000,000: 3 listings
I am buying and would like 1–3 bedrooms.         -> refine: "3+ beds"   <- wrong: a range became a minimum
```

- **Item 3, city re-asked:** not reproduced. The city is a structured
  field (`session.city`) merged by `mergeFilters`; the refine path kept it.
  The screenshot's "Which city should I search?" is consistent with the
  pre-`aa98032` router, where a bare-word message could become an unknown
  city. Covered by REV tests; no further change proposed beyond the range
  fix below.
- **Item 3, bedroom range:** confirmed. `parsePropertyQuery` reads
  `(\d+|one…six)\s*(bd|beds|bedrooms)` and takes the last number, so
  "1–3 bedrooms" and "between 2 and 4 beds" become a minimum of 3 and 4.
  There is no maximum-bedroom filter in `PropertyFilters` or the SQL
  builder. "one to three bedrooms" is worse: the comma-segment city fallback
  turns the whole phrase into the city "One To Three Bedrooms".
- **Item 3, buy vs rent:** "I am buying" is ignored silently (harmless);
  "I am renting" is also ignored, and a rental budget "under $3,000 a
  month" is read as a purchase affordability estimate. The parser plan
  (`docs/plans/parser-update-plan.md` §2.10) already decided rentals get an
  unsupported-service explanation; it was never implemented.
- **Item 8, mixed signals:** `renderSnapshot` prints the verdict from
  sale-to-list and days on market and the trend from average prices
  independently; nothing says when they disagree (Glendale: seller's market
  by ratio, average sale prices down 7.5%). Hemet's brief verdict read
  "sellers appear to have the upper hand" while the median was falling.
- **Item 10, photos and links:** `rets_property.L_Photos` is a JSON array
  of photo URLs (the card shows the count); there is no public listing URL
  column. Whether the photo URLs are publicly reachable is **not
  established** (checked only that the column holds URLs).
- **Item 9, welcome on open:** OpenClaw runs the skill once per inbound
  message. I found no conversation-start hook in the skill contract the
  project uses (`exec` per message, `SKILL.md`). The current design shows
  the welcome on the first reply instead. Whether the gateway exposes a
  start event is **not established** without reading the OpenClaw docs or
  config for this install.
- **Diagnostics (brief's reviewer deliverables):** the turn log
  (`data/logs/turns.jsonl`) records intent, confidence, agent, timing, and
  tokens, but not the resolved city, the filters before and after, or the
  tool arguments, so a trace like the brief asks for has to be reconstructed
  from `--debug` output today.

## 4. Decisions

**D9 — Photos and links in replies.** (A) Add the first photo URL to the
details card (`#2`) only, when the URL responds publicly; keep list cards
text-only (WhatsApp previews one link per message well, five poorly).
(B) Add a photo URL to every card. (C) No URLs: the data has no listing
page URL and photo hosts may require auth. Recommendation: **A**, gated by
a one-time reachability check in B4 (HEAD request on a sample); if the
hosts are not public, fall back to C and say "photos available through the
listing agent". Decision pending.

Routine (already authorized by ADR-0005 and the parser plan): bedroom ranges
as inclusive bounds; rentals explained as unsupported; mixed-signal wording;
richer sanitized diagnostics.

## 5. Acceptance criteria

| ID | Criterion | Basis |
| --- | --- | --- |
| AC-B1 | "1-3 bedrooms", "1–3 bedrooms", "one to three bedrooms", "between 2 and 4 beds" parse to `beds: 1, maxBeds: 3` (or 2/4); the SQL has `L_Keyword2 >= ?` and `L_Keyword2 <= ?`; the heading reads "1-3 beds"; no city is invented. | brief item 3 and checklist |
| AC-B2 | The Los Angeles → "under $3M" → "buying, 1–3 bedrooms" conversation searches with city, cap, and the inclusive range and never asks for the city; the reply acknowledges "buying" without a question. | brief item 3 |
| AC-B3 | "I'm renting" or a rental budget ("$3,000 a month rent") gets "I only cover homes for sale in California" plus the nearest supported step; the rental amount is never applied as a purchase price. | parser plan §2.10 |
| AC-B4 | A snapshot whose verdict and trend disagree says so in one sentence ("sellers still get over asking, but average sale prices fell 7.5%: fewer, faster sales at lower prices, or a shift in what sold") and the brief verdict names the conflicting signal. | brief item 8 |
| AC-B5 | Each turn-log line records, sanitized: resolved intent, the city before and after, the filters before and after, the agent, and the tool arguments (city, window, filters) with no message text or phone numbers. | brief's reviewer deliverables |
| AC-B6 | `--debug` prints the same record to stderr so a trace can be read from one run. | same |
| AC-B7 | (D9-A) The details card carries one photo URL when the host is public; otherwise a one-line note; list cards unchanged. | brief item 10 |
| AC-B8 | The brief's regression checklist is mapped line by line to test IDs in `docs/test-cases.md`, and each line passes in `npm test` (unit) and in the live script (`docs/test-prompts.md` §G). | checklist |

Exclusions: a true on-open welcome depends on the host (B5 investigates and
documents; it does not promise one).

## 6. Slices and verification

**B1 — Bedroom ranges and word numbers.** `src/nlu/property-filters.ts`:
`maxBeds` in `PropertyFilters`; range patterns for digits, hyphen, en dash,
"to", "between … and", and word numbers; the city fallback ignores
segments that contain bedroom or bathroom words. `src/data/listings.ts`:
`L_Keyword2 <= ?`. `describeFilters`: "1-3 beds". `FILTER_FIELDS`, labels,
relaxation order (drop `maxBeds` before lowering `beds`). Tests: parser
fixtures (`IDX-NLU-01x`), builder placeholder test, conversation test for
AC-B2 (`IDX-REV-013`). Risk: "between $1M and $2M" must stay a price range;
the bedroom range requires a bedroom word, checked by a negative fixture.

**B2 — Buy vs rent.** `src/nlu/property-filters.ts` returns `transaction:
"buy" | "rent" | null` on the parsed query (not a filter);
`router.ts` sets `interp.unsupported` "rentals" for rent, and the search
agent prepends the explanation and drops a rental monthly amount instead of
converting it. Tests: `IDX-NLU-02x`, `IDX-REV-014`.

**B3 — Mixed-signal explanations.** `src/presentation/market-facts.ts`:
after the verdict, compare `verdict` with `trend.direction` and momentum;
when they point opposite ways add the one-sentence reconciliation; the
brief renderer appends "though average sale prices fell X%" to a seller's
verdict (and the mirror for buyers). Tests extend `IDX-MKT-01x` with a
disagreeing fixture; a live check on Glendale.

**B4 — Diagnostics.** `src/observability/turn-log.ts` gains `context:
{cityBefore, cityAfter, filtersBefore, filtersAfter, pendingBefore,
pendingAfter}` and `tool: {name, args}`; the orchestrator fills them; the
CLI prints the record under `--debug`. Sanitization test: a message with a
phone number and an address produces a record containing neither
(`IDX-LOG-001`). Then D9-A: a reachability probe script
(`scripts/check-photo-hosts.ts`, HEAD on 10 sample URLs) decides whether the
details card shows a photo URL.

**B5 — Welcome on open (investigation, documented outcome).** Read the
OpenClaw configuration for this install (`openclaw config get`, the
WhatsApp plugin options) for a conversation-start or first-message hook. If
one exists, wire the existing `WELCOME` text to it and suppress the
first-reply welcome; if not, record in `docs/operations.md` that the welcome
rides on the first reply and why. No code change is assumed.

**B6 — Checklist mapping and docs.** `docs/test-cases.md` maps the brief's
fifteen checklist lines to `IDX-REV`/`NLU`/`MKT`/`LOG` IDs;
`docs/test-prompts.md` §G gains the LA → $3M → 1–3 bedrooms script and the
rental script; `docs/debug.md` gets a status line per item pointing here.

Dependencies: B1 before B2 (shared parser surface); B3, B4, B5 independent;
B6 last. Independent review: conversation design for B1/B2 wording,
statistics for B3's reconciliation sentence. Unavailable: a WhatsApp turn
through the gateway, which would confirm B5 and the welcome behavior end to
end.

## 7. Readiness and next action

B1–B4 and B6 are ready within authorized scope. D9 (photos) is pending your
call; B5 depends on what the host exposes. Next action: accept or amend D9,
then implement B1–B4 and B6 as one change, with B5 reported as found.
