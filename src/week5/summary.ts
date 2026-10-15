import type { CityMarketStats } from "./market-stats.js";

export interface TrendMonth {
  month: string;
  soldCount: number;
  avgPrice: number | null;
  avgPricePerSqft: number | null;
  avgDom: number | null;
  priceChangePct: number | null;
}

export interface PriceTrend {
  dataThrough: string | null;
  months: TrendMonth[];
}

export interface TrendReading {
  direction: "up" | "down" | "flat";
  changePct: number;
  recentLabel: string;
  priorLabel: string;
  recentAvg: number;
}

// Below these, month-to-month swings are mostly noise from a handful of sales.
const MIN_SALES_PER_TREND_WINDOW = 20;
const FLAT_TREND_PCT = 1.5;
const LOW_VOLUME_SALES = 10;
const THIN_EDGE_MONTH_RATIO = 0.25;

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function money(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function monthLabel(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

function rangeLabel(months: TrendMonth[]): string {
  const first = monthLabel(months[0]!.month);
  const last = monthLabel(months[months.length - 1]!.month);
  return first === last ? first : `${first}-${last}`;
}

function formatDate(iso: string, withYear: boolean): string {
  const [year, month, day] = iso.split("-");
  const label = `${MONTH_NAMES[Number(month) - 1] ?? month} ${Number(day)}`;
  return withYear ? `${label}, ${year}` : label;
}

function dateRange(first: string | null, last: string | null): string {
  if (!first || !last) return "";
  if (first === last) return ` on ${formatDate(last, true)}`;
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  return ` from ${formatDate(first, !sameYear)} to ${formatDate(last, true)}`;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function weightedAverage(months: TrendMonth[]): { avg: number; sales: number } {
  let total = 0;
  let sales = 0;
  for (const m of months) {
    if (m.avgPrice == null || m.soldCount === 0) continue;
    total += m.avgPrice * m.soldCount;
    sales += m.soldCount;
  }
  return { avg: sales ? total / sales : 0, sales };
}

/**
 * Compares the most recent complete months with the same number of months
 * before them, weighting each month by its sales. Edge months that are partial
 * (the month the data ends in, or a thin first month) are dropped so a half
 * month of sales is never read as a price move.
 */
export function summarizeTrend(trend: PriceTrend | null): TrendReading | null {
  if (!trend) return null;
  let months = trend.months.filter((m) => m.avgPrice != null && m.soldCount > 0);
  if (months.length < 2) return null;

  const throughMonth = trend.dataThrough?.slice(0, 7);
  const throughDay = Number(trend.dataThrough?.slice(8, 10) ?? 0);
  if (throughMonth && throughDay < 28) months = months.filter((m) => m.month !== throughMonth);

  const typical = median(months.map((m) => m.soldCount));
  while (months.length && months[0]!.soldCount < typical * THIN_EDGE_MONTH_RATIO) months = months.slice(1);
  while (months.length && months[months.length - 1]!.soldCount < typical * THIN_EDGE_MONTH_RATIO) {
    months = months.slice(0, -1);
  }

  const size = Math.min(3, Math.floor(months.length / 2));
  if (size < 1) return null;
  const recent = months.slice(-size);
  const prior = months.slice(-2 * size, -size);
  const recentStats = weightedAverage(recent);
  const priorStats = weightedAverage(prior);
  if (recentStats.sales < MIN_SALES_PER_TREND_WINDOW || priorStats.sales < MIN_SALES_PER_TREND_WINDOW) {
    return null;
  }

  const changePct = ((recentStats.avg - priorStats.avg) / priorStats.avg) * 100;
  return {
    direction: Math.abs(changePct) < FLAT_TREND_PCT ? "flat" : changePct > 0 ? "up" : "down",
    changePct,
    recentLabel: rangeLabel(recent),
    priorLabel: rangeLabel(prior),
    recentAvg: recentStats.avg,
  };
}

export function readListToClose(pct: number): string {
  if (pct >= 102) return "homes are selling well above asking, a hot, competitive market";
  if (pct >= 100) return "homes are selling at or slightly above asking, so expect competition";
  if (pct >= 97) return "homes are selling slightly below asking, so buyers have a little room to negotiate";
  return "homes are selling well below asking, so buyers have real negotiating leverage";
}

function marketVerdict(stats: CityMarketStats): string | null {
  const ratio = stats.listToClosePct;
  const dom = stats.avgDaysOnMarket;
  if (ratio == null || dom == null) return null;
  if (ratio >= 101 || (ratio >= 100 && dom < 20)) {
    return "a seller's market. Buyers should be ready to move fast and offer at or above asking.";
  }
  if (ratio < 98 || dom > 45) {
    return "a buyer-friendly market. There is room to negotiate on price and terms.";
  }
  return "a fairly balanced market. Well-priced homes still move, but there is some room to negotiate.";
}

function trendSentence(reading: TrendReading): string {
  const pct = Math.abs(reading.changePct).toFixed(1);
  if (reading.direction === "flat") {
    return `Prices have held steady: ${reading.recentLabel} sales averaged ${money(reading.recentAvg)}, within ${pct}% of ${reading.priorLabel}.`;
  }
  const verb = reading.direction === "up" ? "up" : "down";
  return `Prices are ${verb} ${pct}%: ${reading.recentLabel} sales averaged ${money(reading.recentAvg)} versus ${reading.priorLabel}.`;
}

export function formatMarketSummary(stats: CityMarketStats, trend: PriceTrend | null): string {
  const heading = `*${stats.city} market snapshot*`;
  if (stats.soldCount === 0) {
    return `${heading}\nI don't have any closed residential sales for ${stats.city} in the last ${stats.windowMonths} months, so I can't give a reliable read on that market yet.`;
  }

  const salesWord = stats.soldCount === 1 ? "sale" : "sales";
  const provenance = `Based on ${stats.soldCount.toLocaleString("en-US")} closed residential ${salesWord}${dateRange(stats.firstCloseDate, stats.lastCloseDate)}.`;

  if (stats.soldCount === 1) {
    const details = [
      stats.avgPricePerSqft != null ? `about ${money(stats.avgPricePerSqft)} per sq ft` : null,
      stats.avgDaysOnMarket != null ? `${Math.round(stats.avgDaysOnMarket)} days on market` : null,
      stats.listToClosePct != null ? `${stats.listToClosePct}% of list price` : null,
    ].filter(Boolean);
    const price = stats.avgClosePrice != null ? ` at ${money(stats.avgClosePrice)}` : "";
    return [
      heading,
      provenance,
      "",
      `The only sale closed${price}${details.length ? ` (${details.join(", ")})` : ""}.`,
      "",
      "One sale isn't enough to describe a market, so check nearby cities before drawing conclusions.",
    ].join("\n");
  }

  const sentences: string[] = [];
  const price = stats.medianClosePrice ?? stats.avgClosePrice;
  if (price != null) {
    const avg =
      stats.medianClosePrice != null && stats.avgClosePrice != null
        ? ` (average ${money(stats.avgClosePrice)})`
        : "";
    const ppsf = stats.avgPricePerSqft != null ? `, or about ${money(stats.avgPricePerSqft)} per sq ft` : "";
    const label = stats.medianClosePrice != null ? "a median of" : "an average of";
    sentences.push(`Homes sold for ${label} ${money(price)}${avg}${ppsf}.`);
  }
  if (stats.avgDaysOnMarket != null) {
    const days = Math.round(stats.avgDaysOnMarket);
    sentences.push(`They took ${days} ${days === 1 ? "day" : "days"} on average to go under contract.`);
  }
  if (stats.listToClosePct != null) {
    sentences.push(`Sellers got ${stats.listToClosePct}% of list price, meaning ${readListToClose(stats.listToClosePct)}.`);
  }

  const reading = summarizeTrend(trend);
  if (reading) sentences.push(trendSentence(reading));
  else if (stats.soldCount >= LOW_VOLUME_SALES) sentences.push("There aren't enough sales per month yet to call a reliable price trend.");

  const lines = [heading, provenance, "", sentences.join(" ")];
  if (stats.soldCount < LOW_VOLUME_SALES) {
    lines.push("", `With only ${stats.soldCount} ${salesWord}, treat these numbers as a rough guide rather than a market read.`);
  } else {
    const verdict = marketVerdict(stats);
    if (verdict) lines.push("", `*Bottom line:* ${stats.city} looks like ${verdict}`);
  }
  return lines.join("\n");
}

export function formatCityNotFound(suggestions: string[]): string {
  if (suggestions.length === 1) {
    return `I couldn't find sales data for that city. Did you mean ${suggestions[0]}?`;
  }
  if (suggestions.length > 1) {
    return `I couldn't find sales data for that city. Did you mean one of: ${suggestions.join(", ")}?`;
  }
  return "Which California city should I look at? For example: \"Is now a good time to buy in San Diego?\"";
}
