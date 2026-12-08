// The semantic layer for market questions: every metric the agent can quote,
// with the words users use for it, how it is computed, and when it is unreliable.
// The definitions double as the glossary a future RAG agent can cite.

export type MetricId =
  | "median_price"
  | "avg_price"
  | "ppsf"
  | "dom"
  | "sale_to_list"
  | "over_asking_share"
  | "sold_count"
  | "inventory"
  | "trend"
  | "price_bands";

export type MetricUnit = "usd" | "usd_per_sqft" | "days" | "pct" | "count";

export interface MetricDef {
  id: MetricId;
  label: string;
  unit: MetricUnit;
  /** Minimum sales before the number is quoted without a caution. */
  minSales: number;
  definition: string;
  /** One plain sentence or two for a definition answer (D81): what it is, then how this assistant measures it. */
  plain: string;
  /** What a higher value means for a buyer. */
  higherMeans: string;
  /** Column in the aggregate query, when the metric is a plain aggregate. */
  column?: string;
}

export const METRICS: Record<MetricId, MetricDef> = {
  median_price: {
    id: "median_price",
    plain: "The median sale price is the middle closed price: half the homes sold for more and half for less.",
    label: "median sale price",
    unit: "usd",
    minSales: 5,
    definition: "The middle closed price: half the homes sold for more, half for less. Less distorted by a few very expensive sales than the average.",
    higherMeans: "pricier homes overall",
    column: "p50",
  },
  avg_price: {
    id: "avg_price",
    plain: "The average sale price is the total of the closed prices divided by the number of sales, so a few expensive sales can pull it up.",
    label: "average sale price",
    unit: "usd",
    minSales: 5,
    definition: "The mean closed price. A handful of luxury sales can pull it well above the median.",
    higherMeans: "pricier homes overall",
    column: "avg_close_price",
  },
  ppsf: {
    id: "ppsf",
    plain: "Price per square foot is a home's closed price divided by its living area, averaged across the sales.",
    label: "price per square foot",
    unit: "usd_per_sqft",
    minSales: 5,
    definition: "Closed price divided by living area, averaged over sales. Compares a 900 sq ft condo with a 3,000 sq ft house on equal footing.",
    higherMeans: "you pay more for each square foot",
    column: "avg_price_per_sqft",
  },
  dom: {
    id: "dom",
    plain: "Days on market (DOM) measures how long a home is on the market. In this assistant's market statistics, it means the days from listing to an accepted contract; the market snapshot gives the median first, a city comparison uses the median when every city has one, and trend lines use the average.",
    label: "days on market",
    unit: "days",
    minSales: 5,
    definition: "Days from listing to an accepted contract. The market snapshot gives the median (half the homes went under contract within that many days) first; a city comparison uses the median when every city has one, and trend lines use the average. Shorter means homes are going under contract faster.",
    higherMeans: "homes sit longer, so buyers have more time",
    column: "avg_dom",
  },
  sale_to_list: {
    id: "sale_to_list",
    plain: "The sale-to-list ratio is each sale's closed price as a percentage of its final list price, averaged across sales; above 100% means homes sold over asking on average.",
    label: "sale-to-list ratio",
    unit: "pct",
    minSales: 10,
    definition: "Closed price as a percentage of the final list price. Above 100% means homes sell over asking; below means buyers negotiate down.",
    higherMeans: "more competition and less room to negotiate",
    column: "list_to_close_pct",
  },
  over_asking_share: {
    id: "over_asking_share",
    plain: "The share sold over asking is the percentage of closed sales whose price was above the final list price.",
    label: "share sold over asking",
    unit: "pct",
    minSales: 10,
    definition: "The percentage of sales that closed above their list price.",
    higherMeans: "bidding wars are common",
    column: "over_asking_pct",
  },
  sold_count: {
    id: "sold_count",
    plain: "Closed sales is the number of homes that sold in the period shown.",
    label: "closed sales",
    unit: "count",
    minSales: 1,
    definition: "How many residential sales closed in the window.",
    higherMeans: "a busier market",
    column: "sold_count",
  },
  inventory: {
    id: "inventory",
    plain: "Supply is how many homes are for sale. This assistant can't measure it here, because its listing feed is a small sample, not the whole market.",
    label: "supply (active listings)",
    unit: "count",
    minSales: 1,
    definition: "Not measured. The listing feed is a small statewide sample from mid-2025, so supply (inventory, months of supply, pending sales, new listings) is reported as unavailable rather than estimated.",
    higherMeans: "more choice for buyers",
  },
  trend: {
    id: "trend",
    plain: "The price trend compares the average sale price of the latest complete months with the months before; it reflects which homes sold, not a change in any one home's value.",
    label: "price trend",
    unit: "pct",
    minSales: 20,
    definition: "Change in the sales-weighted average price between the most recent complete months and the months before them. Partial months are excluded.",
    higherMeans: "prices are rising",
  },
  price_bands: {
    id: "price_bands",
    plain: "The price range shows where the closed prices fell: the middle half of sales and the lowest and highest.",
    label: "price range",
    unit: "usd",
    minSales: 8,
    definition: "The lowest, 25th percentile, median, 75th percentile, and highest closed prices.",
    higherMeans: "a wider spread of prices",
  },
};

export const DEFAULT_SNAPSHOT_METRICS: MetricId[] = ["median_price", "avg_price", "ppsf", "dom", "sale_to_list", "trend"];

export const RANKABLE: ReadonlySet<MetricId> = new Set(["median_price", "avg_price", "ppsf", "dom", "sale_to_list", "sold_count", "over_asking_share"]);

export function isMetricId(value: string): value is MetricId {
  return value in METRICS;
}

export function formatMetricValue(id: MetricId, value: number | null): string {
  if (value == null) return "n/a";
  switch (METRICS[id].unit) {
    case "usd":
      return `$${Math.round(value).toLocaleString("en-US")}`;
    case "usd_per_sqft":
      return `$${Math.round(value).toLocaleString("en-US")}/sq ft`;
    case "days":
      return `${Math.round(value)} days`;
    case "pct":
      return `${Number(value.toFixed(1))}%`;
    case "count":
      return Math.round(value).toLocaleString("en-US");
  }
}
