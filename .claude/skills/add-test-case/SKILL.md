---
name: add-test-case
description: Add a behavioral test with a stable IDX-<AREA>-<NNN> ID in the right suite, link it to its acceptance criterion, and produce the failing-first evidence a regression needs. Use when writing tests for a change or a bug fix in this repository.
---

# Add a test case

Every behavioral test carries a stable ID `IDX-<AREA>-<NNN>` in its name.
`npm run test:ids` (first step of `npm test`, and the PostToolUse hook after
you edit a test file) fails on a duplicate. IDs are never reused; a retired
case is listed in `docs/test-cases.md` under "Retired IDs".

| Area | Suite | Use for |
| --- | --- | --- |
| `RTR` | `test/orchestrator/router.test.ts` | one fixture per phrasing, grouped by intent |
| `CNV` | `test/orchestrator/conversation.test.ts` | multi-turn conversations with injected agents |
| `REV` | `test/orchestrator/review-regressions.test.ts` | a reported conversation defect, replayed verbatim |
| `LOG` | `test/orchestrator/review-regressions.test.ts` | the diagnostic record: context and tool arguments, no text |
| `MEM` | `test/memory/session.test.ts` | session memory, expiry, privacy of summaries |
| `NLU` | `test/nlu/property-filters.test.ts` | parser behavior for filters, ranges, budgets, transactions |
| `MQ` | `test/nlu/market-question.test.ts` | market question parsing |
| `MKT` | `test/agents/market-analytics.test.ts` | builders, facts, renderers, live MySQL checks |
| `REC` | `test/agents/recommendation.test.ts`, `python/tests/test_recommend.py` | recommendation engine and agent |
| `LLM` | `test/llm/*.test.ts` | grounding, router fallback, narration |
| `LIVE` | `test/live/assistant-cli.test.ts` | the skill script across processes against MySQL |

## Procedure

1. Pick the area and the next free number: `npm run test:ids` lists every
   ID; take the highest in the area plus one. Keep acceptance-criterion IDs
   (`AC-xx` in a plan) separate from case IDs; one criterion may map to
   several cases.
2. Write the test against an injected harness, not the database, unless the
   behavior is the query itself (`MKT` builders bind placeholders; `LIVE`
   and `IDX-MKT-02x` self-skip without MySQL).
3. For a bug: run the new test on the previous revision and keep the failing
   output; a regression test that never failed proves nothing.
4. For a conversation: replay the user's exact messages, assert on the
   reply text users see **and** on the tool arguments (`h.searches`,
   `turn.trace.tools`) so a plausible wrong answer cannot pass.
5. Add the ID to the mapping in `docs/test-cases.md` (criterion → cases →
   live script) and, for a presentation-worthy behavior, the prompt to
   `docs/test-prompts.md`.

Expected values come from the requirement or an independent oracle (the
data schema, an ADR, a hand-computed number), never from the output of the
code under test.
