// Deterministic rendering of a MarketFacts record for WhatsApp.

import { LOW_VOLUME_SALES, SIGNAL_BANDS, type CityFacts, type MarketFacts, type MarketSignal, type MarketVerdict } from "../agents/market-analytics/facts.js";
import type { ListingSample } from "../data/sold.js";
import { formatMetricValue, METRICS, type MetricId } from "../agents/market-analytics/metrics.js";
import { median, monthLabel } from "../agents/market-analytics/trend.js";
import { followUp, type FollowUp, type ReplyAction } from "./follow-up.js";
import type { MarketKpi, MarketMonth, MarketPanelView } from "./reply-view.js";
import { formatSoldComp } from "./property-cards.js";
import { dateRange, formatDate, money, trendSentence } from "./market-summary.js";

/** How each closed-sale signal reads in a sentence (D59). */
function signalPhrase(sig: MarketSignal): string {
  const v = Math.round(sig.value * 10) / 10;
  switch (sig.id) {
    case "sale_to_list":
      return `sellers got ${v}% of list price on average`;
    case "median_dom":
      return `half the homes went under contract within ${Math.round(sig.value)} ${Math.round(sig.value) === 1 ? "day" : "days"}`;
    case "over_asking":
      return `${Math.round(sig.value)}% sold above asking`;
    case "price_cut":
      return `${Math.round(sig.value)}% had a price cut before selling`;
  }
}

