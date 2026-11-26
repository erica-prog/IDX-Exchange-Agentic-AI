// Typed, parameterized access to california_sold (closed transactions).

import type { RowDataPacket } from "mysql2/promise";

import { getPool } from "./db.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, toNumberOrNull, type BuiltQuery } from "./listings.js";

export const DEFAULT_WINDOW_MONTHS = 12;

// CloseDate is a 'YYYY-MM-DD' VARCHAR, so it is compared as a formatted string.
// The upper bound drops the handful of mistyped future-dated sales (up to 2072).
const CLOSE_DATE_WINDOW = `CloseDate >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? MONTH), '%Y-%m-%d')
    AND CloseDate <= DATE_FORMAT(CURDATE(), '%Y-%m-%d')`;

export const CITY_MARKET_SUMMARY_SQL = `SELECT
    City,
    COUNT(*) AS sold_count,
    ROUND(AVG(ClosePrice), 0) AS avg_close_price,
    ROUND(AVG(ClosePrice / NULLIF(LivingArea,0)),0) AS avg_price_per_sqft,
    ROUND(AVG(DaysOnMarket), 1) AS avg_dom,
    ROUND(AVG(ClosePrice / NULLIF(ListPrice,0)) * 100, 1) AS list_to_close_pct
  FROM california_sold
  WHERE PropertyType = 'Residential'
    AND CloseDate >= DATE_SUB(CURDATE(), INTERVAL 12 MONTH)
    AND CloseDate <= CURDATE()
    AND LivingArea > 0
  GROUP BY City
  ORDER BY sold_count DESC
  LIMIT 25`;

export interface CityMarketRow {
  city: string;
  soldCount: number;
  avgClosePrice: number | null;
  avgPricePerSqft: number | null;
  avgDaysOnMarket: number | null;
  listToClosePct: number | null;
}

export interface CityMarketStats extends CityMarketRow {
  medianClosePrice: number | null;
  firstCloseDate: string | null;
  lastCloseDate: string | null;
  monthsCovered: number;
  activeListings: number;
  windowMonths: number;
}

export interface SoldComp {
  listingKey: number;
  address: string | null;
  city: string;
  closeDate: string;
  closePrice: number;
  listPrice: number | null;
  livingArea: number | null;
  beds: number | null;
  baths: number | null;
  daysOnMarket: number | null;
  pricePerSqft: number | null;
  /** D63: set by the qualified-comparables query. */
  distanceMiles?: number | null;
  yearBuilt?: number | null;
}

function safeMonths(months: number): number {
  return Math.min(60, Math.max(1, Math.floor(months)));
}

function toMarketRow(row: RowDataPacket): CityMarketRow {
  return {
    city: String(row.City),
    soldCount: Number(row.sold_count ?? 0),
    avgClosePrice: toNumberOrNull(row.avg_close_price),
    avgPricePerSqft: toNumberOrNull(row.avg_price_per_sqft),
    avgDaysOnMarket: toNumberOrNull(row.avg_dom),
    listToClosePct: toNumberOrNull(row.list_to_close_pct),
  };
}

export function buildCityMarketSummaryQuery(city: string, months = DEFAULT_WINDOW_MONTHS): BuiltQuery {
  const sql = `SELECT
    ? AS City,
    COUNT(*) AS sold_count,
    ROUND(AVG(ClosePrice), 0) AS avg_close_price,
    ROUND(AVG(ClosePrice / NULLIF(LivingArea,0)),0) AS avg_price_per_sqft,
    ROUND(AVG(DaysOnMarket), 1) AS avg_dom,
    ROUND(AVG(ClosePrice / NULLIF(ListPrice,0)) * 100, 1) AS list_to_close_pct,
    MIN(CloseDate) AS first_close,
    MAX(CloseDate) AS last_close,
    COUNT(DISTINCT LEFT(CloseDate, 7)) AS months_covered
  FROM california_sold
  WHERE City = ?
    AND PropertyType = 'Residential'
    AND ${CLOSE_DATE_WINDOW}
    AND LivingArea > 0`;
  return { sql, params: [city, city, safeMonths(months)] };
}

