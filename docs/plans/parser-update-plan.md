# Comprehensive Natural-Language Parsing Plan for the Property-Search Agent

## Goal and implementation boundaries

Enable the agent to understand complete property requests and short follow-up answers across typed messages and available voice transcripts.

**“San Diego,” “under 1 million,” and “no max” must work when sent as separate messages.** Filters must persist correctly between turns, and corrections must update only the intended fields.

Implement in `/Users/ogheneatoma/IDX-Exchange-Agentic-AI`, preserving existing local changes.

The following product decisions remain fixed:

- Ask for budget at most once per search session.
- After an unanswered or declined budget question, allow searching without a price cap.
- Keep explicit uncapped, unknown, and declined budget states distinct.
- Ask the optional property-type question once before the first search when type has not been supplied or explicitly skipped.
- Return at most five listings per WhatsApp page.
- Recognize unsupported requirements and explain that they cannot be enforced.
- Use deterministic parsing; introduce no new model, embedding, or transcription calls.
- Do not add new rental, geographic, or amenity data sources in this implementation.

## 1. Parser architecture and data contracts

Implement shared normalization, number parsing, phrase recognition, validation, and correction helpers.

Preserve the existing `parsePropertyQuery(query)` entry point for compatibility. Add contextual interpretation accepting the current session and pending question.

The contextual result must distinguish:

- **Filter values:** supported constraints to apply.
- **Explicit removals:** fields the user wants cleared.
- **Budget state:** bounded, minimum-only, uncapped, unknown, or declined.
- **Soft preferences:** recognized requests that are not hard filters.
- **Commands:** pagination, reset, sorting, cancellation, and listing references.
- **Clarifications:** ambiguous or contradictory input.
- **Unsupported requirements:** recognized requests the database cannot enforce.

Extend supported filter interfaces with minimum price, numeric upper bounds, included/excluded property types, cities, ZIP codes, amenity exclusions, and predefined sorting.

Keep currency and price-period metadata attached to recognized amounts. The configured market currency is USD; explicit foreign currencies must never be silently interpreted as USD.

Preserve original text for interpretation while using normalized text for matching. Protect non-price numbers before parsing prices.

## 2. Required parser language and interpretation

Every example below becomes a named acceptance fixture. Recognition does not imply database support: unsupported examples must produce an explicit limitation.

### 2.1 Price amounts and number formats

Recognize:

- `$1,000,000`
- `1000000`
- `$1M`, `1m`, `1 M`
- `1 million`, `one million`
- `$500k`, `500 K`
- `500 thousand`, `five hundred thousand`
- `1.5 million`, `1.5m`
- `one and a half million`
- `a million`
- `750 grand`

Normalize to numeric values:

- `1 million` → `1000000`, never `1`.
- `1.5 million` → `1500000`.
- `500 thousand` → `500000`.
- `750 grand` → `750000`.

Accept a bare amount as a maximum only when answering the pending budget question. Outside that context, require price-related wording.

Reject non-finite, malformed, or nonpositive property-price amounts.

### 2.2 Maximum-price parser

Recognize:

- “under $1 million”
- “below 800k”
- “up to $900,000”
- “at most 750 thousand”
- “no more than $850k”
- “less than a million”
- “maximum price $1.2m”
- “max 600k”
- “my budget is $700,000”
- “I can spend $800k”
- “$900k or less”
- “nothing over $1m”
- “don’t show anything above $750k”

**Interpretation:** `maxPrice`.

Use inclusive comparisons consistently: `price <= maxPrice`. Describe results as “up to” to match the query’s behavior.

Handle negative constructions before generic “above” recognition so “don’t show anything above $750k” cannot become a minimum.

### 2.3 Minimum-price parser

Recognize:

- “above $1 million”
- “over $800k”
- “at least $900,000”
- “minimum $750k”
- “starting at $1m”
- “from $600,000”
- “$1M+”
- “$1 million and up”
- “$800k or more”
- “nothing below $700k”

**Interpretation:** `minPrice`.

Use inclusive comparisons: `price >= minPrice`, described as “at least.”

Resolve “from” using its object:

- “from $600k” → price minimum.
- “from San Diego” → location-related wording, never a price.

A minimum-only budget is sufficient; do not ask for a maximum afterward.

