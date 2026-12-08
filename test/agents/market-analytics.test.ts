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
import { formatCityNotFound, formatMarketSummary, trendSentence } from "../../src/presentation/market-summary.js";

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
  test("the top-25 city query aggregates per city and drops future-dated sales", () => {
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
  test("IDX-MKT-039 AC-C8: the price move is named as a change in the mean of complete months, with both means and both sample sizes, never as a median change", () => {
    const reading = summarizeTrend(SAN_DIEGO_TREND)!;
    assert.ok(reading.priorAvg && reading.recentSales && reading.priorSales);
    const sentence = trendSentence(reading);
    assert.match(sentence, /^The average \(mean\) sale price was (?:up|down) \d+\.\d%: \$[\d,]+ in [A-Z][a-z]{2}(?:-[A-Z][a-z]{2})? \([\d,]+ sales\) versus \$[\d,]+ in [A-Z][a-z]{2}(?:-[A-Z][a-z]{2})? \([\d,]+ sales\)\./);
    assert.match(sentence, /not the median/);
    assert.doesNotMatch(sentence, /median (?:sale )?price (?:was |is )?(?:up|down|rose|fell)/i);
    // The stated change follows from the two stated means (independent arithmetic, rounded as written).
    const [recent, prior] = [...sentence.matchAll(/\$([\d,]+) in/g)].map((m) => Number(m[1]!.replace(/,/g, "")));
    const pct = Number(/was (?:up|down) (\d+\.\d)%/.exec(sentence)![1]);
    assert.ok(Math.abs(Math.abs(((recent! - prior!) / prior!) * 100) - pct) <= 0.06, `${pct}% from ${recent} and ${prior}`);
  });

  test("high-volume city reads as a plain-English paragraph with a verdict", () => {
    const text = formatMarketSummary(SAN_DIEGO, SAN_DIEGO_TREND);
    assert.match(text, /^\*San Diego market snapshot\*/);
    assert.match(text, /3,517 closed residential sales from Mar 31 to Aug 13, 2026/);
    assert.match(text, /median of \$950,000/);
    assert.match(text, /\$726 per sq ft/);
    assert.match(text, /99\.5% of list price/);
    assert.match(text, /The average \(mean\) sale price was up \d+\.\d%: \$[\d,]+ in Jun-Jul/);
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

import { cityFactsFrom, factNumbers, marketSignals, priceCheckFacts, verdictFor, type MarketFacts } from "../../src/agents/market-analytics/facts.js";
import { compDifference, criteriaText, findComparables, impliedRange, MIN_QUALIFIED_COMPS } from "../../src/agents/market-analytics/comparables.js";
import { parseMetrics } from "../../src/nlu/market-question.js";
import { computeMarketFacts, segmentLabel } from "../../src/agents/market-analytics/agent.js";
import { formatMetricValue, METRICS } from "../../src/agents/market-analytics/metrics.js";
import {
  buildCompsQuery,
  buildMarketAggregateQuery,
  buildPriceQuantilesQuery,
  buildQualifiedCompsQuery,
  getMarketStats,
  type CompSubject,
  type SoldComp,
  getSoldDataThrough,
  windowEndingAt,
  type MarketStats,
} from "../../src/data/sold.js";
import { chartMonths, marketBriefView, marketFollowUp, marketPanelView, provenanceFromFacts, renderBrief, renderComparison, renderComps, renderPriceCheck, renderRanking, renderSnapshot, renderTypes, verdictLabel } from "../../src/presentation/market-facts.js";
import type { BriefView } from "../../src/presentation/reply-view.js";

const WINDOW = windowEndingAt("2026-08-14", 12);

function fakeStats(city: string, overrides: Partial<MarketStats> = {}): MarketStats {
  return {
    city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61.2,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 6, activeListings: 2,
    medianDaysOnMarket: 12, priceCutPct: 16.6, quickSalePct: 58, listingSample: { count: 100, firstListed: "2025-06-15", lastListed: "2025-10-02" },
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
  test("IDX-MKT-010 the market label needs agreeing closed-sale signals (D59)", () => {
    // Pasadena-like: every signal at the seller end.
    assert.equal(verdictFor({ soldCount: 441, listToClosePct: 103.2, medianDaysOnMarket: 12, overAskingPct: 55.1, priceCutPct: 16.6 }), "seller");
    // Palm Desert-like: every signal at the buyer end.
    assert.equal(verdictFor({ soldCount: 661, listToClosePct: 96.4, medianDaysOnMarket: 48, overAskingPct: 7.9, priceCutPct: 45.1 }), "buyer");
    // Too few sales or too few signals: no label at all.
    assert.equal(verdictFor({ soldCount: 4, listToClosePct: 103, medianDaysOnMarket: 10, overAskingPct: 60, priceCutPct: 10 }), null);
    assert.equal(verdictFor({ soldCount: 400, listToClosePct: 99.5, medianDaysOnMarket: null, overAskingPct: null, priceCutPct: 20 }), null);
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
    // D189: the sale-to-list sentence gives the over-asking share once, in whole percent.
    assert.match(text, /Sellers got 103\.2% of the final list price on average; 61% of sales closed above asking/);
    assert.doesNotMatch(text, /61\.2%|of sales closed above the asking price/);
    assert.match(text, /\*Month by month\*/);
    assert.match(text, /The average \(mean\) sale price was up/);
    assert.match(text, /\*My read:\* Pasadena looks like a seller's market: sellers got 103\.2% of the final list price on average, half the homes went under contract within 12 days, 61% sold above asking and 17% had a price cut before selling\./);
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
    assert.match(snapshot, /\*My read:\* Glendale looks like a seller's market/);
    assert.match(snapshot, /One caution: sellers are still getting close to asking, but average sale prices fell \d+\.\d% from/);
    assert.match(snapshot, /not proof that homes lost value/);
    const brief = renderBrief({ ...facts, depth: "brief" });
    assert.match(brief, /\*My read:\* Glendale looks like a seller's market/);
    assert.match(brief, /One caution: .*average sale prices fell/);
    const rising = cityFactsFrom(stats, { dataThrough: "2026-08-14", months: falling.months.map((m, i) => ({ ...m, avgPrice: 1_500_000 + i * 50_000 })) });
    assert.ok(!renderSnapshot({ ...facts, cities: [rising] }).includes("One caution"), "agreeing signals get no caution");
  });

  test("IDX-MKT-013 comparisons show each metric side by side with the difference", () => {
    const facts: MarketFacts = {
      kind: "comparison", requestedMetrics: [], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null,
      cities: [cityFactsFrom(fakeStats("Glendale", { avgPricePerSqft: 745, avgDaysOnMarket: 27, medianDaysOnMarket: 9 }), null), cityFactsFrom(fakeStats("Pasadena"), null)],
      flags: [],
    };
    const text = renderComparison(facts);
    assert.match(text, /^\*Glendale vs Pasadena\*/);
    assert.match(text, /Price per square foot: Glendale \$745\/sq ft \| Pasadena \$831\/sq ft \(Glendale lower by 10%\)/);
    assert.match(text, /Days on market \(median\): Glendale 9 days \| Pasadena 12 days/);
  });

  test("IDX-MKT-038 D139: market renderers carry no typed hint; marketFollowUp gives the closing line and its buttons by kind", () => {
    const base = { requestedMetrics: [], window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false }, segmentLabel: null, flags: [] };
    const pasadena = cityFactsFrom(fakeStats("Pasadena"), null);
    const brief: MarketFacts = { ...base, kind: "snapshot", depth: "brief", cities: [pasadena] };
    assert.doesNotMatch(renderBrief(brief), /Say "/);
    assert.match(renderBrief(brief), /data through Aug 14, 2026\.$/, "the source sentence stays");
    assert.deepEqual(marketFollowUp(brief), { text: 'Say "why?" for the numbers or "full analysis" for everything.', actions: [{ label: "Full analysis", message: "full analysis" }] });
    const comparison: MarketFacts = { ...base, kind: "comparison", depth: "quick", cities: [cityFactsFrom(fakeStats("Glendale"), null), pasadena] };
    assert.doesNotMatch(renderComparison(comparison), /Say "/);
    assert.deepEqual(marketFollowUp(comparison), { text: 'Say "why?" for how these are computed, or ask me to compare up to five cities at once.', actions: [], web: "You can compare up to five cities in one question." });
    // UI formatting F5 (D179): the full analysis keeps its "Try ..." line on WhatsApp; the web replaces it with a sentence and buttons.
    assert.deepEqual(marketFollowUp({ ...base, kind: "snapshot", depth: "analysis", cities: [pasadena] }), {
      text: "",
      actions: [{ label: "Recent sales in Pasadena", message: "what sold recently in Pasadena" }, { label: "Homes for sale in Pasadena", message: "homes in Pasadena" }],
      replace: [{ text: 'Try "Pasadena vs another city", "what sold recently in Pasadena", or "is $X fair for a 3 bed in Pasadena".', web: "You can also compare Pasadena with another city, or ask whether a price is fair for a home there." }],
    }, "the full snapshot's next-question hint becomes buttons on the web");
    assert.equal(marketFollowUp({ ...base, kind: "comps", depth: "quick", cities: [pasadena], comps: [] }), undefined, "no sales, nothing to open");
  });

  test("IDX-MKT-040 D138/D144/D145: the snapshot panel puts the scope first, rounds as the text does, charts complete months only, and keeps the mean change apart from the median", () => {
    // A thin first month (10 sales) and the partial month the data ends in (Aug, through the 14th) are left out.
    const trend = { dataThrough: "2026-08-14", months: [month("2026-03", 10, 1_400_000), month("2026-04", 100, 1_500_000), month("2026-05", 100, 1_520_000), month("2026-06", 100, 1_600_000), month("2026-07", 100, 1_640_000), month("2026-08", 40, 1_700_000)] };
    const c = cityFactsFrom(fakeStats("Pasadena", { quickSalePct: 44.7, overAskingPct: 55.1, priceCutPct: 16.6 }), trend);
    const facts: MarketFacts = { kind: "snapshot", requestedMetrics: [], depth: "quick", window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false }, segmentLabel: null, cities: [c], flags: [] };
    const view = marketPanelView(facts)!;
    assert.equal(view.kind, "marketPanel");
    assert.match(view.scope, /^441 closed residential sales \(sale prices, not asking prices\) from Mar 31 to Aug 12, 2026 · data through Aug 14, 2026$/);
    assert.deepEqual(view.kpis.map((k) => k.label), ["Median sale price", "Median days to contract", "Mean sale-to-list ratio", "Price-cut share"]);
    assert.deepEqual(view.kpis.map((k) => k.value), ["$1,298,000", "12 days", "103.2%", "17%"]);
    assert.match(view.kpis[1]!.detail!, /45% under contract within two weeks/, "whole percents, as the text writes them");
    const text = renderSnapshot(facts);
    for (const k of view.kpis) assert.ok(text.includes(k.value.replace(" days", "")), `${k.value} is in the text`);
    assert.deepEqual(view.months.map((m) => m.month), ["2026-04", "2026-05", "2026-06", "2026-07"]);
    assert.deepEqual(chartMonths(c, "2026-08-31").map((m) => m.month).at(-1), "2026-08", "a month that ran to its end is complete");
    assert.equal(view.meanChange?.priorLabel, "Apr-May");
    assert.equal(view.meanChange?.recentSales, 200);
    assert.equal(view.meanChange?.pct, Number(Math.abs(c.trend!.changePct).toFixed(1)));
    assert.ok(!view.kpis.some((k) => /\+|change|up|down/i.test(`${k.value} ${k.detail ?? ""}`)), "no change figure sits on a median KPI");
    assert.equal(marketPanelView({ ...facts, depth: "brief" }), null, "the brief stays text");
    assert.equal(marketPanelView({ ...facts, requestedMetrics: ["median_price"] }), null, "a targeted answer stays text");
    assert.deepEqual(marketPanelView({ ...facts, cities: [cityFactsFrom(fakeStats("Pasadena", { avgPricePerSqft: null as unknown as number }), null)] })!.kpis[0]!.detail, "Average $1,659,955", "a missing figure is left out, not shown as zero");
  });

  test("IDX-MKT-041 review of C3/W3: a flat mean is stated in full, thin and partial months are never charted, the median rule matches the trend, segments give the true reason, and the narrator may quote the means", () => {
    // Flat: both means and both sample sizes, "about level", never a median change.
    const flat = trendSentence({ direction: "flat", changePct: 1.2, recentLabel: "Jun-Jul", priorLabel: "Apr-May", recentAvg: 1_012_000, priorAvg: 1_000_000, recentSales: 190, priorSales: 180 });
    assert.equal(flat, "The average (mean) sale price was about level (within 1.2%): $1,012,000 in Jun-Jul (190 sales) versus $1,000,000 in Apr-May (180 sales). Complete months only; this compares averages of the homes that sold, not the median, and not the value of any one home.");
    const base = { requestedMetrics: [], depth: "quick" as const, window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-31", explicit: false }, segmentLabel: null, flags: [] };
    // A one-sale month inside the range is listed but flagged thin; a city under 10 sales has no months to chart.
    const thin = cityFactsFrom(fakeStats("Thinville", { soldCount: 25 }), { dataThrough: "2026-08-31", months: [month("2026-04", 8, 1_100_000), month("2026-05", 1, 2_400_000), month("2026-06", 9, 1_120_000), month("2026-07", 7, 1_090_000)] });
    assert.deepEqual(chartMonths(thin, "2026-08-31").map((m) => [m.month, Boolean(m.thin)]), [["2026-04", false], ["2026-05", true], ["2026-06", false], ["2026-07", false]]);
    const tiny = cityFactsFrom(fakeStats("Tiny", { soldCount: 6 }), { dataThrough: "2026-08-31", months: [month("2026-04", 1, 900_000), month("2026-05", 2, 950_000), month("2026-06", 2, 980_000), month("2026-07", 1, 990_000)] });
    assert.deepEqual(chartMonths(tiny, "2026-08-31"), []);
    // The same median as summarizeTrend: with counts 13, 40, 60, 100 the cutoff is 12.5, so the 13-sale edge month stays.
    const even = cityFactsFrom(fakeStats("Even"), { dataThrough: "2026-08-31", months: [month("2026-04", 13, 1_000_000), month("2026-05", 40, 1_000_000), month("2026-06", 60, 1_000_000), month("2026-07", 100, 1_000_000)] });
    assert.equal(chartMonths(even, "2026-08-31")[0]?.month, "2026-04");
    // A window that starts mid-month makes that month partial for the monthly table (segments).
    assert.equal(chartMonths(even, "2026-08-31", "2026-04-14")[0]?.month, "2026-05");
    // A segment never gets a trend, so the reason given is that, not "too few sales".
    const segment = marketPanelView({ ...base, kind: "snapshot", segmentLabel: "3+ bed", cities: [cityFactsFrom(fakeStats("Pasadena"), null)] })!;
    assert.ok(segment.notes.includes("No price trend is computed for a filtered set of homes, so the monthly figures are context only."));
    assert.ok(!segment.notes.some((n) => /aren't enough sales per month/.test(n)));
    assert.match(segment.kpis[0]!.detail!, /average \$831 per sq ft/);
    // The narrator's grounding accepts the means and counts the trend sentence states (IDX_LLM=on).
    const pas = cityFactsFrom(fakeStats("Pasadena"), { dataThrough: "2026-08-14", months: [month("2026-04", 100, 1_500_000), month("2026-05", 100, 1_520_000), month("2026-06", 100, 1_600_000), month("2026-07", 100, 1_640_000)] });
    const numbers = factNumbers({ ...base, kind: "snapshot", cities: [pas] });
    for (const v of [pas.trend!.recentAvg, pas.trend!.priorAvg!, pas.trend!.recentSales!, pas.trend!.priorSales!]) assert.ok(numbers.includes(Math.round(v)), `${Math.round(v)} is a fact`);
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

  test("IDX-UI-093 the city ranking and the price check draw the same brief as every other market answer: title, lead, rows or KPIs, cautions and a visible source caption with the period and data date; the web's check accepts them", async () => {
    const { toView } = await import("../../web/src/view-check.js");
    const ranked: MarketFacts = {
      kind: "ranking", requestedMetrics: ["median_price"], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null, cities: [], flags: [],
      ranking: { by: "median_price", order: "desc", minSales: 30, rows: [{ city: "Newport Coast", n: 40, value: 11_171_258 }, { city: "Beverly Hills", n: 143, value: 6_868_118 }] },
    };
    const r = marketBriefView(ranked);
    assert.equal(r?.kind, "brief", "a ranking draws a brief");
    if (r?.kind !== "brief") return;
    assert.equal(r.title, "Cities with the highest median sale price");
    assert.match(r.lead, /^Among cities with at least 30 closed sales/);
    assert.deepEqual(r.cards[0]?.rows.map((row) => [row.label, row.value, row.notes]), [["1. Newport Coast", "$11,171,258", ["40 sales"]], ["2. Beverly Hills", "$6,868,118", ["143 sales"]]]);
    assert.match(r.source, /^Source: MLS closed residential sales .*historical data through Aug 14, 2026\.$/);
    assert.ok(r.notes?.some((n) => n.startsWith("Median sale price: ")), "the metric's definition stays beside the ranking");
    assert.deepEqual(toView(r), r, "the web accepts it");
    assert.equal(marketBriefView({ ...ranked, ranking: { ...ranked.ranking!, rows: [] } }), null, "no cities: the text says why");

    const stats = fakeStats("Irvine", { soldCount: 578 });
    const question = { metrics: [], scope: { cities: ["Irvine"], segment: { beds: 3 } }, depth: "quick" as const, targetPrice: 1_200_000 };
    const check = priceCheckFacts(question, stats, "3+ bed");
    const priced: MarketFacts = {
      kind: "price_check", requestedMetrics: [], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: "3+ bed", cities: [cityFactsFrom(stats, null)], priceCheck: check, flags: [],
    };
    const c = marketBriefView(priced);
    assert.equal(c?.kind, "brief", "a price check draws a brief");
    if (c?.kind !== "brief") return;
    assert.equal(c.title, "Is $1,200,000 fair for 3+ bed in Irvine?");
    assert.ok(c.status?.label, "the reading is the status");
    assert.equal(c.kpis[0]?.value, "$1,200,000");
    assert.ok(c.kpis.some((k) => k.label === "Median sale"), JSON.stringify(c.kpis));
    assert.match(c.lead, /closed residential 3\+ bed sales in Irvine/);
    assert.match(c.source, /^Source: MLS closed residential 3\+ bed sales in Irvine \(sale prices, not asking prices\).*historical data through Aug 14, 2026\.$/);
    assert.deepEqual(toView(c), c, "the web accepts it");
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

describe("market reading, supply, and comparables (D59-D64, review of 2026-11-22)", () => {
  const snapshotOf = (stats: MarketStats, requested: string[] = [], depth: MarketFacts["depth"] = "quick"): MarketFacts => ({
    kind: "snapshot", requestedMetrics: requested as MarketFacts["requestedMetrics"], depth,
    window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
    segmentLabel: null, cities: [cityFactsFrom(stats, null)], listingSample: stats.listingSample ?? null, flags: [],
  });
  // San Diego's real figures, Mar 31 to Aug 14, 2026.
  const SAN_DIEGO_SIGNALS = { soldCount: 3517, avgClosePrice: 1_181_767, avgPricePerSqft: 726, avgDaysOnMarket: 27.1, listToClosePct: 99.5, overAskingPct: 35.7, priceCutPct: 25.7, medianDaysOnMarket: 14, quickSalePct: 51.5, quantiles: { min: 100_000, p25: 700_000, p50: 950_000, p75: 1_400_000, max: 9_000_000 } };

  test("IDX-MKT-030 San Diego is no longer 'fairly balanced': it leans toward sellers, with the signal named", () => {
    const sd = fakeStats("San Diego", SAN_DIEGO_SIGNALS);
    assert.equal(verdictFor({ ...sd, listToClosePct: 99.5 }), "leans_seller");
    const text = renderSnapshot(snapshotOf(sd));
    assert.ok(!/balanced/i.test(text), "no 'balanced' label when a signal is at an extreme");
    assert.match(text, /Half the homes went under contract within 14 days \(median; the average was 27 days, pulled up by slower sales\)\./);
    assert.match(text, /Sellers got 99\.5% of the final list price on average; 36% of sales closed above asking and 26% had a price cut first\./);
    assert.ok(!/room to negotiate\./.test(text.split("*My read:*")[0]!), "the numbers carry no reading of their own");
    // The numbers were just given, so the read names the middle signals instead of repeating them.
    assert.match(text, /\*My read:\* San Diego leans toward sellers: half the homes went under contract within 14 days\. Sale-to-list, the share over asking and the share with a price cut are in the middle\. It isn't a clear seller's market\./);
    assert.equal((text.match(/99\.5%/g) ?? []).length, 1, "each number appears once");
  });

  test("IDX-MKT-031 'balanced' only when every signal is in the middle; opposing signals read as mixed", () => {
    const la = fakeStats("Los Angeles", { soldCount: 3135, listToClosePct: 100.2, medianDaysOnMarket: 21, overAskingPct: 38.4, priceCutPct: 24.6 });
    assert.equal(cityFactsFrom(la, null).verdict, "balanced");
    assert.match(renderSnapshot(snapshotOf(la)), /\*My read:\* Los Angeles looks balanced: none of the signals is at either extreme\./);
    assert.match(renderBrief({ ...snapshotOf(la), depth: "brief" }), /\*My read:\* Los Angeles looks balanced: no signal is at either extreme \(sellers got 100\.2% of the final list price on average, half the homes went under contract within 21 days, 38% sold above asking and 25% had a price cut before selling\)\./);
    // A made-up city: none of the 40 busiest reads as mixed with the real figures.
    const mixed = fakeStats("Example City", { soldCount: 574, listToClosePct: 99.8, medianDaysOnMarket: 12, overAskingPct: 43.6, priceCutPct: 37.1 });
    const city = cityFactsFrom(mixed, null);
    assert.equal(city.verdict, "mixed");
    assert.deepEqual(city.signals?.map((s) => s.lean), ["middle", "seller", "middle", "buyer"]);
    assert.match(renderSnapshot(snapshotOf(mixed)), /\*My read:\* Mixed signals in Example City: half the homes went under contract within 12 days, pointing to competition, while 37% had a price cut before selling, pointing to room to negotiate\./);
    const leansBuyer = fakeStats("Irvine", { soldCount: 794, listToClosePct: 98, medianDaysOnMarket: 23, overAskingPct: 17.3, priceCutPct: 32.8 });
    assert.equal(cityFactsFrom(leansBuyer, null).verdict, "leans_buyer");
    const few = fakeStats("Winters", { soldCount: 6 });
    assert.equal(cityFactsFrom(few, null).verdict, null);
    assert.ok(!renderSnapshot(snapshotOf(few)).includes("My read"));
  });

  test("IDX-MKT-037 the brief leads with the same reading as the snapshot; month-to-month change is evidence; under 10 sales makes no call", () => {
    const sd = fakeStats("San Diego", SAN_DIEGO_SIGNALS);
    const monthly = [["2026-04", 800, 1_150_000, 30, 99.8], ["2026-05", 800, 1_160_000, 29, 99.7], ["2026-06", 800, 1_190_000, 26, 99.4], ["2026-07", 800, 1_210_000, 24, 99.2]].map(([group, soldCount, avgClosePrice, avgDaysOnMarket, listToClosePct]) => ({
      city: "San Diego", group: group as string, soldCount: soldCount as number, avgClosePrice: avgClosePrice as number, avgPricePerSqft: 700, avgDaysOnMarket: avgDaysOnMarket as number, listToClosePct: listToClosePct as number, overAskingPct: 35, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1,
    }));
    const facts: MarketFacts = { ...snapshotOf(sd), depth: "brief", cities: [cityFactsFrom(sd, null, monthly, undefined, "2026-08-14")] };
    const brief = renderBrief(facts);
    assert.match(brief, /^\*My read:\* San Diego leans toward sellers/);
    assert.match(brief, /\nCompared with Apr-May, conditions look much the same \(averages\): sales take less time \(25 days vs 30 days\)/);
    assert.ok(!/upper hand|negotiating room|Well-priced homes can still sell quickly/.test(brief));
    const thin = fakeStats("Winters", { soldCount: 6 });
    const thinBrief = renderBrief({ ...snapshotOf(thin), depth: "brief", cities: [cityFactsFrom(thin, null, monthly.map((m) => ({ ...m, soldCount: 3 })), undefined, "2026-08-14")] });
    assert.match(thinBrief, /^\*Not enough sales in Winters to call it either way\* \(6 sales\)\./);
    assert.ok(!/Compared with/.test(thinBrief), "no month-to-month call from 6 sales");
  });

  test("IDX-MKT-032 supply is 'unavailable' with the reason: inventory, months of supply, pending sales, new listings", () => {
    for (const q of ["what's the inventory in San Diego", "months of supply in San Diego", "pending sales in San Diego", "how many new listings in San Diego"]) {
      assert.ok(parseMetrics(q).includes("inventory"), q);
    }
    const text = renderSnapshot(snapshotOf(fakeStats("San Diego", { ...SAN_DIEGO_SIGNALS, activeListings: 25 }), ["inventory"]));
    assert.match(text, /Unavailable: I can't measure supply \(active inventory, months of supply, pending sales, or new listings\), because the listing feed here is a sample of 100 active listings statewide, listed Jun 15, 2025 to Oct 2, 2025, so it can't be set against these sales\./);
    assert.ok(!/right now/.test(text), "never 'active listings right now'");
    const record = cityFactsFrom(fakeStats("San Diego", { ...SAN_DIEGO_SIGNALS, activeListings: 37 }), null);
    assert.equal("inventory" in record.metrics, false, "no listing count in the facts the narrator may quote");
    assert.ok(!factNumbers({ ...snapshotOf(fakeStats("San Diego", { ...SAN_DIEGO_SIGNALS, activeListings: 37 })) }).includes(37));
    const why = provenanceFromFacts(snapshotOf(fakeStats("San Diego", SAN_DIEGO_SIGNALS))).join("\n");
    assert.match(why, /Market reading: four closed-sale signals/);
    assert.match(why, /Unavailable: I can't measure supply/);
  });

  test("IDX-MKT-033 comparisons quote median days on market and a reading per city", () => {
    const facts: MarketFacts = {
      kind: "comparison", requestedMetrics: ["dom"], depth: "quick",
      window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
      segmentLabel: null, cities: [cityFactsFrom(fakeStats("Pasadena"), null), cityFactsFrom(fakeStats("San Diego", SAN_DIEGO_SIGNALS), null)], flags: [],
    };
    const text = renderComparison(facts);
    assert.match(text, /Days on market \(median\): Pasadena 12 days \| San Diego 14 days/);
    assert.match(text, /My read, from sale-to-list, median days to contract, share over asking, and share with a price cut: Pasadena reads as a seller's market; San Diego reads as leaning toward sellers\./);
  });

  test("IDX-MKT-034 the new queries bind every value; comparables use distance, nearest first, at most 50 rows", () => {
    const agg = buildMarketAggregateQuery({ cities: ["San Diego"] }, WINDOW);
    assert.match(agg.sql, /OriginalListPrice > ListPrice/);
    assert.match(agg.sql, /DaysOnMarket <= 14/);
    const q = buildPriceQuantilesQuery({ cities: ["San Diego"] }, WINDOW);
    assert.match(q.sql, /AS dom_p50/);
    assert.equal(placeholderCount(q.sql), q.params.length);
    const subject: CompSubject = { city: "Irvine", type: "SingleFamilyResidence", beds: 5, baths: 3, sqft: 2769, yearBuilt: 1976, latitude: 33.68, longitude: -117.82 };
    const near = buildQualifiedCompsQuery(subject, WINDOW, 1, 999);
    assert.equal(placeholderCount(near.sql), near.params.length);
    assert.match(near.sql, /HAVING distance_miles <= \?/);
    assert.match(near.sql, /ORDER BY distance_miles ASC, CloseDate DESC/);
    assert.match(near.sql, /BedroomsTotal BETWEEN \? AND \?/);
    assert.match(near.sql, /YearBuilt BETWEEN \? AND \?/);
    assert.ok(!near.sql.includes("Irvine") && !near.sql.includes("33.68"), "values are parameters, never SQL text");
    assert.equal(near.params.at(-1), 50);
    const half = buildQualifiedCompsQuery({ ...subject, baths: 2.5 }, WINDOW, 1);
    const bathsAt = half.sql.split("?").findIndex((part) => /BathroomsTotalInteger BETWEEN $/.test(part.trimEnd() + " "));
    assert.ok(bathsAt >= 0);
    assert.deepEqual([half.params[bathsAt], half.params[bathsAt + 1]], [1.5, 3.5], "baths within one of 2.5, not 1 to 4");
    const city = buildQualifiedCompsQuery({ ...subject, latitude: null, longitude: null }, WINDOW, 1);
    assert.match(city.sql, /City = \?/);
    assert.ok(!/HAVING/.test(city.sql));
    assert.equal(placeholderCount(city.sql), city.params.length);
  });

  test("IDX-MKT-035 comparables widen 1 mile, 2 miles, then the city; each says how it differs; fewer than 3 is 'not enough'", async () => {
    const subject: CompSubject = { city: "Irvine", type: "SingleFamilyResidence", beds: 5, baths: 3, sqft: 2769, yearBuilt: 1976, latitude: 33.68, longitude: -117.82 };
    const sale = (n: number, extra: Partial<SoldComp> = {}): SoldComp => ({ listingKey: n, address: `${n} Comp`, city: "Irvine", closeDate: "2026-06-30", closePrice: 3_000_000, listPrice: 3_000_000, livingArea: 2_769, beds: 5, baths: 3, daysOnMarket: 9, pricePerSqft: 1_083, distanceMiles: 0.5, yearBuilt: 1976, ...extra });
    const radii: Array<number | null> = [];
    const widened = await findComparables(subject, WINDOW, async (_s, _w, r) => { radii.push(r); return r === 1 ? [sale(1)] : r === 2 ? [sale(1), sale(2), sale(3)] : []; });
    assert.deepEqual(radii, [1, 2]);
    assert.equal(widened.radiusMiles, 2);
    assert.ok(widened.enough);
    assert.match(widened.criteria, /within 2 miles$/);
    const thin = await findComparables(subject, WINDOW, async (_s, _w, r) => (r === 1 ? [sale(1), sale(2)] : r === 2 ? [sale(1)] : []));
    assert.equal(thin.comps.length, 2, "the largest set found is kept");
    assert.equal(thin.enough, false);
    assert.equal(MIN_QUALIFIED_COMPS, 3);
    const noMap = await findComparables({ ...subject, latitude: null, longitude: null }, WINDOW, async (_s, _w, r) => (r == null ? [sale(1), sale(2), sale(3)] : []));
    assert.equal(noMap.radiusMiles, null);
    assert.match(noMap.criteria, /in Irvine, since the listing has no map location$/);
    assert.equal(compDifference(subject, sale(4, { distanceMiles: 0.9, beds: 4, livingArea: 2_832, yearBuilt: 1971 })), "0.9 mi away; 1 fewer bed, 60 sq ft larger, built 1971, 5 years older");
    assert.equal(compDifference(subject, sale(5, { distanceMiles: 0.04 })), "under 0.1 mi away; similar size and layout");
    assert.deepEqual(impliedRange(subject, [sale(1, { pricePerSqft: 1_042 }), sale(2, { pricePerSqft: 1_317 }), sale(3)]), { low: 2_885_000, high: 3_647_000, ppsfLow: 1_042, ppsfHigh: 1_317 });
    assert.equal(impliedRange(subject, [sale(1), sale(2)]), null, "no implied range from fewer than 3 sales");
    assert.match(criteriaText(subject, 1), /^same property type, beds and baths within one, size within 20% of 2,769 sq ft, built within 20 years of 1976, within 1 mile$/);
    const facts: MarketFacts = {
      kind: "comps", requestedMetrics: [], depth: "quick", window: { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false }, segmentLabel: null,
      cities: [{ city: "Irvine", n: 2, first: null, last: null, monthsCovered: 0, metrics: {}, trend: null, months: [], verdict: null, flags: [] }],
      comps: [sale(1), sale(2)], compSet: { label: "19 Rippling, Irvine", criteria: thin.criteria, differences: ["0.5 mi away; similar size and layout", "0.5 mi away; similar size and layout"], enough: false }, flags: [],
    };
    assert.match(renderComps(facts), /^\*Sales most like 19 Rippling, Irvine\*\nMatched on: .*Only 2, too few to judge an asking price\.\n#1 2026-06-30: 1 Comp sold for \$3,000,000 .*\(0\.5 mi away; similar size and layout\)/);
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

  test("IDX-MKT-036 the live signals and listing sample come back for San Diego", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const through = await getSoldDataThrough();
    const stats = await getMarketStats("San Diego", windowEndingAt(through, 12));
    assert.ok((stats.medianDaysOnMarket ?? 0) > 0 && (stats.medianDaysOnMarket ?? 0) <= (stats.avgDaysOnMarket ?? 0), "the median sits below the skewed average");
    assert.ok((stats.priceCutPct ?? -1) >= 0 && (stats.priceCutPct ?? 101) <= 100);
    assert.ok((stats.quickSalePct ?? -1) >= 0);
    assert.ok((stats.listingSample?.count ?? 0) > 0);
    assert.match(stats.listingSample?.firstListed ?? "", /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(marketSignals(stats).length === 4);
  });
});

describe("UI formatting F6: comparison and snapshot briefs (D175, D176, AC-U9)", () => {
  const window = { ...WINDOW, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false };
  const TREND = { dataThrough: "2026-08-14", months: [month("2026-04", 100, 1_500_000), month("2026-05", 100, 1_520_000), month("2026-06", 100, 1_600_000), month("2026-07", 100, 1_640_000)] };
  /** Every string a brief draws, to check it carries no pipe-separated row. */
  const drawn = (v: BriefView) => [v.title, v.lead, ...v.kpis.flatMap((k) => [k.label, k.value, k.detail ?? ""]), ...v.cards.flatMap((c) => [c.title, ...c.rows.flatMap((r) => [r.label, r.value, ...(r.notes ?? [])])]), ...(v.notes ?? []), v.source].join("\n");

  test("IDX-MKT-042 AC-U9: a city comparison is a brief of one card per city and a Difference card, built from the text's own figures; the reading leads, marked as mine; the trend is a change in the mean with its sample sizes; thin, mixed, zero-base and sales-volume cases stay honest; a city with no sales keeps the text", () => {
    const glendale = cityFactsFrom(fakeStats("Glendale", { avgPricePerSqft: 745, avgDaysOnMarket: 27, medianDaysOnMarket: 9, listToClosePct: 98, overAskingPct: 20, priceCutPct: 40, quickSalePct: 30 }), null);
    const pasadena = cityFactsFrom(fakeStats("Pasadena"), TREND);
    const facts: MarketFacts = { kind: "comparison", requestedMetrics: [], depth: "quick", window, segmentLabel: null, cities: [glendale, pasadena], flags: [] };
    const text = renderComparison(facts);
    const view = marketBriefView(facts)!;
    assert.equal(view.kind, "brief");
    assert.equal(view.title, "Glendale vs Pasadena");
    assert.deepEqual(view.cards.map((c) => c.title), ["Glendale", "Pasadena", "Difference"]);
    // Each city's figure is the one its text row gives ("Glendale $745/sq ft"), labelled as the text labels it.
    for (const card of view.cards.slice(0, 2)) {
      for (const row of card.rows) {
        if (row.label === "Closed sales") assert.match(text, new RegExp(`${card.title}: ${row.value} sales`));
        else if (row.label === "My read") assert.ok(text.includes(`${card.title} reads as ${row.value.charAt(0).toLowerCase()}${row.value.slice(1)}`), row.value);
        else if (row.label !== "Average sale price change" && row.value !== "Unavailable") assert.ok(text.includes(`${row.label}: `) && text.includes(`${card.title} ${row.value}`), `${card.title} ${row.label} ${row.value}`);
      }
    }
    assert.deepEqual(view.cards[0]!.rows.find((r) => r.label === "Price per square foot"), { label: "Price per square foot", value: "$745/sq ft" });
    assert.deepEqual(view.cards[0]!.rows.find((r) => r.label === "Days on market (median)"), { label: "Days on market (median)", value: "9 days" });
    assert.deepEqual(view.cards[0]!.rows.find((r) => r.label === "Average sale price change"), { label: "Average sale price change", value: "Unavailable" }, "a figure the data lacks says so");
    const t = pasadena.trend!;
    assert.deepEqual(view.cards[1]!.rows.find((r) => r.label === "Average sale price change"), {
      label: "Average sale price change",
      value: `${t.direction === "up" ? "Up" : t.direction === "down" ? "Down" : "About level"} ${t.direction === "flat" ? `(within ${Math.abs(t.changePct).toFixed(1)}%)` : `${Math.abs(t.changePct).toFixed(1)}%`}`,
      notes: [`Average (mean) sale price, ${t.recentLabel} vs ${t.priorLabel}`, `${t.recentSales} vs ${t.priorSales} sales`],
    });
    assert.ok(text.includes(`Pasadena ${view.cards[1]!.rows.find((r) => r.label === "Average sale price change")!.value.toLowerCase()}`), "the text's own trend figure");
    for (const row of view.cards[2]!.rows) assert.ok(text.includes(`${row.label}: `) && text.toLowerCase().includes(`(${row.value.toLowerCase()})`), row.value);
    assert.deepEqual(view.cards[2]!.rows.find((r) => r.label === "Sale-to-list ratio"), { label: "Sale-to-list ratio", value: "Glendale lower by 5.2 points" }, "a percentage differs in points (D186)");
    assert.ok(view.cards[2]!.rows.some((r) => r.value === "Glendale lower by 10%"));
    const read = (c: typeof glendale) => verdictLabel(c.verdict!).split(": ")[0];
    assert.equal(view.lead, `By my read of four closed-sale signals, Glendale reads as ${read(glendale)}, and Pasadena reads as ${read(pasadena)}.`);
    assert.ok(view.notes?.includes("A change in the average sale price reflects which homes sold, not the value of any one home."));
    assert.equal(view.source, "Source: MLS closed residential sales in Glendale and Pasadena (sale prices, not asking prices) from Mar 31 to Aug 12, 2026; historical data through Aug 14, 2026.");
    assert.doesNotMatch(drawn(view), /\|/, "no pipe-separated row");
    assert.doesNotMatch(view.lead, /:/, "no colon in the lead (D176)");

    const three: MarketFacts = { ...facts, requestedMetrics: ["dom"], cities: ["Burbank", "Glendale", "Pasadena"].map((c) => cityFactsFrom(fakeStats(c), null)) };
    const threeView = marketBriefView(three)!;
    assert.deepEqual(threeView.cards.map((c) => c.title), ["Burbank", "Glendale", "Pasadena"], "no difference card for three cities");
    assert.equal(threeView.lead, `By my read of four closed-sale signals, Burbank, Glendale and Pasadena all read as ${read(three.cities[0]!)}.`);
    assert.deepEqual(threeView.cards[0]!.rows.map((r) => r.label), ["Closed sales", "Days on market (median)", "My read"]);

    // A "mixed" reading: a short label, its explanation as a sub-note, and a lead with no colon.
    const mixed = { ...glendale, verdict: "mixed" as const };
    const mixedView = marketBriefView({ ...facts, cities: [mixed, pasadena] })!;
    assert.equal(mixedView.lead, `By my read of four closed-sale signals, Glendale reads as mixed, and Pasadena reads as ${read(pasadena)}.`);
    assert.deepEqual(mixedView.cards[0]!.rows.at(-1), { label: "My read", value: "Mixed", notes: ["Some signals favor sellers, others buyers"] });

    // A thin city: no reading, said so in the lead and the card, and no relative differences against it.
    const thin = cityFactsFrom(fakeStats("Bradbury", { soldCount: 3 }), null);
    const thinView = marketBriefView({ ...facts, cities: [thin, pasadena] })!;
    assert.equal(thinView.lead, `By my read of four closed-sale signals, Bradbury has too few sales to call, and Pasadena reads as ${read(pasadena)}.`);
    assert.deepEqual(thinView.cards[0]!.rows.at(-1), { label: "My read", value: "Too few sales to call" });
    assert.deepEqual(thinView.cards.map((c) => c.title), ["Bradbury", "Pasadena"]);

    // A zero base never prints "Infinity%"; sales volume is not a second "Closed sales" row.
    const zero = marketBriefView({ ...facts, requestedMetrics: ["over_asking_share"], cities: [glendale, cityFactsFrom(fakeStats("Pasadena", { overAskingPct: 0 }), null)] })!;
    assert.doesNotMatch(drawn(zero), /Infinity|NaN/);
    const volume = marketBriefView({ ...facts, requestedMetrics: ["sold_count"] })!;
    assert.deepEqual(volume.cards[0]!.rows.map((r) => r.label), ["Closed sales", "My read"]);

    const empty: MarketFacts = { ...facts, cities: [glendale, cityFactsFrom(fakeStats("Nowhere", { soldCount: 0 }), null)] };
    assert.equal(marketBriefView(empty), null);
  });

  test("IDX-MKT-043 AC-U9, AC-U10: a snapshot of named figures is a brief of KPIs with the text's values and qualifiers; the trend's caveats stay as notes; the general snapshot keeps the panel; analysis, a missing trend or too many cautions keep the text", () => {
    const c = cityFactsFrom(fakeStats("Walnut", { soldCount: 86, listToClosePct: 99.5, overAskingPct: 37, priceCutPct: 20 }), null);
    const ratio: MarketFacts = { kind: "snapshot", requestedMetrics: ["sale_to_list"], depth: "quick", window, segmentLabel: null, cities: [c], flags: [] };
    const text = renderSnapshot(ratio);
    const view = marketBriefView(ratio)!;
    assert.equal(view.title, "Walnut market snapshot");
    assert.equal(view.lead, "86 closed residential sales in Walnut from Mar 31 to Aug 12, 2026.");
    assert.deepEqual(view.kpis, [{ label: "Mean sale-to-list ratio", value: "99.5%", detail: "37% closed above asking · 20% had a price cut first" }]);
    assert.match(text, /Sellers got 99\.5% of the final list price on average; 37% of sales closed above asking and 20% had a price cut first\./, "the text's figures");
    assert.match(view.source, /^Source: MLS closed residential sales in Walnut \(sale prices, not asking prices\) from Mar 31 to Aug 12, 2026; historical data through Aug 14, 2026\.$/);
    assert.equal(marketPanelView(ratio), null, "the panel is for the general snapshot");

    const pasadena = cityFactsFrom(fakeStats("Pasadena"), TREND);
    const trend: MarketFacts = { ...ratio, requestedMetrics: ["trend"], cities: [pasadena] };
    const trendText = renderSnapshot(trend);
    const trendView = marketBriefView(trend)!;
    const t = pasadena.trend!;
    assert.equal(trendView.kpis[0]!.label, "Average sale price change");
    assert.equal(trendView.kpis[0]!.value, `${t.direction === "up" ? "Up" : "Down"} ${Math.abs(t.changePct).toFixed(1)}%`);
    assert.ok(trendText.includes(`was ${t.direction} ${Math.abs(t.changePct).toFixed(1)}%: ${trendView.kpis[0]!.detail!.split(" vs ")[0]} versus ${trendView.kpis[0]!.detail!.split(" vs ")[1]}`), trendView.kpis[0]!.detail);
    assert.equal(trendView.notes?.[0], "This compares averages of the homes that sold in complete months, not the median and not the value of any one home.");
    assert.ok(trendText.includes(trendView.notes![1]!), "the composition caveat, word for word");
    // A long paragraph on the web is gone: the brief has no string over 240 characters (AC-U10).
    assert.ok(drawn(trendView).split("\n").every((line) => line.length <= 240));

    // A flat average: the text's caution ends with a typed ask; the brief keeps the caution without it.
    const flat = cityFactsFrom(fakeStats("Pasadena"), { dataThrough: "2026-08-14", months: ["2026-04", "2026-05", "2026-06", "2026-07"].map((m) => month(m, 100, 1_500_000)) });
    const flatFacts: MarketFacts = { ...ratio, requestedMetrics: ["trend"], cities: [flat] };
    assert.match(renderSnapshot(flatFacts), /so ask me to compare condos and houses\./, "WhatsApp keeps its ask");
    const flatView = marketBriefView(flatFacts)!;
    assert.match(flatView.kpis[0]!.value, /^About level \(within 0\.0%\)$/);
    assert.ok(flatView.notes!.includes("A flat average doesn't mean nothing moved: the mix of homes sold can move it either way."));
    assert.doesNotMatch(drawn(flatView), /ask me/);

    assert.equal(marketBriefView({ ...ratio, requestedMetrics: [] }), null, "the general snapshot keeps the panel");
    assert.ok(marketPanelView({ ...ratio, requestedMetrics: [] }));
    assert.equal(marketBriefView({ ...ratio, depth: "analysis" }), null, "an analysis keeps its month table in the text");
    assert.equal(marketBriefView({ ...trend, cities: [cityFactsFrom(fakeStats("Pasadena"), null)] }), null, "no trend: the text's default summary stays");

    const thin = cityFactsFrom(fakeStats("Bradbury", { soldCount: 3 }), null);
    const thinView = marketBriefView({ ...ratio, requestedMetrics: ["median_price"], cities: [thin] })!;
    assert.deepEqual(thinView.notes, ["With only 3 sales, treat these numbers as a rough guide rather than a market read."], "one caution, not two");
    assert.ok(renderSnapshot({ ...ratio, requestedMetrics: ["median_price"], cities: [thin] }).includes("(only 3 sales, so treat median sale price as a rough guide)"));
  });

  test("IDX-MKT-044 AC-U9: condos vs houses is a brief of one card per type and the combined line, with the text's counts, medians and mean changes, and the mix-shift caution", () => {
    const condos = { ...cityFactsFrom(fakeStats("Irvine", { soldCount: 403, quantiles: { min: 300_000, p25: 900_000, p50: 1_210_000, p75: 1_500_000, max: 3_000_000 }, avgDaysOnMarket: 42 }), null, [], "Condos"), momentum: { recentLabel: "Jun-Jul", priorLabel: "Apr-May", avgPrice: [1_300_000, 1_255_800] as [number, number], dom: [40, 44] as [number, number], saleToList: [98, 98] as [number, number], sales: [200, 203] as [number, number] }, share: { prior: 50, recent: 50.1 } };
    const houses = { ...cityFactsFrom(fakeStats("Irvine", { soldCount: 321, quantiles: { min: 900_000, p25: 1_600_000, p50: 2_168_000, p75: 2_900_000, max: 9_000_000 }, avgDaysOnMarket: 33 }), null, [], "Single-family homes"), momentum: { recentLabel: "Jun-Jul", priorLabel: "Apr-May", avgPrice: [2_000_000, 2_028_000] as [number, number], dom: [30, 35] as [number, number], saleToList: [99, 99] as [number, number], sales: [160, 161] as [number, number] } };
    const combined = { ...cityFactsFrom(fakeStats("Irvine", { soldCount: 794, quantiles: { min: 300_000, p25: 1_000_000, p50: 1_486_500, p75: 2_000_000, max: 9_000_000 } }), null), momentum: null };
    const facts: MarketFacts = { kind: "types", requestedMetrics: [], depth: "quick", window, segmentLabel: null, cities: [condos, houses], combined, flags: [] };
    const text = renderTypes(facts);
    const view = marketBriefView(facts)!;
    assert.equal(view.title, "Condos vs Single-family homes in Irvine");
    assert.deepEqual(view.cards.map((c) => c.title), ["Condos", "Single-family homes", "All types combined"]);
    assert.deepEqual(view.cards[0]!.rows, [
      { label: "Closed sales", value: "403" },
      { label: "Median sale price", value: "$1,210,000" },
      { label: "Days on market (average)", value: "42 days" },
      { label: "Average sale price change", value: "Down 3.4%", notes: ["Average (mean) sale price, Jun-Jul vs Apr-May", "203 vs 200 sales"] },
    ]);
    assert.equal(view.lead, "Condos sold for a median of $1,210,000 and single-family homes sold for a median of $2,168,000.");
    assert.equal(view.cards[1]!.rows.at(-1)?.value, "About level (within 1.4%)", "inside the trend's 1.5% band");
    const sparse = marketBriefView({ ...facts, cities: [{ ...condos, momentum: { ...condos.momentum, sales: [4, 3] as [number, number] } }, houses] })!;
    assert.deepEqual(sparse.cards[0]!.rows.at(-1), { label: "Average sale price change", value: "Too few sales to compare", notes: ["Average (mean) sale price, Jun-Jul vs Apr-May", "3 vs 4 sales"] });
    assert.match(text, /Condos: 403 sales, median \$1,210,000, 42 days on market; average \(mean\) sale price down 3\.4% \(Jun-Jul vs Apr-May, 203 vs 200 sales\)\./);
    assert.deepEqual(view.cards[2]!.rows.at(-1), { label: "Average sale price change", value: "Unavailable", notes: ["Not enough sales for a trend"] });
    assert.match(text, /All types combined: 794 sales, median \$1,486,500; not enough sales for a price trend\./);
    assert.equal(view.notes?.[0], "Condos were 50% of sales in Apr-May and 50.1% in Jun-Jul, about the same share. A change in that share moves the combined median without any single home changing value, so judge each type on its own.");
    assert.match(text, /50% of sales in Apr-May and 50\.1% in Jun-Jul: about the same share of condos/);
    assert.match(view.source, /^Source: MLS closed residential sales in Irvine \(sale prices, not asking prices\)/);
  });

  test("IDX-MKT-046 D192: a comparison of more cities than it holds names the ones left out on both channels; five cities close without inviting more; a title past 120 characters falls back to a count", () => {
    const five = ["Arcadia", "Burbank", "Glendale", "Pasadena", "Pomona"].map((c) => cityFactsFrom(fakeStats(c), null));
    const facts: MarketFacts = { kind: "comparison", requestedMetrics: ["dom"], depth: "quick", window, segmentLabel: null, cities: five, flags: [], leftOutCities: ["Claremont", "Upland"] };
    assert.match(renderComparison(facts), /\n\nI compared the first five cities you named; ask about Claremont and Upland separately\.$/);
    const view = marketBriefView(facts)!;
    assert.equal(view.cards.length, 5);
    assert.ok(view.notes?.includes("I compared the first five cities you named; ask about Claremont and Upland separately."));
    assert.deepEqual(marketFollowUp(facts), { text: 'Say "why?" for how these are computed.', actions: [] }, "no invitation past the limit");
    assert.doesNotMatch(renderComparison({ ...facts, leftOutCities: undefined }), /compared the first/);
    const long = ["Rancho Palos Verdes", "Rolling Hills Estates", "Rancho Santa Margarita", "La Canada Flintridge", "Sample Community Village East"].map((c) => cityFactsFrom(fakeStats(c), null));
    assert.equal(marketBriefView({ ...facts, cities: long, leftOutCities: undefined })!.title, "5 cities compared");
  });

  test("IDX-MKT-045 D186-D191: the WhatsApp market text says a percentage gap in points, never prints Infinity or a difference against a thin city, calls the trend an average sale price change that is 'about level' inside its band, names the final list price, gives the over-asking share once in whole percent, reconciles a reading with a price change that disagrees, and shows no condo-vs-house change under the trend's 20-sale floor", () => {
    const glendale = cityFactsFrom(fakeStats("Glendale", { avgPricePerSqft: 745, medianDaysOnMarket: 9, listToClosePct: 98 }), null);
    const flatTrend = { dataThrough: "2026-08-14", months: ["2026-04", "2026-05", "2026-06", "2026-07"].map((m, i) => month(m, 100, 1_500_000 - i * 2_000)) };
    const pasadena = cityFactsFrom(fakeStats("Pasadena"), flatTrend);
    const facts: MarketFacts = { kind: "comparison", requestedMetrics: [], depth: "quick", window, segmentLabel: null, cities: [glendale, pasadena], flags: [] };
    const text = renderComparison(facts);
    assert.match(text, /Sale-to-list ratio: Glendale 98% \| Pasadena 103\.2% \(Glendale lower by 5\.2 points\)/, "D186: points, not a relative 5%");
    assert.match(text, /Price per square foot: Glendale \$745\/sq ft \| Pasadena \$831\/sq ft \(Glendale lower by 10%\)/, "a price stays relative");
    assert.match(text, /Average sale price change: Glendale n\/a \| Pasadena about level \(within 0\.\d%\)/, "D187: no 'Price trend', no signed figure inside the band");
    assert.doesNotMatch(text, /Price trend|[+-]\d+\.\d%/);

    // D186: a zero base and a thin city give no difference at all.
    const zero = renderComparison({ ...facts, requestedMetrics: ["over_asking_share"], cities: [glendale, cityFactsFrom(fakeStats("Pasadena", { overAskingPct: 0 }), null)] });
    assert.doesNotMatch(zero, /Infinity|NaN/);
    assert.match(zero, /\(Glendale higher by 61\.2 points\)/, "a points gap needs no non-zero base");
    const zeroPrice = renderComparison({ ...facts, requestedMetrics: ["median_price"], cities: [glendale, cityFactsFrom(fakeStats("Pasadena", { quantiles: { min: 0, p25: 0, p50: 0, p75: 0, max: 0 } }), null)] });
    assert.doesNotMatch(zeroPrice, /Infinity|NaN|higher by|lower by/);
    const thin = renderComparison({ ...facts, cities: [cityFactsFrom(fakeStats("Bradbury", { soldCount: 3 }), null), pasadena] });
    assert.doesNotMatch(thin, /higher by|lower by|about the same/, "no difference against 3 sales");

    // D190: a seller's reading beside a falling average is reconciled, with the months it compares.
    const falling = cityFactsFrom(fakeStats("Pasadena"), { dataThrough: "2026-08-14", months: ["2026-04", "2026-05", "2026-06", "2026-07"].map((m, i) => month(m, 100, 1_600_000 - i * 60_000)) });
    assert.ok(falling.verdict === "seller" || falling.verdict === "leans_seller", String(falling.verdict));
    const tension = renderComparison({ ...facts, cities: [glendale, falling] });
    assert.match(tension, /In Pasadena, though, the average sale price fell \d+\.\d% \(Jun-Jul vs Apr-May\); that can reflect which homes sold, not lost value\./);
    assert.doesNotMatch(text, /though, the average/, "agreeing signals get no sentence");

    // D188, D189: the final list price, and the over-asking share once, in whole percent.
    const ratio: MarketFacts = { kind: "snapshot", requestedMetrics: ["sale_to_list", "over_asking_share"], depth: "quick", window, segmentLabel: null, cities: [pasadena], flags: [] };
    const ratioText = renderSnapshot(ratio);
    assert.match(ratioText, /Sellers got 103\.2% of the final list price on average; 61% of sales closed above asking/);
    assert.doesNotMatch(ratioText, /61\.2%/, "not 61% and 61.2% in one reply");
    assert.match(renderSnapshot({ ...ratio, requestedMetrics: ["over_asking_share"] }), /61% of sales closed above the asking price\./);
    const ratioView = marketBriefView(ratio)!;
    assert.deepEqual(ratioView.kpis.map((k) => k.label), ["Mean sale-to-list ratio"], "the web does not repeat it either");
    const analysis = renderSnapshot({ ...ratio, depth: "analysis", requestedMetrics: ["over_asking_share"] });
    assert.equal(analysis.match(/closed above the asking price/g)?.length, 1, "the analysis does not add it twice");
    const noRatio = cityFactsFrom(fakeStats("Pasadena", { listToClosePct: null }), null);
    assert.match(renderSnapshot({ ...ratio, cities: [noRatio] }), /61% of sales closed above the asking price/, "kept when sale-to-list has no figure");

    // D191: condos vs houses gives each change its sample sizes, the flat band, and no figure under 10 sales.
    const momentum = (avg: [number, number], sales: [number, number]) => ({ recentLabel: "Jun-Jul", priorLabel: "Apr-May", avgPrice: avg, dom: [40, 40] as [number, number], saleToList: [98, 98] as [number, number], sales });
    const condos = { ...cityFactsFrom(fakeStats("Walnut", { soldCount: 7 }), null, [], "Condos"), momentum: momentum([900_000, 1_000_000], [3, 4]) };
    const houses = { ...cityFactsFrom(fakeStats("Walnut", { soldCount: 76 }), null, [], "Single-family homes"), momentum: momentum([1_300_000, 1_310_000], [33, 35]) };
    const mid = { ...cityFactsFrom(fakeStats("Walnut", { soldCount: 40 }), null, [], "Townhomes"), momentum: momentum([800_000, 850_000], [11, 12]) };
    assert.match(renderTypes({ kind: "types", requestedMetrics: [], depth: "quick", window, segmentLabel: null, cities: [mid, houses], flags: [] }), /Townhomes: [^\n]*; too few sales to compare average prices \(Jun-Jul vs Apr-May, 12 vs 11 sales\)/, "the trend's own 20-sale floor");
    const types = renderTypes({ kind: "types", requestedMetrics: [], depth: "quick", window, segmentLabel: null, cities: [condos, houses], flags: [] });
    assert.match(types, /Condos: 7 sales, [^\n]*; too few sales to compare average prices \(Jun-Jul vs Apr-May, 4 vs 3 sales\)\./);
    assert.match(types, /Single-family homes: 76 sales, [^\n]*; average \(mean\) sale price about level, within 0\.8% \(Jun-Jul vs Apr-May, 35 vs 33 sales\)\./);
    assert.doesNotMatch(types, /up 11\.1%|up 0\.8%/);
  });
});

