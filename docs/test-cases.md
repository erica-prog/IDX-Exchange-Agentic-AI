# Test case IDs

Every behavioral test carries a stable ID of the form `IDX-<AREA>-<NNN>`.
`npm run test:ids` (part of `npm test`) lists them and fails on an ID that
appears in two files. IDs are never reused; a retired case is listed here.

| Area | Covers | Suite |
| --- | --- | --- |
| `RTR` | router rules: one fixture per phrasing, grouped by intent | `test/orchestrator/router.test.ts` |
| `CNV` | multi-turn conversations with injected agents | `test/orchestrator/conversation.test.ts` |
| `MEM` | session memory, version handling, privacy of summaries | `test/memory/session.test.ts` |
| `MQ` | market question parsing | `test/nlu/market-question.test.ts` |
| `MKT` | market builders, facts, renderers, live checks | `test/agents/market-analytics.test.ts` |
| `LLM` | grounding, router fallback, narration | `test/llm/*.test.ts` |
| `LIVE` | the skill script across processes against MySQL | `test/live/assistant-cli.test.ts` |
| `REC` | recommendation engine (Python, handbook items 32-35), registry, agent conversations | `python/tests/test_recommend.py`, `test/agents/recommendation.test.ts` |
| `NLU` | parser additions for the conversation standards | `test/nlu/property-filters.test.ts` |

Older suites (parser fixtures, listing builders, semantic plumbing) predate
the scheme and are identified by name; they gain IDs when touched.

Acceptance criteria (AC-n in `docs/plans/agent-architecture-plan.md`) are
separate from case IDs; several cases can cover one criterion.

## Retired IDs

None yet.
