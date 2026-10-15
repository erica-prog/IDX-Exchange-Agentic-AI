import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { closePool, getPool } from "../src/week3/db.js";
import {
  buildCityMarketSummaryQuery,
  buildMedianClosePriceQuery,
  CITY_MARKET_SUMMARY_SQL,
  getCityMarketSummary,
  listSoldCities,
  resolveCity,
  suggestCities,
  suggestCitiesFromMessage,
  type CityMarketStats,
} from "../src/week5/market-stats.js";
import { getPriceTrend, parseTrendJson } from "../src/week5/price-trend.js";
import {
  formatCityNotFound,
  formatMarketSummary,
  summarizeTrend,
  type PriceTrend,
  type TrendMonth,
} from "../src/week5/summary.js";

function placeholderCount(sql: string): number {
  return sql.split("?").length - 1;
}

function month(month: string, soldCount: number, avgPrice: number | null): TrendMonth {
  return { month, soldCount, avgPrice, avgPricePerSqft: null, avgDom: null, priceChangePct: null };
}

const CITIES = ["San Diego", "Diego Garcia", "Los Angeles", "Pasadena", "Winters", "Orange", "San Jose"];

const SAN_DIEGO: CityMarketStats = {
  city: "San Diego",
  soldCount: 3517,
  avgClosePrice: 1181767,
  avgPricePerSqft: 726,
  avgDaysOnMarket: 27.1,
  listToClosePct: 99.5,
  medianClosePrice: 950000,
  firstCloseDate: "2026-03-31",
  lastCloseDate: "2026-08-13",
  monthsCovered: 6,
  activeListings: 1,
  windowMonths: 12,
};

const SAN_DIEGO_TREND: PriceTrend = {
  dataThrough: "2026-08-14",
  months: [
    month("2026-03", 1, 1110000),
    month("2026-04", 818, 1162102),
    month("2026-05", 784, 1174449),
    month("2026-06", 820, 1252316),
    month("2026-07", 810, 1147900),
    month("2026-08", 284, 1151757),
  ],
};

describe("market summary SQL", () => {
  test("handbook top-25 query aggregates per city and drops future-dated sales", () => {
    assert.match(CITY_MARKET_SUMMARY_SQL, /GROUP BY City/);
    assert.match(CITY_MARKET_SUMMARY_SQL, /NULLIF\(LivingArea,0\)/);
    assert.match(CITY_MARKET_SUMMARY_SQL, /CloseDate <= CURDATE\(\)/);
    assert.match(CITY_MARKET_SUMMARY_SQL, /LIMIT 25$/);
  });

  test("per-city queries bind every value through placeholders", () => {
    const summary = buildCityMarketSummaryQuery("San Diego'; DROP TABLE x; --");
    assert.equal(placeholderCount(summary.sql), summary.params.length);
    assert.ok(!summary.sql.includes("DROP"));

    const median = buildMedianClosePriceQuery("San Diego", 6);
    assert.equal(placeholderCount(median.sql), median.params.length);
    assert.deepEqual(median.params, ["San Diego", 6]);
  });

  test("window months are clamped to a sane range", () => {
    assert.equal(buildCityMarketSummaryQuery("X", 0).params.at(-1), 1);
    assert.equal(buildCityMarketSummaryQuery("X", 999).params.at(-1), 60);
  });
});

describe("city resolution", () => {
  test("finds the known city in a full question", () => {
    assert.equal(resolveCity("Is now a good time to buy in San Diego?", CITIES), "San Diego");
    assert.equal(resolveCity("price per sqft in pasadena", CITIES), "Pasadena");
    assert.equal(resolveCity("Winters", CITIES), "Winters");
  });

  test("prefers the city after 'in' over a city-like word elsewhere", () => {
    assert.equal(resolveCity("Orange you curious about homes in San Jose?", CITIES), "San Jose");
  });

  test("expands uppercase shorthands only", () => {
    assert.equal(resolveCity("how is LA doing", CITIES), "Los Angeles");
    assert.equal(resolveCity("la la land", CITIES), null);
  });

  test("returns null and suggests spellings for an unknown city", () => {
    assert.equal(resolveCity("market in Pasedena", CITIES), null);
    assert.deepEqual(suggestCitiesFromMessage("market in Pasedena?", CITIES), ["Pasadena"]);
    assert.deepEqual(suggestCities("Atlantis", CITIES), []);
    assert.deepEqual(suggestCitiesFromMessage("is it a good time to buy", CITIES), []);
  });
});

