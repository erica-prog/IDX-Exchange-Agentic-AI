# Comprehensive Property-Search Parser and Conversation Plan

## 1. Goal and confirmed baseline

Improve the agent’s recognition of natural typed messages and voice transcripts, preserve requirements across turns, and prevent repeated budget questions. Keep searches deterministic, grounded in the existing California MLS database, and limited to five listings per WhatsApp page.

Implement in the existing repository: `/Users/ogheneatoma/IDX-Exchange-Agentic-AI`.

Read-only inspection and parser checks confirmed:

- “under $1 million” incorrectly produces `maxPrice: 1`.
- “homes in San Diego above $1 million” produces neither a city nor a price constraint.
- “no maximum price” produces no actionable budget state.
- Conversation logic requires a maximum price and cannot clear existing filters.
- SQL supports maximum price but lacks minimum price.
- Property type currently receives one optional question before searching.
- `npm run latency` reports timing, but does not measure tool-call count.

**Selected behavior:** ask budget at most once, allow searching without a price cap afterward, and retain the one-time optional property-type question. Recognize unsupported requirements and explain limitations.

Existing local changes must be preserved. No implementation, deployment, or WhatsApp messaging occurs during this planning phase.

## 2. Parser architecture and interfaces

### Separate recognition from session updates

Introduce a structured message interpretation containing:

- Recognized filter values.
- Explicit filter removals.
- Budget intent: bounded, minimum-only, uncapped, unknown, or declined.
- Conversation command.
- Ambiguous or contradictory requirements needing clarification.
- Unsupported requirements and soft preferences.
- Which question a short answer addresses.

Keep `parsePropertyQuery(query)` available for existing callers. Add a contextual interpretation entry point accepting the current session and pending question. Both use shared parsing helpers; neither calls an LLM or searches the database.

Retain current filter names and add supported fields for:

- Minimum price.
- Bedroom, bathroom, and square-footage upper bounds.
- Multiple included or excluded property types.
- Multiple cities and ZIP codes.
- Explicit amenity exclusions.
- Supported sorting.

Use explicit removals rather than treating every `null` as an instruction to clear a remembered value. Keep conversation metadata outside SQL filter fields.

### Use ordered parsing stages

1. Normalize whitespace, Unicode punctuation, apostrophes, and recognized abbreviations.
2. Identify commands and correction language.
3. Identify and protect non-price numbers: ZIP codes, addresses, beds, baths, square footage, HOA fees, dates, and phone numbers.
4. Parse numeric amounts, units, price bounds, ranges, and uncapped intent.
5. Extract location, type, physical requirements, and preferences.
6. Resolve short answers against the pending question.
7. Validate contradictions and report unsupported requirements.

Do not use an unrestricted bare-number price fallback. A number must have price context or answer the pending budget question.

### Comprehensive recognition coverage

**Money and units**

Support commas, decimals, `$`, `USD`, dollars, attached or separated `k`/`m`, thousand, million, grand, and common English number words.

Required examples include `1M`, `1 million`, `one million`, `1.5 million`, `one and a half million`, `500 thousand`, and `750 grand`.

Use USD for this California sales dataset. Recognize other currencies and rental periods, but do not convert them or apply them as purchase-price filters.

**Maximums, minimums, and ranges**

Support:

- Maximums: under, below, up to, at most, no more than, less than, max, maximum, budget, or less.
- Minimums: above, over, at least, minimum, starting at, from, and up, or more, and trailing `+`.
- Ranges: between X and Y, X–Y, X to Y, and from X to Y.
- Shared units: “between 1 and 2 million” and “600–900 thousand.”

Use inclusive SQL comparisons for conversational bounds and describe them as “at least” or “up to,” matching actual query behavior.

Require positive, finite price amounts. Reject malformed values and contradictory ranges instead of searching with corrupted filters.

**No cap and uncertain answers**

Recognize explicit no-max wording, including “no maximum price,” “no upper limit,” “any price,” and “remove the maximum.”

Interpret “anything,” “doesn’t matter,” and “whatever” as budget replies only in budget context. Treat “not sure,” “no budget,” and “I’m flexible” as unknown rather than automatically unlimited.

