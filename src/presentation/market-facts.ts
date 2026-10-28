// Deterministic rendering of a MarketFacts record for WhatsApp.

import { LOW_VOLUME_SALES, type CityFacts, type MarketFacts, type MarketVerdict } from "../agents/market-analytics/facts.js";
import { formatMetricValue, METRICS, type MetricId } from "../agents/market-analytics/metrics.js";
import { monthLabel } from "../agents/market-analytics/trend.js";
import { formatSoldComp } from "./property-cards.js";
import { dateRange, formatDate, money, readListToClose, trendSentence } from "./market-summary.js";

const VERDICTS: Record<MarketVerdict, string> = {
  seller: "a seller's market. Buyers should be ready to move fast and offer at or above asking.",
  buyer: "a buyer-friendly market. There is room to negotiate on price and terms.",
  balanced: "a fairly balanced market. Well-priced homes still move, but there is some room to negotiate.",
};

function salesWord(n: number): string {
  return n === 1 ? "sale" : "sales";
}

function provenanceLine(c: CityFacts, facts: MarketFacts): string {
  const segment = facts.segmentLabel ? ` ${facts.segmentLabel}` : "";
  const window = facts.window.explicit ? ` in ${facts.window.label}` : "";
  return `Based on ${c.n.toLocaleString("en-US")} closed residential${segment} ${salesWord(c.n)} (sale prices, not asking prices)${dateRange(c.first, c.last)}${window}; historical data through ${formatDate(facts.window.dataThrough, true)}.`;
}

function days(v: number | null): string {
  return v == null ? "n/a" : `${Math.round(v)} days`;
}

function pct(v: number | null): string {
  return v == null ? "n/a" : `${Number(v.toFixed(1))}%`;
}

/** "Homes also took longer to sell" plus the composition caveat, after a trend sentence. */
function trendContext(c: CityFacts): string[] {
  const out: string[] = [];
  const m = c.momentum;
  if (m && m.dom[0] != null && m.dom[1] != null && Math.abs(m.dom[1] - m.dom[0]) >= 1) {
    out.push(`Homes also took ${m.dom[1] > m.dom[0] ? "longer" : "less time"} to sell (${days(m.dom[1])} in ${m.recentLabel} vs ${days(m.dom[0])} in ${m.priorLabel}).`);
  }
  if (c.trend) {
    out.push(
      c.trend.direction === "down"
        ? "That suggests softer conditions, but it doesn't mean every home lost value: the mix of homes sold can move the median."
        : c.trend.direction === "up"
          ? "That suggests firmer conditions, but it doesn't mean every home gained value: the mix of homes sold can move the median."
          : "A flat median doesn't mean nothing moved: the mix of homes sold can move the median either way, so ask me to compare condos and houses.",
    );
  }
  return out;
}

function priceMove(m: CityFacts["momentum"]): string {
  if (!m || !m.avgPrice[0] || !m.avgPrice[1]) return "not enough sales for a trend";
  const change = ((m.avgPrice[1] - m.avgPrice[0]) / m.avgPrice[0]) * 100;
  return `${change >= 0 ? "up" : "down"} ${Math.abs(change).toFixed(1)}% (${m.recentLabel} vs ${m.priorLabel})`;
}

/**
 * When the verdict (sale-to-list and days on market) and the price trend point
 * opposite ways, say so instead of leaving two confident sentences to disagree.
 */
export function mixedSignals(c: CityFacts): string {
  const t = c.trend;
  if (!t || t.direction === "flat" || !c.verdict) return "";
  const pctText = `${Math.abs(t.changePct).toFixed(1)}%`;
  if (c.verdict === "seller" && t.direction === "down") {
    return ` One caution: sellers are still getting close to asking, but average sale prices fell ${pctText} from ${t.priorLabel} to ${t.recentLabel}. That can mean smaller or cheaper homes made up more of the sales, or that asking prices came down first; it is not proof that homes lost value.`;
  }
  if (c.verdict === "buyer" && t.direction === "up") {
    return ` One caution: buyers have room to negotiate, yet average sale prices rose ${pctText} from ${t.priorLabel} to ${t.recentLabel}. Pricier homes may simply have made up more of the sales; it is not proof that homes gained value.`;
  }
  return "";
}