### 2.4 Price-range parser

Recognize:

- “between $500k and $800k”
- “$500,000–$800,000”
- “500k to 800k”
- “from $600k to $1m”
- “600–900 thousand”
- “between 1 and 1.5 million”
- “at least $700k, but no more than $1m”

**Interpretation:** `minPrice` and `maxPrice`.

Apply trailing units to both endpoints when justified:

- “between 1 and 2 million” → `1000000`–`2000000`.
- “600–900 thousand” → `600000`–`900000`.

If the lower bound exceeds the upper bound, ask a focused clarification and do not execute that search.

### 2.5 No-maximum-price parser

Recognize:

- “no max”
- “no maximum”
- “no maximum price”
- “no upper limit”
- “no price limit”
- “any price”
- “unlimited budget”
- “budget is unlimited”
- “remove the maximum price”
- “ignore the upper price limit”
- “I don’t have a maximum budget”

**Interpretation:** `noMaxPrice: true`, with any previous maximum cleared.

Preserve the minimum:

- “above $1 million, no max” → `minPrice: 1000000`, no maximum.

“No max” must not reset the city or other filters.

### 2.6 Contextual and ambiguous budget replies

Recognize these as short budget answers only when a budget question is pending:

- “doesn’t matter”
- “anything”
- “whatever”
- “I’m flexible”
- “not sure”
- “no budget”
- “skip”
- “show me what’s available”

Apply distinct interpretations:

- “Any price” → explicit uncapped intent.
- “Doesn’t matter,” “anything,” “whatever” → uncapped intent in budget context.
- “Skip,” “show me what’s available” → declined budget.
- “Not sure,” “no budget” → unknown budget.
- “I’m flexible” → unknown budget or flexibility preference; do not remove an existing cap.

After budget has been asked once, unknown or declined answers permit proceeding without a newly imposed cap. Preserve previously valid numeric constraints unless explicitly removed.

### 2.7 Approximate-price parser

Recognize:

- “around $800k”
- “about a million”
- “roughly $750,000”
- “in the $900k range”
- “close to $1m”
- “ideally $700k”
- “$800k, with some flexibility”

**Interpretation:** target price or soft preference.

Do not invent a tolerance or silently impose a maximum. Retain the amount as a preference and disclose that no approximate-price band was applied.

If an existing hard budget remains, preserve it. If the user explicitly asks for a hard band without specifying its bounds, ask a focused clarification.

### 2.8 Location parser

Recognize:

- “homes in San Diego”
- “San Diego”
- “in La Jolla”
- “near downtown San Diego”
- “ZIP code 92101”
- “within 10 miles of San Diego”
- “San Diego or Carlsbad”
- “anywhere in San Diego County”
- “actually, change it to Oceanside”

Distinguish city, neighborhood, county, ZIP code, and radius.

Implement city and ZIP filters, including multiple-city OR searches. Validate names against a cached inventory from the listing database.

For other location categories:

- Apply a resolved city anchor only when the wording establishes one.
- Explain that neighborhood, county, or radius restrictions were not enforced.
- Ask for a city or ZIP when no supported location can be resolved.
- Do not silently map “La Jolla” to another location without validated support.

Fix city extraction around “above,” “between,” price ranges, and no-max phrases.

ZIP codes, addresses, and phone numbers must never become prices.

### 2.9 Property-type parser

Recognize:

- “house,” “home,” “single-family”
- “condo,” “condominium”
- “townhouse,” “townhome”
- “apartment”
- “duplex,” “triplex,” “multifamily”
- “land,” “lot”
- “manufactured home,” “mobile home”
- “any type”
- “no preference”
- “anything except condos”
- “houses or townhomes”

Map supported terms to the existing listing taxonomy.

Defaults:

- Generic “home” → unrestricted type.
- Explicit “house” or “single-family” → single-family residence.
- Duplex/triplex/multifamily → existing multifamily category, with no claim of exact unit-count filtering.
- “Any type” or “no preference” → clear type restrictions and complete the optional type question.
- Multiple types → inclusion list.
- “Anything except condos” → condominium exclusion.

Recognize apartments and manufactured/mobile homes without substituting an unrelated category when the taxonomy lacks support.