Approximate amounts such as “around $800k” remain soft targets. Do not invent a tolerance or convert them into hard caps.

**Locations**

Support city names, city corrections, multiple cities joined by “or,” ZIP codes, and city-plus-ZIP combinations.

Fix location termination around “above,” “between,” price ranges, and no-max phrases. Strip recognized requirements before accepting a standalone city answer.

Resolve locations against a cached inventory of listing cities and ZIP codes. Exact normalized matches take priority; ambiguous spelling suggestions require confirmation. Neighborhoods, counties, and radius requests are recognized but unsupported in this release.

**Property types**

Map synonyms to the existing taxonomy: condominium, townhouse, single-family residence, multifamily, and land.

Support multiple allowed types, excluded types, “any type,” and “no preference.” Treat generic “home” as unrestricted. Recognize unsupported categories without mapping them to an unrelated type.

**Beds, baths, and size**

Support abbreviations, number words, minimums, exact values, and ranges. Bare “3 beds” retains the existing minimum interpretation; “exactly 3 beds” creates matching lower and upper bounds.

Recognize studio as zero bedrooms without dropping it through truthiness checks. Support decimal bathrooms and square-footage punctuation.

Recognize lot size separately, but do not claim to filter it in this release.

**Amenities and other preferences**

Implement pool/view requirements and exclusions, HOA caps, and “no HOA” using the existing columns. Preserve existing `COALESCE(AssociationFee, 0)` behavior and disclose that missing HOA values are treated as zero.

Recognize garages, pets, accessibility, single-story homes, new construction, move-in readiness, and move-in dates as unsupported requirements or preferences. Do not imply that returned homes satisfy these conditions.

**Corrections, negation, and commands**

Support field changes, field removals, “keep X but change Y,” resets, pagination, sorting, and references to the previous result set.

Recognize cancellation, previous-page navigation, listing details, and save requests. Detail replies use only available listing fields. Saving is explicitly unsupported.

Match commands to the complete message where appropriate: “more bedrooms” must not become pagination, and “new search in San Diego” must preserve the new request after resetting.

Apply conservative typo aliases to common filter words. Do not silently correct prices or uncertain city names.

## 3. Session and conversation behavior

Add session versioning, `budgetAsked`, a budget state, and a pending-question field. Retain user isolation, file persistence, and the two-hour expiry.

### Question sequence

1. Ask for location if no supported location is resolved.
2. If no usable budget intent exists and budget has not been asked, ask once:

   “What is your budget? You can give a max, a range, or say ‘no max’.”

3. A maximum, range, minimum-only amount, or explicit no-max completes budget handling.
4. After the budget question, an unknown or declined answer permits searching without a maximum. Preserve any independently supplied minimum.
5. If property type is absent and has not been asked, ask the existing optional type question once.
6. After its answer or skip, search once.

An unrelated greeting or unsupported-only message after a completed search must not trigger a fresh database query.

### Merge and correction rules

- Preserve unmentioned filters.
- A new range replaces both price bounds.
- A new upper bound replaces only the upper bound; a new lower bound replaces only the lower bound.
- “No max” clears only the maximum.
- “Remove the budget” clears both bounds.
- A numeric maximum clears previously stored uncapped intent.
- Validate the resulting merged filters before saving contradictory changes.
- Ambiguous or invalid explicit amounts receive a focused clarification, not another generic budget question.
- Reset all filters, question flags, pagination, and result references on a new search or expiry.

A changed filter or sort starts at page one. Pagination preserves the same filters and sort. Cancellation ends the current search and clears its state without a database query.

### Result presentation

Show the effective location, price bounds, type, and other enforced filters.

Use distinct wording for:

- Explicit no maximum.
- Unknown budget with no price filter specified.
- Approximate price retained only as a preference.
- Unsupported criteria that were not applied.

Do not recommend raising a budget when no upper bound exists. For no matches, suggest changing the actual active constraints.

Preserving the type question means the original two-turn example may require a third “any type” reply. If the initial request includes “any type,” the above-$1M/no-max conversation can search without that additional question.

