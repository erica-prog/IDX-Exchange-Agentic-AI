// Plain-English market replies, formatted for WhatsApp.

import { MONTH_NAMES, summarizeTrend, type PriceTrend, type TrendReading } from "../agents/market-analytics/trend.js";
import type { CityMarketStats } from "../data/sold.js";

const LOW_VOLUME_SALES = 10;

export function money(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

export function formatDate(iso: string, withYear: boolean): string {
  const [year, month, day] = iso.split("-");
  const label = `${MONTH_NAMES[Number(month) - 1] ?? month} ${Number(day)}`;
  return withYear ? `${label}, ${year}` : label;
}

export function dateRange(first: string | null, last: string | null): string {
  if (!first || !last) return "";
  if (first === last) return ` on ${formatDate(last, true)}`;
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  return ` from ${formatDate(first, !sameYear)} to ${formatDate(last, true)}`;
}

export function readListToClose(pct: number): string {
  if (pct >= 102) return "homes are selling well above asking, a hot, competitive market";
  if (pct >= 100) return "homes are selling at or slightly above asking, so expect competition";
  if (pct >= 97) return "homes are selling slightly below asking, so buyers have a little room to negotiate";
  return "homes are selling well below asking, so buyers have real negotiating leverage";
}

export function marketVerdict(stats: Pick<CityMarketStats, "listToClosePct" | "avgDaysOnMarket">): string | null {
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

export function trendSentence(reading: TrendReading): string {
  const pct = Math.abs(reading.changePct).toFixed(1);
  // AC-C8 (D145): a change in the mean of complete months, with both means and both sample sizes; never the median.
  const sales = (n: number | undefined) => (n != null ? ` (${n.toLocaleString("en-US")} sales)` : "");
  const prior = reading.priorAvg != null ? `${money(reading.priorAvg)} in ${reading.priorLabel}${sales(reading.priorSales)}` : reading.priorLabel;
  const caveat = "Complete months only; this compares averages of the homes that sold, not the median, and not the value of any one home.";
  if (reading.direction === "flat") {
    return `The average (mean) sale price was about level (within ${pct}%): ${money(reading.recentAvg)} in ${reading.recentLabel}${sales(reading.recentSales)} versus ${prior}. ${caveat}`;
  }
  const verb = reading.direction === "up" ? "up" : "down";
  return `The average (mean) sale price was ${verb} ${pct}%: ${money(reading.recentAvg)} in ${reading.recentLabel}${sales(reading.recentSales)} versus ${prior}. ${caveat}`;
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