export function buildMedianClosePriceQuery(city: string, months = DEFAULT_WINDOW_MONTHS): BuiltQuery {
  const sql = `SELECT ROUND(AVG(ClosePrice), 0) AS median_close_price FROM (
    SELECT ClosePrice,
      ROW_NUMBER() OVER (ORDER BY ClosePrice) AS rn,
      COUNT(*) OVER () AS cnt
    FROM california_sold
    WHERE City = ?
      AND PropertyType = 'Residential'
      AND ${CLOSE_DATE_WINDOW}
      AND LivingArea > 0
  ) ranked
  WHERE rn IN (FLOOR((cnt + 1) / 2), CEIL((cnt + 1) / 2))`;
  return { sql, params: [city, safeMonths(months)] };
}

export function buildActiveInventoryQuery(city: string): BuiltQuery {
  return {
    sql: "SELECT COUNT(*) AS active_count FROM rets_property WHERE L_Status = 'Active' AND L_City = ?",
    params: [city],
  };
}

export async function getTopCityMarketSummaries(): Promise<CityMarketRow[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(CITY_MARKET_SUMMARY_SQL);
  return rows.map(toMarketRow);
}

export async function getCityMarketSummary(city: string, months = DEFAULT_WINDOW_MONTHS): Promise<CityMarketStats> {
  const pool = getPool();
  const summary = buildCityMarketSummaryQuery(city, months);
  const median = buildMedianClosePriceQuery(city, months);
  const inventory = buildActiveInventoryQuery(city);

  const [[summaryRows], [medianRows], [inventoryRows]] = await Promise.all([
    pool.query<RowDataPacket[]>(summary.sql, summary.params),
    pool.query<RowDataPacket[]>(median.sql, median.params),
    pool.query<RowDataPacket[]>(inventory.sql, inventory.params),
  ]);

  const row = summaryRows[0] ?? ({ City: city, sold_count: 0 } as RowDataPacket);
  return {
    ...toMarketRow(row),
    medianClosePrice: toNumberOrNull(medianRows[0]?.median_close_price),
    firstCloseDate: row.first_close ?? null,
    lastCloseDate: row.last_close ?? null,
    monthsCovered: Number(row.months_covered ?? 0),
    activeListings: Number(inventoryRows[0]?.active_count ?? 0),
    windowMonths: safeMonths(months),
  };
}

let cachedCities: string[] | null = null;

export async function listSoldCities(): Promise<string[]> {
  if (cachedCities) return cachedCities;
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT DISTINCT City FROM california_sold WHERE City IS NOT NULL AND City <> ''",
  );
  cachedCities = rows.map((row) => String(row.City));
  return cachedCities;
}

export function buildSoldCompsQuery(city: string, months: number, limit = DEFAULT_PAGE_SIZE): BuiltQuery {
  const safeMonthsValue = Math.max(1, Math.floor(months));
  const safeLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));

  // CloseDate is a 'YYYY-MM-DD' VARCHAR, so string comparison orders correctly.
  // The upper bound drops the handful of mistyped future-dated sales.
  const sql = `SELECT ListingKey, UnparsedAddress, City, CloseDate, ClosePrice,
    ListPrice, LivingArea, BedroomsTotal, BathroomsTotalInteger, DaysOnMarket,
    ROUND(ClosePrice / NULLIF(LivingArea, 0), 0) AS PricePerSqft
    FROM california_sold
    WHERE City = ?
      AND CloseDate >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? MONTH), '%Y-%m-%d')
      AND CloseDate <= DATE_FORMAT(CURDATE(), '%Y-%m-%d')
    ORDER BY CloseDate DESC, ListingKey ASC
    LIMIT ?`;

  return { sql, params: [city, safeMonthsValue, safeLimit] };
}