function listOf(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const SIGNAL_NAMES: Record<MarketSignal["id"], string> = {
  sale_to_list: "sale-to-list",
  median_dom: "days to contract",
  over_asking: "the share over asking",
  price_cut: "the share with a price cut",
};

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Short label for a comparison line or the brief. */
export function verdictLabel(v: MarketVerdict): string {
  return {
    seller: "a seller's market",
    leans_seller: "leaning toward sellers",
    balanced: "balanced",
    leans_buyer: "leaning toward buyers",
    buyer: "buyer-friendly",
    mixed: "mixed: some signals favor sellers, others buyers",
  }[v];
}

/**
 * D59: the reading, after the numbers and marked as mine. Every label names the signals behind it, and
 * "balanced" is only said when every signal sits in its middle band.
 */
export function marketRead(c: CityFacts, numbersShown = false): string | null {
  const v = c.verdict;
  const signals = c.signals ?? [];
  if (!v || !signals.length) return null;
  const by = (lean: MarketSignal["lean"]) => signals.filter((s) => s.lean === lean).map(signalPhrase);
  const seller = by("seller");
  const buyer = by("buyer");
  const middle = by("middle");
  // When the numbers were just given, the middle signals are named, not repeated.
  const middleNames = signals.filter((s) => s.lean === "middle").map((s) => SIGNAL_NAMES[s.id]);
  const rest = middle.length ? (numbersShown ? ` ${capitalize(listOf(middleNames))} ${middle.length === 1 ? "is" : "are"} in the middle.` : ` The other ${middle.length === 1 ? "signal is" : "signals are"} in the middle (${listOf(middle)}).`) : "";
  switch (v) {
    case "seller":
      return `${c.city} looks like a seller's market: ${listOf(seller)}.${rest} Expect competition for well-priced homes.`;
    case "buyer":
      return `${c.city} looks buyer-friendly: ${listOf(buyer)}.${rest} There is room to negotiate on price.`;
    case "leans_seller":
      return `${c.city} leans toward sellers: ${listOf(seller)}.${rest} It isn't a clear seller's market.`;
    case "leans_buyer":
      return `${c.city} leans toward buyers: ${listOf(buyer)}.${rest} It isn't a clear buyer's market.`;
    case "mixed":
      return `Mixed signals in ${c.city}: ${listOf(seller)}, pointing to competition, while ${listOf(buyer)}, pointing to room to negotiate. It depends on the home.`;
    case "balanced":
      return numbersShown ? `${c.city} looks balanced: none of the signals is at either extreme.` : `${c.city} looks balanced: no signal is at either extreme (${listOf(middle)}).`;
  }
}

/** D60: supply can't be measured from this feed; say so with the reason instead of quoting a count. */
export function supplyUnavailable(sample: ListingSample | null | undefined): string {
  const feed = sample && sample.count
    ? `the listing feed here is a sample of ${sample.count.toLocaleString("en-US")} active ${sample.count === 1 ? "listing" : "listings"} statewide${sample.firstListed && sample.lastListed ? `, listed ${formatDate(sample.firstListed, true)} to ${formatDate(sample.lastListed, true)}` : ""}`
    : "the listing feed here is only a small sample of active listings";
  return `Unavailable: I can't measure supply (active inventory, months of supply, pending sales, or new listings), because ${feed}, so it can't be set against these sales.`;
}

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

/** Why a snapshot has no price trend: a filtered segment never gets one; otherwise the months are too thin. */
function noTrendReason(facts: MarketFacts): string {
  if (facts.flags.includes("trend_unavailable")) return "The price trend is unavailable right now (the calculation did not run), so no monthly figures are shown.";
  return facts.segmentLabel
    ? "No price trend is computed for a filtered set of homes, so the monthly figures are context only."
    : "There aren't enough sales per month yet to call a reliable price trend.";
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
        ? "That suggests softer conditions, but it doesn't mean every home lost value: the mix of homes sold can move the average."
        : c.trend.direction === "up"
          ? "That suggests firmer conditions, but it doesn't mean every home gained value: the mix of homes sold can move the average."
          : "A flat average doesn't mean nothing moved: the mix of homes sold can move it either way, so ask me to compare condos and houses.",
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
  if ((c.verdict === "seller" || c.verdict === "leans_seller") && t.direction === "down") {
    return ` One caution: sellers are still getting close to asking, but average sale prices fell ${pctText} from ${t.priorLabel} to ${t.recentLabel}. That can mean smaller or cheaper homes made up more of the sales, or that asking prices came down first; it is not proof that homes lost value.`;
  }
  if ((c.verdict === "buyer" || c.verdict === "leans_buyer") && t.direction === "up") {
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
  // D59: the headline is the same reading the snapshot gives; month-to-month change is supporting evidence only.
  if (c.n < LOW_VOLUME_SALES) {
    lines.push(`*Not enough sales in ${c.city} to call it either way* (${c.n.toLocaleString("en-US")} ${salesWord(c.n)}).`);
  } else if (!c.verdict || !marketRead(c)) {
    lines.push(`*Not enough evidence to call ${c.city} either way:* fewer than three of the four market signals are available.`);
  } else {
    lines.push(`*My read:* ${marketRead(c)}${mixedSignals(c)}`);
  }
  if (c.n >= LOW_VOLUME_SALES && m && m.dom[0] != null && m.dom[1] != null && m.saleToList[0] != null && m.saleToList[1] != null) {
    const slower = m.dom[1] > m.dom[0] + 1;
    const faster = m.dom[1] < m.dom[0] - 1;
    const lessOfAsk = m.saleToList[1] < m.saleToList[0] - 0.3;
    const moreOfAsk = m.saleToList[1] > m.saleToList[0] + 0.3;
    const buyerSignals = Number(slower) + Number(lessOfAsk);
    const sellerSignals = Number(faster) + Number(moreOfAsk);
    const headline =
      buyerSignals > sellerSignals
        ? `Compared with ${m.priorLabel}, conditions moved toward buyers`
        : sellerSignals > buyerSignals
          ? `Compared with ${m.priorLabel}, conditions moved toward sellers`
          : `Compared with ${m.priorLabel}, conditions look much the same`;
    const evidence = [
      `sales take ${slower ? "longer" : faster ? "less time" : "about as long"} (${days(m.dom[1])} vs ${days(m.dom[0])})`,
      `sellers accept ${lessOfAsk ? "a smaller" : moreOfAsk ? "a larger" : "about the same"} share of asking (${pct(m.saleToList[1])} vs ${pct(m.saleToList[0])})`,
      `${m.sales[1] > m.sales[0] ? "more" : m.sales[1] < m.sales[0] ? "fewer" : "as many"} homes sold (${m.sales[1].toLocaleString("en-US")} vs ${m.sales[0].toLocaleString("en-US")})`,
    ];
    lines.push(`${headline} (averages): ${evidence.join(", ")}.`);
    if (m.avgPrice[0] && m.avgPrice[1]) {
      const change = ((m.avgPrice[1] - m.avgPrice[0]) / m.avgPrice[0]) * 100;
      if (Math.abs(change) >= 1.5 && ((buyerSignals > sellerSignals) !== change < 0)) {
        lines.push(`Note the mixed signal: average sale prices ${change < 0 ? "fell" : "rose"} ${Math.abs(change).toFixed(1)}% over the same months, which can reflect which homes sold rather than value.`);
      }
    }
  }
  lines.push("", `${c.n.toLocaleString("en-US")} closed sales (sale prices)${dateRange(c.first, c.last)}, data through ${formatDate(facts.window.dataThrough, true)}.`);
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
      `${c.label ?? c.city}: ${c.n.toLocaleString("en-US")} ${salesWord(c.n)}, median ${money(c.metrics.median_price ?? 0)}${c.metrics.dom != null ? `, ${days(c.metrics.dom)} on market` : ""}; average (mean) sale price ${priceMove(c.momentum)}.`,
    );
  }
  if (combined) {
    lines.push("", `All types combined: ${combined.n.toLocaleString("en-US")} ${salesWord(combined.n)}, median ${money(combined.metrics.median_price ?? 0)}; average (mean) sale price ${priceMove(combined.momentum)}.`);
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
    case "dom": {
      // D61: the median leads; a few slow sales pull the average up.
      const median = c.metrics.median_dom;
      const quick = c.metrics.quick_sale_share;
      // The two-week share only adds something when the median is not itself about two weeks.
      const quickText = quick != null && (median == null || Math.abs(median - 14) > 2) ? `; ${Math.round(quick)}% went under contract within two weeks` : "";
      if (median != null) return `Half the homes went under contract within ${Math.round(median)} ${Math.round(median) === 1 ? "day" : "days"} (median; the average was ${Math.round(v)} days, pulled ${v >= median ? "up" : "down"} by ${v >= median ? "slower" : "faster"} sales)${quickText}.`;
      return `They took ${Math.round(v)} ${Math.round(v) === 1 ? "day" : "days"} on average to go under contract${quickText}.`;
    }
    case "sale_to_list": {
      // Findings only; the reading comes once, after the numbers (D59).
      const over = c.metrics.over_asking_share;
      const cut = c.metrics.price_cut_share;
      const extra = [over != null ? `${Math.round(over)}% of sales closed above asking` : null, cut != null ? `${Math.round(cut)}% had a price cut first` : null].filter(Boolean);
      return `Sellers got ${v}% of list price on average${extra.length ? `; ${listOf(extra as string[])}` : ""}.`;
    }
    case "over_asking_share":
      return `${v}% of sales closed above the asking price.`;
    case "sold_count":
      return `${v.toLocaleString("en-US")} residential ${salesWord(v)} closed in the window.`;
    case "inventory":
      return null;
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
    // Re-review N2: a flag says what the month is, not that the trend left it out (only edge months are left out).
    "*Month by month* (average sale price; a marked month is partial or has too few sales to read on its own)",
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
    sentences.push(noTrendReason(facts));
  }
  if (targeted.includes("trend")) sentences.push(...trendContext(c));
  if (facts.requestedMetrics.includes("inventory")) sentences.push(supplyUnavailable(facts.listingSample));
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
  } else if (c.verdict && (!targeted.length || facts.depth === "analysis") && marketRead(c)) {
    const shown = quickOrder.includes("dom") && quickOrder.includes("sale_to_list");
    lines.push("", `*My read:* ${marketRead(c, shown)}${mixedSignals(c)}`);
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
    // D61: days on market compares medians when every city has one.
    const medianDom = id === "dom" && cities.every((c) => c.metrics.median_dom != null);
    const values = cities.map((c) => ({ city: c.city, value: id === "trend" ? (c.trend ? c.trend.changePct : null) : medianDom ? c.metrics.median_dom! : c.metrics[id] ?? null }));
    if (values.every((v) => v.value == null)) continue;
    const parts = values.map((v) => `${v.city} ${id === "trend" && v.value != null ? `${v.value > 0 ? "+" : ""}${v.value.toFixed(1)}%` : formatMetricValue(id, v.value)}`);
    const [a, b] = values;
    let diff = "";
    if (a?.value != null && b?.value != null && values.length === 2 && id !== "trend") {
      const pct = ((a.value - b.value) / Math.abs(b.value)) * 100;
      diff = Math.abs(pct) < 1 ? " (about the same)" : ` (${a.city} ${pct > 0 ? "higher" : "lower"} by ${Math.abs(pct).toFixed(0)}%)`;
    }
    lines.push(`${METRICS[id].label.charAt(0).toUpperCase() + METRICS[id].label.slice(1)}${medianDom ? " (median)" : ""}: ${parts.join(" | ")}${diff}`);
  }
  const verdicts = cities.filter((c) => c.verdict).map((c) => `${c.city} reads as ${verdictLabel(c.verdict!)}`);
  if (verdicts.length) lines.push("", `My read, from sale-to-list, median days to contract, share over asking, and share with a price cut: ${verdicts.join("; ")}.`);
  const low = cities.filter((c) => c.n > 0 && c.n < LOW_VOLUME_SALES).map((c) => c.city);
  if (low.length) lines.push("", `Fewer than ${LOW_VOLUME_SALES} sales in ${low.join(" and ")}, so treat those numbers as rough.`);
  const note = dataNote(facts);
  if (note) lines.push("", note);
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
  return lines.join("\n");
}

