# Data schema notes

Both tables live in the `idx_exchange` MySQL database (MySQL 9.4 locally).
The dumps are in `db/`; load them with the commands in `docs/operations.md`.

## rets_property (active listings)

| Column | Meaning | Used by |
| --- | --- | --- |
| `L_ListingID` | MLS ID (text); matches `california_sold.ListingKey` after `CAST(... AS UNSIGNED)` | everything |
| `L_DisplayId` | human-readable MLS number | cards |
| `L_Address`, `L_City`, `L_Zip` | location; `L_City` is indexed | search, cards |
| `L_Type_` | subtype: SingleFamilyResidence, Condominium, Townhouse, Cabin, ManufacturedOnLand | type filter |
| `L_Keyword2` | **bedrooms** (confusing name) | beds filter |
| `LM_Dec_3` | bathrooms (decimal, 2.5) | baths filter |
| `LM_Int2_3` | living area, sq ft | size filter, embeddings |
| `L_SystemPrice` | asking price | price filters, ordering |
| `L_Status` | always filtered to `Active` | every query |
| `L_Remarks` | the agent's description | embeddings, details card, "why" sentences |
| `L_Photos` | JSON array of feed URLs (`api.cotality.com`, `api-trestle.corelogic.com`); list cards show the count, the details card shows the first https URL (links expire; `scripts/check-photo-hosts.ts` probes them) | cards |
| `PoolPrivateYN`, `ViewYN` | stored as `"1"` or `""` in this dump, not `"True"`/`"False"` | amenity filters accept both |
| `AssociationFee` | monthly HOA; missing counts as $0 | HOA cap |
| `YearBuilt`, `DaysOnMarket` | details card | |

The local dump has 100 active listings. 81 are single family, 10 condos, 4
cabins, 3 manufactured homes, 1 townhouse.

## california_sold (closed sales)

| Column | Meaning | Used by |
| --- | --- | --- |
| `ListingKey` | numeric MLS key | comps |
| `ClosePrice`, `ListPrice`, `OriginalListPrice` | sale and list prices | every metric |
| `CloseDate` | `YYYY-MM-DD` stored as text; compared as a string | windows |
| `DaysOnMarket` | listing to accepted contract | days on market |
| `LivingArea` | sq ft; `NULLIF(LivingArea, 0)` guards price per sq ft | ppsf, comps bands |
| `PropertyType` | always `Residential` in this dump | filter |
| `PropertySubType` | same vocabulary as `L_Type_` plus Duplex, Triplex, Quadruplex, StockCooperative, ... | segments |
| `BedroomsTotal`, `BathroomsTotalInteger` | bed and bath counts | segments |
| `City`, `PostalCode`, `Latitude`, `Longitude` | location | scope |
| `UnparsedAddress` | address line for comps | comps |

74,000 sales, March 31 to August 14, 2026, across 906 cities.

## Freshness, and what the labels mean

The local dumps are **historical snapshots**: active listings as refreshed on
2026-04-28 (`up_date`), closed sales through 2026-08-14. Every listing reply
ends with "listings were active as of <date> (a snapshot, so availability
may have changed)" and every market reply with "historical data through
<date>". Statistics are described as what they are: "average sale prices
were up 2.8%" (the sales-weighted average of homes that sold in complete
months, not appreciation of any one home); price per sq ft is the average
over sales of close price over living area; sale-to-list uses the final list
price; days on market counts listing to accepted contract; the month table
marks partial months and months with too few sales as excluded from the
trend; the market verdict rule is printed under "why?".

## Quirks the code accounts for

- **Future-dated sales.** Four rows have `CloseDate` up to 2072. Every query
  bounds `CloseDate` above by the latest real date.
- **Windows anchor to the data, not to today.** `getSoldDataThrough()` finds
  the latest real close date (2026-08-14 in this dump) and every window
  ("last 3 months", "this summer") is measured back from it. A
  `CURDATE()`-relative window would have been empty for "last 3 months" the
  day this was written and would lose the whole dataset by August 2027.
  Replies say what the window actually covers.
- **No prior year.** With 4.5 months of sales, "year over year" cannot be
  answered; the agent says so and gives the within-window picture.
- **Partial months.** The last month (14 days) and a one-sale first month are
  dropped before a trend is computed; a trend needs 20 sales on each side.
- **Amenity flags** are `"1"`/`""`, so filters compare with `IN ('True', '1')`.
- **Only 100 active listings statewide**, so inventory counts are shown only
  when a city has 20 or more.
- **Small segments.** Cities with fewer than 10 sales get a caution and no
  market verdict; rankings require 30 sales per city.

## Added table: listing_embeddings

Created by `npm run index:embeddings` (schema in
`db/migrations/001_listing_embeddings.sql`): one row per listing vector and one
per sentence of the remarks, with the model name and a text hash so re-runs
only embed what changed. See `docs/semantic-search.md`.
