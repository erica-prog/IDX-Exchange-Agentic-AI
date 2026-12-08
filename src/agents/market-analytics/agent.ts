// Market questions answered from closed sales. The agent computes a facts
// record first; the reply is rendered from the facts, never the other way round.

import {
  getCityRanking,
  getComps,
  getMarketStats,
  getMonthlySeries,
  getSoldDataThrough,
  listSoldCities,
  windowEndingAt,
  type MarketAggregateRow,
  type MarketSegment,
  type MarketStats,
  type MarketWindow,
  type SoldComp,
} from "../../data/sold.js";
import { soldIdFor } from "../../data/sold-homes.js";
import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation, MarketQuestion } from "../../nlu/interpretation.js";
import { suggestCitiesFromMessage } from "../../nlu/location.js";
import { marketBriefView, marketFollowUp, marketPanelView, provenanceFromFacts, renderComps, renderMarketFacts } from "../../presentation/market-facts.js";
import { formatCityNotFound } from "../../presentation/market-summary.js";
import type { AgentReply } from "../property-search/agent.js";
import { closedRange, compDifference, findComparables, MIN_QUALIFIED_COMPS, type QualifiedCompsFn } from "./comparables.js";
import { cityFactsFrom, completeMonths, priceCheckFacts, rankingRows, type MarketFacts } from "./facts.js";
import { isMetricId, METRICS, RANKABLE, type MetricId } from "./metrics.js";
import { getPriceTrend } from "./python-bridge.js";
import type { PriceTrend } from "./trend.js";

export interface MarketDeps {
  dataThrough?: () => Promise<string>;
  stats?: (city: string, window: MarketWindow, segment?: MarketSegment) => Promise<MarketStats>;
  monthly?: (city: string, window: MarketWindow, segment?: MarketSegment) => Promise<MarketAggregateRow[]>;
  trend?: (city: string, months: number) => Promise<PriceTrend | null>;
  ranking?: typeof getCityRanking;
  comps?: (city: string, window: MarketWindow, options: { limit: number; beds?: number; type?: string; sqftRange?: [number, number] }) => Promise<SoldComp[]>;
  knownCities?: () => Promise<string[]>;
  qualifiedComps?: QualifiedCompsFn;
}

export const DEFAULT_WINDOW_MONTHS = 12;
export const RANKING_MIN_SALES = 30;

const TYPE_LABELS: Record<string, string> = {
  SingleFamilyResidence: "single-family",
  Condominium: "condo",
  Townhouse: "townhome",
  MultiFamily: "multifamily",
  Cabin: "cabin",
  ManufacturedOnLand: "manufactured-home",
};

export async function defaultTrend(city: string, months: number): Promise<PriceTrend | null> {
  try {
    return await getPriceTrend(city, months);
  } catch (error) {
    console.error("market: price trend unavailable:", error);
    return null;
  }
}

export function segmentFrom(question: MarketQuestion): MarketSegment | undefined {
  const s = question.scope.segment;
  if (!s) return undefined;
  const segment: MarketSegment = {};
  if (s.beds != null) segment.beds = s.beds;
  if (s.type) segment.type = s.type;
  if (s.minPrice != null) segment.minPrice = s.minPrice;
  if (s.maxPrice != null) segment.maxPrice = s.maxPrice;
  return Object.keys(segment).length ? segment : undefined;
}

