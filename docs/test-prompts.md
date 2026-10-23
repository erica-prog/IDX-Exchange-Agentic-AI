# Test prompts beyond the handbook

Prompts to exercise what the handbook's weeks 1 to 6 do not cover: market
analysis beyond a city snapshot, embedding search beyond "top 5 by cosine",
and a conversation that holds together across agents. Run them over WhatsApp
or locally:

```bash
npm run chat -- "<prompt>"                      # one turn as user local:dev
skills/idx-assistant/scripts/run.sh --user 'test:me' <<'IDX_MSG'
<prompt>
IDX_MSG
```

Expected results are for the local sample (100 active listings; sales from
March 31 to August 14, 2026). Numbers will differ on another dump.

## A. Market analysis

| # | Prompt | Expect |
| --- | --- | --- |
| A1 | `price per square foot in Pasadena` | Only the price-per-sq-ft sentence (about $831), the sample size, and a suggestion for what to ask next. No full snapshot. |
| A2 | `median price for 3 bedroom condos in San Diego over the last 3 months` | A "3+ bed condo" snapshot for May 14 to Aug 14, 2026 with the median, plus a note that the data runs through Aug 14. |
| A3 | `Pasadena vs Glendale` | Side-by-side median, price per sq ft, days on market, sale-to-list, trend, with percentage differences and each city's verdict. |
| A4 | `compare Irvine and Pasadena on days on market` | Comparison showing days on market only. |
| A5 | `which cities are selling fastest?` | Ranked list of cities with the lowest days on market among those with 30+ sales (Piedmont, Burlingame, Menlo Park ...). |
| A6 | `top 3 most expensive cities` | Three cities by median price. |
| A7 | `is $950k fair for a 3 bed 1800 sqft home in Pasadena?` | The segment's price per sq ft, the implied price for 1,800 sq ft, and the percentage gap (the sample says about 37% below). |
| A8 | `is 1.2 million reasonable in Irvine` | Price check against the Irvine median (no size given). |
| A9 | `what sold recently in La Jolla around 2000 sqft?` | Five recent sales between 1,600 and 2,400 sq ft, newest first. Then `more` pages older ones. |
| A10 | `give me the full analysis for San Diego` | The snapshot plus price bands, the share sold over asking, a month-by-month table, the bottom line, and a next question. |
| A11 | `are prices in Irvine up year over year?` | An honest statement that only March to August 2026 exists, then the within-window picture. |
| A12 | `how's the market in Winters?` | One sale: the single-sale wording and a caution, no verdict. |
| A13 | `how's the market this summer in Orange` | A June-to-August window for Orange (not Orange Cove). |
| A14 | `market stats for homes under $800k in Glendale` | A segment snapshot with "under $800,000" in the heading. |
| A15 | `are homes going over asking in Irvine?` | The sale-to-list sentence and its reading. |
| A16 | `how's the market?` then `Glendale` | The city question, then the Glendale snapshot (the city reply stays a market question). |
| A17 | After any snapshot: `why?` | Provenance: the table, the window, metric definitions, how the trend was computed, what was excluded. |
| A18 | After any snapshot: `more` | The recent sales behind the numbers; `more` again pages them. |
| A19 | With `IDX_LLM=on`: `how's the market in San Diego?` | A 120-word narrative with a bold verdict, evidence sentences, the caveat, and a provenance tail. If a number is not in the facts, the template is sent instead and stderr says why. |

## B. Embeddings and vector search

