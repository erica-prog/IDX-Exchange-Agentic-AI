# Conversation design

The assistant is one conversation, not three scripts. Every message is read
into an `Interpretation` (`src/nlu/interpretation.ts`), dispatched by intent,
and remembered as **discourse state** so the next message can be short.

## Intents

| Intent | Examples | Handled by |
| --- | --- | --- |
| `search` | "3 bed condo in Irvine under $1.2M", "Pasadena", "under 900k" (answering the budget question) | property-search |
| `describe` | "a quiet cabin among pines", "somewhere I can hear the ocean" | semantic-search |
| `hybrid` | "cozy craftsman in Pasadena under $1.5M" | semantic-search with SQL pre-filter |
| `market` | "how's the market in Pasadena?", "price per sq ft in San Diego", "Pasadena vs Glendale", "which cities sell fastest?" | market-analytics |
| `comps` | "what sold recently in La Jolla around 2000 sqft?" | market-analytics |
| `price_check` | "is $950k fair for a 3 bed 1800 sqft home in Pasadena?" | market-analytics |
| `continue` | "more", "next", "what else", "others" | the focus decides |
| `reference` | "#2", "the second one", "the Topanga one", "that cabin", "more like #1" | details or seeded similarity |
| `refine` | "cheaper", "bigger", "with a pool", "what about Glendale", "how about condos", "no HOA limit" | re-run with a delta |
| `explain` | "why?", "what's that based on?", "show me the data" | provenance lines |
| `undo` | "never mind the pool", "forget the budget", "go back" | drop one filter or pop history |
| `reset`, `help`, `smalltalk` | | orchestrator |
| `mixed` | "homes in Pasadena under $1M and are prices rising?" | two agents in parallel |

Rules classify first (`src/orchestrator/router.ts`); with `IDX_LLM` set, a
model is asked only when the rule confidence is below 0.6.

## Discourse state

Stored per user in the session (`src/memory/session.ts`):

- **focus**: what was shown last and how: kind (listings, market, comps),
  mode (search, describe, hybrid, similar), the query, filters, description,
  seed listing, city, the item IDs in order, and the page.
- **shownIds**: every listing shown in this conversation, so paging and
  "more like this" never repeat one.
- **pendingQuestion**: the slot the assistant asked for last (city, budget,
  type) and when, so a short reply is read as an answer.
- **provenance**: how the last reply was computed, for "why?".
- **history**: earlier focus states, for "go back".
- **turns**: the last six turns as one-line summaries (phone numbers
  masked), which the model fallback sees instead of raw text.

## How follow-ups resolve

| User says | Resolution |
| --- | --- |
| more / next / what else | listings (search): next page of the same filters. Listings (describe/hybrid/similar): next ranked batch excluding shownIds. Market: the recent sales behind the numbers. Comps: five older sales. Nothing in focus: a hint. |
| #2, the second one, the last one | position in the shown list |
| the Topanga one, that cabin, the cheapest one | match on city, type, or a superlative; ambiguity lists the candidates |
| more like that / more like #2 | similarity to that listing's stored vector, seed excluded |
| cheaper | on a cheapest-first page: "those were already the cheapest; the lowest is $X". After a semantic search: cap at the median shown price and re-rank |
| bigger / more bedrooms | size floor above the median shown; one more bed than the current minimum |
| with a pool / under 900k / how about condos / what about Glendale | one slot changes, paging resets, other filters stay |
| closer to the beach / good schools / newer | acknowledged as unsupported ("I can't filter on school quality yet"); with descriptive words it becomes a hybrid search within the current filters |
| how's the market there / show me homes there | "there" is replaced by the focus city before classification |
| why? | the provenance lines of the last reply |
| never mind the pool / go back | drop that filter and re-run, or restore the previous search |
| Pasadena (after "which city?") | answers the pending question for whichever agent asked |

## Policy: answer first, one useful question for a bare city (ADR-0005)

A request with a city plus any other constraint, or a description, is
searched immediately. A bare city ("Need a house in Pasadena") gets one
question that is easy to skip: a maximum purchase price, a monthly housing
budget (converted to an estimated price cap and disclosed as an estimate), or
"show me" to see a few options uncapped. After the budget, the reply shows
results and invites a bedroom minimum; the type question comes once, later.
Blocking questions otherwise happen only when there is no city and no
description, or the city is unknown (then with spelling suggestions). Zero
results are loosened one constraint at a time, and the reply names the
loosening.

## Standards every reply meets

- **Source, geography, period, last update.** Listing replies end with
  "Source: active MLS listings (rets_property), asking prices, feed updated
  <date>". Market replies say "closed residential sales (sale prices, not
  asking prices) from <first> to <last>; data through <date>".
- **Asking vs. sold.** Listing cards and headings say "asking prices"; comps
  and statistics say "sold for" or "sale prices".
- **Verified vs. estimated.** A monthly budget's price cap and a price
  check's "would typically close around" are labelled estimates; a
  confirmed "No HOA" comes from `AssociationYN`.