export function segmentLabel(segment: MarketSegment | undefined, sqft?: number | null): string | null {
  if (!segment && !sqft) return null;
  const parts = [
    segment?.beds != null ? `${segment.beds}+ bed` : null,
    segment?.type ? TYPE_LABELS[segment.type] ?? segment.type : null,
    sqft ? `around ${sqft.toLocaleString("en-US")} sq ft` : null,
    segment?.minPrice != null && segment?.maxPrice != null
      ? `$${segment.minPrice.toLocaleString("en-US")}-$${segment.maxPrice.toLocaleString("en-US")}`
      : segment?.maxPrice != null
        ? `under $${segment.maxPrice.toLocaleString("en-US")}`
        : segment?.minPrice != null
          ? `over $${segment.minPrice.toLocaleString("en-US")}`
          : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}

function requestedMetrics(question: MarketQuestion): MetricId[] {
  return question.metrics.filter(isMetricId);
}

async function windowFor(question: MarketQuestion, deps: MarketDeps): Promise<MarketFacts["window"]> {
  const dataThrough = await (deps.dataThrough ?? getSoldDataThrough)();
  const months = question.scope.windowMonths ?? DEFAULT_WINDOW_MONTHS;
  const window = windowEndingAt(dataThrough, months);
  return { ...window, label: question.scope.windowLabel ?? `the last ${months} months`, dataThrough, explicit: question.scope.windowMonths != null };
}

export async function computeMarketFacts(question: MarketQuestion, city: string | null, deps: MarketDeps = {}): Promise<MarketFacts | null> {
  const window = await windowFor(question, deps);
  const segment = segmentFrom(question);
  const metrics = requestedMetrics(question);
  const stats = deps.stats ?? getMarketStats;
  // Re-review N3: the label names only filters the figures use; a size is applied by price checks and comps, which
  // label themselves, never by a snapshot.
  const base = { requestedMetrics: metrics, depth: question.depth, window, segmentLabel: segmentLabel(segment), flags: [] as string[] };

  if (question.ranking) {
    const by = isMetricId(question.ranking.by) && RANKABLE.has(question.ranking.by) ? question.ranking.by : "sold_count";
    const column = METRICS[by].column ?? "sold_count";
    const rows = await (deps.ranking ?? getCityRanking)(window, { by: column, order: question.ranking.order, limit: question.ranking.limit, minSales: RANKING_MIN_SALES }, segment);
    return { ...base, kind: "ranking", cities: [], ranking: { by, order: question.ranking.order, minSales: RANKING_MIN_SALES, rows: rankingRows(rows, by) } };
  }

  if (!city) return null;

  if (question.comparison === "types" && question.types?.length) {
    const monthlyOf = deps.monthly ?? getMonthlySeries;
    const labels: Record<string, string> = { Condominium: "Condos", SingleFamilyResidence: "Single-family homes", Townhouse: "Townhomes" };
    const slices = await Promise.all(
      question.types.map(async (type) => {
        const [s, m] = await Promise.all([stats(city, window, { ...(segment ?? {}), type }), monthlyOf(city, window, { ...(segment ?? {}), type })]);
        return { facts: cityFactsFrom(s, null, m, labels[type] ?? type, window.dataThrough), monthly: m };
      }),
    );
    const [allStats, allMonthly] = await Promise.all([stats(city, window, segment), monthlyOf(city, window, segment)]);
    const combined = cityFactsFrom(allStats, null, allMonthly, "All types", window.dataThrough);
    // Share of all sales for the first type, prior vs recent complete months.
    const all = completeMonths(allMonthly, window.dataThrough, window.start);
    const first = slices[0];
    if (combined.momentum && first) {
      const size = Math.min(2, Math.floor(all.length / 2));
      const recentMonths = new Set(all.slice(-size).map((m) => m.group));
      const priorMonths = new Set(all.slice(-2 * size, -size).map((m) => m.group));
      const sum = (rows: typeof allMonthly, keep: Set<string | null>) => rows.filter((r) => keep.has(r.group)).reduce((n, r) => n + r.soldCount, 0);
      const priorAll = sum(allMonthly, priorMonths);
      const recentAll = sum(allMonthly, recentMonths);
      if (priorAll && recentAll) {
        first.facts.share = { prior: Number(((sum(first.monthly, priorMonths) / priorAll) * 100).toFixed(1)), recent: Number(((sum(first.monthly, recentMonths) / recentAll) * 100).toFixed(1)) };
      }
    }
    return { ...base, kind: "types", cities: slices.map((s) => s.facts), combined };
  }

  if (question.comparison === "cities" && question.scope.cities.length >= 2) {
    const cities = await Promise.all(
      question.scope.cities.map(async (name) => {
        const [s, t] = await Promise.all([stats(name, window, segment), metrics.length === 0 || metrics.includes("trend") ? (deps.trend ?? defaultTrend)(name, window.months) : Promise.resolve(null)]);
        return { facts: cityFactsFrom(s, t), sample: s.listingSample ?? null };
      }),
    );
    return { ...base, kind: "comparison", cities: cities.map((c) => c.facts), listingSample: cities[0]?.sample ?? null, ...(question.leftOutCities?.length ? { leftOutCities: question.leftOutCities } : {}) };
  }

  if (question.targetPrice) {
    const sqftRange: [number, number] | undefined = question.sqft ? [Math.round(question.sqft * 0.8), Math.round(question.sqft * 1.2)] : undefined;
    const segmentForCheck: MarketSegment = { ...(segment ?? {}), ...(sqftRange ? { sqftRange } : {}) };
    const s = await stats(city, window, Object.keys(segmentForCheck).length ? segmentForCheck : undefined);
    const label = segmentLabel(segment, question.sqft) ?? "homes";
    return { ...base, kind: "price_check", segmentLabel: label, cities: [cityFactsFrom(s, null)], priceCheck: priceCheckFacts(question, s, label) };
  }

  const wantsTrend = metrics.length === 0 || metrics.includes("trend") || question.depth !== "quick";
  const wantsMonthly = question.depth !== "quick" || metrics.includes("trend") || Boolean(segment && wantsTrend);
  // Re-review N4: a trend that failed to run is "unavailable", not "too few sales".
  let trendFailed = false;
  const loadTrend = deps.trend ?? (async (c: string, m: number) => {
    try {
      return await getPriceTrend(c, m);
    } catch (error) {
      console.error("market: price trend unavailable:", error);
      trendFailed = true;
      return null;
    }
  });
  const [s, t, monthly] = await Promise.all([
    stats(city, window, segment),
    wantsTrend && !segment ? loadTrend(city, window.months) : Promise.resolve(null),
    wantsMonthly ? (deps.monthly ?? getMonthlySeries)(city, window, segment) : Promise.resolve([]),
  ]);
  const facts: MarketFacts = { ...base, kind: "snapshot", cities: [cityFactsFrom(s, t, monthly, undefined, window.dataThrough)], listingSample: s.listingSample ?? null };
  if (question.comparison === "periods") facts.flags.push("no_prior_year");
  if (trendFailed) facts.flags.push("trend_unavailable");
  return facts;
}

export async function marketAgent(session: UserSession, interp: Interpretation, deps: MarketDeps = {}): Promise<AgentReply> {
  const cities = await (deps.knownCities ?? listSoldCities)();
  const question: MarketQuestion = interp.market ?? { metrics: [], scope: { cities: [] }, depth: "quick" };
  const city = question.scope.cities[0] ?? session.discourse.focus?.city ?? session.city ?? null;

  if (!city && !question.ranking) {
    const suggestions = suggestCitiesFromMessage(interp.resolvedText, cities);
    return { reply: formatCityNotFound(suggestions), summary: "asked which city for market stats", provenance: [], pendingQuestion: "city" };
  }

  if (interp.intent === "comps" && city) {
    const window = await windowFor(question, deps);
    const segment = segmentFrom(question);
    const sqftRange: [number, number] | undefined = question.sqft ? [Math.round(question.sqft * 0.8), Math.round(question.sqft * 1.2)] : undefined;
    const subject = question.subject;
    const set = subject ? await findComparables(subject, window, deps.qualifiedComps) : null;
    const comps = set ? set.comps : await (deps.comps ?? getComps)(city, window, { limit: 5, ...(segment?.beds != null ? { beds: segment.beds } : {}), ...(segment?.type ? { type: segment.type } : {}), ...(sqftRange ? { sqftRange } : {}) });
    const facts: MarketFacts = {
      ...(set && subject ? { compSet: { label: subject.label, criteria: set.criteria, differences: set.comps.map((c) => compDifference(subject, c)), enough: set.enough, dataThrough: window.dataThrough, nearest: set.radiusMiles != null } } : {}),
      kind: "comps",
      requestedMetrics: [],
      depth: "quick",
      window,
      segmentLabel: segmentLabel(segment, question.sqft),
      cities: [{ city, n: comps.length, first: null, last: null, monthsCovered: 0, metrics: {}, trend: null, months: [], verdict: null, flags: [] }],
      comps,
      flags: [],
    };
    const focus: Focus = { kind: "comps", query: interp.resolvedText, city, itemIds: comps.map((c) => soldIdFor(c.listingKey)), page: 1, market: question };
    return {
      reply: renderComps(facts),
      summary: `showed ${comps.length} comps for ${city}`,
      focus,
      provenance: facts.compSet
        ? [`Comparable sales for ${facts.compSet.label}: ${facts.compSet.criteria}; nearest first, then newest${closedRange(comps, (d) => d) ? `, closed ${closedRange(comps, (d) => d)}` : ""} (sale prices; data through ${window.dataThrough}). At least ${MIN_QUALIFIED_COMPS} are needed before an asking price is judged.`]
        : [`The ${comps.length} most recent closed sales for ${city}${facts.segmentLabel ? ` (${facts.segmentLabel})` : ""}, newest first, within ${window.start} to ${window.end}.`],
      pendingQuestion: null,
      facts,
      ...withFollowUp(facts),
    };
  }

  const facts = await computeMarketFacts(question, city, deps);
  if (!facts) {
    return { reply: formatCityNotFound([]), summary: "asked which city for market stats", provenance: [], pendingQuestion: "city" };
  }
  let reply = renderMarketFacts(facts);
  if (facts.flags.includes("no_prior_year")) {
    const c = facts.cities[0]!;
    reply = `I only have sales from ${c.first ?? facts.window.start} to ${c.last ?? facts.window.end}, so I can't compare with a year ago. Here's the picture within that window.\n\n${reply}`;
  }
  const focusCity = city ?? facts.ranking?.rows[0]?.city;
  const focus: Focus = { kind: "market", query: interp.resolvedText, ...(focusCity ? { city: focusCity } : {}), itemIds: [], page: 1, market: question };
  return {
    reply,
    summary: facts.kind === "types" ? `condos vs houses for ${city}` : `${facts.kind} for ${facts.cities.map((c) => c.city).join(", ") || "cities"}`,
    focus,
    provenance: provenanceFromFacts(facts),
    pendingQuestion: null,
    facts,
    ...withFollowUp(facts),
  };
}

function withFollowUp(facts: MarketFacts): Pick<AgentReply, "followUp" | "view"> {
  const next = marketFollowUp(facts);
  // A "no prior year" note stays in the text only; the panel would hide it, so that reply keeps the text (D138).
  // F6: a comparison, condos vs houses, or a snapshot of named figures is a brief on the web (AC-U9).
  const view = facts.flags.includes("no_prior_year") ? null : (marketPanelView(facts) ?? marketBriefView(facts));
  return { ...(next ? { followUp: next } : {}), ...(view ? { view } : {}) };
}