describe("trend reading", () => {
  test("drops the partial first and last months before comparing", () => {
    const reading = summarizeTrend(SAN_DIEGO_TREND);
    assert.ok(reading);
    assert.equal(reading.recentLabel, "Jun-Jul");
    assert.equal(reading.priorLabel, "Apr-May");
    assert.equal(reading.direction, "up");
  });

  test("gaps and too few sales produce no trend instead of a crash", () => {
    const sparse: PriceTrend = {
      dataThrough: "2026-08-14",
      months: [month("2026-04", 2, 500000), month("2026-05", 0, null), month("2026-06", 0, null), month("2026-07", 1, 550000)],
    };
    assert.equal(summarizeTrend(sparse), null);
    assert.equal(summarizeTrend({ dataThrough: null, months: [] }), null);
    assert.equal(summarizeTrend(null), null);
  });

  test("parses the Python JSON, keeping nulls for missing months", () => {
    const trend = parseTrendJson(
      '{"city":"X","data_through":"2026-08-14","months":[{"month":"2026-05","sold_count":0,"avg_price":null,"price_change_pct":null}]}',
    );
    assert.equal(trend.dataThrough, "2026-08-14");
    assert.deepEqual(trend.months[0], month("2026-05", 0, null));
  });
});

describe("formatMarketSummary", () => {
  test("high-volume city reads as a plain-English paragraph with a verdict", () => {
    const text = formatMarketSummary(SAN_DIEGO, SAN_DIEGO_TREND);
    assert.match(text, /^\*San Diego market snapshot\*/);
    assert.match(text, /3,517 closed residential sales from Mar 31 to Aug 13, 2026/);
    assert.match(text, /median of \$950,000/);
    assert.match(text, /\$726 per sq ft/);
    assert.match(text, /99\.5% of list price/);
    assert.match(text, /Prices are up \d+\.\d%: Jun-Jul/);
    assert.match(text, /\*Bottom line:\* San Diego looks like a fairly balanced market/);
    assert.ok(!text.includes("|"), "no table formatting");
  });

  test("still answers when the trend is unavailable", () => {
    const text = formatMarketSummary(SAN_DIEGO, null);
    assert.match(text, /median of \$950,000/);
    assert.ok(!text.includes("Prices are"));
  });

  test("low-volume city gets a caution instead of a market verdict", () => {
    const winters: CityMarketStats = {
      ...SAN_DIEGO,
      city: "Winters",
      soldCount: 1,
      avgClosePrice: 682000,
      medianClosePrice: 682000,
      avgPricePerSqft: 357,
      avgDaysOnMarket: 11,
      listToClosePct: 110,
      firstCloseDate: "2026-08-10",
      lastCloseDate: "2026-08-10",
    };
    const text = formatMarketSummary(winters, { dataThrough: "2026-08-14", months: [month("2026-08", 1, 682000)] });
    assert.match(text, /1 closed residential sale on Aug 10, 2026/);
    assert.match(text, /only sale closed at \$682,000/);
    assert.ok(!text.includes("Bottom line"));
    assert.ok(!/\bhot\b|seller's market/.test(text));
  });

  test("city with no sales says so plainly", () => {
    const empty: CityMarketStats = {
      ...SAN_DIEGO,
      city: "Atlantis",
      soldCount: 0,
      avgClosePrice: null,
      medianClosePrice: null,
      avgPricePerSqft: null,
      avgDaysOnMarket: null,
      listToClosePct: null,
      firstCloseDate: null,
      lastCloseDate: null,
    };
    assert.match(formatMarketSummary(empty, null), /don't have any closed residential sales for Atlantis/);
  });

  test("unknown-city reply offers suggestions or asks for a city", () => {
    assert.match(formatCityNotFound(["Pasadena"]), /Did you mean Pasadena\?/);
    assert.match(formatCityNotFound([]), /Which California city/);
  });
});

describe("live MySQL + Python (skipped when the database is unreachable)", async () => {
  let available = false;
  before(async () => {
    try {
      await getPool().query("SELECT 1");
      available = true;
    } catch {
      available = false;
    }
  });
  after(closePool);

  test("high-volume city returns stats and a multi-month trend", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const [stats, trend] = await Promise.all([getCityMarketSummary("San Diego"), getPriceTrend("San Diego")]);
    assert.ok(stats.soldCount > 1000);
    assert.ok(stats.medianClosePrice && stats.medianClosePrice > 0);
    assert.ok(trend.months.length >= 4);
    assert.ok(trend.months.slice(1).some((m) => m.priceChangePct != null));
    assert.ok(stats.lastCloseDate! <= new Date().toISOString().slice(0, 10), "no future-dated sales");
  });

  test("low-volume and unknown cities return without crashing", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const winters = await getCityMarketSummary("Winters");
    assert.ok(winters.soldCount >= 1);
    assert.ok((await getPriceTrend("Winters")).months.length >= 1);

    const unknown = await getCityMarketSummary("Atlantis");
    assert.equal(unknown.soldCount, 0);
    assert.deepEqual((await getPriceTrend("Atlantis")).months, []);
  });

  test("the real city list resolves common questions", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const cities = await listSoldCities();
    assert.equal(resolveCity("Is now a good time to buy in San Diego?", cities), "San Diego");
    assert.equal(resolveCity("What's the average price per square foot in Pasadena?", cities), "Pasadena");
  });
});