export function toSoldComp(row: RowDataPacket): SoldComp {
  return {
    listingKey: Number(row.ListingKey),
    address: row.UnparsedAddress ?? null,
    city: String(row.City),
    closeDate: String(row.CloseDate),
    closePrice: Number(row.ClosePrice),
    listPrice: toNumberOrNull(row.ListPrice),
    livingArea: toNumberOrNull(row.LivingArea),
    beds: toNumberOrNull(row.BedroomsTotal),
    baths: toNumberOrNull(row.BathroomsTotalInteger),
    daysOnMarket: toNumberOrNull(row.DaysOnMarket),
    pricePerSqft: toNumberOrNull(row.PricePerSqft),
    ...("distance_miles" in row ? { distanceMiles: toNumberOrNull(row.distance_miles) } : {}),
    ...("YearBuilt" in row ? { yearBuilt: toNumberOrNull(row.YearBuilt) } : {}),
  };
}

export async function getSoldComps(city: string, months: number, limit = DEFAULT_PAGE_SIZE): Promise<SoldComp[]> {
  const { sql, params } = buildSoldCompsQuery(city, months, limit);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map(toSoldComp);
}

// ---------------------------------------------------------------------------
// Data-anchored market queries (segments, comparisons, rankings, price bands).
// Windows are relative to the latest closed sale, never to today's date: the
// dump ends 2026-08-14, so a CURDATE()-relative "last 3 months" would be empty.
// ---------------------------------------------------------------------------

export interface MarketWindow {
  /** Inclusive YYYY-MM-DD bounds. */
  start: string;
  end: string;
  months: number;
}

export interface MarketSegment {
  beds?: number;
  type?: string;
  minPrice?: number;
  maxPrice?: number;
  /** Living-area band, inclusive. */
  sqftRange?: [number, number];
}

export interface MarketScopeQuery {
  cities?: readonly string[];
  segment?: MarketSegment;
}

export interface MarketAggregateRow {
  city: string | null;
  group: string | null;
  soldCount: number;
  avgClosePrice: number | null;
  avgPricePerSqft: number | null;
  avgDaysOnMarket: number | null;
  listToClosePct: number | null;
  overAskingPct: number | null;
  /** Share of sales whose list price was cut before the sale (original list price above the final one), percent. */
  priceCutPct?: number | null;
  /** Share of sales that went under contract within 14 days (MLS days on market), percent. */
  quickSalePct?: number | null;
  firstCloseDate: string | null;
  lastCloseDate: string | null;
  monthsCovered: number;
}

export interface PriceQuantiles {
  min: number | null;
  p25: number | null;
  p50: number | null;
  p75: number | null;
  max: number | null;
}

export interface MarketStats extends MarketAggregateRow {
  city: string;
  quantiles: PriceQuantiles;
  /** Median MLS days on market over the same sales (D61). */
  medianDaysOnMarket?: number | null;
  activeListings: number | null;
  /** The whole active-listing feed (D60): too small and too old to measure supply against these sales. */
  listingSample?: ListingSample | null;
  window: MarketWindow;
}

export interface ListingSample {
  /** Active listings in the feed, statewide. */
  count: number;
  firstListed: string | null;
  lastListed: string | null;
}

// PropertySubType in california_sold uses the same vocabulary as L_Type_ in
// rets_property, so the parser's property types map straight across.
export const SOLD_TYPES: Record<string, string[]> = {
  SingleFamilyResidence: ["SingleFamilyResidence"],
  Condominium: ["Condominium"],
  Townhouse: ["Townhouse"],
  MultiFamily: ["Duplex", "Triplex", "Quadruplex"],
  Cabin: ["Cabin"],
  ManufacturedOnLand: ["ManufacturedOnLand", "ManufacturedHome", "MobileHome"],
  Land: [],
};

const ORDERABLE: Record<string, string> = {
  sold_count: "sold_count",
  avg_close_price: "avg_close_price",
  p50: "avg_close_price",
  avg_price_per_sqft: "avg_price_per_sqft",
  avg_dom: "avg_dom",
  list_to_close_pct: "list_to_close_pct",
  over_asking_pct: "over_asking_pct",
};

