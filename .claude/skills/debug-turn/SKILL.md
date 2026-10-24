---
name: debug-turn
description: Trace a wrong or confusing reply from the IDX agent to the code path that produced it, using the per-turn diagnostic record, the router order, and the live script. Use with a pasted conversation, a screenshot description, or a turn-log line; pairs with the engineering plugin's /debug for the generic method.
---

# Debug a conversation turn

Use the generic reproduce → isolate → diagnose → fix method from the
`engineering` plugin's `debug` skill; this skill supplies the project
specifics.

## 1. Reproduce through the real interface

Run the conversation verbatim with `/live-conversation-check` and a fresh
user ID. Keep the output: it is the original-failure evidence the fix must
cite. If a screenshot predates the current revision, say so; behavior may
already differ.

## 2. Read the trace, not the reply

Each turn prints (and logs to `data/logs/turns.jsonl`) a record with:

- `intent`, `confidence`, `source` (rules or llm), `agent`;
- `context`: `cityBefore`/`cityAfter`, `filtersBefore`/`filtersAfter`,
  `pendingBefore`/`pendingAfter`, `focusAfter`;
- `tools`: every data call with its arguments (`search_listings` filters and
  page, `market_stats` city and window, `semantic_search` filters and seed,
  `listing_details` id, `sold_comps` city and window).

The first field that disagrees with what the user asked names the layer:

| Symptom in the trace | Layer | Where |
| --- | --- | --- |
| wrong `intent` or a low `confidence` | router rules (ordered) | `src/orchestrator/router.ts` `classifyByRules` |
| right intent, wrong `filtersAfter` | parser or merge | `src/nlu/property-filters.ts`, `mergeFilters` in `src/agents/property-search/agent.ts` |
| `cityAfter` differs from the named city | deixis or focus resolution | `router.ts` remembered-city block, `src/orchestrator/discourse.ts` |
| tool argument differs from the heading | handler wiring | `src/orchestrator/orchestrate.ts` handler for that intent |
| `pendingAfter` unexpected or repeated | question policy | `propertySearchAgent` budget/type questions, confirmation flow in `orchestrate.ts` |
| right tools, wrong words or labels | renderer | `src/presentation/` (`market-facts.ts`, `property-cards.ts`), agent reply builders |
| right everything, wrong numbers | data layer or window | `src/data/sold.ts`, `src/data/listings.ts`, Python workers |

## 3. Diagnose with state, not prompts

Session state is structured (`src/memory/session.ts`): check what the
previous turn stored (`filtersAfter`) versus what this turn read
(`filtersBefore`). A prompt-only explanation is not accepted for a state,
query, cache, or handoff defect; find the field or branch.

## 4. Fix and prove

Fix the named layer, re-run the same live script, then add an
`IDX-REV-NNN` regression (`/add-test-case`) that asserts on the tool
arguments as well as the reply. Report: reproduction, expected vs actual,
the first divergence point, root cause, fix, evidence, remaining limits.