export function renderComps(facts: MarketFacts, page = 1): string {
  const c = facts.cities[0]!;
  const comps = facts.comps ?? [];
  const segment = facts.segmentLabel ? ` (${facts.segmentLabel})` : "";
  const set = facts.compSet;
  if (set) {
    if (!comps.length) return `I found no closed sales like ${set.label} (${set.criteria}).`;
    return [
      `*Sales most like ${set.label}*`,
      `Matched on: ${set.criteria}. Sale prices, ${set.nearest === false ? "newest" : "nearest"} first.${set.enough ? "" : ` Only ${comps.length}, too few to judge an asking price.`}`,
      ...comps.map((comp, i) => `#${i + 1} ${formatSoldComp(comp)} (${set.differences[i] ?? ""})`),
      "",
      `Source: MLS closed sales${set.dataThrough ? `, data through ${formatDate(set.dataThrough, true)}` : ""}. The numbers now point to these sales, not the homes listed earlier.`,
    ].join("\n");
  }
  if (!comps.length) return `I don't have recent closed sales${segment} for ${c.city}${facts.window.explicit ? ` in ${facts.window.label}` : ""}.`;
  const heading = page > 1 ? `*More sales in ${c.city}${segment}*` : `*Recent sales in ${c.city}${segment}*`;
  // Numbered so "#2" opens the sale (ADR-0007); the ids in the focus are `sold:<ListingKey>`.
  return [heading, ...comps.map((c, i) => `#${i + 1} ${formatSoldComp(c)}`)].join("\n");
}