## 4. Database and OpenClaw integration

Extend the existing parameterized listing-query builder:

- Add `L_SystemPrice >= ?` for minimum price.
- Combine both bounds for ranges.
- Add upper bounds for supported numeric fields.
- Use parameterized lists for included/excluded types, cities, and ZIP codes.
- Implement pool/view exclusions using the database’s established flag representation.
- Allow only predefined sort mappings: price ascending, price descending, and newest by available days-on-market data.
- Retain a stable listing-ID tie-breaker, active-listing restriction, paging, and row caps.

A city or validated ZIP code is sufficient location scope. For multiple cities use OR semantics; city and ZIP constraints together use AND semantics.

Inspect query plans for capped and uncapped searches before proposing indexes. Any necessary index migration must be isolated and validated; do not change MLS data.

Update the property-search skill instructions to:

- Invoke the entry point once per relevant message.
- Pass typed messages or available transcripts through unchanged using the existing safe stdin mechanism.
- Never claim a maximum price is mandatory.
- Return command stdout without independently modifying filters or listings.
- Avoid repeated tool calls within the same turn.

No Whisper installation or transcription-provider change is included. Available voice transcripts enter the same parser as typed messages.

## 5. Verification, delivery, and acceptance

### Stage A — Budget regression fix

Add failing tests first, then implement money parsing, city termination, minimum/range/no-max recognition, session budget handling, SQL minimums, and filter descriptions.

Required assertions:

- “under $1 million” → maximum `1000000`.
- “above $1 million” → minimum `1000000`.
- “homes in San Diego above $1 million” retains `San Diego`.
- `$1M+` → minimum `1000000`.
- “between 1 and 2 million” → both correct bounds.
- “no maximum price” clears an existing cap without clearing a minimum.
- No unanswered budget produces a repeated generic budget question.

### Stage B — Full recognition coverage

Add table-driven tests for every parser category, including positive, negative, ambiguous, unsupported, and misleading-number examples.

Test corrections and sequences, not just isolated matches:

- Unknown budget followed by optional type question and uncapped search.
- Minimum-only search with no maximum question.
- Removing a maximum after earlier capped results.
- Changing one bound while preserving the other.
- Contradictory ranges and corrections.
- ZIP codes, HOA fees, dates, and bedroom counts never becoming prices.
- Unsupported mandatory requirements disclosed without claiming exact matches.
- Pure unsupported transactions such as rentals receiving an explanation rather than purchase listings.

### Stage C — Session, query, and entry-point integration

Use injected search functions to assert query count and exact effective filters. Test file-backed sessions across separate processes, old-session loading, expiry, reset, and user isolation.

Run SQL builder tests independently of MySQL. Run database integration tests against a controlled fixture database; skipped integration tests must be reported as unverified.

Verify boundary prices, inclusive ranges, sorting, exclusions, five-card pages, and empty results. Do not depend on live listing availability for deterministic assertions.

Run `npm test`, `npm run typecheck`, and relevant existing Python regression tests.

### Stage D — WhatsApp verification and rollout

Deploy first to an isolated test agent. Use an authorized tester for typed and voice-note sequences.

Confirm:

- Exactly one property-search skill invocation per relevant turn.
- At most one listing search per message.
- One budget question per search session.
- One optional type question per search session.
- No repeated invocations after tool errors.
- Five listings maximum per page.

Measure latency with the existing command and count actual tool executions from correlated turn logs. Add explicit invocation-count reporting if existing logs cannot establish it. Treat the repository’s eight-second latency target as an observed performance goal, not a guarantee.

Record filter names, parser outcomes, query duration, and tool counts without logging raw messages or phone numbers. No new embedding or transcription calls are introduced by parser improvements.

Load older sessions with safe defaults; do not invent an earlier budget question. Keep session changes additive and preserve a rollback path. Release the budget fix before broader parser features so the confirmed loop is resolved first.

**Completion criteria:** all supported requests produce correct enforced filters, unsupported requests are clearly disclosed, old conversations remain usable, no generic budget loop remains, and end-to-end evidence confirms bounded results and a single skill invocation per turn.
