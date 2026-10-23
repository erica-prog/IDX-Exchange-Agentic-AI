import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { getPriceTrend, parseTrendJson } from "../../src/agents/market-analytics/python-bridge.js";
import { summarizeTrend, type PriceTrend, type TrendMonth } from "../../src/agents/market-analytics/trend.js";
import { closePool, getPool } from "../../src/data/db.js";
import {
  buildCityMarketSummaryQuery,
  buildMedianClosePriceQuery,
  CITY_MARKET_SUMMARY_SQL,
  getCityMarketSummary,
  listSoldCities,
  type CityMarketStats,
} from "../../src/data/sold.js";
import { resolveCity, suggestCities, suggestCitiesFromMessage } from "../../src/nlu/location.js";
import { formatCityNotFound, formatMarketSummary } from "../../src/presentation/market-summary.js";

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
    assert.match(text, /Average sale prices were up \d+\.\d%: Jun-Jul/);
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

// ---------------------------------------------------------------------------
// Version 2: data-anchored windows, segments, rankings, facts, renderers.
// ---------------------------------------------------------------------------

import { cityFactsFrom, factNumbers, priceCheckFacts, verdictFor, type MarketFacts } from "../../src/agents/market-analytics/facts.js";
import { computeMarketFacts, segmentLabel } from "../../src/agents/market-analytics/agent.js";
import { formatMetricValue, METRICS } from "../../src/agents/market-analytics/metrics.js";
import {
  buildCompsQuery,
  buildMarketAggregateQuery,
  buildPriceQuantilesQuery,
  getMarketStats,
  getSoldDataThrough,
  windowEndingAt,
  type MarketStats,
} from "../../src/data/sold.js";
import { renderBrief, renderComparison, renderPriceCheck, renderRanking, renderSnapshot } from "../../src/presentation/market-facts.js";

const WINDOW = windowEndingAt("2026-08-14", 12);

function fakeStats(city: string, overrides: Partial<MarketStats> = {}): MarketStats {
  return {
    city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61.2,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 6, activeListings: 2,
    quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 1_900_000, max: 9_000_000 },
    window: WINDOW, ...overrides,
  };
}

describe("data-anchored windows and builders", () => {
  test("IDX-MKT-001 windows are measured back from the latest close date, not today", () => {
    assert.deepEqual(windowEndingAt("2026-08-14", 3), { start: "2026-05-14", end: "2026-08-14", months: 3 });
    assert.deepEqual(windowEndingAt("2026-08-14", 12), { start: "2025-08-14", end: "2026-08-14", months: 12 });
    assert.equal(windowEndingAt("2026-08-14", 999).months, 60);
  });

  test("IDX-MKT-002 the aggregate builder binds every value and whitelists GROUP BY / ORDER BY", () => {
    const q = buildMarketAggregateQuery({ cities: ["Pasadena"], segment: { beds: 3, type: "Condominium", maxPrice: 900_000 } }, WINDOW);
    assert.equal(placeholderCount(q.sql), q.params.length);
    assert.deepEqual(q.params, ["Pasadena", "2025-08-14", "2026-08-14", "Pasadena", 3, "Condominium", 900_000]);
    assert.match(q.sql, /BedroomsTotal >= \?/);
    assert.match(q.sql, /PropertySubType IN \(\?\)/);
    const ranking = buildMarketAggregateQuery({}, WINDOW, { groupBy: "city", orderBy: "avg_dom", order: "asc", limit: 5, minSales: 30 });
    assert.match(ranking.sql, /GROUP BY City/);
    assert.match(ranking.sql, /HAVING COUNT\(\*\) >= \?/);
    assert.match(ranking.sql, /ORDER BY avg_dom ASC/);
    assert.equal(placeholderCount(ranking.sql), ranking.params.length);
    const injected = buildMarketAggregateQuery({}, WINDOW, { groupBy: "city", orderBy: "avg_dom; DROP TABLE x" });
    assert.ok(!injected.sql.includes("DROP"));
    const multi = buildMarketAggregateQuery({ segment: { type: "MultiFamily" } }, WINDOW);
    assert.match(multi.sql, /PropertySubType IN \(\?, \?, \?\)/);
    const land = buildMarketAggregateQuery({ segment: { type: "Land" } }, WINDOW);
    assert.match(land.sql, /1 = 0/);
  });

  test("IDX-MKT-003 quantile and comps builders bind their parameters", () => {
    const q = buildPriceQuantilesQuery({ cities: ["Irvine"] }, WINDOW);
    assert.equal(placeholderCount(q.sql), q.params.length);
    assert.match(q.sql, /ROW_NUMBER\(\) OVER/);
    const comps = buildCompsQuery("La Jolla", WINDOW, { sqftRange: [1600, 2400], limit: 5 });
    assert.equal(placeholderCount(comps.sql), comps.params.length);
    assert.match(comps.sql, /LivingArea BETWEEN \? AND \?/);
    assert.equal(comps.params.at(-1), 5);
  });
});