/**
 * D144: the dated monthly observations a chart may draw, by the rule the trend itself uses (summarizeTrend): months
 * with sales, without the partial month the data ends in, without a first month the window starts part-way through,
 * and without thin edge months (under a quarter of the median month). A thin month inside the range is kept for the
 * table but flagged, so it is never drawn as a point. Below LOW_VOLUME_SALES sales there are no months to chart.
 */
export function chartMonths(c: CityFacts, dataThrough: string, windowStart?: string): MarketMonth[] {
  if (c.n < LOW_VOLUME_SALES) return [];
  let rows = c.months.filter((m) => m.soldCount > 0 && m.avgPrice != null);
  if (Number(dataThrough.slice(8, 10)) < 28) rows = rows.filter((m) => m.month !== dataThrough.slice(0, 7));
  // Monthly rows from the sales table start on the window's first day; a window that starts mid-month makes that month partial.
  if (windowStart && Number(windowStart.slice(8, 10)) > 1) rows = rows.filter((m) => m.month !== windowStart.slice(0, 7));
  const typical = rows.length ? median(rows.map((m) => m.soldCount)) : 0;
  while (rows.length && rows[0]!.soldCount < typical * 0.25) rows = rows.slice(1);
  while (rows.length && rows[rows.length - 1]!.soldCount < typical * 0.25) rows = rows.slice(0, -1);
  return rows.map((m) => ({
    ...(m.soldCount < typical * 0.25 ? { thin: true } : {}),
    month: m.month,
    label: `${monthLabel(m.month)} ${m.month.slice(0, 4)}`,
    sales: m.soldCount,
    avgPrice: Math.round(m.avgPrice!),
    avgPpsf: m.avgPricePerSqft != null ? Math.round(m.avgPricePerSqft) : null,
    avgDom: m.avgDom != null ? Math.round(m.avgDom) : null,
  }));
}

