---
name: add-test-case
description: Add a behavioral test with a stable IDX-<AREA>-<NNN> ID in the right suite, link it to its acceptance criterion, and produce the failing-first evidence a regression needs. Use when writing tests for a change or a bug fix in this repository.
---

# Add a test case

Every behavioral test carries a stable ID `IDX-<AREA>-<NNN>` in its name.
`npm run test:ids` (first step of `npm test`, and the PostToolUse hook after
you edit a test file) fails when one ID names two different tests. IDs are
never reused; a retired case is listed in `docs/test-cases.md` under
"Retired" in its section.

The check scans `test/`, `web/test/` and `python/tests/`. The main suites
per area (an area may also appear in a few other files):

| Area | Suite | Use for |
| --- | --- | --- |
| `RTR` | `test/orchestrator/router.test.ts`, `test/orchestrator/buyer-journey.test.ts` | one fixture per phrasing; follow-ups that depend on the last answer |
| `CNV` | `test/orchestrator/conversation.test.ts` | multi-turn conversations with injected agents |
| `REV` | `test/orchestrator/review-regressions.test.ts` | a reported conversation defect, replayed verbatim |
| `LOG` | `test/orchestrator/review-regressions.test.ts` | the diagnostic record: context and tool arguments, no text |
| `MEM` | `test/memory/session.test.ts` | session memory, expiry, privacy of summaries |
| `NLU` | `test/nlu/property-filters.test.ts`, `test/nlu/description.test.ts` | filters, ranges, budgets, descriptions |
| `MQ` | `test/nlu/market-question.test.ts` | market question parsing |
| `MKT` | `test/agents/market-analytics.test.ts` | builders, facts, renderers, live MySQL checks |
| `SOLD` | `test/data/sold-homes.test.ts`, `test/orchestrator/sold-homes.test.ts` | homes that sold: queries, cards, follow-ups |
| `REC` | `test/agents/recommendation.test.ts` | recommendation engine and agent |
| `NEG` | `test/orchestrator/buyer-journey.test.ts` | "can I offer less?" |
| `KB` | `test/orchestrator/knowledge.test.ts`, `test/knowledge/summaries.test.ts` | definitions, data fields, the primer |
| `EML` | `test/email/templates.test.ts`, `test/orchestrator/email.test.ts`, `test/config/channels.test.ts` | email drafts, previews, sending, the chat links |
| `VOICE` | `test/orchestrator/voice.test.ts`, `test/presentation/spoken.test.ts` | voice notes and the spoken text |
| `DATA` | `test/data/listings.test.ts` | listing queries (placeholders, row limits) |
| `LLM` | `test/llm/*.test.ts` | grounding, router fallback, narration |
| `WEB` | `test/app/web-server.test.ts`, `test/app/web-deploy.test.ts` | the web chat server and its deployment |
| `UI` | `web/test/*.test.ts` (Playwright), `test/ui/*.test.ts` | the web page, and the reply views it draws |
| `LIVE` | `test/live/assistant-cli.test.ts` | the skill script across processes against MySQL |

## Procedure

1. Pick the area and the next free number. `npm run test:ids` prints a
   count per area, which is not the highest number (retired IDs leave gaps),
   so find the highest with
   `grep -rhoE 'IDX-RTR-[0-9]+' test web/test python/tests | sort -V | tail -1`
   and add one. Keep acceptance-criterion IDs
   (`AC-xx` in a plan) separate from case IDs; one criterion may map to
   several cases.
2. Write the test against an injected harness, not the database, unless the
   behavior is the query itself (`MKT` builders bind placeholders; `LIVE`
   and `IDX-MKT-02x` self-skip without MySQL). A web page behavior goes in
   `web/test/` against the scripted demo client, which needs no database.
3. For a bug: run the new test before the fix and keep the failing output
   in the scratchpad; a regression test that never failed proves nothing.
4. For a conversation: replay the user's exact messages, assert on the
   reply text users see **and** on the tool arguments (`h.searches`,
   `turn.trace.tools`) so a plausible wrong answer cannot pass.
5. Add the ID to the mapping in `docs/test-cases.md` (criterion → cases →
   live script) and, for a presentation-worthy behavior, the prompt to
   `docs/test-prompts.md`.

Expected values come from the requirement or an independent oracle (the
data schema, an ADR, a hand-computed number), never from the output of the
code under test.