describe("facts and renderers", () => {
  test("IDX-MKT-010 verdicts follow the sale-to-list and days-on-market rules", () => {
    assert.equal(verdictFor({ listToClosePct: 103.2, avgDaysOnMarket: 34, soldCount: 441 }), "seller");
    assert.equal(verdictFor({ listToClosePct: 99.5, avgDaysOnMarket: 27, soldCount: 3517 }), "balanced");
    assert.equal(verdictFor({ listToClosePct: 96, avgDaysOnMarket: 50, soldCount: 100 }), "buyer");
    assert.equal(verdictFor({ listToClosePct: 103, avgDaysOnMarket: 10, soldCount: 4 }), null);
  });

  test("IDX-MKT-011 a snapshot renders the requested metric only, with the data-window note when the user named one", () => {
    const facts: MarketFacts = {
      kind: "snapshot", requestedMetrics: ["ppsf"], depth: "quick",
      window: { ...windowEndingAt("2026-08-14", 3), label: "the last 3 months", dataThrough: "2026-08-14", explicit: true },
      segmentLabel: null, cities: [cityFactsFrom(fakeStats("Pasadena"), null)], flags: [],
    };
    const text = renderSnapshot(facts);
    assert.match(text, /^\*Pasadena market snapshot\*/);
    assert.match(text, /about \$831 per sq ft/);
    assert.ok(!text.includes("median"));
    assert.match(text, /data runs through Aug 14, 2026, so "the last 3 months" means May 14 to Aug 14, 2026/);
  });

  test("IDX-MKT-012 the full analysis adds price bands, over-asking share, and the month table", () => {
    const stats = fakeStats("Pasadena");
    const trend = { dataThrough: "2026-08-14", months: [month("2026-04", 100, 1_500_000), month("2026-05", 100, 1_550_000), month("2026-06", 100, 1_600_000), month("2026-07", 100, 1_650_000), month("2026-08", 30, 1_700_000)] };
    const facts: MarketFacts = {
      kind: "snapshot", requestedMetrics: [], depth: "analysis",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null, cities: [cityFactsFrom(stats, trend)], flags: [],
    };
    const text = renderSnapshot(facts);
    assert.match(text, /Half the sales landed between \$900,000 and \$1,900,000/);
    assert.match(text, /61\.2% of sales closed above the asking price/);
    assert.match(text, /\*Month by month\*/);
    assert.match(text, /Average sale prices were up/);
    assert.match(text, /\*Bottom line:\* Pasadena looks like a seller's market/);
    assert.ok(factNumbers(facts).includes(831));
  });

  test("IDX-MKT-021 a seller's verdict with falling average prices names the mixed signal in the snapshot and the brief", () => {
    const stats = fakeStats("Glendale");
    const falling = { dataThrough: "2026-08-14", months: [month("2026-04", 100, 1_700_000), month("2026-05", 100, 1_650_000), month("2026-06", 100, 1_600_000), month("2026-07", 100, 1_550_000), month("2026-08", 30, 1_500_000)] };
    const city = cityFactsFrom(stats, falling);
    assert.equal(city.verdict, "seller");
    assert.equal(city.trend?.direction, "down");
    const facts: MarketFacts = {
      kind: "snapshot", requestedMetrics: [], depth: "analysis",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null, cities: [city], flags: [],
    };
    const snapshot = renderSnapshot(facts);
    assert.match(snapshot, /\*Bottom line:\* Glendale looks like a seller's market/);
    assert.match(snapshot, /One caution: sellers are still getting close to asking, but average sale prices fell \d+\.\d% from/);
    assert.match(snapshot, /not proof that homes lost value/);
    const brief = renderBrief({ ...facts, depth: "brief" });
    assert.match(brief, /Sellers have the upper hand in Glendale/);
    assert.match(brief, /One caution: .*average sale prices fell/);
    const rising = cityFactsFrom(stats, { dataThrough: "2026-08-14", months: falling.months.map((m, i) => ({ ...m, avgPrice: 1_500_000 + i * 50_000 })) });
    assert.ok(!renderSnapshot({ ...facts, cities: [rising] }).includes("One caution"), "agreeing signals get no caution");
  });

  test("IDX-MKT-013 comparisons show each metric side by side with the difference", () => {
    const facts: MarketFacts = {
      kind: "comparison", requestedMetrics: [], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null,
      cities: [cityFactsFrom(fakeStats("Glendale", { avgPricePerSqft: 745, avgDaysOnMarket: 27 }), null), cityFactsFrom(fakeStats("Pasadena"), null)],
      flags: [],
    };
    const text = renderComparison(facts);
    assert.match(text, /^\*Glendale vs Pasadena\*/);
    assert.match(text, /Price per square foot: Glendale \$745\/sq ft \| Pasadena \$831\/sq ft \(Glendale lower by 10%\)/);
    assert.match(text, /Days on market: Glendale 27 days \| Pasadena 34 days/);
  });

  test("IDX-MKT-014 rankings list cities with the metric and sample size", () => {
    const facts: MarketFacts = {
      kind: "ranking", requestedMetrics: ["dom"], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null, cities: [], flags: [],
      ranking: { by: "dom", order: "asc", minSales: 30, rows: [{ city: "Piedmont", n: 54, value: 12.7 }, { city: "Burlingame", n: 62, value: 13.3 }] },
    };
    const text = renderRanking(facts);
    assert.match(text, /\*Cities with the lowest days on market\*/);
    assert.match(text, /1\. Piedmont: 13 days \(54 sales\)/);
    assert.match(renderRanking({ ...facts, ranking: { ...facts.ranking!, rows: [] } }), /can't rank them/);
  });

  test("IDX-MKT-015 a price check compares the target with price per sq ft times size", () => {
    const stats = fakeStats("Pasadena", { soldCount: 120, avgPricePerSqft: 843 });
    const question = { metrics: [], scope: { cities: ["Pasadena"], segment: { beds: 3 } }, depth: "quick" as const, targetPrice: 950_000, sqft: 1800 };
    const check = priceCheckFacts(question, stats, "3+ bed around 1,800 sq ft");
    assert.equal(check.expectedPrice, 1_517_400);
    assert.equal(check.deltaPct, -37.4);
    const facts: MarketFacts = {
      kind: "price_check", requestedMetrics: [], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: "3+ bed around 1,800 sq ft", cities: [cityFactsFrom(stats, null)], priceCheck: check, flags: [],
    };
    const text = renderPriceCheck(facts);
    assert.match(text, /1,800 sq ft would typically close around \$1,517,400/);
    assert.match(text, /\$950,000 is 37\.4% below what similar homes actually sold for/);
  });

  test("IDX-MKT-016 metric registry formats values by unit and labels segments", () => {
    assert.equal(formatMetricValue("median_price", 950_000), "$950,000");
    assert.equal(formatMetricValue("ppsf", 726), "$726/sq ft");
    assert.equal(formatMetricValue("dom", 27.4), "27 days");
    assert.equal(formatMetricValue("sale_to_list", 99.5), "99.5%");
    assert.equal(formatMetricValue("sold_count", null), "n/a");
    assert.ok(Object.values(METRICS).every((m) => m.definition.length > 20));
    assert.equal(segmentLabel({ beds: 3, type: "Condominium", maxPrice: 900_000 }), "3+ bed condo under $900,000");
    assert.equal(segmentLabel(undefined, 1800), "around 1,800 sq ft");
  });

  test("IDX-MKT-017 computeMarketFacts picks the right shape and keeps a listing budget out of the sales segment", async () => {
    const calls: Array<{ city: string; segment: unknown }> = [];
    const deps = {
      dataThrough: async () => "2026-08-14",
      stats: async (city: string, _w: unknown, segment?: unknown) => { calls.push({ city, segment }); return fakeStats(city); },
      monthly: async () => [],
      trend: async () => null,
      ranking: async () => [{ city: "Piedmont", group: "Piedmont", soldCount: 54, avgClosePrice: 1, avgPricePerSqft: 1, avgDaysOnMarket: 12.7, listToClosePct: 1, overAskingPct: 1, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1 }],
    };
    const comparison = await computeMarketFacts({ metrics: ["ppsf"], scope: { cities: ["Glendale", "Pasadena"] }, comparison: "cities", depth: "quick" }, "Glendale", deps);
    assert.equal(comparison?.kind, "comparison");
    assert.equal(comparison?.cities.length, 2);
    const ranking = await computeMarketFacts({ metrics: ["dom"], scope: { cities: [] }, ranking: { by: "dom", order: "asc", limit: 5 }, depth: "quick" }, null, deps);
    assert.equal(ranking?.kind, "ranking");
    assert.equal(ranking?.ranking?.rows[0]?.value, 12.7);
    const check = await computeMarketFacts({ metrics: [], scope: { cities: ["Pasadena"], segment: { beds: 3 } }, depth: "quick", targetPrice: 950_000, sqft: 1800 }, "Pasadena", deps);
    assert.equal(check?.kind, "price_check");
    assert.deepEqual(calls.at(-1)?.segment, { beds: 3, sqftRange: [1440, 2160] });
    assert.equal(await computeMarketFacts({ metrics: [], scope: { cities: [] }, depth: "quick" }, null, deps), null);
  });
});

describe("live MySQL market v2 (skipped when the database is unreachable)", async () => {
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

  test("IDX-MKT-020 the data-through date is real and a 3-month window returns sales", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const through = await getSoldDataThrough();
    assert.match(through, /^\d{4}-\d{2}-\d{2}$/);
    const stats = await getMarketStats("San Diego", windowEndingAt(through, 3));
    assert.ok(stats.soldCount > 100);
    assert.ok((stats.quantiles.p50 ?? 0) > 0);
    const segment = await getMarketStats("San Diego", windowEndingAt(through, 12), { beds: 3, type: "Condominium" });
    assert.ok(segment.soldCount > 0 && segment.soldCount < stats.soldCount * 10);
  });
});
