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

The web chat sends each message through the same orchestrator
(`src/channels/web/server.ts`), so the script reproduces a web conversation too, as long
as the defect is in the reply and not in how the page draws it. For a page
defect, open the page with the `web-chat-check` preview (build `web` first)
and compare it with the reply view from the script's trace.

## 2. Read the trace, not the reply

Each turn prints (and logs to `data/logs/turns.jsonl`) a record with:

- `intent`, `confidence`, `source` (rules or llm), `agent`;
- `context`: `cityBefore`/`cityAfter`, `filtersBefore`/`filtersAfter`,
  `pendingBefore`/`pendingAfter`, `focusAfter`;
- `tools`: every data call with its arguments, for example `search_listings`
  (filters and page), `search_sold`, `market_stats` and `market_monthly`
  (city and window), `semantic_search` (filters and seed), `listing_details`,
  `listing_by_mls`, `listing_agent`, `sold_comps`, `qualified_comps`,
  `city_ranking`, `knowledge_search`.

The first field that disagrees with what the user asked names the layer:

| Symptom in the trace | Layer | Where |
| --- | --- | --- |
| wrong `intent` or a low `confidence` | router rules (ordered) | `src/orchestrator/router.ts` `classifyByRules` |
| right intent, wrong `filtersAfter` | parser or merge | `src/nlu/property-filters.ts`, `mergeFilters` in `src/agents/property-search/agent.ts` |
| `cityAfter` differs from the named city | deixis or focus resolution | `router.ts` remembered-city block, `src/orchestrator/discourse.ts` |
| tool argument differs from the heading | handler wiring | `src/orchestrator/orchestrate.ts` handler for that intent |
| `pendingAfter` unexpected or repeated | question policy | `propertySearchAgent` budget/type questions, confirmation flow in `orchestrate.ts` |
| right tools, wrong words or labels | renderer | `src/presentation/` (`market-facts.ts`, `property-cards.ts`, `home-detail.ts`), agent reply builders |
| right on WhatsApp, wrong only on the web | reply view or page | `src/presentation/reply-view.ts` (the view sent with the reply), `web/src/answers.tsx` (how the page draws it) |
| wrong email content or links | email agent or template | `src/agents/email/agent.ts`, `src/email/templates.ts`, `src/config/channels.ts` |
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
