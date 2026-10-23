# AI IDXExchange Agent: Issues and Code Review Brief

## Purpose and evidence

Investigate and fix the conversation, search, onboarding, and response-quality issues documented below. Findings are based on the supplied screenshots. **Observed behavior is evidence; proposed causes require code and execution-trace verification.** No implementation has been reviewed yet.

Prioritize incorrect locations and lost search preferences, because they can produce plausible answers for the wrong request. Then address intent handling, search accuracy, data interpretation, and usability.

## 1. Explicit city changes return the previous city's market analysis

> **Status (2026-10-23):** Fixed in `aa98032` (`IDX-REV-001`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** High · **Status:** Observed failure

### Evidence

- After a Los Angeles market analysis, “How is the market there in Malibu?” returns the Los Angeles analysis again.
- Resetting before asking about Malibu produces a Malibu analysis.

### Investigate

- Whether an explicitly named city overrides saved search locations, market locations, and references such as “there.”
- Whether completed confirmations leave stale pending actions or arguments.
- Where the incorrect city first appears: request interpretation, stored state, tool arguments, retrieved results, cache lookup, or response rendering.
- Whether cache keys include normalized location and all relevant query parameters.

### Required behavior

The latest explicitly named location takes precedence over earlier locations. Requested geography, tool arguments, returned data, and response heading must agree. If they disagree, resolve the discrepancy before presenting an answer.

## 2. Follow-up requests attach to the wrong subject

> **Status (2026-10-23):** Fixed in `aa98032` (`IDX-REV-002`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** High · **Status:** Observed failure

### Evidence

- “Price per sq ft in San Diego” returns San Diego data and suggests requesting “the full analysis.”
- “The full analysis” then returns Mountain House data.
- Explicitly requesting “the full analysis in San Diego” works.

### Investigate

- Whether market follow-ups incorrectly use the saved property-search city.
- Whether individual metric requests update the current market context.
- How “the full analysis,” “there,” “more,” and suggested next actions resolve their subject.
- Whether suggestions preserve the location and filters of the answer that generated them.

### Required behavior

“The full analysis” immediately after a San Diego metric expands the San Diego analysis. Track search context, market context, and the current conversational subject distinctly. Clarify only when the reference is genuinely ambiguous.

## 3. Known search preferences are lost during information collection

> **Status (2026-10-23):** City re-ask not reproduced on `aa98032`; bedroom ranges, word numbers, and buy vs rent fixed 2026-10-23 (`IDX-NLU-010`–`013`, `IDX-REV-013`, `IDX-REV-014`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** High · **Status:** Observed failure

### Reproduction

1. User: “I am searching for homes in Los Angeles.”
2. Agent asks for budget, bedrooms, and buying or renting.
3. User: “My budget is under $3M.”
4. Agent acknowledges Los Angeles and asks for the remaining details.
5. User: “I am buying and would like 1–3 bedrooms.”
6. Agent asks: “Which city should I search?”

The city was already supplied and acknowledged. Asking again is a failure. Repeating the unanswered buying/renting and bedroom questions after step 3 is reasonable.

### Investigate

- Whether the city is saved as a structured parameter or merely repeated in text.
- Whether tools receive accumulated preferences or only the latest message.
- Whether updates merge new fields into existing state or replace the entire search object.
- Whether field names, defaults, normalization, or validation discard Los Angeles.
- Whether parsing “1–3 bedrooms” triggers a fallback that clears existing preferences.
- Whether conversation and tool workflows use different state stores or versions.

### Required behavior

After step 5, search using Los Angeles, purchase intent, a price below $3 million, and an inclusive bedroom range of 1 through 3. Ask only for missing information required to execute the search. Acknowledging a preference must reflect the state actually used by the search workflow.

## 4. Old search requirements contaminate new tasks

> **Status (2026-10-23):** Fixed in `aa98032` (`IDX-REV-003`, `IDX-REV-004`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** High · **Status:** Observed failure

### Evidence

- “Which cities in California have homes that are less than $3M?” returns results based on an earlier Irvine search involving three bedrooms and a big backyard.
- “Check homes in San Francisco” still uses descriptive search text containing “in Irvine.”

### Investigate

- How new tasks are distinguished from refinements of an existing search.
- Whether city changes update both structured filters and descriptive search text.
- Whether old preferences are silently retained or conflicting locations reach retrieval.
- Whether empty results are caused by contradictory filters rather than a lack of matching homes.

### Required behavior

Replace superseded locations throughout the query. Preserve earlier preferences only when supported by the conversation, and communicate material retained filters. A statewide discovery request must not silently become an old city-specific search.

## 5. Equivalent phrases and short confirmations are mishandled

> **Status (2026-10-23):** Fixed in `aa98032` (`IDX-REV-006`, `IDX-REV-007`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** Medium · **Status:** Observed failure; confirmation failure reported in recap

### Evidence

- “What was the last conversation?” produces a generic fallback.
- “What did we talk about?” produces a recap.
- A displayed recap records “yes, please” as a fallback in an earlier exchange.

### Investigate

- Whether intent routing depends on exact phrases.
- How affirmative responses connect to the latest offer or clarification.
- Whether pending actions retain their arguments and are cleared after completion or a topic change.
- Whether current-chat recaps and previous-session history have distinct capabilities and handling.

### Required behavior

Recognize natural variations without requiring memorized commands. Execute an unambiguous accepted offer. If previous-session history is unavailable, explain that limitation and offer the available recap.

## 6. Clarifications repeat clear information or change the task

> **Status (2026-10-23):** Fixed in `aa98032` by items 1 and 4. Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** Medium · **Status:** Observed failure

### Evidence

- The agent asks the user to confirm Los Angeles immediately after a request explicitly names Los Angeles.
- After reset, a request to identify California cities with homes below $3M produces “Which city should I search?”

### Investigate

- Whether clarification happens before extracting the latest explicit information.
- Whether statewide city discovery is supported by available tools and geographic coverage.
- Whether unsupported requests are explained or silently converted into a different task.

### Required behavior

Avoid redundant questions. Return city-discovery results when supported; otherwise explain the limitation and offer a practical narrowing step. Do not invent statewide coverage or results.

## 7. Budget boundaries do not match the request

> **Status (2026-10-23):** Fixed in `aa98032` (`IDX-REV-005`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** Medium · **Status:** Observed failure

### Evidence

A request for homes “less than $3M” includes a property priced exactly $3,000,000.

### Investigate

- How “less than,” “under,” “up to,” and “at most” map to query operators.
- Whether formatting, rounding, or downstream filtering changes the boundary.
- Whether the response describes the filter actually applied.

### Required behavior

A strict price below $3 million excludes $3,000,000. An inclusive limit of $3 million includes it. Apply the intended boundary consistently in queries and response wording.

## 8. Data freshness and market conclusions need verification

> **Status (2026-10-23):** Labels fixed in `aa98032`; mixed-signal reconciliation added 2026-10-23 (`IDX-MKT-021`). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** High for production accuracy · **Status:** Observed presentation concerns; calculations unverified

### Evidence

- October screenshots display a listing-feed update of April 28 and market data through August 14.
- Listings are described as “active.”
- Changes in average sale prices are described as “prices are up/down.”
- Monthly summaries include one-sale and partial-month periods.
- Price per square foot does not specify the aggregation method.
- Some conclusions are generic or do not explain mixed signals in the reported figures.

### Investigate

- Whether feeds are historical demonstrations or production sources, and what update dates actually represent.
- Whether historical listing status is being presented as current availability.
- Formulas, units, exclusions, valid-record counts, missing values, and outlier handling for every reported metric.
- Whether sale-to-list ratios use original or final list prices and how ratios are aggregated.
- Whether reported days represent time to contract, closing, or another event.
- How sample size, partial periods, property types, and the mix of homes sold affect comparisons.
- What evidence and thresholds support “balanced,” “buyer-friendly,” competition, or negotiation claims.

### Required behavior

Label historical snapshots and availability limitations prominently. Identify the statistic calculated, qualify limited samples, and compare appropriate periods. Describe changes in average sale prices without treating them as proof of appreciation. Explain mixed evidence and avoid translating citywide averages into confident advice for a specific property.

## 9. New users lack an automatic introduction and discoverable help

> **Status (2026-10-23):** Welcome on the first reply and help without data tools in `aa98032` (`IDX-REV-010`); no conversation-open event exists in OpenClaw 2026.9.7, see `docs/operations.md`. Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** Medium · **Status:** Requested product improvement

### Investigate

- Support for a welcome message or conversation-start event in the hosting interface.
- How to display it once per new chat without duplication on refresh or every turn.
- Whether help unnecessarily invokes property or market retrieval tools.
- Whether every advertised capability is supported and reliable.

### Required behavior

Display a brief introduction, example requests, and a visible help option when a new chat opens. Recognize “help,” “What can you do?” and “How do I get started?” Users should be able to communicate naturally without learning special commands.

### Suggested welcome

> Hi! I’m AI IDXExchange, your real estate assistant. I can help you find homes, explore recent sales, and understand local market data. Try “Find three-bedroom homes in Irvine under $1.2 million” or “How’s the market in San Diego?” Type **help** anytime for examples.

## 10. Listing selection, explanations, and recaps are confusing

> **Status (2026-10-23):** Numbering, labels, and evidence fixed in `aa98032` (`IDX-REV-011`, `IDX-REV-012`); first photo URL on the details card added 2026-10-23 (D9-A). Plan and evidence: `docs/plans/debug-brief-plan.md`.

**Priority:** Medium · **Status:** Observed presentation issues

### Evidence

- Responses suggest selecting “#2,” but listings are not visibly numbered.
- Recaps expose internal labels such as “fallback.”
- Sources expose the internal name `rets_property`.
- Some match explanations do not substantiate the requested feature, such as a big backyard.

### Investigate

- How selection numbers map to displayed listings after pagination or a new search.
- Whether internal routing labels and database names leak through response templates.
- Whether matching explanations are grounded in relevant property evidence.

### Required behavior

Number selectable listings and maintain accurate selection mappings. Use plain-language recaps and source labels. Support match explanations with relevant evidence; mark requested features as unverified when evidence is missing. Include usable property links and photos where supported.

## Regression acceptance checklist

Test complete conversations, including the actual tool calls and state transitions.

- [ ] Los Angeles market → explicit Malibu market request: return Malibu without reset or redundant confirmation.
- [ ] San Diego price per square foot → “the full analysis”: retain San Diego.
- [ ] Mountain House property search → San Diego metric → “the full analysis”: keep the search and market contexts correct.
- [ ] Los Angeles → budget below $3M → buying and 1–3 bedrooms: search with all accumulated preferences without asking for the city again.
- [ ] Parse bedroom range variations, including `1-3`, `1–3`, and “one to three,” without losing other fields.
- [ ] Irvine descriptive search → San Francisco: remove superseded Irvine references from all search inputs.
- [ ] Existing detailed search → statewide city discovery: answer the new task or explain the supported scope.
- [ ] Offer comparable sales → “yes, please”: execute the offered action with the correct property context.
- [ ] Recap phrase variations: return the available history or explain the history-access limitation.
- [ ] Strict and inclusive budget boundaries: handle properties exactly at the limit correctly.
- [ ] Reset → new request: clear active filters, pending actions, and selected-property references according to the documented reset behavior.
- [ ] Separate users and sessions: verify state and cached results are appropriately scoped. This is a preventive check; cross-user leakage was not observed.
- [ ] New chat and refresh: show the welcome as intended without duplicates; keep help discoverable.
- [ ] Numbered selection after pagination or a changed search: select the correct displayed listing.
- [ ] Historical data, partial months, and small samples: display accurate freshness and statistical qualifications.

> **Status (2026-10-23):** every line maps to unit case IDs and a live script in `docs/test-cases.md` ("The debug brief's regression checklist"); sanitized diagnostic records are described in `docs/operations.md`.

## Reviewer deliverables

For each confirmed defect, provide:

1. Reproduction steps and expected versus actual behavior.
2. Responsible code paths and the first point where behavior diverges.
3. Root cause supported by state and execution traces.
4. Implemented or proposed fix, including relevant tradeoffs.
5. Regression coverage and verification results.
6. Remaining limitations or unresolved questions.

Trace failures through request interpretation, state updates, tool arguments, retrieval and caching, returned results, and response rendering. Prefer sanitized diagnostic records that show resolved intent, relevant context before and after updates, and tool parameters. Do not assume prompt changes alone can repair state, query, cache, or handoff defects.