/** One verdict in plain words, framed as negotiating room rather than "good" or "bad". */
export function renderBrief(facts: MarketFacts): string {
  const c = facts.cities[0]!;
  if (c.n === 0) return renderSnapshot(facts);
  const m = c.momentum;
  const lines: string[] = [];
  if (m && m.dom[0] != null && m.dom[1] != null && m.saleToList[0] != null && m.saleToList[1] != null) {
    const slower = m.dom[1] > m.dom[0] + 1;
    const faster = m.dom[1] < m.dom[0] - 1;
    const lessOfAsk = m.saleToList[1] < m.saleToList[0] - 0.3;
    const moreOfAsk = m.saleToList[1] > m.saleToList[0] + 0.3;
    const buyerSignals = Number(slower) + Number(lessOfAsk);
    const sellerSignals = Number(faster) + Number(moreOfAsk);
    const headline =
      buyerSignals > sellerSignals
        ? `Buyers appear to have more negotiating room in ${c.city} than in ${m.priorLabel}`
        : sellerSignals > buyerSignals
          ? `Sellers appear to have the upper hand in ${c.city}, more than in ${m.priorLabel}`
          : `Conditions in ${c.city} look much like ${m.priorLabel}`;
    const evidence = [
      `sales take ${slower ? "longer" : faster ? "less time" : "about as long"} (${days(m.dom[1])} vs ${days(m.dom[0])})`,
      `sellers accept ${lessOfAsk ? "a smaller" : moreOfAsk ? "a larger" : "about the same"} share of asking (${pct(m.saleToList[1])} vs ${pct(m.saleToList[0])})`,
      `${m.sales[1] > m.sales[0] ? "more" : m.sales[1] < m.sales[0] ? "fewer" : "as many"} homes sold (${m.sales[1].toLocaleString("en-US")} vs ${m.sales[0].toLocaleString("en-US")})`,
    ];
    lines.push(`*${headline}:* ${evidence.join(", ")}.`);
    if (m.avgPrice[0] && m.avgPrice[1]) {
      const change = ((m.avgPrice[1] - m.avgPrice[0]) / m.avgPrice[0]) * 100;
      if (Math.abs(change) >= 1.5 && ((buyerSignals > sellerSignals) !== change < 0)) {
        lines.push(`Note the mixed signal: average sale prices ${change < 0 ? "fell" : "rose"} ${Math.abs(change).toFixed(1)}% over the same months, which can reflect which homes sold rather than value.`);
      }
    }
  } else if (c.verdict) {
    const read =
      c.verdict === "buyer"
        ? `Buyers have some negotiating room in ${c.city}`
        : c.verdict === "seller"
          ? `Sellers have the upper hand in ${c.city}`
          : `${c.city} is fairly balanced`;
    lines.push(`*${read}:* sellers get ${pct(c.metrics.sale_to_list ?? null)} of asking and homes go under contract in ${days(c.metrics.dom ?? null)}.${mixedSignals(c)}`);
  } else {
    lines.push(`*Not enough sales in ${c.city} to call it either way* (${c.n} ${salesWord(c.n)}).`);
  }
  lines.push("Well-priced homes can still sell quickly.");
  lines.push("", `${c.n.toLocaleString("en-US")} closed sales (sale prices)${dateRange(c.first, c.last)}, data through ${formatDate(facts.window.dataThrough, true)}. Say "why?" for the numbers or "full analysis" for everything.`);
  return lines.join("\n");
}

/** Condos and houses side by side, with the mix shift that moves a combined median. */
export function renderTypes(facts: MarketFacts): string {
  const combined = facts.combined;
  const city = facts.cities[0]?.city ?? combined?.city ?? "";
  const heading = `*${facts.cities.map((c) => c.label ?? c.city).join(" vs ")} in ${city}*`;
  const lines = [heading, ""];
  for (const c of facts.cities) {
    lines.push(
      `${c.label ?? c.city}: ${c.n.toLocaleString("en-US")} ${salesWord(c.n)}, median ${money(c.metrics.median_price ?? 0)}${c.metrics.dom != null ? `, ${days(c.metrics.dom)} on market` : ""}; prices ${priceMove(c.momentum)}.`,
    );
  }
  if (combined) {
    lines.push("", `All types combined: ${combined.n.toLocaleString("en-US")} ${salesWord(combined.n)}, median ${money(combined.metrics.median_price ?? 0)}; prices ${priceMove(combined.momentum)}.`);
  }
  const first = facts.cities[0];
  if (first?.share && first.momentum) {
    const dir = first.share.recent > first.share.prior + 0.5 ? "a larger" : first.share.recent < first.share.prior - 0.5 ? "a smaller" : "about the same";
    lines.push(
      "",
      `${first.label ?? first.city} were ${pct(first.share.prior)} of sales in ${first.momentum.priorLabel} and ${pct(first.share.recent)} in ${first.momentum.recentLabel}: ${dir} share of ${(first.label ?? "that type").toLowerCase()} moves the combined median without any single home changing value, so judge each type on its own line.`,
    );
  }
  lines.push("", "Transaction counts are shown so you can judge how much evidence sits behind each number.");
  lines.push("", dataNote(facts) ?? `Sale prices, not asking prices; data through ${formatDate(facts.window.dataThrough, true)}.`);
  return lines.join("\n");
}

