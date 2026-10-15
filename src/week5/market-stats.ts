import type { RowDataPacket } from "mysql2/promise";

import { getPool } from "../week3/db.js";
import type { BuiltQuery } from "../week3/listings.js";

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

function safeMonths(months: number): number {
  return Math.min(60, Math.max(1, Math.floor(months)));
}

function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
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

export function buildCityMarketSummaryQuery(
  city: string,
  months = DEFAULT_WINDOW_MONTHS,
): BuiltQuery {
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

export function buildMedianClosePriceQuery(
  city: string,
  months = DEFAULT_WINDOW_MONTHS,
): BuiltQuery {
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

export async function getCityMarketSummary(
  city: string,
  months = DEFAULT_WINDOW_MONTHS,
): Promise<CityMarketStats> {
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

export async function listSoldCities(): Promise<string[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT DISTINCT City FROM california_sold WHERE City IS NOT NULL AND City <> ''",
  );
  return rows.map((row) => String(row.City));
}

const LOCATION_PREPOSITION = /\b(?:in|for|of|around|near|at)\s+$/i;

// Uppercase-only shorthands, so the word "la" or "sf" in a sentence is untouched.
const CITY_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bLA\b/g, "Los Angeles"],
  [/\bSF\b/g, "San Francisco"],
  [/\bSD\b/g, "San Diego"],
  [/\bSJ\b/g, "San Jose"],
];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Finds the known city mentioned in a free-text question. Matching against the
 * real city list (instead of guessing with a regex) keeps "Is now a good time
 * to buy in San Diego?" from becoming the city "Now".
 */
export function resolveCity(message: string, knownCities: readonly string[]): string | null {
  let text = message.replace(/\s+/g, " ").trim();
  for (const [pattern, city] of CITY_ALIASES) {
    if (knownCities.includes(city)) text = text.replace(pattern, city);
  }
  const matches: Array<{ city: string; afterPreposition: boolean }> = [];

  for (const city of knownCities) {
    const pattern = new RegExp(`(^|[^A-Za-z])${escapeRegExp(city)}(?=$|[^A-Za-z])`, "i");
    const match = pattern.exec(text);
    if (!match) continue;
    const before = text.slice(0, match.index + match[1]!.length);
    matches.push({ city, afterPreposition: LOCATION_PREPOSITION.test(before) || before.trim() === "" });
  }

  matches.sort(
    (a, b) => Number(b.afterPreposition) - Number(a.afterPreposition) || b.city.length - a.city.length,
  );
  return matches[0]?.city ?? null;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * Suggestions for a message that named no known city. Only the words after a
 * location preposition (or a short bare reply) are tried, so filler words like
 * "good" or "time" are never "corrected" into a city.
 */
export function suggestCitiesFromMessage(message: string, knownCities: readonly string[]): string[] {
  const text = message.replace(/[^A-Za-z .'-]/g, " ").replace(/\s+/g, " ").trim();
  const afterPreposition = text.match(/\b(?:in|for|of|around|near|at)\s+(.+)$/i)?.[1];
  const words = (afterPreposition ?? (text.split(" ").length <= 3 ? text : "")).split(" ").filter(Boolean);

  for (let size = Math.min(3, words.length); size >= 1; size--) {
    const suggestions = suggestCities(words.slice(0, size).join(" "), knownCities);
    if (suggestions.length) return suggestions;
  }
  return [];
}

/** Close spellings for a city the user typed, e.g. "Pasedena" -> ["Pasadena"]. */
export function suggestCities(input: string, knownCities: readonly string[], limit = 3): string[] {
  const needle = input.replace(/\s+/g, " ").trim().toLowerCase();
  if (needle.length < 3) return [];
  const maxDistance = needle.length <= 5 ? 1 : 2;
  return knownCities
    .map((city) => ({ city, distance: editDistance(needle, city.toLowerCase()) }))
    .filter(({ distance }) => distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance || a.city.localeCompare(b.city))
    .slice(0, limit)
    .map(({ city }) => city);
}
