// Reads a monthly price series into a direction, weighting months by sales.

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
  /** AC-C8: the earlier mean and both sample sizes, so the comparison is stated in full. */
  priorAvg?: number;
  recentSales?: number;
  priorSales?: number;
}

// Below these, month-to-month swings are mostly noise from a handful of sales.
export const MIN_SALES_PER_TREND_WINDOW = 20;
const FLAT_TREND_PCT = 1.5;
const THIN_EDGE_MONTH_RATIO = 0.25;

export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthLabel(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? month;
}

function rangeLabel(months: TrendMonth[]): string {
  const first = monthLabel(months[0]!.month);
  const last = monthLabel(months[months.length - 1]!.month);
  return first === last ? first : `${first}-${last}`;
}

export function median(values: number[]): number {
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
    priorAvg: priorStats.avg,
    recentSales: recentStats.sales,
    priorSales: priorStats.sales,
  };
}