function dataNote(facts: MarketFacts): string | null {
  if (!facts.window.explicit) return null;
  const sameYear = facts.window.start.slice(0, 4) === facts.window.end.slice(0, 4);
  return `The sales data runs through ${formatDate(facts.window.dataThrough, true)}, so "${facts.window.label}" means ${formatDate(facts.window.start, !sameYear)} to ${formatDate(facts.window.end, true)}.`;
}

/** "Homes sold for a median of $X (average $Y)." + "Homes sold for about $Z per sq ft." read better as one sentence. */
function mergePriceSentences(sentences: string[]): string[] {
  const out: string[] = [];
  for (const s of sentences) {
    const prev = out[out.length - 1];
    const ppsf = s.match(/^Homes sold for about (\$[\d,]+) per sq ft\.$/);
    if (prev && ppsf && /^Homes sold for (?:a median|an average) of .*\.$/.test(prev)) {
      out[out.length - 1] = `${prev.slice(0, -1)}, or about ${ppsf[1]} per sq ft.`;
    } else {
      out.push(s);
    }
  }
  return out;
}

function metricSentence(id: MetricId, c: CityFacts): string | null {
  if (id === "price_bands") {
    const { min, p25, p75, max } = c.metrics;
    if (p25 == null || p75 == null) return null;
    return `Half the sales landed between ${money(p25)} and ${money(p75)}${min != null && max != null ? ` (range ${money(min)} to ${money(max)})` : ""}.`;
  }
  const v = c.metrics[id];
  if (v == null) return null;
  switch (id) {
    case "median_price":
      return `Homes sold for a median of ${money(v)}${c.metrics.avg_price != null ? ` (average ${money(c.metrics.avg_price)})` : ""}.`;
    case "avg_price":
      return `The average sale price was ${money(v)}${c.metrics.median_price != null ? ` (median ${money(c.metrics.median_price)})` : ""}.`;
    case "ppsf":
      return `Homes sold for about ${money(v)} per sq ft.`;
    case "dom":
      return `They took ${Math.round(v)} ${Math.round(v) === 1 ? "day" : "days"} on average to go under contract.`;
    case "sale_to_list":
      return `Sellers got ${v}% of list price, meaning ${readListToClose(v)}.`;
    case "over_asking_share":
      return `${v}% of sales closed above the asking price.`;
    case "sold_count":
      return `${v.toLocaleString("en-US")} residential ${salesWord(v)} closed in the window.`;
    case "inventory":
      return v >= 20 ? `There are ${v} active listings right now.` : null;
    case "trend":
      return c.trend ? trendSentence(c.trend) : null;
    default:
      return null;
  }
}

function caution(c: CityFacts, id: MetricId): string | null {
  const min = METRICS[id].minSales;
  return c.n < min && c.n > 0 ? `(only ${c.n} ${salesWord(c.n)}, so treat ${METRICS[id].label} as a rough guide)` : null;
}

function monthTable(c: CityFacts, dataThrough: string): string[] {
  const rows = c.months.filter((m) => m.soldCount > 0 && m.avgPrice != null);
  if (rows.length < 2) return [];
  const throughMonth = dataThrough.slice(0, 7);
  const partial = Number(dataThrough.slice(8, 10)) < 28;
  const counts = rows.map((m) => m.soldCount).sort((a, b) => a - b);
  const typical = counts[Math.floor(counts.length / 2)] ?? 0;
  return [
    "*Month by month* (average sale price; months marked are excluded from the trend)",
    ...rows.map((m) => {
      const flag = m.month === throughMonth && partial ? " (partial month)" : m.soldCount < typical * 0.25 ? " (too few sales)" : "";
      return `${monthLabel(m.month)}: ${money(m.avgPrice!)} avg, ${m.soldCount} ${salesWord(m.soldCount)}${m.avgDom != null ? `, ${Math.round(m.avgDom)} days` : ""}${flag}`;
    }),
  ];
}

