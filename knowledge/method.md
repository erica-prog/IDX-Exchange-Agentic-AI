# How this assistant computes its market numbers

Hand-written method rules for the knowledge index. One `##` section is one
chunk; an optional `Aliases:` line adds the words users say for it. Keep each
section true to `src/agents/market-analytics/facts.ts`, `src/data/sold.ts`,
and `python/idx/analytics/trend.py`; the tests assert that every metric id
has a chunk here or in the exported metric definitions.

## Where the market numbers come from

Aliases: data source, which table, sales data, closed sales

Every market statistic is computed from closed residential sales in the
california_sold table, which holds about 74,000 sales from 906 California
communities between March 31 and August 14, 2026. The aggregates count sales
with a recorded living area only, so a sale with no size is left out of
every number, including the sales count. Sale prices come from ClosePrice;
list prices from the final ListPrice; days on market from DaysOnMarket; size
from LivingArea. Active listings come from the rets_property feed (100 listings as
of April 28, 2026) and are reported separately, never mixed with sale prices.
Every reply names the table, the city, the window, and the data-through date.

## Time windows

Aliases: window, last 3 months, this summer, period, date range, how far back

Windows are measured back from the latest real closing date in the sales
data (August 14, 2026 in this dump), not from today's date. "Last 3 months"
means May 14 to August 14, 2026. For market statistics a window counts back
whole months from that date and the reply quotes the first and last sale
dates it actually found; the default window is twelve months, which reaches
back past the start of the data. Named periods ("this summer", "in July")
are resolved to calendar dates and cut to the data's span for sold-home
searches today, not yet for market statistics. Sales dated after the latest
real date (four rows reach 2072) are excluded by bounding CloseDate. There
is no prior year in the data, so year-over-year questions get the
within-window picture and an honest note.

## Complete months and the partial last month

Aliases: partial month, excluded months, complete months, month table, last month, exclude the last month

Before a trend or momentum is computed, months are filtered to complete
ones: the last month is dropped when the data ends before its 28th day
(August 2026 has 14 days of sales), and a first or last month with fewer than
a quarter of the median month's sales is dropped as too thin. A month cut
short by an explicit window start is kept. The month-by-month table marks
the partial month and thin months as excluded from the trend.

## Price trend

Aliases: trend, price change, are prices rising, up or down, appreciation

The price trend is the change in the sales-weighted average closed price
between the most recent complete months and the same number of months
before them, up to three on each side. The monthly series comes from the
Python module idx.analytics.trend; the comparison is made in the
assistant's TypeScript. It needs at least 20 sales on each side; otherwise
the reply says there are not enough sales per month to call a trend. It describes what sold, not the
appreciation of any one home: a month with more expensive homes sold reads
as a higher average even if no home gained value (a composition effect).

## Momentum

Aliases: momentum, recent versus prior, getting cheaper, heating up, cooling

Momentum compares the most recent complete months (up to two) with the same
number of months before them on three measures: sales-weighted average
price, average days on market, and sale-to-list ratio, plus the sales count
of each period. It is what answers "is it getting cheaper?" and gives the
brief verdict its direction.

## Market verdict

Aliases: seller's market, buyer's market, balanced, bottom line, verdict, who has leverage

A city reads as a seller's market when the sale-to-list ratio is at least
101%, or at least 100% with homes going under contract in under 20 days. It
reads as buyer-friendly when the ratio is below 98% or homes take more than
45 days. Anything between is balanced. No verdict is given with fewer than
10 sales. When the verdict disagrees with the price trend (a seller's market
with falling prices, or the reverse), the reply says so next to the verdict.

## Small samples and low volume

Aliases: low volume, small sample, not enough sales, rough guide, reliable

Numbers from fewer than 10 sales are presented as a rough guide with no
verdict; a single sale gets its own wording and a caution. Rankings across
cities require at least 30 sales per city. The trend is withheld, not
cautioned, unless each compared side has 20 sales; the active-listing count
is shown only when a city has 20 or more listings in the feed.

## Segments

Aliases: segment, condos only, 3 bedroom, under $800k, property type filter

A segment narrows the sales used: bedrooms ("3+ bed"), property type
(condos, single-family, townhomes), a price cap or range, or a size band for
a price check (plus or minus 20% of the stated square footage). A snapshot
puts the segment in its heading so a condo median is not read as the whole
city; a segmented snapshot shows momentum but no trend sentence. Mixing property types without a filter skews a median by what sold,
not by price movement.

## Price check

Aliases: is $X fair, fair price, reasonable price, overpriced, implied price

A price check takes the segment's average price per square foot times the
stated size to get an implied price, then reports the percentage gap between
the asked price and that figure. Without a size it compares against the
median sale price and also gives the middle half of sales (the 25th to 75th
percentile prices). It is an estimate from closed sales, not an appraisal.

## Sale-to-list and list-to-close

Aliases: sale-to-list ratio, list-to-close ratio, sale to list, over asking, list_to_close_pct

This assistant's sale-to-list ratio is the average over sales of each
sale's closed price as a percentage of its final list price (ListPrice),
not the ratio of the two totals; the handbook calls
the same figure the list-to-close ratio and the primer calls it the
sale-to-list ratio, so all three names mean one number here. It uses the
final list price, not the original list price, so a reduced listing that
sells at its reduced price reads as 100%.

## Days on market, as this assistant counts it

Aliases: DOM, days on market, how fast homes sell, time to contract

This assistant's days on market is the average of the feed's DaysOnMarket
column over closed sales, which counts listing to accepted contract. The
primer's general definition runs from the listing date to Pending or to the
close date depending on the MLS, and cumulative days on market (CDOM) adds
up relisted periods; those are not what the numbers here show. When both
definitions are relevant, the reply says which one its numbers follow.

## Why? and provenance

Aliases: provenance, how did you compute that, where does that number come from, show your work

After any market reply, "why?" prints the provenance: the table, the city
and segment, the window and data-through date, each metric's definition,
how the trend was computed, and which months were excluded. A snapshot
opens with its sample size and data-through date because the dumps are
historical snapshots, not live feeds.
