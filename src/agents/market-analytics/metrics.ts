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
  /** What a higher value means for a buyer. */
  higherMeans: string;
  /** Column in the aggregate query, when the metric is a plain aggregate. */
  column?: string;
}

export const METRICS: Record<MetricId, MetricDef> = {
  median_price: {
    id: "median_price",
    label: "median sale price",
    unit: "usd",
    minSales: 5,
    definition: "The middle closed price: half the homes sold for more, half for less. Less distorted by a few very expensive sales than the average.",
    higherMeans: "pricier homes overall",
    column: "p50",
  },
  avg_price: {
    id: "avg_price",
    label: "average sale price",
    unit: "usd",
    minSales: 5,
    definition: "The mean closed price. A handful of luxury sales can pull it well above the median.",
    higherMeans: "pricier homes overall",
    column: "avg_close_price",
  },
  ppsf: {
    id: "ppsf",
    label: "price per square foot",
    unit: "usd_per_sqft",
    minSales: 5,
    definition: "Closed price divided by living area, averaged over sales. Compares a 900 sq ft condo with a 3,000 sq ft house on equal footing.",
    higherMeans: "you pay more for each square foot",
    column: "avg_price_per_sqft",
  },
  dom: {
    id: "dom",
    label: "days on market",
    unit: "days",
    minSales: 5,
    definition: "Average days from listing to an accepted contract. Shorter means homes are going under contract faster.",
    higherMeans: "homes sit longer, so buyers have more time",
    column: "avg_dom",
  },
  sale_to_list: {
    id: "sale_to_list",
    label: "sale-to-list ratio",
    unit: "pct",
    minSales: 10,
    definition: "Closed price as a percentage of the final list price. Above 100% means homes sell over asking; below means buyers negotiate down.",
    higherMeans: "more competition and less room to negotiate",
    column: "list_to_close_pct",
  },
  over_asking_share: {
    id: "over_asking_share",
    label: "share sold over asking",
    unit: "pct",
    minSales: 10,
    definition: "The percentage of sales that closed above their list price.",
    higherMeans: "bidding wars are common",
    column: "over_asking_pct",
  },
  sold_count: {
    id: "sold_count",
    label: "closed sales",
    unit: "count",
    minSales: 1,
    definition: "How many residential sales closed in the window.",
    higherMeans: "a busier market",
    column: "sold_count",
  },
  inventory: {
    id: "inventory",
    label: "active listings",
    unit: "count",
    minSales: 1,
    definition: "Homes currently for sale in the MLS listing feed. The local sample has only 100 active listings statewide, so this is a rough indicator.",
    higherMeans: "more choice for buyers",
  },
  trend: {
    id: "trend",
    label: "price trend",
    unit: "pct",
    minSales: 20,
    definition: "Change in the sales-weighted average price between the most recent complete months and the months before them. Partial months are excluded.",
    higherMeans: "prices are rising",
  },
  price_bands: {
    id: "price_bands",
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