function nextQuestion(facts: MarketFacts, c: CityFacts): string {
  if (facts.kind === "snapshot" && facts.depth === "quick") return `Ask for "the full analysis", "what sold recently in ${c.city}", or "homes in ${c.city} under $X".`;
  return `Try "${c.city} vs another city", "what sold recently in ${c.city}", or "is $X fair for a 3 bed in ${c.city}".`;
}

export function renderSnapshot(facts: MarketFacts): string {
  const c = facts.cities[0]!;
  const heading = `*${c.city}${facts.segmentLabel ? ` ${facts.segmentLabel}` : ""} market snapshot*`;
  if (c.n === 0) {
    const scope = facts.segmentLabel ? ` for ${facts.segmentLabel}` : "";
    const windowText = facts.window.explicit ? ` in ${facts.window.label}` : ` in the last ${facts.window.months} months`;
    return `${heading}\nI don't have any closed residential sales${scope} in ${c.city}${windowText}, so I can't give a reliable read on that market yet.`;
  }
  const note = dataNote(facts);

  if (c.n === 1) {
    const details = [
      c.metrics.ppsf != null ? `about ${money(c.metrics.ppsf)} per sq ft` : null,
      c.metrics.dom != null ? `${Math.round(c.metrics.dom)} days on market` : null,
      c.metrics.sale_to_list != null ? `${c.metrics.sale_to_list}% of list price` : null,
    ].filter(Boolean);
    const price = c.metrics.avg_price != null ? ` at ${money(c.metrics.avg_price)}` : "";
    return [heading, provenanceLine(c, facts), "", `The only sale closed${price}${details.length ? ` (${details.join(", ")})` : ""}.`, "", "One sale isn't enough to describe a market, so check nearby cities before drawing conclusions."].join("\n");
  }

  const targeted = facts.requestedMetrics.filter((m) => m !== "trend" || c.trend);
  const quickOrder: MetricId[] = targeted.length ? targeted : ["median_price", "ppsf", "dom", "sale_to_list", "trend"];
  const sentences = mergePriceSentences(quickOrder.map((id) => metricSentence(id, c)).filter((s): s is string => Boolean(s)));
  const cautions = quickOrder.map((id) => caution(c, id)).filter(Boolean);
  if (quickOrder.includes("trend") && !c.trend && c.n >= LOW_VOLUME_SALES) {
    sentences.push("There aren't enough sales per month yet to call a reliable price trend.");
  }
  if (targeted.includes("trend")) sentences.push(...trendContext(c));
  if (facts.requestedMetrics.includes("price_bands") === false && facts.depth === "analysis") {
    const bands = metricSentence("price_bands", c);
    if (bands) sentences.push(bands);
    const over = metricSentence("over_asking_share", c);
    if (over) sentences.push(over);
  }

  const lines = [heading, provenanceLine(c, facts), "", [...sentences, ...cautions].join(" ")];
  if (note) lines.push("", note);
  if (facts.depth === "analysis") {
    const table = monthTable(c, facts.window.dataThrough);
    if (table.length) lines.push("", ...table);
  }
  if (c.n < LOW_VOLUME_SALES) {
    lines.push("", `With only ${c.n} ${salesWord(c.n)}, treat these numbers as a rough guide rather than a market read.`);
  } else if (c.verdict && (!targeted.length || facts.depth === "analysis")) {
    lines.push("", `*Bottom line:* ${c.city} looks like ${VERDICTS[c.verdict]}${mixedSignals(c)}`);
  }
  if (facts.depth === "analysis" || targeted.length) lines.push("", nextQuestion(facts, c));
  return lines.join("\n");
}

