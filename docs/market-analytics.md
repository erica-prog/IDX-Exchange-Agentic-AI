# Market analytics

The market agent (`src/agents/market-analytics/`) answers questions from
closed sales in `california_sold`. It computes a **facts record** first and
renders the reply from it; the optional model narration reads the same facts
and is checked against them.

## Metric registry (the semantic layer)

`metrics.ts` is the single list of what the agent can quote. Each entry has
an id, the words users use for it (in `src/nlu/market-question.ts`), the SQL
column or computation, a unit, a minimum sample before it is quoted without a
caution, a plain-English definition, and what a higher value means for a
buyer. The definitions double as a glossary for a future RAG agent.

| id | Definition (short) | min sales |
| --- | --- | --- |
| `median_price` | middle closed price | 5 |
| `avg_price` | mean closed price | 5 |
| `ppsf` | close price / living area, averaged | 5 |
| `dom` | listing to accepted contract, averaged | 5 |
| `sale_to_list` | close price as % of list price | 10 |
| `over_asking_share` | % of sales closed above list | 10 |
| `sold_count` | closed sales in the window | 1 |
| `inventory` | active listings now (shown at 20+) | 1 |
| `trend` | sales-weighted price change, recent complete months vs prior | 20 per side |
| `price_bands` | min, 25th, median, 75th, max | 8 |

## Question model

`parseMarketQuestion` reads a message into:

- **metrics**: which ids were asked for (none means the standard snapshot);
- **scope**: cities (one, or several for a comparison), a segment (beds,
  type, price band), and a window ("last 3 months", "this summer", "since
  May", "in June");
- **comparison**: `cities` ("Pasadena vs Glendale", "compare X and Y") or
  `periods` ("year over year");
- **ranking**: "which cities sell fastest", "top 3 most expensive cities";
- **depth**: `quick` or `analysis` ("full analysis", "break it down");
- **targetPrice** and **sqft** for price checks and comps bands.

## Windows anchor to the data

`getSoldDataThrough()` returns the latest real close date (2026-08-14 in the
sample). Every window is measured back from it, and the reply states the
real range: "the last 3 months" becomes May 14 to Aug 14, 2026, with a note
that the data runs through Aug 14. Year-over-year questions get an honest
"I only have sales from March 31 to August 14, 2026" plus the within-window
picture. See `docs/data-schema.md` for why `CURDATE()` would be wrong.

## One query builder

`buildMarketAggregateQuery(scope, window, options)` in `src/data/sold.ts`
produces every aggregate: a city snapshot, a segment, a month series
(`groupBy: "month"`), and a city ranking (`groupBy: "city"` with a whitelist
of order columns, `HAVING COUNT(*) >= minSales`, `LIMIT`). Quantiles come
from a window-function query. Comps use the same scope conditions with an
optional living-area band of ±20% around the asked size (the handbook's
week 7 band). Property types map from the parser's vocabulary to
`PropertySubType` values (MultiFamily → Duplex, Triplex, Quadruplex).

## The facts record

```json
{
  "kind": "snapshot",
  "requestedMetrics": ["ppsf"],
  "depth": "quick",
  "window": {"start": "2026-05-14", "end": "2026-08-14", "months": 3, "label": "the last 3 months", "dataThrough": "2026-08-14", "explicit": true},
  "segmentLabel": "3+ bed condo",
  "cities": [{"city": "San Diego", "n": 132, "first": "2026-05-14", "last": "2026-08-13",
              "metrics": {"median_price": 791000, "avg_price": 970257, "ppsf": 652, "dom": 29, "sale_to_list": 99.1, "over_asking_share": 33.1, "p25": 650000, "p75": 1050000},
              "trend": null, "months": [], "verdict": "balanced", "flags": []}],
  "flags": []
}
```

Renderers in `src/presentation/market-facts.ts` turn it into WhatsApp text:
a snapshot (targeted metric only, or the full paragraph; `analysis` adds
price bands, the over-asking share, a month table, and a suggested next
question), a side-by-side comparison with percentage differences, a ranking
list, a price check ("at $843 per sq ft, 1,800 sq ft would typically close
around $1,517,400; $950,000 is 37.4% below"), and a comps list. "Why?"
prints the provenance lines, including the metric definitions and the
window.

## Caveats, always applied

- fewer than 10 sales: a caution and no verdict;
- fewer than 20 sales in a trend window: no trend sentence;
- the partial last month and a thin first month are excluded from the trend;
- rankings require 30 sales per city;
- inventory is shown only when a city has 20 or more active listings
  (the sample has 100 statewide).

## Narration (IDX_LLM=on)

`src/llm/market-narrator.ts` sends the facts JSON with
`prompts/analysis-summary.md` and receives at most 120 words. Every number in
the text is checked against the facts (`src/llm/grounding.ts`); a foreign
number sends the template instead and logs the mismatch. Rankings, comps,
price checks, and samples under 10 sales are never narrated.
