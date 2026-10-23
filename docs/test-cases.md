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
| `NLU` | parser additions for the conversation standards, bedroom ranges, buy vs rent | `test/nlu/property-filters.test.ts` |
| `REV` | the review's twelve validation conversations and the debug brief's conversations | `test/orchestrator/review-regressions.test.ts` |
| `LOG` | the sanitized diagnostic record (context and tool arguments, no text) | `test/orchestrator/review-regressions.test.ts` |

Older suites (parser fixtures, listing builders, semantic plumbing) predate
the scheme and are identified by name; they gain IDs when touched.

Acceptance criteria (AC-n in `docs/plans/agent-architecture-plan.md`) are
separate from case IDs; several cases can cover one criterion.

## The debug brief's regression checklist (`docs/debug.md`)

Each checklist line maps to the unit cases that cover it and to the live
script in `docs/test-prompts.md` §G.

| Checklist line | Unit cases | Live script |
| --- | --- | --- |
| Los Angeles market → explicit Malibu request | `IDX-REV-001` | G1 |
| San Diego price per sq ft → "the full analysis" | `IDX-REV-002` | G2 |
| Mountain House search → San Diego metric → "the full analysis" | `IDX-REV-002`, `IDX-REV-003` | G3 |
| Los Angeles → under $3M → buying and 1–3 bedrooms | `IDX-REV-013`, `IDX-NLU-013` | G13 |
| Bedroom range variations (`1-3`, `1–3`, "one to three") | `IDX-NLU-010`, `IDX-NLU-011`, `IDX-NLU-012`, listings builder test | G13 |
| Irvine descriptive search → San Francisco | `IDX-REV-004` | G4 |
| Detailed search → statewide city discovery | `IDX-REV-003` (discovery half), `IDX-RTR` discovery fixtures | G5 |
| Offer comparable sales → "yes, please" | `IDX-REV-006` | G6 |
| Recap phrase variations | `IDX-REV-007` | G7 |
| Strict and inclusive budget boundaries | `IDX-REV-005` | G8 |
| Reset → new request | `IDX-REV-008`, `IDX-CNV` reset cases | G9 |
| Separate users and sessions | `IDX-REV-009`, `IDX-MEM` store cases | G10 |
| New chat and refresh: welcome once, help discoverable | `IDX-REV-010` | G11 |
| Numbered selection after paging or a changed search | `IDX-REV-011` | G12 |
| Historical data, partial months, small samples | `IDX-REV-012`, `IDX-MKT-011`, `IDX-MKT-012`, `IDX-MKT-021` | G15 |
| (reviewer deliverables) sanitized diagnostic records | `IDX-LOG-001` | G16 |
| (brief item 3) buy vs rent | `IDX-REV-014`, `IDX-NLU-013` | G14 |
| (brief item 10) photos on the details card | listings card test (D9-A) | G17 |

## Retired IDs

None yet.
