// The facts record every market reply is rendered from. Numbers are computed
// here; the template renderer and the optional LLM narrator only read them.

import type { MarketAggregateRow, MarketStats, MarketWindow, SoldComp } from "../../data/sold.js";
import type { MarketQuestion } from "../../nlu/interpretation.js";
import { METRICS, type MetricId } from "./metrics.js";
import { monthLabel, summarizeTrend, type PriceTrend, type TrendMonth, type TrendReading } from "./trend.js";

export type MarketVerdict = "seller" | "balanced" | "buyer";

/** Recent complete months against the ones before them, for "cheaper?" and the brief verdict. */
export interface Momentum {
  recentLabel: string;
  priorLabel: string;
  avgPrice: [number | null, number | null];
  dom: [number | null, number | null];
  saleToList: [number | null, number | null];
  sales: [number, number];
}

export interface CityFacts {
  city: string;
  /** A segment label when this is one slice of a comparison ("condos"). */
  label?: string;
  n: number;
  first: string | null;
  last: string | null;
  monthsCovered: number;
  metrics: Partial<Record<MetricId, number | null>> & { p25?: number | null; p75?: number | null; min?: number | null; max?: number | null };
  trend: TrendReading | null;
  months: TrendMonth[];
  momentum?: Momentum | null;
  /** Share of all sales this slice accounted for, prior vs recent months (percent). */
  share?: { prior: number; recent: number };
  verdict: MarketVerdict | null;
  flags: string[];
}

export interface RankingRow {
  city: string;
  n: number;
  value: number | null;
}

export interface PriceCheckFacts {
  targetPrice: number;
  sqft: number | null;
  segmentLabel: string;
  n: number;
  medianPrice: number | null;
  ppsf: number | null;
  /** What the segment's price per sq ft implies for the target's size. */
  expectedPrice: number | null;
  deltaPct: number | null;
  p25: number | null;
  p75: number | null;
}

export interface MarketFacts {
  kind: "snapshot" | "comparison" | "ranking" | "price_check" | "comps" | "types";
  requestedMetrics: MetricId[];
  depth: "quick" | "analysis" | "brief";
  window: MarketWindow & { label: string; dataThrough: string; explicit: boolean };
  segmentLabel: string | null;
  cities: CityFacts[];
  ranking?: { by: MetricId; order: "asc" | "desc"; minSales: number; rows: RankingRow[] };
  priceCheck?: PriceCheckFacts;
  comps?: SoldComp[];
  /** All types together, for a by-type comparison. */
  combined?: CityFacts;
  flags: string[];
}

function weighted(rows: MarketAggregateRow[], pick: (r: MarketAggregateRow) => number | null): number | null {
  let total = 0;
  let n = 0;
  for (const r of rows) {
    const v = pick(r);
    if (v == null) continue;
    total += v * r.soldCount;
    n += r.soldCount;
  }
  return n ? total / n : null;
}

function rangeOf(rows: MarketAggregateRow[]): string {
  const first = monthLabel(rows[0]!.group ?? "");
  const last = monthLabel(rows[rows.length - 1]!.group ?? "");
  return first === last ? first : `${first}-${last}`;
}

/** Complete, non-thin months only: the partial last month and a one-sale first month would mislead. */
export function completeMonths(rows: MarketAggregateRow[], dataThrough?: string): MarketAggregateRow[] {
  let months = rows.filter((r) => r.group && r.soldCount > 0).sort((a, b) => (a.group! < b.group! ? -1 : 1));
  const throughMonth = dataThrough?.slice(0, 7);
  const throughDay = Number(dataThrough?.slice(8, 10) ?? 0);
  if (throughMonth && throughDay < 28) months = months.filter((m) => m.group !== throughMonth);
  const counts = months.map((m) => m.soldCount).sort((a, b) => a - b);
  const typical = counts.length ? counts[Math.floor(counts.length / 2)]! : 0;
  while (months.length && months[0]!.soldCount < typical * 0.25) months = months.slice(1);
  while (months.length && months[months.length - 1]!.soldCount < typical * 0.25) months = months.slice(0, -1);
  return months;
}

export function momentumFrom(rows: MarketAggregateRow[], dataThrough?: string): Momentum | null {
  const months = completeMonths(rows, dataThrough);
  if (months.length < 2) return null;
  const size = Math.min(2, Math.floor(months.length / 2));
  const recent = months.slice(-size);
  const prior = months.slice(-2 * size, -size);
  if (!prior.length) return null;
  const sales = (set: MarketAggregateRow[]) => set.reduce((sum, r) => sum + r.soldCount, 0);
  return {
    recentLabel: rangeOf(recent),
    priorLabel: rangeOf(prior),
    avgPrice: [weighted(prior, (r) => r.avgClosePrice), weighted(recent, (r) => r.avgClosePrice)],
    dom: [weighted(prior, (r) => r.avgDaysOnMarket), weighted(recent, (r) => r.avgDaysOnMarket)],
    saleToList: [weighted(prior, (r) => r.listToClosePct), weighted(recent, (r) => r.listToClosePct)],
    sales: [sales(prior), sales(recent)],
  };
}

export const LOW_VOLUME_SALES = 10;