/**
 * D138/D145: the one-city snapshot as a panel for the web: the scope above the KPIs, the KPIs, the complete months,
 * and the mean comparison apart from the median. Built only for the plain snapshot the text covers in the same
 * terms; a targeted, brief, comparison, or thin answer stays text.
 */
export function marketPanelView(facts: MarketFacts): MarketPanelView | null {
  if (facts.kind !== "snapshot" || facts.depth === "brief" || facts.cities.length !== 1 || facts.requestedMetrics.length) return null;
  const c = facts.cities[0]!;
  if (c.n < 2) return null;
  const m = c.metrics;
  const join = (parts: Array<string | null | false | undefined>) => parts.filter((p): p is string => Boolean(p)).join(" · ") || undefined;
  const unavailable = "Unavailable";
  // Shares are whole percents and ratios one decimal, exactly as the text writes them.
  const kpis: MarketKpi[] = [
    {
      label: "Median sale price",
      value: m.median_price != null ? money(m.median_price) : unavailable,
      detail: join([m.avg_price != null && `Average ${money(m.avg_price)}`, m.ppsf != null && `average ${money(m.ppsf)} per sq ft`]),
    },
    {
      label: "Median days to contract",
      value: m.median_dom != null ? days(m.median_dom) : unavailable,
      detail: join([m.dom != null && `Average ${days(m.dom)}`, m.quick_sale_share != null && `${Math.round(m.quick_sale_share)}% under contract within two weeks`]),
    },
    {
      label: "Mean sale-to-list ratio",
      value: m.sale_to_list != null ? pct(m.sale_to_list) : unavailable,
      detail: join([m.over_asking_share != null && `${Math.round(m.over_asking_share)}% of sales closed above asking`]),
    },
    {
      label: "Price-cut share",
      value: m.price_cut_share != null ? `${Math.round(m.price_cut_share)}%` : unavailable,
      detail: m.price_cut_share != null ? "Had a price cut before selling" : undefined,
    },
  ].map((k) => (k.detail ? k : { label: k.label, value: k.value }));
  const t = c.trend;
  const segment = facts.segmentLabel ? ` ${facts.segmentLabel}` : "";
  const notes = [
    dataNote(facts),
    ...(["median_price", "ppsf", "dom", "sale_to_list"] as MetricId[]).map((id) => caution(c, id)),
    c.n < LOW_VOLUME_SALES ? `With only ${c.n} ${salesWord(c.n)}, treat these numbers as a rough guide rather than a market read.` : null,
    !t && c.n >= LOW_VOLUME_SALES ? noTrendReason(facts) : null,
  ].filter((n): n is string => Boolean(n));
  const read = c.n >= LOW_VOLUME_SALES && c.verdict ? marketRead(c, true) : null;
  return {
    kind: "marketPanel",
    title: `${c.label ?? c.city} market snapshot`,
    city: c.city,
    scope: `${c.n.toLocaleString("en-US")} closed residential${segment} ${salesWord(c.n)} (sale prices, not asking prices)${dateRange(c.first, c.last)} · data through ${formatDate(facts.window.dataThrough, true)}`,
    kpis,
    // The Python trend reads whole months from the 1st; the monthly table (a segment) starts at the window's first day.
    months: chartMonths(c, facts.window.dataThrough, c.trend ? undefined : facts.window.start),
    ...(facts.flags.includes("trend_unavailable") ? { chartUnavailable: true } : {}),
    ...(t && t.priorAvg != null && t.recentSales != null && t.priorSales != null
      ? { meanChange: { direction: t.direction, pct: Number(Math.abs(t.changePct).toFixed(1)), recentLabel: t.recentLabel, priorLabel: t.priorLabel, recentAvg: Math.round(t.recentAvg), priorAvg: Math.round(t.priorAvg), recentSales: t.recentSales, priorSales: t.priorSales } }
      : {}),
    ...(read ? { read: `${read}${mixedSignals(c)}` } : {}),
    ...(c.verdict && c.n >= LOW_VOLUME_SALES ? { verdict: capitalize(verdictLabel(c.verdict)) } : {}),
    notes,
  };
}