const GROUPS: Record<string, string> = {
  city: "City",
  month: "LEFT(CloseDate, 7)",
  type: "PropertySubType",
  beds: "LEAST(BedroomsTotal, 5)",
};

let cachedDataThrough: string | null = null;

/** The latest real close date (future-dated typos excluded), cached per process. */
export async function getSoldDataThrough(): Promise<string> {
  if (cachedDataThrough) return cachedDataThrough;
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT MAX(CloseDate) AS data_through FROM california_sold WHERE CloseDate <= DATE_FORMAT(CURDATE(), '%Y-%m-%d')",
  );
  cachedDataThrough = rows[0]?.data_through ? String(rows[0].data_through) : new Date().toISOString().slice(0, 10);
  return cachedDataThrough;
}

let cachedDataFrom: string | null = null;

/** The earliest real close date (the dump starts 2026-03-31), cached per process. */
export async function getSoldDataFrom(): Promise<string> {
  if (cachedDataFrom) return cachedDataFrom;
  const [rows] = await getPool().query<RowDataPacket[]>("SELECT MIN(CloseDate) AS data_from FROM california_sold WHERE CloseDate >= '2000-01-01'");
  cachedDataFrom = rows[0]?.data_from ? String(rows[0].data_from) : "2000-01-01";
  return cachedDataFrom;
}

const MONTH_INDEX: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