export function verdictFor(row: Pick<MarketAggregateRow, "listToClosePct" | "avgDaysOnMarket" | "soldCount">): MarketVerdict | null {
  const ratio = row.listToClosePct;
  const dom = row.avgDaysOnMarket;
  if (ratio == null || dom == null || row.soldCount < LOW_VOLUME_SALES) return null;
  if (ratio >= 101 || (ratio >= 100 && dom < 20)) return "seller";
  if (ratio < 98 || dom > 45) return "buyer";
  return "balanced";
}

export function cityFactsFrom(stats: MarketStats, trend: PriceTrend | null, monthly: MarketAggregateRow[] = [], label?: string, dataThrough?: string): CityFacts {
  const reading = summarizeTrend(trend);
  const flags: string[] = [];
  if (stats.soldCount === 0) flags.push("no_sales");
  else if (stats.soldCount < LOW_VOLUME_SALES) flags.push("low_volume");
  if (trend?.dataThrough && Number(trend.dataThrough.slice(8, 10)) < 28) flags.push("partial_last_month_dropped");
  if (stats.soldCount >= LOW_VOLUME_SALES && !reading) flags.push("trend_unreliable");
  const months: TrendMonth[] =
    trend?.months ??
    monthly.map((m) => ({
      month: m.group ?? "",
      soldCount: m.soldCount,
      avgPrice: m.avgClosePrice,
      avgPricePerSqft: m.avgPricePerSqft,
      avgDom: m.avgDaysOnMarket,
      priceChangePct: null,
    }));
  const momentum = monthly.length ? momentumFrom(monthly, dataThrough ?? trend?.dataThrough ?? undefined) : null;
  return {
    city: stats.city,
    ...(label ? { label } : {}),
    n: stats.soldCount,
    first: stats.firstCloseDate,
    last: stats.lastCloseDate,
    monthsCovered: stats.monthsCovered,
    metrics: {
      median_price: stats.quantiles.p50,
      avg_price: stats.avgClosePrice,
      ppsf: stats.avgPricePerSqft,
      dom: stats.avgDaysOnMarket,
      sale_to_list: stats.listToClosePct,
      over_asking_share: stats.overAskingPct,
      sold_count: stats.soldCount,
      inventory: stats.activeListings,
      trend: reading ? Number(reading.changePct.toFixed(1)) : null,
      p25: stats.quantiles.p25,
      p75: stats.quantiles.p75,
      min: stats.quantiles.min,
      max: stats.quantiles.max,
    },
    trend: reading,
    months,
    momentum,
    verdict: verdictFor(stats),
    flags,
  };
}

export function rankingRows(rows: MarketAggregateRow[], by: MetricId): RankingRow[] {
  const column = METRICS[by].column;
  return rows.map((row) => ({
    city: row.city ?? row.group ?? "",
    n: row.soldCount,
    value: column ? ((row as unknown as Record<string, unknown>)[camel(column)] as number | null) : null,
  }));
}

function camel(column: string): string {
  const map: Record<string, keyof MarketAggregateRow> = {
    sold_count: "soldCount",
    avg_close_price: "avgClosePrice",
    p50: "avgClosePrice",
    avg_price_per_sqft: "avgPricePerSqft",
    avg_dom: "avgDaysOnMarket",
    list_to_close_pct: "listToClosePct",
    over_asking_pct: "overAskingPct",
  };
  return map[column] ?? column;
}

export function priceCheckFacts(question: MarketQuestion, stats: MarketStats, segmentLabel: string): PriceCheckFacts {
  const target = question.targetPrice ?? 0;
  const sqft = question.sqft ?? null;
  const ppsf = stats.avgPricePerSqft;
  const expected = sqft && ppsf ? Math.round(sqft * ppsf) : stats.quantiles.p50;
  const deltaPct = expected ? Number((((target - expected) / expected) * 100).toFixed(1)) : null;
  return {
    targetPrice: target,
    sqft,
    segmentLabel,
    n: stats.soldCount,
    medianPrice: stats.quantiles.p50,
    ppsf,
    expectedPrice: expected,
    deltaPct,
    p25: stats.quantiles.p25,
    p75: stats.quantiles.p75,
  };
}

/** Every number a narrator may quote, flattened for the grounding check. */
export function factNumbers(facts: MarketFacts): number[] {
  const out: number[] = [];
  const push = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  };
  for (const c of [...facts.cities, ...(facts.combined ? [facts.combined] : [])]) {
    push(c.n);
    for (const v of Object.values(c.metrics)) push(v);
    if (c.trend) push(Number(c.trend.changePct.toFixed(1)));
    if (c.momentum) {
      for (const pair of [c.momentum.avgPrice, c.momentum.dom, c.momentum.saleToList, c.momentum.sales]) {
        push(pair[0]);
        push(pair[1]);
      }
    }
    if (c.share) {
      push(c.share.prior);
      push(c.share.recent);
    }
    for (const m of c.months) {
      push(m.soldCount);
      push(m.avgPrice);
      push(m.avgPricePerSqft);
      push(m.avgDom);
    }
  }
  for (const r of facts.ranking?.rows ?? []) {
    push(r.n);
    push(r.value);
  }
  if (facts.priceCheck) for (const v of Object.values(facts.priceCheck)) push(v);
  for (const comp of facts.comps ?? []) {
    push(comp.closePrice);
    push(comp.livingArea);
    push(comp.pricePerSqft);
    push(comp.daysOnMarket);
  }
  push(facts.window.months);
  return out;
}