export function renderComparison(facts: MarketFacts): string {
  const cities = facts.cities;
  const heading = `*${cities.map((c) => c.city).join(" vs ")}*`;
  const metrics: MetricId[] = facts.requestedMetrics.length ? facts.requestedMetrics.filter((m) => m !== "price_bands") : ["median_price", "ppsf", "dom", "sale_to_list", "trend"];
  const lines = [heading, cities.map((c) => `${c.city}: ${c.n.toLocaleString("en-US")} ${salesWord(c.n)}${dateRange(c.first, c.last)}`).join("\n"), ""];
  for (const id of metrics) {
    const values = cities.map((c) => ({ city: c.city, value: id === "trend" ? (c.trend ? c.trend.changePct : null) : c.metrics[id] ?? null }));
    if (values.every((v) => v.value == null)) continue;
    const parts = values.map((v) => `${v.city} ${id === "trend" && v.value != null ? `${v.value > 0 ? "+" : ""}${v.value.toFixed(1)}%` : formatMetricValue(id, v.value)}`);
    const [a, b] = values;
    let diff = "";
    if (a?.value != null && b?.value != null && values.length === 2 && id !== "trend") {
      const pct = ((a.value - b.value) / Math.abs(b.value)) * 100;
      diff = Math.abs(pct) < 1 ? " (about the same)" : ` (${a.city} ${pct > 0 ? "higher" : "lower"} by ${Math.abs(pct).toFixed(0)}%)`;
    }
    lines.push(`${METRICS[id].label.charAt(0).toUpperCase() + METRICS[id].label.slice(1)}: ${parts.join(" | ")}${diff}`);
  }
  const verdicts = cities.filter((c) => c.verdict).map((c) => `${c.city} reads as ${c.verdict === "seller" ? "a seller's market" : c.verdict === "buyer" ? "buyer-friendly" : "balanced"}`);
  if (verdicts.length) lines.push("", verdicts.join("; ") + ".");
  const low = cities.filter((c) => c.n > 0 && c.n < LOW_VOLUME_SALES).map((c) => c.city);
  if (low.length) lines.push("", `Fewer than ${LOW_VOLUME_SALES} sales in ${low.join(" and ")}, so treat those numbers as rough.`);
  const note = dataNote(facts);
  if (note) lines.push("", note);
  lines.push("", 'Say "why?" for how these are computed, or name a third city.');
  return lines.join("\n");
}

export function renderRanking(facts: MarketFacts): string {
  const ranking = facts.ranking!;
  const metric = METRICS[ranking.by];
  const direction = ranking.order === "asc" ? "lowest" : "highest";
  const heading = `*Cities with the ${direction} ${metric.label}${facts.segmentLabel ? ` (${facts.segmentLabel})` : ""}*`;
  if (!ranking.rows.length) return `${heading}\nNo city has at least ${ranking.minSales} closed sales in that window, so I can't rank them.`;
  const lines = [heading, `Among cities with at least ${ranking.minSales} closed sales${dateRange(facts.window.start, facts.window.end)}.`, ""];
  ranking.rows.forEach((row, i) => {
    lines.push(`${i + 1}. ${row.city}: ${formatMetricValue(ranking.by, row.value)} (${row.n.toLocaleString("en-US")} ${salesWord(row.n)})`);
  });
  lines.push("", `${metric.label.charAt(0).toUpperCase() + metric.label.slice(1)}: ${metric.definition}`);
  lines.push("", 'Ask "how\'s the market in <city>" for any of these.');
  return lines.join("\n");
}

export function renderPriceCheck(facts: MarketFacts): string {
  const p = facts.priceCheck!;
  const c = facts.cities[0]!;
  const heading = `*Is ${money(p.targetPrice)} fair for ${p.segmentLabel} in ${c.city}?*`;
  if (p.n === 0) return `${heading}\nI don't have closed sales for ${p.segmentLabel} in ${c.city}, so I can't check that price against the market.`;
  const lines = [heading, provenanceLine(c, facts), ""];
  if (p.sqft && p.ppsf && p.expectedPrice) {
    lines.push(`At ${money(p.ppsf)} per sq ft, ${p.sqft.toLocaleString("en-US")} sq ft would typically close around ${money(p.expectedPrice)}.`);
  } else if (p.medianPrice) {
    lines.push(`The median sale was ${money(p.medianPrice)}${p.p25 != null && p.p75 != null ? `, with half the sales between ${money(p.p25)} and ${money(p.p75)}` : ""}.`);
  }
  if (p.deltaPct != null) {
    const abs = Math.abs(p.deltaPct).toFixed(1);
    const read =
      Math.abs(p.deltaPct) <= 5
        ? `${money(p.targetPrice)} is within ${abs}% of that, in line with what similar homes actually sold for.`
        : p.deltaPct > 0
          ? `${money(p.targetPrice)} is ${abs}% above what similar homes actually sold for, so there may be room to negotiate.`
          : `${money(p.targetPrice)} is ${abs}% below what similar homes actually sold for, so expect competition if it is listed that low.`;
    lines.push(read);
  }
  if (p.n < LOW_VOLUME_SALES) lines.push("", `Only ${p.n} comparable ${salesWord(p.n)}, so this is a rough check.`);
  lines.push("", `Say "what sold recently in ${c.city}" to see the comparable sales.`);
  return lines.join("\n");
}