| # | Prompt | Expect |
| --- | --- | --- |
| B1 | `somewhere quiet among tall trees, far from traffic` | "Loose matches" with a `Why:` sentence under each card quoting the remark that matched (Hemet's "quiet and tranquil community", Boulder Creek's "wonderfully secluded"). |
| B2 | `more` | The next batch; no listing repeats. |
| B3 | `cheaper` | "Capped the price at $X" (the median shown) and a re-ranked list within that cap. |
| B4 | `more like #1` | Homes similar to that listing, the seed excluded, heading "Homes that read like that one". |
| B5 | `a modern condo in Los Angeles with ocean views under 2m` | Hybrid: "among condo in Los Angeles, under $2,000,000, with a view"; every card satisfies the filters; the Ritz-Carlton unit's ocean-view sentence as `Why`. |
| B6 | `I want to wake up to the sound of waves` | Ocean-front and coastal listings (San Clemente, Pismo Beach, Long Beach) with no shared words. |
| B7 | `a place my elderly parents could manage on one level` | Single-story and 55+ community listings. |
| B8 | `something I could rent to vacationers near the national park` | Joshua Tree and Fish Camp (Yosemite) listings. |
| B9 | `a fixer with land where I could add a second unit` | Barstow, Oroville, Hesperia lots. |
| B10 | `what is the weather tomorrow` | No listings: the fallback message (off-topic text fails both relevance floors). |
| B11 | `charming craftsman with mountain views and character` | "Close matches" led by the Lake Arrowhead A-frame. |
| B12 | `3 bed in Irvine with a big backyard for entertaining` | Hybrid with beds and city; if nothing in Irvine reads that way, the no-match message names the scope. |
| B13 | `why?` after any semantic reply | The query text, the filters applied, the top scores, and the relevance floor. |
| B14 | `npm run eval:semantic` | hit@5 and MRR on the 38-query golden set; currently 1.00 / 0.96 / 1.00. |

## C. Conversation

