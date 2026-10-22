# Recommendation agent

`recommendationAgent` (the handbook's Week 7 deliverable, registry entry in
`src/agents/registry.ts`) surfaces up to five similar active listings for a
seed, ranked by a hybrid score and each checked against recent sales.

## Seeds

- **A listing the user pointed at**: "more like #2", "similar to the
  Topanga one", "recommend something like this".
- **The listing last opened** with "#2", when the request names none.
- **The user's own criteria** (decision D7-B) when no listing is in play:
  the remembered filters plus any description, embedded once through the
  query cache. "Recommend me something" with neither a city nor a
  description asks for one.

## Scoring (decision D6-A: computed in Python next to the vectors)

`python/idx/recommend/score.py` holds the handbook's
`calculate_similarity_score` exactly: price within $50k/$150k/$300k gives
20/12/5, same bed count 15, same city 15, cosine similarity × 40.
`score_breakdown` itemizes the same points for "why #2?". A second profile,
`tuned`, spends the city points differently because 42 of the 100 sample
listings are alone in their city: same city 10, same ZIP-prefix region 5,
size within 10%/25% 10/5, beds exact 10 or one apart 5, and a home priced
well above its comps loses 5. Select with `--profile` or
`IDX_RECOMMEND_PROFILE`; the default stays `handbook`.

Candidates are every active listing except the seed, the disliked ones, and
(when paging) what was shown, filtered in SQL by the conversation's hard
filters (budget, beds, type, pool, garage, …) so a recommendation never
violates them. The city is a bonus, not a filter, unless the user says
"same city only" or names a city in the request. Results are diversified
with the same maximal-marginal-relevance step as semantic search.

## Comp validation

`python/idx/recommend/comps.py` is the handbook's `validate_with_comps`:
the average price per square foot of residential sales in the same city
within ±20% of the home's size, over the six months before the latest real
close date, times the size. Same-subtype comps are used when at least three
exist, otherwise any residential sale. Verdicts: in line (|Δ| ≤ 5%), above
or well above comps (> 5%, > 15%), below or well below; fewer than three
comps gives "not enough comparable sales" and no delta. The comp price is
labelled an estimate; cards show asking prices.

## Feedback and explanations

- "not #3" removes it and re-ranks; "more like #1, less like #3" shifts the
  seed vector toward and away from those listings (a Rocchio update) with
  no new embedding call; "same city only" turns the city bonus into a
  filter. The list is re-ranked, not paged, so earlier picks may return.
- "why #2?" answers from the stored breakdown and comp verdict without
  calling the engine; "why?" gives the method.
- "more" pages, excluding everything already shown. "cheaper", "with a
  pool", "under 450k" re-recommend within the new filter. "Can I offer less
  on #1?" hands the pick to the negotiation handler.

## Evaluation

`eval/recommend/pairs.jsonl` holds 20 hand-written judgments ("for seed S,
A should rank above B"). `npm run eval:recommend` scores both profiles.

| Profile | Agreement (20 pairs) |
| --- | --- |
| handbook | 0.95 |
| tuned | 0.95 |

The one miss in both profiles ranks a Barstow lot above another high-rise
condo for the Ritz-Carlton seed: the lot's price is closer, and the
rubric's price tier outweighs the semantic difference. With equal agreement
the handbook profile stays the default; the tuned profile is kept for
larger samples where cities repeat.

## Reply shape

```text
Homes like 621 Brian Street, Hemet within under $500,000, ranked by how closely they match and checked against recent sales:

#1 *…, Hemet*
$335,000 | 2bd/2ba | 1,190 sqft
…
Match 77/100: price within $150k, same bed count, same city, reads alike.
Why: "…the sentence of the remarks that matched best…"
Comps: 129 similar sales suggest about $367,000 (estimate); asking $335,000 is below comps (-8.7%).

…

Match scores blend price, beds, city and how the description reads (handbook profile). Comps are sales within 20% of each home's size, Feb 14 to Aug 14, 2026 (sale prices); asking prices are shown on the cards.
Say "why #2?", "not #3", "more like #1", "same city only", "more", or "can I offer less on #1?".
Source: active MLS listings (rets_property), asking prices, feed updated Apr 28, 2026.
```

## Files

```text
python/idx/recommend/   score.py, comps.py, engine.py, evaluate.py
python/idx/cli/         recommend.py, evaluate_recommend.py
src/agents/recommendation/  agent.ts (seeds, cards, feedback, explain), python-bridge.ts
src/agents/registry.ts  propertySearchAgent, marketStatsAgent, recommendationAgent, semanticSearchAgent
eval/recommend/pairs.jsonl
```