export function renderComps(facts: MarketFacts, page = 1): string {
  const c = facts.cities[0]!;
  const comps = facts.comps ?? [];
  const segment = facts.segmentLabel ? ` (${facts.segmentLabel})` : "";
  if (!comps.length) return `I don't have recent closed sales${segment} for ${c.city}${facts.window.explicit ? ` in ${facts.window.label}` : ""}.`;
  const heading = page > 1 ? `*More sales in ${c.city}${segment}*` : `*Recent sales in ${c.city}${segment}*`;
  // Numbered so "#2" opens the sale (ADR-0007); the ids in the focus are `sold:<ListingKey>`.
  return [heading, ...comps.map((c, i) => `#${i + 1} ${formatSoldComp(c)}`), "", 'Say "#2" for a sale\'s details, "more" for older sales, or "how\'s the market there" for the summary.'].join("\n");
}

export function renderMarketFacts(facts: MarketFacts): string {
  if (facts.kind === "snapshot" && facts.depth === "brief") return renderBrief(facts);
  switch (facts.kind) {
    case "types":
      return renderTypes(facts);
    case "comparison":
      return renderComparison(facts);
    case "ranking":
      return renderRanking(facts);
    case "price_check":
      return renderPriceCheck(facts);
    case "comps":
      return renderComps(facts);
    default:
      return renderSnapshot(facts);
  }
}

export function provenanceFromFacts(facts: MarketFacts): string[] {
  const lines: string[] = [];
  for (const c of facts.cities) {
    lines.push(`Closed residential sales for ${c.city}${facts.segmentLabel ? ` (${facts.segmentLabel})` : ""}${c.first ? `, ${c.first} to ${c.last}` : ""} (${c.n.toLocaleString("en-US")} sales).`);
  }
  if (facts.ranking) lines.push(`Cities ranked by ${METRICS[facts.ranking.by].label}, ${facts.ranking.order === "asc" ? "lowest" : "highest"} first, requiring at least ${facts.ranking.minSales} sales each.`);
  lines.push(`Window: ${facts.window.start} to ${facts.window.end}; the data is a historical snapshot ending ${facts.window.dataThrough}, so windows are measured back from that date, not from today.`);
  lines.push("Verdict rule: seller's market when sale-to-list is at least 101%, or at least 100% with homes under contract in under 20 days; buyer-friendly when sale-to-list is under 98% or days on market exceed 45; otherwise balanced. Fewer than 10 sales gives no verdict.");
  lines.push("Price per sq ft is the average over sales of each sale's close price divided by its living area (sales with no living area excluded). Sale-to-list uses the final list price. Days on market counts listing to accepted contract.");
  const used = facts.requestedMetrics.length ? facts.requestedMetrics : (["median_price", "ppsf", "dom", "sale_to_list", "trend"] as MetricId[]);
  for (const id of used) lines.push(`${METRICS[id].label}: ${METRICS[id].definition}`);
  if (facts.kind === "types") lines.push("Each property type is aggregated separately (PropertySubType); the combined line mixes them all.");
  for (const c of facts.cities) {
    if (c.momentum) lines.push(`${c.label ?? c.city}: ${c.momentum.recentLabel} vs ${c.momentum.priorLabel}, complete months only, weighted by sales (${c.momentum.sales[1]} vs ${c.momentum.sales[0]} sales).`);
    if (c.trend) lines.push(`${c.city} trend compares ${c.trend.recentLabel} with ${c.trend.priorLabel}, weighting each month by its sales (${c.trend.changePct.toFixed(1)}%).`);
    else if (used.includes("trend")) lines.push(`${c.city}: no trend quoted, fewer than 20 sales in a comparison window or too few complete months.`);
    if (c.flags.includes("partial_last_month_dropped")) lines.push("The final partial month is excluded from the trend.");
    if (c.flags.includes("low_volume")) lines.push(`${c.city}: fewer than ${LOW_VOLUME_SALES} sales, so no market verdict is given.`);
  }
  if (facts.priceCheck) lines.push("Price check: the target is compared with the segment's average price per sq ft times its size (or the segment median when no size was given).");
  return lines;
}