/**
 * The invitation that closes a market reply (D139), apart from the rendered text: a line on WhatsApp, buttons
 * on the web. "Why?" has no button because the web shows the same provenance in its source disclosure.
 */
export function marketFollowUp(facts: MarketFacts): FollowUp | undefined {
  const c = facts.cities[0];
  if (facts.kind === "comps") {
    if (!facts.comps?.length) return undefined;
    const open: ReplyAction = { label: "Open sale #1", message: "#1" };
    if (facts.compSet) return followUp('Say "#2" for a sale\'s details.', [open]);
    return followUp('Say "#2" for a sale\'s details, "more" for older sales, or "how\'s the market there" for the summary.', [
      open,
      { label: "Older sales", message: "more" },
      { label: "Market summary", message: "how's the market there" },
    ]);
  }
  if (facts.kind === "price_check") {
    if (!c || !facts.priceCheck?.n) return undefined;
    return followUp(`Say "what sold recently in ${c.city}" to see the comparable sales.`, [{ label: `Recent sales in ${c.city}`, message: `what sold recently in ${c.city}` }]);
  }
  if (facts.kind === "comparison") return followUp('Say "why?" for how these are computed, or name a third city.', [], "Name a third city to add it to the comparison.");
  if (facts.kind === "snapshot" && facts.depth === "brief" && c && c.n > 0) {
    return followUp('Say "why?" for the numbers or "full analysis" for everything.', [{ label: "Full analysis", message: "full analysis" }]);
  }
  return undefined;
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
  lines.push(
    `Market reading: four closed-sale signals, each read against its own band (${Object.values(SIGNAL_BANDS).map((b) => b.rule).join("; ")}). Three or more pointing one way, none the other, gives a seller's or buyer-friendly market; one or two one way with the rest in the middle "leans"; signals both ways are "mixed"; every available signal (at least three) in the middle is balanced. Fewer than 10 sales or fewer than three signals gives no reading.`,
  );
  lines.push(supplyUnavailable(facts.listingSample));
  lines.push("Price per sq ft is the average over sales of each sale's close price divided by its living area (sales with no living area excluded). Sale-to-list uses the final list price. Days on market is the MLS figure (listing to accepted contract); the median is quoted first because a few slow sales pull the average up. Price cuts compare the original list price with the final one, among homes that sold.");
  const used = facts.requestedMetrics.length ? facts.requestedMetrics : (["median_price", "ppsf", "dom", "sale_to_list", "trend"] as MetricId[]);
  for (const id of used) lines.push(`${METRICS[id].label}: ${METRICS[id].definition}`);
  if (facts.kind === "types") lines.push("Each property type is aggregated separately (PropertySubType); the combined line mixes them all.");
  for (const c of facts.cities) {
    if (c.momentum) lines.push(`${c.label ?? c.city}: ${c.momentum.recentLabel} vs ${c.momentum.priorLabel}, complete months only, weighted by sales (${c.momentum.sales[1]} vs ${c.momentum.sales[0]} sales).`);
    if (c.trend) lines.push(`${c.city} trend compares ${c.trend.recentLabel} with ${c.trend.priorLabel}, weighting each month by its sales (${c.trend.changePct.toFixed(1)}%).`);
    else if (used.includes("trend")) lines.push(facts.segmentLabel ? `${c.city}: no trend quoted; no price trend is computed for a filtered set of homes.` : `${c.city}: no trend quoted, fewer than 20 sales in a comparison window or too few complete months.`);
    if (c.flags.includes("partial_last_month_dropped")) lines.push("The final partial month is excluded from the trend.");
    if (c.flags.includes("low_volume")) lines.push(`${c.city}: fewer than ${LOW_VOLUME_SALES} sales, so no market verdict is given.`);
  }
  if (facts.priceCheck) lines.push("Price check: the target is compared with the segment's average price per sq ft times its size (or the segment median when no size was given).");
  return lines;
}