function capitalizeMonth(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

function iso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthStart(year: number, month: number): string {
  return iso(new Date(Date.UTC(year, month, 1)));
}

function monthEnd(year: number, month: number): string {
  return iso(new Date(Date.UTC(year, month + 1, 0)));
}

export interface ResolvedWindow {
  window: MarketWindow;
  /** The window was cut to the data's real span. */
  clamped: boolean;
  /** For a named period: what the user called it, resolved to calendar dates. */
  named: string | null;
}

/**
 * A sold-homes window the data can honour: named months and seasons resolve to
 * calendar dates in the data's year, and every window is cut to the real span
 * (`dataFrom`..`dataThrough`), so the reply never claims "the last 12 months"
 * over four and a half months of sales.
 */
export function resolveSoldWindow(spec: { months?: number; label?: string }, dataThrough: string, dataFrom: string): ResolvedWindow {
  const through = new Date(`${dataThrough}T00:00:00Z`);
  const year = through.getUTCFullYear();
  const label = spec.label?.toLowerCase() ?? "";
  const clampTo = (start: string, end: string, named: string): ResolvedWindow => {
    const s = start < dataFrom ? dataFrom : start;
    const e = end > dataThrough ? dataThrough : end;
    const months = Math.max(1, Math.round((new Date(`${e}T00:00:00Z`).getTime() - new Date(`${s}T00:00:00Z`).getTime()) / (30 * 86_400_000)));
    return { window: { start: s, end: e, months }, clamped: s !== start || e !== end, named };
  };
  const inMonth = label.match(/^in (\w+)$/);
  if (inMonth && MONTH_INDEX[inMonth[1]!.slice(0, 3)] != null) {
    const m = MONTH_INDEX[inMonth[1]!.slice(0, 3)]!;
    const y = m > through.getUTCMonth() ? year - 1 : year;
    return clampTo(monthStart(y, m), monthEnd(y, m), `in ${capitalizeMonth(inMonth[1]!)}`);
  }
  const since = label.match(/^since (\w+)$/);
  if (since && MONTH_INDEX[since[1]!.slice(0, 3)] != null) {
    const m = MONTH_INDEX[since[1]!.slice(0, 3)]!;
    const y = m > through.getUTCMonth() ? year - 1 : year;
    return clampTo(monthStart(y, m), dataThrough, `since ${capitalizeMonth(since[1]!)}`);
  }
  if (/summer/.test(label)) return clampTo(monthStart(year, 5), monthEnd(year, 7), "this summer");
  if (/spring/.test(label)) return clampTo(monthStart(year, 2), monthEnd(year, 4), "this spring");
  const window = windowEndingAt(dataThrough, spec.months ?? DEFAULT_WINDOW_MONTHS);
  if (window.start < dataFrom) return { window: { ...window, start: dataFrom }, clamped: true, named: null };
  return { window, clamped: false, named: null };
}

export function windowEndingAt(dataThrough: string, months: number): MarketWindow {
  const safe = Math.min(60, Math.max(1, Math.floor(months)));
  const end = new Date(`${dataThrough}T00:00:00Z`);
  const start = new Date(end);
  start.setUTCMonth(start.getUTCMonth() - safe);
  return { start: start.toISOString().slice(0, 10), end: dataThrough, months: safe };
}

function scopeConditions(scope: MarketScopeQuery, window: MarketWindow): { where: string; params: Array<string | number> } {
  const conditions = ["PropertyType = 'Residential'", "CloseDate >= ?", "CloseDate <= ?", "LivingArea > 0"];
  const params: Array<string | number> = [window.start, window.end];
  if (scope.cities?.length) {
    conditions.push(`City IN (${scope.cities.map(() => "?").join(", ")})`);
    params.push(...scope.cities);
  }
  const segment = scope.segment ?? {};
  if (segment.beds != null) {
    conditions.push("BedroomsTotal >= ?");
    params.push(segment.beds);
  }
  if (segment.type) {
    const types = SOLD_TYPES[segment.type] ?? [segment.type];
    if (types.length) {
      conditions.push(`PropertySubType IN (${types.map(() => "?").join(", ")})`);
      params.push(...types);
    } else {
      conditions.push("1 = 0");
    }
  }
  if (segment.minPrice != null) {
    conditions.push("ClosePrice >= ?");
    params.push(segment.minPrice);
  }
  if (segment.maxPrice != null) {
    conditions.push("ClosePrice <= ?");
    params.push(segment.maxPrice);
  }
  if (segment.sqftRange) {
    conditions.push("LivingArea BETWEEN ? AND ?");
    params.push(segment.sqftRange[0], segment.sqftRange[1]);
  }
  return { where: conditions.join("\n    AND "), params };
}

export interface AggregateOptions {
  groupBy?: keyof typeof GROUPS;
  orderBy?: string;
  order?: "asc" | "desc";
  limit?: number;
  minSales?: number;
}

export function buildMarketAggregateQuery(scope: MarketScopeQuery, window: MarketWindow, options: AggregateOptions = {}): BuiltQuery {
  const { where, params } = scopeConditions(scope, window);
  const groupExpr = options.groupBy ? GROUPS[options.groupBy] : null;
  const select = `SELECT
    ${groupExpr ? `${groupExpr} AS grp,` : "NULL AS grp,"}
    ${options.groupBy === "city" ? "City" : scope.cities?.length === 1 ? "?" : "NULL"} AS City,
    COUNT(*) AS sold_count,
    ROUND(AVG(ClosePrice), 0) AS avg_close_price,
    ROUND(AVG(ClosePrice / NULLIF(LivingArea, 0)), 0) AS avg_price_per_sqft,
    ROUND(AVG(DaysOnMarket), 1) AS avg_dom,
    ROUND(AVG(ClosePrice / NULLIF(ListPrice, 0)) * 100, 1) AS list_to_close_pct,
    ROUND(AVG(CASE WHEN ListPrice > 0 THEN ClosePrice > ListPrice END) * 100, 1) AS over_asking_pct,
    ROUND(AVG(CASE WHEN OriginalListPrice > 0 AND ListPrice > 0 THEN OriginalListPrice > ListPrice END) * 100, 1) AS price_cut_pct,
    ROUND(AVG(CASE WHEN DaysOnMarket IS NOT NULL THEN DaysOnMarket <= 14 END) * 100, 1) AS quick_sale_pct,
    MIN(CloseDate) AS first_close,
    MAX(CloseDate) AS last_close,
    COUNT(DISTINCT LEFT(CloseDate, 7)) AS months_covered
  FROM california_sold
  WHERE ${where}`;
  const allParams: Array<string | number> = options.groupBy === "city" || scope.cities?.length !== 1 ? [...params] : [scope.cities[0]!, ...params];
  let sql = select;
  if (groupExpr) {
    sql += `\n  GROUP BY ${groupExpr}`;
    if (options.minSales) {
      sql += "\n  HAVING COUNT(*) >= ?";
      allParams.push(options.minSales);
    }
  }
  const orderColumn = options.orderBy ? ORDERABLE[options.orderBy] : null;
  if (orderColumn) {
    sql += `\n  ORDER BY ${orderColumn} ${options.order === "asc" ? "ASC" : "DESC"}, sold_count DESC`;
  } else if (options.groupBy === "month") {
    sql += "\n  ORDER BY grp ASC";
  }
  if (options.limit) {
    sql += "\n  LIMIT ?";
    allParams.push(Math.min(50, Math.max(1, Math.floor(options.limit))));
  }
  return { sql, params: allParams };
}

export function buildPriceQuantilesQuery(scope: MarketScopeQuery, window: MarketWindow): BuiltQuery {
  const { where, params } = scopeConditions(scope, window);
  const sql = `SELECT
    MIN(ClosePrice) AS min_price,
    MAX(CASE WHEN rn = GREATEST(1, CEIL(cnt * 0.25)) THEN ClosePrice END) AS p25,
    ROUND(AVG(CASE WHEN rn IN (FLOOR((cnt + 1) / 2), CEIL((cnt + 1) / 2)) THEN ClosePrice END), 0) AS p50,
    MAX(CASE WHEN rn = GREATEST(1, CEIL(cnt * 0.75)) THEN ClosePrice END) AS p75,
    MAX(ClosePrice) AS max_price,
    AVG(CASE WHEN DaysOnMarket IS NOT NULL AND drn IN (FLOOR((dcnt + 1) / 2), CEIL((dcnt + 1) / 2)) THEN DaysOnMarket END) AS dom_p50
  FROM (
    SELECT ClosePrice, DaysOnMarket,
      ROW_NUMBER() OVER (ORDER BY ClosePrice) AS rn,
      COUNT(*) OVER () AS cnt,
      ROW_NUMBER() OVER (PARTITION BY DaysOnMarket IS NULL ORDER BY DaysOnMarket) AS drn,
      COUNT(DaysOnMarket) OVER () AS dcnt
    FROM california_sold
    WHERE ${where}
  ) ranked`;
  return { sql, params };
}

function toAggregateRow(row: RowDataPacket): MarketAggregateRow {
  return {
    city: row.City == null ? null : String(row.City),
    group: row.grp == null ? null : String(row.grp),
    soldCount: Number(row.sold_count ?? 0),
    avgClosePrice: toNumberOrNull(row.avg_close_price),
    avgPricePerSqft: toNumberOrNull(row.avg_price_per_sqft),
    avgDaysOnMarket: toNumberOrNull(row.avg_dom),
    listToClosePct: toNumberOrNull(row.list_to_close_pct),
    overAskingPct: toNumberOrNull(row.over_asking_pct),
    priceCutPct: toNumberOrNull(row.price_cut_pct),
    quickSalePct: toNumberOrNull(row.quick_sale_pct),
    firstCloseDate: row.first_close ? String(row.first_close) : null,
    lastCloseDate: row.last_close ? String(row.last_close) : null,
    monthsCovered: Number(row.months_covered ?? 0),
  };
}

export async function getMarketStats(city: string, window: MarketWindow, segment?: MarketSegment): Promise<MarketStats> {
  const pool = getPool();
  const scope: MarketScopeQuery = { cities: [city], ...(segment ? { segment } : {}) };
  const aggregate = buildMarketAggregateQuery(scope, window);
  const quantiles = buildPriceQuantilesQuery(scope, window);
  const inventory = buildActiveInventoryQuery(city);
  const [[aggRows], [qRows], [invRows], [sampleRows]] = await Promise.all([
    pool.query<RowDataPacket[]>(aggregate.sql, aggregate.params),
    pool.query<RowDataPacket[]>(quantiles.sql, quantiles.params),
    pool.query<RowDataPacket[]>(inventory.sql, inventory.params),
    pool.query<RowDataPacket[]>(LISTING_SAMPLE_SQL),
  ]);
  const sample: RowDataPacket = sampleRows[0] ?? ({} as RowDataPacket);
  const row = aggRows[0] ? toAggregateRow(aggRows[0]) : toAggregateRow({ City: city, sold_count: 0 } as RowDataPacket);
  const q: RowDataPacket = qRows[0] ?? ({} as RowDataPacket);
  return {
    ...row,
    city,
    quantiles: {
      min: toNumberOrNull(q.min_price),
      p25: toNumberOrNull(q.p25),
      p50: toNumberOrNull(q.p50),
      p75: toNumberOrNull(q.p75),
      max: toNumberOrNull(q.max_price),
    },
    medianDaysOnMarket: q.dom_p50 == null ? null : Math.round(Number(q.dom_p50)),
    activeListings: segment ? null : Number(invRows[0]?.active_count ?? 0),
    listingSample: { count: Number(sample.listing_count ?? 0), firstListed: isoDay(sample.first_listed), lastListed: isoDay(sample.last_listed) },
    window,
  };
}

/** The active-listing feed as a whole: how many listings and when they went on the market (D60). */
export const LISTING_SAMPLE_SQL = "SELECT COUNT(*) AS listing_count, MIN(OnMarketDate) AS first_listed, MAX(OnMarketDate) AS last_listed FROM rets_property WHERE L_Status = 'Active'";

function isoDay(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

export async function getMonthlySeries(city: string, window: MarketWindow, segment?: MarketSegment): Promise<MarketAggregateRow[]> {
  const scope: MarketScopeQuery = { cities: [city], ...(segment ? { segment } : {}) };
  const { sql, params } = buildMarketAggregateQuery(scope, window, { groupBy: "month" });
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map(toAggregateRow);
}

export interface RankingOptions {
  by: string;
  order: "asc" | "desc";
  limit: number;
  minSales: number;
}

export async function getCityRanking(window: MarketWindow, options: RankingOptions, segment?: MarketSegment): Promise<MarketAggregateRow[]> {
  const scope: MarketScopeQuery = segment ? { segment } : {};
  const { sql, params } = buildMarketAggregateQuery(scope, window, { groupBy: "city", orderBy: options.by, order: options.order, limit: options.limit, minSales: options.minSales });
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map(toAggregateRow);
}

export interface CompsOptions {
  limit?: number;
  beds?: number;
  type?: string;
  sqftRange?: [number, number];
}

export function buildCompsQuery(city: string, window: MarketWindow, options: CompsOptions = {}): BuiltQuery {
  const segment: MarketSegment = {};
  if (options.beds != null) segment.beds = options.beds;
  if (options.type) segment.type = options.type;
  if (options.sqftRange) segment.sqftRange = options.sqftRange;
  const { where, params } = scopeConditions({ cities: [city], segment }, window);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(options.limit ?? DEFAULT_PAGE_SIZE)));
  // DISTINCT: the dump repeats 326 sales as exact copies, which would show twice in a list.
  const sql = `SELECT DISTINCT ListingKey, UnparsedAddress, City, CloseDate, ClosePrice,
    ListPrice, LivingArea, BedroomsTotal, BathroomsTotalInteger, DaysOnMarket,
    ROUND(ClosePrice / NULLIF(LivingArea, 0), 0) AS PricePerSqft
    FROM california_sold
    WHERE ${where}
    ORDER BY CloseDate DESC, ListingKey ASC
    LIMIT ?`;
  return { sql, params: [...params, limit] };
}