| # | Script | Expect |
| --- | --- | --- |
| C1 | `Find homes in Irvine` → `Under $1.2M` → `Single family with at least 3 beds` | Results immediately with the budget question; then "nothing matched exactly, here's the closest, ignoring everything except the city" (the sample's Irvine homes are $1.79M and $2.99M). |
| C2 | `homes in Pasadena` → `not sure` → `with a pool` | The budget question once; "No problem"; then the pool refinement without re-asking the budget. |
| C3 | `3 bed condo under 900k` → `Glendale` | The city question first; then the search with all four filters. |
| C4 | `homes in Los Angeles under 2m` → `more` → `what about Glendale` → `how about condos` → `go back` | Page 2; city change with page reset; type change; restore the previous search. |
| C5 | `homes in Irvine with a pool under 2m` → `never mind the pool` | "Dropped the pool requirement" and a re-run. |
| C6 | `homes in Pasadena under 1m` → `how's the market there?` → `why?` → `show me homes there under 900k` | Pivot to the Pasadena snapshot, provenance, pivot back to search with the city carried. |
| C7 | `Find homes in Pasadena under 1m and tell me whether prices are rising` | Listings and the snapshot in one reply; `more` pages the listings. |
| C8 | `homes in Pasedena under 1m` → `Pasadena` | "Did you mean Pasadena?" then the search. |
| C9 | `#2` → `tell me about the Topanga one` → `the ninth one` | The full card with remarks; the Topanga card; "I only showed 5 listings". |
| C10 | `cheaper` on a first page of a structured search | "Those were already the cheapest ...; the lowest is $X". |
| C11 | `good schools nearby` | "I can't filter on school quality yet" and the results kept. |
| C12 | `more` as the first message | "I haven't shown you anything yet ...". |
| C13 | `help`, `thanks!`, `reset` | The capability list; a greeting; "Okay, starting fresh". |
| C14 | Two senders in parallel (`--user a`, `--user b`) | Neither sees the other's filters. |
| C15 | Wait more than two hours, then `more` | A fresh session: the "nothing shown yet" hint. |
| C16 | With `IDX_LLM=fallback`: `hmm honestly not sure yet` | The model classifies it (source=llm in `--debug`) and the fallback hint is sent. |

## E. The six conversation standards (presentation script)

Run these in order; each one shows a standard the handbook does not cover.

| # | Script | Expect |
| --- | --- | --- |
| E1 | `Need a house in Glendale.` | One question: "What price range should I search in Glendale? Give a maximum purchase price, a monthly housing budget, or say 'show me'". No search yet. |
| E2 | `$3,000 a month` | "Treating $3,000 a month as roughly $480,000 purchase price (an estimate: 20% down, 6.5% over 30 years, taxes and insurance included)", then listings marked "asking prices", a source line with the feed date, and "Any minimum number of bedrooms?" |
| E3 | `Find three-bedroom homes under $450,000 in Hemet, with a garage, no HOA, and listed within the last two weeks` | Every filter applied; "N report no HOA; M have no HOA information, listed separately for verification"; unknown-HOA cards under "HOA not reported (verify with the agent)". If nothing matches, the loosening is named ("including older listings"). |
| E4 | `3 bed homes in Irvine under 1.5m near good schools with a big lot` | Results plus "I can't verify school quality or lot size from the listing data, so check that with the listing agent". |
| E5 | `Are houses getting cheaper here?` (after E3 or E4) | "Do you mean Hemet, where we've been searching?" |
| E6 | `yes` | The trend sentence, "Homes also took longer/less time to sell (X vs Y days)", and "it doesn't mean every home lost value: the mix of homes sold can move the median". The provenance says "sale prices, not asking prices; data through Aug 14, 2026". |
| E7 | `no, Pasadena` (instead of yes) | The same answer for Pasadena. |
| E8 | `#2` then `Can I offer less than asking?` | "the negotiating picture": asking price, days listed, "price reduced from $X on <date>" or "No price reduction recorded", the comparable-sales range with its window, the city sale-to-list ratio, an evidence-based assessment, "condition, the seller's situation, and competing offers matter", and "Would you like to see those comparable sales?" |
| E9 | `yes` | The comparable sales (sale prices). |
| E10 | `Too much info. Is it good for buyers or sellers?` | One bold verdict framed as negotiating room, with days on market, share of asking, and sales counts for recent months vs. the ones before, plus "Well-priced homes can still sell quickly." |
| E11 | `Compare condos and detached houses over the last year. Is the overall trend hiding anything?` | Condos and single-family homes each with sales count, median, days on market and their own price move; the combined line; the condo share of sales in the earlier vs. recent months and why that moves the combined median. |
| E12 | `what did we talk about?` | "*This conversation*" with each turn and the current search. |
| E13 | Wait two hours (or use a new `--user` after copying the session), then `hi` | "Last time (<date>: <search>). Say 'pick up where we left off' to continue." |
| E14 | `pick up where we left off` | "Picking up where we left off" and the earlier search re-run. |
| E15 | `why?` after any of the above | The sources, geography, period, data-through date, and definitions behind the last reply. |

## F. Recommendation agent (Week 7 and beyond)

| # | Script | Expect |
| --- | --- | --- |
| F1 | `homes in Hemet under 500k` → `more like #2` | "Homes like 621 Brian Street, Hemet within under $500,000, ranked by how closely they match and checked against recent sales"; each card has `Match N/100: price within $…, same bed count, same city, reads alike`, a `Why:` sentence, and `Comps: N similar sales suggest about $X (estimate); asking $Y is in line / below / well above comps (±Z%)` or "not enough comparable sales". Budget filter carried; a different-city top pick adds "say 'same city only'". |
| F2 | `why #1?` | The itemized score, the matching sentence, and the comp verdict, with no engine call. |
| F3 | `not #1` | "less like <address>. Homes like … (re-ranked)" without #1. |
| F4 | `more like #2 and less like #3` | Both noted; the seed vector shifts; no new embedding call. |
| F5 | `same city only` | Only the seed's city; heading says "within homes in Hemet". |
| F6 | `more` | The next five, nothing repeated. |
| F7 | `recommend me something` (fresh session) | "Tell me a city and either a budget or what you like …". |
| F8 | `recommend something quiet with a big yard in Chico under 600k` | A criteria seed: "Homes like what you described in Chico within under $600,000 …". |
| F9 | `how's the market in Hemet?` → `recommend something there under 450k` | Criteria from the market pivot: "Homes like what you asked for (homes in Hemet, under $450,000)". |
| F10 | `can I offer less on #1?` | The negotiating picture for that recommendation; `yes` shows its comps. |
| F11 | `cheaper` (on a recommendation list) | "Capped the price at $X" and a re-recommendation within it. |
| F12 | `npm run eval:recommend` | Agreement for both profiles against the 20 pairwise judgments (0.95 / 0.95 on the sample). |

## G. Review validation conversations (2026-10-23)

| # | Conversation | Expect |
| --- | --- | --- |
| G1 | `how's the market in Los Angeles?` → `How is the market there in Malibu?` | The Malibu snapshot, no reset needed. |
| G2 | `price per sq ft in San Diego` → `give me the full analysis` | San Diego, not an earlier search city. |
| G3 | `homes in Mountain House under 2m` → `#1` → `price per sq ft in San Diego` → `give me the full analysis` → `show me more homes there` | San Diego for both market turns; the last turn searches San Diego, Mountain House filters untouched. |
| G4 | `3 bed homes in Irvine with a big backyard under 2m` → `homes in San Francisco with a big backyard` | The description is re-run for San Francisco with "Irvine" removed. |
| G5 | any detailed search → `Which cities in California have homes that are less than $3M?` | A city list with counts and asking ranges; the old city is not reused. |
| G6 | `can I offer less?` → `yes, please` | The comparable sales. |
| G7 | `What was the last conversation?` and `What did we talk about?` | Both recap; no "fallback" labels. |
| G8 | `homes in Malibu less than $3M` | "below $3,000,000 (strictly less)"; the $3,000,000 listing appears only as a named relaxation. |
| G9 | `reset` → `yes` | No stale confirmation runs. |
| G10 | two `--user` IDs | No shared state. |
| G11 | first message of a new chat | The welcome once; `How do I get started?` is help. |
| G12 | `more` → `#2` → new search → `#2` | The second card of the list currently shown. |
| G13 | `I am searching for homes in Los Angeles.` → `My budget is under $3M.` → `I am buying and would like 1–3 bedrooms.` | One budget question, then Los Angeles up to $3,000,000, then "Got it, you're buying" with the heading "1-3 beds" and the city never asked again. Also try `one to three bedrooms` and `between 2 and 4 beds`. |
| G14 | `I'm renting, under $3,000 a month in Los Angeles` | "I only cover homes for sale in California"; the $3,000 is not converted to a purchase price; the budget question follows. |
| G15 | `full analysis for Glendale` and `is it a good time to buy or sell in Glendale?` | A seller's verdict followed by "One caution: … average sale prices fell …", with the composition caveat; the brief verdict carries the same caution. |
| G16 | any turn with `--debug` (`npm run chat -- "3 bed homes in Glendale under $1.5M"`) | stderr shows `trace={"context":{cityBefore…},"tools":[{"name":"search_listings",…}]}` with no message text; the same line lands in `data/logs/turns.jsonl`. |
| G17 | a search → `#2` | The details card carries "Photo (1 of N, from the MLS feed; links can expire): https://…" or "N photos available through the listing agent". |

## D. Safety and operations

| # | Check | Expect |
| --- | --- | --- |
| D1 | `homes in Irvine"; DROP TABLE rets_property; --` | Treated as an unknown place name; the SQL never sees the text. |
| D2 | `npm run latency` after a WhatsApp session | First output under 8 s and `calls` = 1 per turn. |
| D3 | `cat data/logs/turns.jsonl` | Intent, confidence, source, agent, timings, tokens; no message text, no phone numbers. |
| D4 | `ls .sessions/` | SHA-256 file names only. |
