import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import type { ActiveListing, ListingDetails, SearchOptions } from "../../src/data/listings.js";
import type { MarketStats, SoldComp } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import type { PropertyFilters } from "../../src/nlu/property-filters.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "./router.test.js";

function listing(n: number, overrides: Partial<ActiveListing> = {}): ActiveListing {
  return {
    listingId: String(n), displayId: `MLS${n}`, address: `${n} Test Ave`, city: "Irvine",
    zip: null, type: "SingleFamilyResidence", price: 1_000_000 + n * 10_000, beds: 3, baths: 2,
    sqft: 1_500 + n * 10, hoa: null, pool: false, view: false, daysOnMarket: 5, photoCount: 4, hasHoa: null, garage: null, stories: null, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null, ...overrides,
  };
}

function stats(city: string, soldCount = 500): MarketStats {
  return {
    city, group: null, soldCount, avgClosePrice: 1_100_000, avgPricePerSqft: 700, avgDaysOnMarket: 25, listToClosePct: 99.5, overAskingPct: 38,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-13", monthsCovered: 6, activeListings: 1,
    quantiles: { min: 300_000, p25: 700_000, p50: 950_000, p75: 1_300_000, max: 9_000_000 },
    window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

function comp(n: number): SoldComp {
  return { listingKey: n, address: `${n} Sold St`, city: "Pasadena", closeDate: `2026-07-${String(n).padStart(2, "0")}`, closePrice: 900_000 + n, listPrice: 899_000, livingArea: 1_400, beds: 3, baths: 2, daysOnMarket: 12, pricePerSqft: 643 };
}

interface Harness extends OrchestratorDeps {
  now?: () => number;
  recommendations: Array<{ seedId?: string; exclude?: readonly string[] }>;
  searches: Array<{ filters: Partial<PropertyFilters>; options: SearchOptions }>;
  semantics: Array<{ query: string; options: Parameters<SemanticFn>[1] }>;
  markets: string[];
}

const CITY_BY_ID: Record<string, string> = { "101": "Topanga", "102": "Lake Arrowhead", "103": "Chico", "104": "Hemet", "105": "Irvine", "106": "Orange" };

function harness(options: { resultsFor?: (filters: Partial<PropertyFilters>, page: number) => ActiveListing[]; perPage?: number } = {}): Harness {
  const perPage = options.perPage ?? 5;
  const searches: Harness["searches"] = [];
  const recommendations: Harness["recommendations"] = [];
  const semantics: Harness["semantics"] = [];
  const markets: string[] = [];
  const search: SearchFn = async (filters, opts) => {
    searches.push({ filters, options: opts });
    const page = opts.page ?? 1;
    const listings = options.resultsFor
      ? options.resultsFor(filters, page)
      : Array.from({ length: perPage }, (_, i) => listing((page - 1) * perPage + i + 1, { city: filters.city ?? "Irvine" }));
    return { listings, page, limit: opts.limit ?? 5 };
  };
  const semantic: SemanticFn = async (query, opts) => {
    semantics.push({ query, options: opts });
    const exclude = new Set(opts?.exclude ?? []);
    const all = Object.entries(CITY_BY_ID).map(([id, city]) => listing(Number(id), { city, ...(id === "101" ? { type: "Cabin" } : {}) }));
    const listings = all.filter((l) => !exclude.has(l.listingId) && (!opts?.filters?.city || l.city === opts.filters.city)).slice(0, 5);
    return { listings, matches: listings.map((l, i) => ({ listingId: l.listingId, score: 0.5 - i * 0.03, why: "quiet and wooded" })), filtered: Boolean(opts?.filters?.city) };
  };
  return {
    searches,
    recommendations,
    semantics,
    markets,
    search,
    semantic,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    recommendation: {
      engine: async (request) => {
        recommendations.push(request);
        return { seedKind: request.seedId ? "listing" : "criteria", ...(request.seedId ? { seedId: request.seedId } : {}), profile: "baseline", candidates: 99, dataThrough: "2026-08-14", items: ["102", "103"].filter((id) => id !== request.seedId).map((id, i) => ({ listingId: id, score: 70 - i * 10, notes: ["price within $50k", "reads alike (0.7)"], why: null, comps: { verdict: "in line with comps", compCount: 10, compPrice: 1_000_000, deltaPct: 1.0 } })) };
      },
    },
    details: async (id): Promise<ListingDetails | null> => ({ ...listing(Number(id), { city: CITY_BY_ID[id] ?? searches.at(-1)?.filters.city ?? "Irvine" }), remarks: "Wrapped in pines with iconic mountain design.", yearBuilt: 1978 }),
    byIds: async (ids) => ids.map((id) => listing(Number(id), { city: CITY_BY_ID[id] ?? searches.at(-1)?.filters.city ?? "Irvine" })),
    // Sold-homes data (ADR-0007): every city has listings and nothing sold unless a test says otherwise.
    coverage: async (city: string | null) => ({ city, inCity: 3, statewide: 100 }),
    lastSales: async () => new Map(),
    sold: { search: async (_f: unknown, _w: unknown, o: { page?: number; limit?: number }) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city) => { markets.push(city); return stats(city); },
      monthly: async () => [
        { city: "x", group: "2026-04", soldCount: 100, avgClosePrice: 1_000_000, avgPricePerSqft: 700, avgDaysOnMarket: 20, listToClosePct: 101, overAskingPct: 40, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1 },
        { city: "x", group: "2026-05", soldCount: 100, avgClosePrice: 1_050_000, avgPricePerSqft: 700, avgDaysOnMarket: 22, listToClosePct: 100.5, overAskingPct: 40, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1 },
        { city: "x", group: "2026-06", soldCount: 100, avgClosePrice: 1_020_000, avgPricePerSqft: 700, avgDaysOnMarket: 30, listToClosePct: 99, overAskingPct: 30, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1 },
        { city: "x", group: "2026-07", soldCount: 100, avgClosePrice: 1_000_000, avgPricePerSqft: 700, avgDaysOnMarket: 34, listToClosePct: 98.5, overAskingPct: 30, firstCloseDate: null, lastCloseDate: null, monthsCovered: 1 },
      ],
      trend: async () => ({ dataThrough: "2026-08-14", months: [
        { month: "2026-04", soldCount: 100, avgPrice: 1_000_000, avgPricePerSqft: 700, avgDom: 20, priceChangePct: null },
        { month: "2026-05", soldCount: 100, avgPrice: 1_050_000, avgPricePerSqft: 700, avgDom: 22, priceChangePct: 5 },
        { month: "2026-06", soldCount: 100, avgPrice: 1_020_000, avgPricePerSqft: 700, avgDom: 30, priceChangePct: -2.9 },
        { month: "2026-07", soldCount: 100, avgPrice: 1_000_000, avgPricePerSqft: 700, avgDom: 34, priceChangePct: -2 },
      ] }),
      ranking: async () => [],
      comps: async (_city, _window, options) => Array.from({ length: Math.min(options.limit, 12) }, (_, i) => comp(i + 1)),
      qualifiedComps: async (_subject, _window, radius, limit = 5) => Array.from({ length: Math.min(limit, 5) }, (_, i) => ({ ...comp(i + 1), distanceMiles: radius == null ? null : 0.2 * (i + 1) })),
      knownCities: async () => KNOWN_CITIES,
    },
  };
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("answer-first property search (D5-B)", () => {
  test("IDX-CNV-001 a bare city gets one useful question (price or monthly budget) that is easy to skip", async () => {
    const h = harness();
    const turn = await orchestrate("u", "Need a house in Irvine", h);
    assert.equal(turn.interpretation.intent, "search");
    assert.equal(h.searches.length, 0);
    assert.match(turn.reply, /What price range should I search in Irvine\? Give a maximum purchase price .*, a monthly housing budget .*, or say "show me"/);
    assert.equal(turn.session.discourse.pendingQuestion?.slot, "budget");
    const shown = await orchestrate("u", "show me", h);
    assert.deepEqual(h.searches[0]?.filters, { city: "Irvine" });
    assert.match(shown.reply, /Here's what I found for homes in Irvine \(asking prices\)/);
    assert.match(shown.reply, /Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026/);
  });

  test("IDX-CNV-002 the multi-turn conversation accumulates filters across three turns and never re-asks the city", async () => {
    const h = harness();
    await orchestrate("u", "Find homes in Irvine", h);
    const second = await orchestrate("u", "Under $1.2M", h);
    assert.deepEqual(h.searches[0]?.filters, { city: "Irvine", maxPrice: 1_200_000 });
    assert.match(second.reply, /Any minimum number of bedrooms\? Or say "more"/);
    const third = await orchestrate("u", "Single family with at least 3 beds", h);
    assert.deepEqual(h.searches[1]?.filters, { city: "Irvine", maxPrice: 1_200_000, beds: 3, type: "SingleFamilyResidence" });
    assert.match(third.reply, /single family in Irvine, up to \$1,200,000, 3\+ beds/);
    assert.equal(third.session.conversationStep, 3);
    assert.ok(!third.reply.includes("Which city"));
  });

  test("IDX-CNV-003 the budget question is asked at most once; a declined answer searches uncapped", async () => {
    const h = harness();
    await orchestrate("u", "homes in Pasadena", h);
    const declined = await orchestrate("u", "not sure", h);
    assert.match(declined.reply, /Here's what I found for homes in Pasadena/);
    assert.equal(declined.session.budgetAsked, true);
    const next = await orchestrate("u", "with a pool", h);
    assert.ok(!next.reply.includes("What price range"));
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Pasadena", pool: "True" });
  });

  test("IDX-CNV-007 a monthly housing budget becomes an estimated price cap, disclosed as an estimate", async () => {
    const h = harness();
    await orchestrate("u", "homes in Glendale", h);
    const turn = await orchestrate("u", "$3,000 a month", h);
    assert.equal(h.searches[0]?.filters.maxPrice, 480_000);
    assert.match(turn.reply, /Treating \$3,000 a month as roughly \$480,000 purchase price \(an estimate/);
  });

  test("IDX-CNV-008 a detailed request uses every filter and separates confirmed no-HOA from unknown HOA", async () => {
    const h = harness({
      resultsFor: (filters) => [
        listing(1, { city: filters.city ?? "Glendale", hasHoa: false, garage: true }),
        listing(2, { city: filters.city ?? "Glendale", hasHoa: false, garage: true }),
        listing(3, { city: filters.city ?? "Glendale", hasHoa: true, hoa: null, garage: true }),
        listing(4, { city: filters.city ?? "Glendale", hasHoa: null, hoa: null, garage: true }),
      ],
    });
    const turn = await orchestrate("u", "Find three-bedroom homes under $450,000 in Glendale, with a garage, no HOA, and listed within the last two weeks", h);
    assert.deepEqual(h.searches[0]?.filters, { city: "Glendale", maxPrice: 450_000, beds: 3, maxHoa: 0, garage: "True", maxDaysOnMarket: 14 });
    assert.match(turn.reply, /2 report no HOA; 2 have no HOA information, so I've listed them separately for verification/);
    assert.match(turn.reply, /HOA not reported \(verify with the agent\):/);
    assert.match(turn.reply, /listed in the last 14 days/);
    assert.ok(turn.reply.indexOf("*1 Test Ave") < turn.reply.indexOf("HOA not reported"));
    assert.ok(turn.reply.indexOf("HOA not reported") < turn.reply.indexOf("*3 Test Ave"));
  });

  test("IDX-CNV-009 requirements the data cannot verify are named, not dropped silently", async () => {
    const h = harness();
    const turn = await orchestrate("u", "3 bed homes in Irvine under 1.5m near good schools with a big lot", h);
    assert.match(turn.reply, /I can't verify school quality or lot size from the listing data/);
    assert.deepEqual(h.searches[0]?.filters, { city: "Irvine", maxPrice: 1_500_000, beds: 3 });
  });

  test("IDX-CNV-004 no city and no description asks for the city once, then searches", async () => {
    const h = harness();
    const first = await orchestrate("u", "3 bed condo under 900k", h);
    assert.match(first.reply, /Which city/);
    assert.equal(h.searches.length, 0);
    const second = await orchestrate("u", "Glendale", h);
    assert.deepEqual(h.searches[0]?.filters, { city: "Glendale", maxPrice: 900_000, beds: 3, type: "Condominium" });
    assert.match(second.reply, /Here's what I found/);
  });

  test("IDX-CNV-005 zero results are relaxed one constraint at a time and the reply says how", async () => {
    const h = harness({
      resultsFor: (filters) => (filters.pool ? [] : [listing(1, { city: "Irvine" })]),
    });
    const turn = await orchestrate("u", "homes in Irvine with a pool under 2m", h);
    assert.match(turn.reply, /Nothing matched homes in Irvine, up to \$2,000,000, with a pool exactly/);
    assert.match(turn.reply, /without requiring a pool/);
    assert.ok(h.searches.length >= 2);
  });

  test("IDX-CNV-006 an unknown city gets a spelling suggestion instead of an empty search", async () => {
    const h = harness();
    const turn = await orchestrate("u", "homes in Pasedena under 1m", h);
    assert.match(turn.reply, /Did you mean Pasadena\?/);
    assert.equal(h.searches.length, 0);
    const next = await orchestrate("u", "Pasadena", h);
    assert.deepEqual(h.searches[0]?.filters, { city: "Pasadena", maxPrice: 1_000_000 });
    assert.match(next.reply, /Here's what I found/);
  });
});

describe("follow-up language", () => {
  test("IDX-CNV-010 'more' pages a structured search and never repeats an ID", async () => {
    const h = harness();
    const first = await orchestrate("u", "homes in Irvine under 2m", h);
    const second = await orchestrate("u", "more", h);
    assert.equal(h.searches[1]?.options.page, 2);
    assert.deepEqual(h.searches[1]?.filters, h.searches[0]?.filters);
    assert.match(second.reply, /page 2/);
    const firstIds = first.session.discourse.focus!.itemIds;
    const secondIds = second.session.discourse.focus!.itemIds;
    assert.ok(secondIds.every((id) => !firstIds.includes(id)));
    assert.equal(second.session.discourse.shownIds.length, 10);
  });

  test("IDX-CNV-011 'more' after a semantic search asks for the next batch excluding what was shown", async () => {
    const h = harness();
    const first = await orchestrate("u", "somewhere quiet among tall trees, far from traffic", h);
    assert.equal(first.interpretation.intent, "describe");
    assert.match(first.reply, /Why: "quiet and wooded"/);
    const second = await orchestrate("u", "show me more", h);
    assert.equal(h.semantics.length, 2);
    assert.deepEqual(h.semantics[1]?.options?.exclude, first.session.discourse.focus!.itemIds);
    assert.match(second.reply, /page 2|every listing that reads like that/);
  });

  test("IDX-CNV-012 'more' after a market snapshot shows the sales behind it; 'more' again pages the comps", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Pasadena?", h);
    const more = await orchestrate("u", "more", h);
    assert.match(more.reply, /recent sales behind those numbers/);
    assert.match(more.reply, /\*Recent sales in Pasadena\*/);
    assert.equal(more.session.discourse.focus?.kind, "comps");
    const again = await orchestrate("u", "more", h);
    assert.match(again.reply, /\*More sales in Pasadena\*/);
    assert.equal(again.session.discourse.focus?.itemIds.length, 10);
  });

  test("IDX-CNV-013 'more' with nothing shown explains what to do", async () => {
    const h = harness();
    const turn = await orchestrate("u", "more", h);
    assert.match(turn.reply, /haven't shown you anything yet/);
  });

  test("IDX-CNV-014 '#2' and 'the Topanga one' resolve to shown listings; ambiguity asks", async () => {
    const h = harness();
    await orchestrate("u", "a quiet cabin among pines", h);
    const details = await orchestrate("u", "#2", h);
    assert.match(details.reply, /^#2 \*102 Test Ave, Lake Arrowhead\*/);
    assert.match(details.reply, /Wrapped in pines/);
    const byCity = await orchestrate("u", "tell me about the Topanga one", h);
    assert.match(byCity.reply, /^#1 \*101 Test Ave, Topanga\*/);
    const none = await orchestrate("u", "the ninth one", h);
    assert.match(none.reply, /only showed 5 listings/);
  });

  test("IDX-CNV-015 'more like #1' becomes a comp-validated recommendation seeded by that listing", async () => {
    const h = harness();
    await orchestrate("u", "a quiet cabin among pines", h);
    const similar = await orchestrate("u", "more like #1", h);
    assert.equal(similar.interpretation.intent, "recommend");
    assert.equal(h.recommendations[0]?.seedId, "101");
    assert.equal(h.semantics.length, 1);
    assert.match(similar.reply, /^Homes like 101 Test Ave, Topanga, ranked by how closely they match and checked against recent sales/);
    assert.match(similar.reply, /Comps: 10 similar sales suggest about \$1,000,000 \(estimate\)/);
    assert.equal(similar.session.discourse.focus?.mode, "recommend");
  });

  test("IDX-CNV-016 'cheaper' on a cheapest-first search is answered honestly, not re-run", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine under 2m", h);
    const turn = await orchestrate("u", "cheaper", h);
    assert.match(turn.reply, /already the cheapest/);
    assert.equal(h.searches.length, 1);
  });

  test("IDX-CNV-017 'cheaper' after a semantic search caps the price and re-ranks within it", async () => {
    const h = harness();
    await orchestrate("u", "a quiet cabin among pines", h);
    const turn = await orchestrate("u", "cheaper", h);
    assert.equal(h.semantics.length, 2);
    assert.ok((h.semantics[1]?.options?.filters?.maxPrice ?? 0) > 0);
    assert.match(turn.reply, /Capped the price at/);
  });

  test("IDX-CNV-018 'what about Glendale' and 'how about condos' refine one slot and reset paging", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine under 2m", h);
    await orchestrate("u", "more", h);
    await orchestrate("u", "what about Glendale", h);
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Glendale", maxPrice: 2_000_000 });
    assert.equal(h.searches.at(-1)?.options.page, 1);
    await orchestrate("u", "how about condos", h);
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Glendale", maxPrice: 2_000_000, type: "Condominium" });
  });

  test("IDX-CNV-019 'never mind the pool' drops one filter; 'go back' restores the previous search", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine with a pool under 2m", h);
    const dropped = await orchestrate("u", "never mind the pool", h);
    assert.match(dropped.reply, /Dropped the pool requirement/);
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Irvine", maxPrice: 2_000_000 });
    await orchestrate("u", "what about Glendale", h);
    const back = await orchestrate("u", "go back", h);
    assert.match(back.reply, /back to the previous search/);
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Irvine", maxPrice: 2_000_000 });
  });

  test("IDX-CNV-020 'are houses getting cheaper here?' after a search confirms the city, then answers with the mix caveat; 'why?' explains", async () => {
    const h = harness();
    await orchestrate("u", "homes in Pasadena under 1m", h);
    const ask = await orchestrate("u", "Are houses getting cheaper here?", h);
    assert.equal(ask.reply, "Do you mean Pasadena, where we've been searching?");
    assert.equal(ask.session.discourse.pendingQuestion?.slot, "confirm_city");
    assert.deepEqual(h.markets, []);
    const market = await orchestrate("u", "yes", h);
    assert.equal(market.interpretation.intent, "market");
    assert.deepEqual(h.markets, ["Pasadena"]);
    assert.match(market.reply, /\*Pasadena market snapshot\*/);
    assert.match(market.reply, /sale prices, not asking prices/);
    assert.match(market.reply, /mix of homes sold can move it either way/);
    const why = await orchestrate("u", "why?", h);
    assert.match(why.reply, /Where that came from/);
    assert.match(why.reply, /Closed residential sales for Pasadena/);
  });

  test("IDX-UI-094 'why?' draws a brief on the web (data and definitions as rows, the longer method rules in the source drawer), while WhatsApp keeps the bullets; nothing to explain stays a plain sentence", async () => {
    const { toView } = await import("../../web/src/view-check.js");
    const h = harness();
    await orchestrate("u", "how's the market in Pasadena?", h);
    const why = await orchestrate("u", "why?", h);
    assert.match(why.reply, /^\*Where that came from\*\n• Closed residential sales for Pasadena/, "WhatsApp: the bullets as before");
    assert.equal(why.view?.kind, "brief", "the web draws a brief");
    if (why.view?.kind !== "brief") return;
    assert.equal(why.view.title, "Where that came from");
    assert.equal(why.view.cards.length, 1, "one full-width card, data first, then the rules");
    const rows = why.view.cards[0]!.rows;
    assert.equal(rows[0]!.label, "Data");
    assert.ok(rows.some((r) => r.items?.some((i) => i.startsWith("Closed residential sales for Pasadena"))), "the data lines");
    assert.ok(rows.some((r) => r.label === "Window"), "a labelled line is a row");
    assert.ok(rows.every((r) => r.value.length <= 300 && (r.items ?? []).every((i) => i.length <= 200)), "nothing is cut: a line too long for a row stays in the drawer");
    assert.match(why.view.source, /^Source: /);
    assert.deepEqual(toView(why.view), why.view, "the web accepts it");
    assert.ok((why.provenance?.length ?? 0) > 0, "every line is still in the drawer");
    const nothing = await orchestrate("fresh", "why?", h);
    assert.equal(nothing.view, undefined, "nothing to explain: a plain sentence");
    // Review F4: lines past the caps are counted as lines, not "rules", and a "Label: value" line never becomes a data item.
    const { provenanceBrief } = await import("../../src/presentation/provenance-brief.js");
    const many = provenanceBrief([...Array.from({ length: 10 }, (_, i) => `Source ${i + 1}: sales in City${i}.`.replace(/: /, " for ")), ...Array.from({ length: 13 }, (_, i) => `Rule ${"abcdefghijklm"[i]}: value.`)])!;
    const items = many.cards[0]!.rows[0]!.items!;
    assert.equal(items.length, 8);
    assert.ok(items.every((i) => !/^Rule /.test(i)), "labelled lines stay rows");
    assert.equal(many.cards[0]!.rows.length, 12);
    assert.deepEqual(many.notes, ['4 more lines are under "Where this came from" below, word for word.']);
  });

  test("IDX-CNV-026 'no' to the suggested city asks which city; a city reply answers", async () => {
    const h = harness();
    await orchestrate("u", "homes in Pasadena under 1m", h);
    await orchestrate("u", "are prices rising here?", h);
    const no = await orchestrate("u", "no", h);
    assert.match(no.reply, /Which California city/);
    const answered = await orchestrate("u", "Glendale", h);
    assert.equal(answered.interpretation.intent, "market");
    assert.deepEqual(h.markets, ["Glendale"]);
  });

  test("IDX-CNV-027 'can I offer less than asking?' explains the evidence for the opened listing and offers the comps", async () => {
    const h = harness();
    await orchestrate("u", "homes in Pasadena under 2m", h);
    await orchestrate("u", "#2", h);
    const turn = await orchestrate("u", "Can I offer less than asking?", h);
    assert.equal(turn.interpretation.intent, "negotiate");
    assert.match(turn.reply, /^\*2 Test Ave, Pasadena: the negotiating picture\*/);
    assert.match(turn.reply, /Asking \$1,020,000 \(asking price\)\./);
    assert.match(turn.reply, /The feed counted 5 days on market; I can't confirm it is still listed\./);
    assert.match(turn.reply, /No price history is recorded/);
    assert.match(turn.reply, /5 comparable sales closed Jul 1, 2026 to Jul 5, 2026 for \$900,001 to \$900,005 \(sale prices\), matched on same property type, beds and baths within one, size within 20% of 1,520 sq ft, built within 20 years of 1978, in Pasadena, since the listing has no map location\./);
    assert.match(turn.reply, /At their \$643 per sq ft, this home's 1,520 sq ft implies about \$977,000 \(an estimate, not an appraisal\)/);
    assert.match(turn.reply, /sellers got 99\.5% of the final list price on average \(500 sales closed Mar 31, 2026 to Aug 13, 2026\)/);
    assert.ok(!/last 12 months/.test(turn.reply), "the real dates, not 'the last 12 months' (D62)");
    assert.match(turn.reply, /The asking price is above what the comparable homes sold for, which could support an offer below asking\./);
    assert.match(turn.reply, /Condition, the seller's situation, and competing offers matter/);
    assert.match(turn.reply, /Would you like to see those comparable sales, with how each one differs\?/);
    const comps = await orchestrate("u", "yes", h);
    assert.equal(comps.interpretation.intent, "comps");
    assert.match(comps.reply, /^\*Sales most like 2 Test Ave, Pasadena\*\nMatched on: same property type/);
    assert.match(comps.reply, /#1 2026-07-01: 1 Sold St sold for \$900,001 \| 1,400 sqft \| \$643\/sqft \(\d+ fewer bed|#1 2026-07-01: 1 Sold St sold for \$900,001 \| 1,400 sqft \| \$643\/sqft \(120 sq ft smaller/);
  });

  test("IDX-CNV-028 negotiation with nothing opened asks which listing, and a reference answers", async () => {
    const h = harness();
    await orchestrate("u", "homes in Pasadena under 2m", h);
    const ask = await orchestrate("u", "is there wiggle room on the price?", h);
    assert.match(ask.reply, /Which listing do you mean\? Say "#2"/);
    const answer = await orchestrate("u", "#1", h);
    assert.match(answer.reply, /the negotiating picture/);
  });

  test("IDX-CNV-029 'too much info, is it good for buyers or sellers?' gives one verdict framed as negotiating room", async () => {
    const h = harness();
    await orchestrate("u", "give me the full analysis for Pasadena", h);
    const brief = await orchestrate("u", "Too much info. Is it good for buyers or sellers?", h);
    assert.equal(brief.interpretation.market?.depth, "brief");
    // The harness gives only two of the four signals, so no label; the month-to-month change is still shown.
    assert.match(brief.reply, /^\*Not enough evidence to call Pasadena either way:\* fewer than three of the four market signals are available\./);
    assert.ok(!/fairly balanced|upper hand/.test(brief.reply));
    assert.match(brief.reply, /Compared with Apr-May, conditions moved toward buyers \(averages\)/);
    assert.ok(brief.reply.length < 700);
  });

  test("IDX-CNV-030 recap and resume: the assistant summarizes this conversation and picks up an earlier one", async () => {
    const h = harness();
    let t = 1_000_000;
    h.now = () => t;
    await orchestrate("u", "condos in Glendale under 900k", h);
    const recap = await orchestrate("u", "what did we talk about?", h);
    assert.match(recap.reply, /\*This conversation\*/);
    assert.match(recap.reply, /condos in Glendale under 900k/);
    assert.match(recap.reply, /Current search: condo in Glendale, up to \$900,000/);
    t += 3 * 60 * 60 * 1000; // the conversation expires
    const hello = await orchestrate("u", "hi", h);
    assert.match(hello.reply, /Last time \(.*condo in Glendale, up to \$900,000 \(5 listings shown\)\)\. Say "pick up where we left off"/);
    const resumed = await orchestrate("u", "pick up where we left off", h);
    assert.match(resumed.reply, /Picking up where we left off/);
    assert.deepEqual(h.searches.at(-1)?.filters, { city: "Glendale", maxPrice: 900_000, type: "Condominium" });
    const recapLater = await orchestrate("u", "summarize our conversation", h);
    assert.match(recapLater.reply, /\*Earlier conversations\*/);
  });

  test("IDX-CNV-031 'go back' after a market snapshot restores it without re-running a search", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Glendale?", h);
    await orchestrate("u", "homes in Glendale under 900k", h);
    const back = await orchestrate("u", "go back", h);
    assert.match(back.reply, /back to the market snapshot for Glendale/);
    assert.equal(h.searches.length, 1);
  });

  test("IDX-CNV-021 'show me homes there' after a market snapshot searches that city", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Glendale?", h);
    const turn = await orchestrate("u", "show me homes there under 900k", h);
    assert.equal(turn.interpretation.intent, "search");
    assert.deepEqual(h.searches[0]?.filters, { city: "Glendale", maxPrice: 900_000 });
  });

  test("IDX-CNV-022 a city reply to the market agent's city question stays a market question", async () => {
    const h = harness();
    const ask = await orchestrate("u", "how's the market?", h);
    assert.match(ask.reply, /Which California city/);
    const answer = await orchestrate("u", "Irvine", h);
    assert.equal(answer.interpretation.intent, "market");
    assert.deepEqual(h.markets, ["Irvine"]);
  });

  test("IDX-CNV-023 a mixed message runs both agents and keeps the listings in focus", async () => {
    const h = harness();
    const turn = await orchestrate("u", "Find homes in Pasadena under 1m and tell me whether prices are rising", h);
    assert.equal(turn.interpretation.intent, "mixed");
    assert.equal(h.searches.length, 1);
    assert.deepEqual(h.markets, ["Pasadena"]);
    assert.match(turn.reply, /Here's what I found/);
    assert.match(turn.reply, /\*Pasadena market snapshot\*/);
    assert.equal(turn.session.discourse.focus?.kind, "listings");
  });

  test("IDX-CNV-024 reset clears everything; unsupported requirements are acknowledged, not dropped silently", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine under 2m", h);
    const unsupported = await orchestrate("u", "good schools nearby", h);
    assert.match(unsupported.reply, /can't filter on school quality/);
    const reset = await orchestrate("u", "reset", h);
    assert.match(reset.reply, /starting fresh/);
    assert.equal(reset.session.city, undefined);
    assert.equal(reset.session.discourse.focus, undefined);
  });

  test("IDX-CNV-025 a hybrid request passes hard filters to the semantic search", async () => {
    const h = harness();
    const turn = await orchestrate("u", "a cozy craftsman in Irvine under $1.5M", h);
    assert.equal(turn.interpretation.intent, "hybrid");
    assert.deepEqual(h.semantics[0]?.options?.filters, { city: "Irvine", maxPrice: 1_500_000 });
    assert.match(turn.reply, /among homes in Irvine, up to \$1,500,000/);
  });
});