/** The home comparable sales are chosen for (D63). */
export interface CompSubject {
  city: string;
  type: string | null;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  yearBuilt: number | null;
  latitude: number | null;
  longitude: number | null;
}

const EARTH_MILES = 3958.8;

/**
 * Closed sales like the subject (D63): same type, beds and baths within one, size within 20%, built within
 * 20 years, and within `radiusMiles` of the subject (nearest first) or, with no radius, in its city (newest
 * first). Every value is a parameter; the row cap is MAX_PAGE_SIZE.
 */
export function buildQualifiedCompsQuery(subject: CompSubject, window: MarketWindow, radiusMiles: number | null, limit = DEFAULT_PAGE_SIZE): BuiltQuery {
  const conditions = ["PropertyType = 'Residential'", "CloseDate >= ?", "CloseDate <= ?", "LivingArea > 0", "ClosePrice > 0"];
  const params: Array<string | number> = [window.start, window.end];
  if (subject.type) {
    const types = SOLD_TYPES[subject.type] ?? [subject.type];
    if (types.length) {
      conditions.push(`PropertySubType IN (${types.map(() => "?").join(", ")})`);
      params.push(...types);
    }
  }
  if (subject.beds != null) {
    conditions.push("BedroomsTotal BETWEEN ? AND ?");
    params.push(subject.beds - 1, subject.beds + 1);
  }
  if (subject.baths != null) {
    conditions.push("BathroomsTotalInteger BETWEEN ? AND ?");
    params.push(subject.baths - 1, subject.baths + 1);
  }
  if (subject.sqft != null) {
    conditions.push("LivingArea BETWEEN ? AND ?");
    params.push(Math.round(subject.sqft * 0.8), Math.round(subject.sqft * 1.2));
  }
  if (subject.yearBuilt != null) {
    conditions.push("YearBuilt BETWEEN ? AND ?");
    params.push(subject.yearBuilt - 20, subject.yearBuilt + 20);
  }
  const located = radiusMiles != null && subject.latitude != null && subject.longitude != null;
  let distance = "NULL";
  const distanceParams: number[] = [];
  if (located) {
    const lat = subject.latitude!;
    const lng = subject.longitude!;
    // A bounding box first (cheap), then the great-circle distance.
    const dLat = radiusMiles! / 69;
    const dLng = radiusMiles! / (69 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
    conditions.push("Latitude BETWEEN ? AND ?", "Longitude BETWEEN ? AND ?");
    params.push(lat - dLat, lat + dLat, lng - dLng, lng + dLng);
    distance = `ROUND(${EARTH_MILES} * 2 * ASIN(SQRT(POW(SIN(RADIANS(Latitude - ?) / 2), 2) + COS(RADIANS(?)) * COS(RADIANS(Latitude)) * POW(SIN(RADIANS(Longitude - ?) / 2), 2))), 2)`;
    distanceParams.push(lat, lat, lng);
  } else {
    conditions.push("City = ?");
    params.push(subject.city);
  }
  const capped = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));
  const sql = `SELECT DISTINCT ListingKey, UnparsedAddress, City, CloseDate, ClosePrice,
    ListPrice, LivingArea, BedroomsTotal, BathroomsTotalInteger, DaysOnMarket, YearBuilt,
    ROUND(ClosePrice / NULLIF(LivingArea, 0), 0) AS PricePerSqft,
    ${distance} AS distance_miles
    FROM california_sold
    WHERE ${conditions.join("\n      AND ")}
    ${located ? "HAVING distance_miles <= ?" : ""}
    ORDER BY ${located ? "distance_miles ASC, " : ""}CloseDate DESC, ListingKey ASC
    LIMIT ?`;
  return { sql, params: [...distanceParams, ...params, ...(located ? [radiusMiles!] : []), capped] };
}

export async function getQualifiedComps(subject: CompSubject, window: MarketWindow, radiusMiles: number | null, limit = DEFAULT_PAGE_SIZE): Promise<SoldComp[]> {
  const { sql, params } = buildQualifiedCompsQuery(subject, window, radiusMiles, limit);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map(toSoldComp);
}

export async function getComps(city: string, window: MarketWindow, options: CompsOptions = {}): Promise<SoldComp[]> {
  const { sql, params } = buildCompsQuery(city, window, options);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map(toSoldComp);
}