- **Unavailable vs. no.** "HOA: fee not reported", "Garage: not reported",
  "No price history is recorded" are distinct from "No HOA" or "No price
  reduction recorded". Requirements the data cannot check (schools, lot
  size, parking, pets, noise, safety, walkability) are named in the reply:
  "I can't verify school quality from the listing data".
- **Clarify pronouns across agents.** "Are houses getting cheaper here?"
  after a listing search asks "Do you mean Pasadena, where we've been
  searching?" before answering; "yes" runs it, "no, Glendale" switches.
- **Statistic vs. interpretation.** A trend sentence is followed by what
  days on market did and the caveat that the mix of homes sold can move a
  median; "compare condos and houses" shows each type with its transaction
  count and the share shift behind the combined number.
- **Negotiating evidence, not promises.** "Can I offer less than asking?"
  lists the asking price, days on market, any recorded price reduction, the
  range of comparable sales (same beds, type, ±20% size, last 12 months) and
  the city's sale-to-list ratio, then says condition and competing offers
  matter, and offers the comps.
- **Length follows the ask.** "Too much info, buyers or sellers?" gets one
  verdict framed as negotiating room (days on market, share of asking, sales
  count, recent months vs. the ones before) plus "well-priced homes can still
  sell quickly".

## Context rules the review of 2026-10-23 made explicit

- **An explicitly named city always wins.** "How is the market there in
  Malibu?" is about Malibu; "there" is only resolved when no known city is
  named in the message.
- **Which city "there" means.** The listing the user just opened, else the
  current focus, else the search city; but a market or comps focus outranks
  an older opened listing, so "the full analysis" after a San Diego metric
  stays in San Diego even if a Mountain House card was opened earlier. An
  opened listing stops being the subject as soon as a new list or snapshot
  takes the focus.
- **New task vs refinement.** A message with a search verb ("check homes in
  San Francisco") or a new city plus other constraints starts a new search;
  a bare new city or a single constraint refines the current one. When a
  description is re-run for a new city, the old city is replaced inside the
  descriptive text as well.
- **City discovery.** "Which cities have homes under $3M?" lists the cities
  with matching active listings (count and asking-price range) instead of
  asking for a city.
- **Strict vs inclusive budgets.** "less than" and "below" exclude the
  boundary and are described as "below $3,000,000 (strictly less)"; "under",
  "up to", and "at most" include it and are described as "up to".
- **Confirmations.** A pending yes/no accepts "yes", "yes, please", "sure",
  "go ahead"; "no" or "no, Glendale" declines or redirects; any other message
  clears the pending question.
- **Numbering.** Cards are numbered #1 to #5 within the page; "#2" always
  means the second card of the most recent list.
- **Unverified features.** Requested features the description does not
  mention are listed as "Not confirmed in the description"; hard filters the
  query enforced (view, pool, garage) are not flagged.
- **Welcome.** The first reply of a brand-new conversation is preceded by a
  one-time introduction that names "help".

## Memory across conversations

A conversation expires after two hours of silence. When it does, it is
condensed into a remembered summary (city, filters, what was in focus, the
last few turn summaries, how many listings were shown) and carried into the
next conversation, newest first, three at most. The next conversation can:

- answer "what did we talk about?" with this conversation's turns and the
  earlier summaries;
- "pick up where we left off", restoring the filters or description and
  re-running the search (or the market snapshot);
- mention the last conversation once, on a greeting or a stray "more".

Summaries never hold phone numbers or full replies, and `reset` keeps the
earlier summaries while clearing the current search.

## Example scripts

Structured, then pivots:

```text
Find homes in Los Angeles            -> 5 cheapest LA listings + "What is your budget?"
Under $1.2M                          -> same search capped
Single family with at least 3 beds   -> two matches
#2                                   -> the full card with the agent's remarks
how's the market there?              -> Los Angeles snapshot
why?                                 -> where the numbers came from
more                                 -> recent LA sales behind the snapshot
```

Descriptive, then refinements:

```text
somewhere quiet among tall trees, far from traffic   -> loose matches, each with a "Why:" sentence
more                                                  -> next batch, nothing repeated
cheaper                                               -> capped at the median shown price, re-ranked
more like #1                                          -> similar to that listing
what sold recently there?                             -> comps for that listing's city
```

## Bedroom ranges and rentals (debug brief, 2026-10-23)

- "1-3 bedrooms", "1–3 beds", "one to three bedrooms", "between 2 and 4
  beds", "2 or 3 bedroom" parse to a minimum (`beds`) and an inclusive
  maximum (`maxBeds`), compiled to `L_Keyword2 >= ? AND L_Keyword2 <= ?`
  and described as "1-3 beds". A range needs a bedroom word, so "between
  $1M and $2M" stays a price range. When a range returns nothing, the
  maximum is dropped before the minimum is lowered.
- "I am buying" is acknowledged in one clause ("Got it, you're buying") and
  changes nothing else. "I am renting" or a rent figure gets "I only cover
  homes for sale in California, so I can't search rentals"; the monthly
  amount is never converted to a purchase-price estimate, and the usual
  budget question follows so the conversation keeps moving.
- A market verdict and a price trend that disagree (sellers near asking,
  average sale prices down) are reconciled in one sentence that names the
  composition explanation and says it is not proof of lost value.