### 2.10 Buy-versus-rent and price-period parser

Recognize:

- “buy,” “purchase,” “for sale”
- “rent,” “lease,” “rental”
- “under $3,000 a month”
- “$3k monthly”
- “₦4 million per year”
- “weekly rent”

Attach transaction type, currency, and payment period to the recognized price.

The current skill searches California properties for sale:

- Rental-only requests receive an unsupported-service explanation.
- Rental amounts never become purchase-price constraints.
- Foreign-currency amounts receive a currency clarification before applying a price.
- Do not introduce currency conversion.

### 2.11 Bedrooms and bathrooms parser

Recognize:

- “3 bedrooms,” “3 beds,” “3 bed,” “3br”
- “at least three bedrooms”
- “exactly two bedrooms”
- “2–4 bedrooms”
- “studio”
- “2 bathrooms,” “2 baths”
- “2.5 baths”
- “three beds and two baths”

Distinguish minimums, exact counts, and ranges.

Defaults:

- Bare bedroom/bathroom counts → minimums, preserving existing behavior.
- Exact counts → matching lower and upper bounds.
- Studio → zero bedrooms; do not discard zero through truthiness checks.
- Bathroom decimals → valid numeric values.

These numbers must not enter price parsing.

### 2.12 Size, amenities, and preferences parser

Recognize:

- “at least 1,500 square feet”
- “under 2,000 sq ft”
- “half-acre lot”
- “with a pool”
- “garage for two cars”
- “single story”
- “pet friendly”
- “wheelchair accessible”
- “no HOA”
- “HOA under $300 a month”
- “move-in ready”
- “new construction”

Implement square-footage bounds, pool/view requirements and exclusions, and HOA caps using existing columns.

“No HOA” means a zero HOA cap under the current database convention, where missing HOA amounts are treated as zero. Disclose that convention.

Recognize lot size, parking, story count, pets, accessibility, move-in readiness, and construction preferences without claiming to enforce them.

“Ideally” and “would be nice” mark soft preferences. Explicit requirements remain mandatory requests; if unsupported, state that the results cannot be verified against them.

### 2.13 Negation and correction parser

Recognize:

- “not condos”
- “no pool”
- “not over $1m”
- “I said million, not thousand”
- “actually, make it $900k”
- “change the minimum to $800k”
- “remove the budget”
- “keep the location, but change to townhouses”
- “forget that, start over”

Apply changes only to their intended fields.

Rules:

- “Not over” → maximum.
- Removing a maximum preserves a minimum.
- Removing the budget clears both bounds.
- An unqualified price correction updates the last unambiguous price field.
- If the previous message contained multiple price amounts, ask which one to correct.
- Unit-only corrections use the previous recognized amount and field; never multiply an unrelated stored number.
- Validate the merged session before accepting a contradictory change.

### 2.14 Conversation-command parser

Recognize:

- “more,” “next,” “show more”
- “previous,” “go back”
- “cheapest first”
- “most expensive first”
- “newest listings”
- “show details for number 2”
- “tell me about the second one”
- “save this home”
- “start a new search”
- “cancel”

Behavior:

- Pagination retains the current filters and ordering.
- Previous-page navigation cannot go below page one.
- Sorting uses predefined SQL mappings and resets to page one.
- “Newest” uses available days-on-market data, with missing values last.
- Listing references resolve only against the last displayed results.
- Details use available listing data; never invent additional facts.
- Saving receives an unsupported-action explanation.
- Reset clears search state.
- Cancellation clears the current search without querying.

Avoid prefix-only command matching: “more bedrooms” is a refinement, not pagination. A reset followed by a new request must parse the new request.

### 2.15 Natural typing and voice-transcript normalization

Handle:

- Capitalization and extra spaces.
- Missing punctuation.
- Curly apostrophes: “doesn’t.”
- Common abbreviations: “pls,” “br,” “sqft.”
- Common typos: “milion,” “thousnd,” “bedrom.”
- Spoken currency: “one million dollars.”
- Filler words: “um, I’m looking for…”
- Multiple requirements in one message.
- Short answers tied to the pending question.

Use a conservative typo dictionary for filter vocabulary. Suggest uncertain city corrections rather than applying them silently. Do not autocorrect uncertain numeric values.

Typed messages and already available voice transcripts use the same interpretation pipeline.

## 3. Conversation, persistence, and query execution

### Session changes

Add a session version, pending question, budget state, `budgetAsked`, and correction context. Preserve existing user isolation and two-hour expiry.

Load older sessions with safe defaults. Do not infer that a budget question was previously asked when the stored session does not establish it.

### Question sequence

1. Resolve city or ZIP; otherwise ask for location.
2. Accept numeric maximums, ranges, minimum-only amounts, or explicit no-max as completed budget handling.
3. Otherwise ask budget once:

   “What is your budget? You can give a max, a range, or say ‘no max’.”

4. After an unknown or declined reply, proceed without imposing a new price cap.
5. Ask property type once if missing and not already skipped.
6. Search after the optional type answer or skip.

Malformed or contradictory constraints receive focused clarification. Unrelated greetings and unsupported-only follow-ups must not trigger unnecessary searches.

### Filter merging and results

- Preserve unmentioned fields.
- Apply explicit removals separately.
- A new price range replaces both bounds.
- A new single bound replaces only that bound.
- New filters or sorting restart pagination.
- Summaries describe only enforced filters and label soft or unsupported preferences.
- No-results suggestions refer to active constraints; never suggest raising a nonexistent maximum.

### SQL changes

Extend the parameterized listing query for minimum price, ranges, numeric upper bounds, location/type lists, exclusions, and predefined sorting.

Retain active-listing restrictions, stable tie-breakers, five-card WhatsApp pages, and existing database row caps.

Review query plans before proposing indexes. Any necessary index change must be isolated from parser changes and validated separately.

### OpenClaw skill behavior

Update instructions to invoke the property-search entry point once per relevant turn, pass messages through the existing safe stdin mechanism, and return stdout as provided.

Explicitly prohibit claiming that a maximum is mandatory or repeatedly calling the tool to answer one message.

## 4. Execution stages and validation

### Stage 1 — Fix confirmed regressions

Add failing fixtures for:

- Million/thousand amounts.
- Minimum and range prices.
- No-max answers and clearing old caps.
- City extraction before “above.”
- Budget-question loops.
- Optional type-question completion.

Implement and verify these before broader parsing changes.

### Stage 2 — Implement the full language catalog

Turn every example in Sections 2.1–2.15 into a named fixture with expected values, removals, intent, command, clarification, or unsupported status.

Add misleading-number and negation cases to ensure numbers are assigned to the correct fields.

### Stage 3 — Verify multi-turn behavior

Test:

- “San Diego” → “under 1 million” → “any type.”
- “San Diego” → “no max” → “any type.”
- “homes in San Diego above $1 million” → “no maximum price” → “any type.”
- Unknown budget followed by one type question and an uncapped search.
- Removing an existing maximum while preserving city and minimum.
- Refinements, corrections, reset, cancellation, and pagination.
- User isolation, session expiry, older sessions, and persistence across separate CLI processes.

Use injected search functions to assert exact filters and database-call counts.

### Stage 4 — Verify database behavior and regressions

Test SQL construction separately from MySQL.

Use controlled database fixtures for inclusive price boundaries, ranges, exclusions, zero bedrooms, sorting, pagination, and empty results.

Run:

- `npm test`
- `npm run typecheck`
- Relevant existing Python regression tests.

Report skipped database tests as unverified rather than successful.

### Stage 5 — Verify WhatsApp and release

Release first to an isolated test agent. An authorized tester supplies typed messages and voice notes.

Confirm:

- One skill invocation per relevant message.
- At most one listing search per message.
- One generic budget question per search session.
- One optional type question per search session.
- Five listings maximum per page.
- No repeated tool invocation after an error.

Use `npm run latency` for timing and correlated execution logs for tool counts; the existing latency script alone does not establish invocation count.

Record parser outcomes, query duration, and invocation counts without raw messages or phone numbers. Preserve a rollback path.

## Completion criteria

The implementation is complete when every language example has an automated acceptance fixture, supported constraints are correctly enforced, unsupported requests are clearly identified, session corrections persist correctly, and end-to-end testing confirms that budget handling cannot loop.

Deliver the budget regression fix first, followed by the broader parser coverage and integration verification.
