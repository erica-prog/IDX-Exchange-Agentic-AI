// Sold homes as homes, through the orchestrator (docs/plans/sold-homes-plan.md, S3-S5).
// Every data tool is injected: Pasadena has no active listings, sale 9002 is listed
// again as active listing 9002, and agent names exist only in the details records.

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { RecommendFn, RecommendRequest } from "../../src/agents/recommendation/python-bridge.js";
import type { ActiveListing, ListingDetails } from "../../src/data/listings.js";
import type { SoldHome, SoldHomeDetails, SoldSearchFn, SoldSearchOptions } from "../../src/data/sold-homes.js";
import type { MarketStats, MarketWindow, SoldComp } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import type { PropertyFilters } from "../../src/nlu/property-filters.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";

const CITIES = ["Pasadena", "Irvine", "Glendale", "La Jolla", "Hemet", "Walnut", "Los Angeles"];
const AGENT_NAMES = ["Agent Example", "Buyer Person", "Listing Office Inc", "Buyer Office LLC"];

function active(id: string, city: string, price: number, extra: Partial<ActiveListing> = {}): ActiveListing {
  return {
    listingId: id, displayId: `MLS${id}`, address: `${id} Active Way`, city, zip: "92600", type: "SingleFamilyResidence", price, beds: 3, baths: 2, sqft: 1_600,
    hoa: null, hasHoa: false, pool: false, view: false, garage: true, stories: 1, daysOnMarket: 20, previousPrice: null, priceChangedAt: null, onMarketDate: "2026-03-01", updatedAt: "2026-04-28", photoCount: 8, ...extra,
  };
}

function sold(key: number, city: string, closePrice: number, extra: Partial<SoldHome> = {}): SoldHome {
  return {
    ...active(String(key), city, closePrice),
    status: "sold", listingId: `sold:${key}`, displayId: String(key), listingKey: key, address: `${key} Sold Street`, closePrice, closeDate: "2026-08-12",
    listPrice: closePrice - 20_000, originalListPrice: closePrice, yearBuilt: 1990, lotSqft: 6_000, levels: "One", garageSpaces: 2, listingContractDate: "2026-07-01",
    photoCount: 0, beds: 3, sqft: 1_500, type: "SingleFamilyResidence", hoa: null, hasHoa: null, ...extra,
  };
}

function details(home: SoldHome): SoldHomeDetails {
  return {
    ...home, propertyType: "Residential", state: "CA", purchaseContractDate: "2026-07-15", lotAcres: 0.14, subdivision: null, highSchoolDistrict: "Pasadena Unified",
    highSchool: null, middleSchool: null, latitude: 34.1, longitude: -118.1, mainLevelBedrooms: 1, parkingTotal: 2,
    flags: { pool: false, view: null, fireplace: true, attachedGarage: true, newConstruction: null, basement: null, waterfront: null },
    listAgent: "Agent Example", listOffice: "Listing Office Inc", buyerAgent: "Buyer Person", buyerOffice: "Buyer Office LLC",
  };
}

function stats(city: string): MarketStats {
  return {
    city, group: null, soldCount: 400, avgClosePrice: 1_000_000, avgPricePerSqft: 650, avgDaysOnMarket: 30, listToClosePct: 99.5, overAskingPct: 30,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-13", monthsCovered: 6, activeListings: 3,
    quantiles: { min: 300_000, p25: 700_000, p50: 950_000, p75: 1_300_000, max: 5_000_000 }, window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

interface Harness extends OrchestratorDeps {
  activeSearches: Array<Partial<PropertyFilters>>;
  soldSearches: Array<{ filters: Partial<PropertyFilters>; window: MarketWindow; options: SoldSearchOptions }>;
  requests: RecommendRequest[];
}

function harness(): Harness {
  const registry = new Map<string, SoldHome>();
  const h = { activeSearches: [], soldSearches: [], requests: [] } as unknown as Harness;
  const search: SearchFn = async (filters, opts) => {
    h.activeSearches.push(filters);
    const city = filters.city ?? "Irvine";
    if (city === "Pasadena") return { listings: [], page: opts.page ?? 1, limit: 5 };
    return { listings: ["101", "102"].map((id, i) => active(id, city, 900_000 + i * 100_000)), page: opts.page ?? 1, limit: 5 };
  };
  const soldSearch: SoldSearchFn = async (filters, window, options) => {
    h.soldSearches.push({ filters, window, options });
    const page = options.page ?? 1;
    const exclude = new Set(options.excludeKeys ?? []);
    const homes = [1, 2, 3, 4, 5]
      .map((n) => sold(9000 + (page - 1) * 5 + n, filters.city ?? "Pasadena", 700_000 + n * 50_000, n === 2 ? { type: "Condominium", beds: 2, sqft: 1_100 } : n === 3 ? { hoa: 0, hasHoa: false } : {}))
      .filter((s) => !exclude.has(s.listingKey) && (filters.maxPrice == null || s.closePrice <= filters.maxPrice));
    for (const home of homes) registry.set(home.listingId, home);
    return { homes, page, limit: 5 };
  };
  const engine: RecommendFn = async (request) => {
    h.requests.push(request);
    return {
      seedKind: request.seedId?.startsWith("sold:") ? "sold" : request.seedId ? "listing" : "criteria",
      ...(request.seedId ? { seedId: request.seedId } : {}),
      profile: request.seedId?.startsWith("sold:") ? "structured" : "baseline",
      candidates: 99,
      dataThrough: "2026-08-14",
      items: ["101", "102"].map((id, i) => ({ listingId: id, score: 70 - i * 10, notes: ["price within 10% of that sale", "same bed count"], why: null, comps: { verdict: "in line with comps", compCount: 10, compPrice: 900_000, deltaPct: 1.0 } })),
    };
  };
  Object.assign(h, {
    search,
    knownCities: async () => CITIES,
    asOf: async () => "2026-04-28",
    coverage: async (city: string | null) => ({ city, inCity: city === "Pasadena" ? 0 : 2, statewide: 100 }),
    lastSales: async (ids: readonly string[]) => {
      const sales = new Map<string, { closeDate: string; closePrice: number }>();
      if (ids.includes("101")) sales.set("101", { closeDate: "2025-11-02", closePrice: 1_650_000 });
      if (ids.includes("102")) sales.set("102", { closeDate: "2026-06-30", closePrice: 880_000 });
      return sales;
    },
    // Active listing 9002 is the same home as sale 9002, listed again.
    byIds: async (ids: readonly string[]) => ids.flatMap((id) => (id === "101" || id === "102" ? [active(id, "Irvine", 900_000)] : id === "9002" ? [active("9002", "Pasadena", 1_200_000)] : [])),
    details: async (id: string): Promise<ListingDetails | null> => ({ ...active(id, "Irvine", 900_000), remarks: "Bright and quiet.", yearBuilt: 2001 }),
    sold: {
      search: soldSearch,
      byIds: async (ids: readonly string[]) => ids.flatMap((id) => registry.get(id) ?? (id.startsWith("sold:7") ? [sold(Number(id.slice(5)), "La Jolla", 2_000_000)] : [])),
      details: async (id: string) => {
        const home = registry.get(id) ?? (id.startsWith("sold:7") ? sold(Number(id.slice(5)), "La Jolla", 2_000_000) : undefined);
        return home ? details(home) : null;
      },
      dataThrough: async () => "2026-08-14",
      dataFrom: async () => "2026-03-31",
    },
    recommendation: { engine },
    semantic: async () => ({ listings: [], matches: [], filtered: false }),
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city: string) => stats(city),
      monthly: async () => [],
      trend: async () => null,
      ranking: async () => [],
      comps: async (city: string, _w: unknown, o: { limit: number }): Promise<SoldComp[]> =>
        Array.from({ length: Math.min(o.limit, 5) }, (_, i) => ({ listingKey: 7001 + i, address: `${7001 + i} Comp Road`, city, closeDate: "2026-08-10", closePrice: 2_000_000, listPrice: 1_990_000, livingArea: 1_800, beds: 3, baths: 2, daysOnMarket: 12, pricePerSqft: 1_111 })),
      qualifiedComps: async (subject: { city: string }, _w: unknown, _r: unknown, limit = 5): Promise<SoldComp[]> =>
        Array.from({ length: Math.min(limit, 5) }, (_, i) => ({ listingKey: 7001 + i, address: `${7001 + i} Comp Road`, city: subject.city, closeDate: "2026-08-10", closePrice: 2_000_000, listPrice: 1_990_000, livingArea: 1_800, beds: 3, baths: 2, daysOnMarket: 12, pricePerSqft: 1_111 })),
      knownCities: async () => CITIES,
    },
  });
  return h;
}

function toolNames(turn: TurnResult): string[] {
  return (turn.trace.tools ?? []).map((t) => t.name);
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("sold homes: the Pasadena pivot and sold searches", () => {
  test("IDX-REV-017 'search for homes at Pasadena' after an Irvine search: nothing for sale there, so the same turn shows its sales, with no old filters", async () => {
    const h = harness();
    await orchestrate("u", "3 bed homes in Irvine under 1.5m", h);
    const turn = await orchestrate("u", "search for homes at Pasadena", h);
    assert.match(turn.reply, /^Nothing is for sale in Pasadena in this feed: it has 100 active listings statewide, as of Apr 28, 2026\./);
    // The default window is cut to the data's span and says so; it never claims "the last 12 months" over four months of sales.
    assert.match(turn.reply, /Here's what sold there instead: homes in Pasadena, closed Mar 31, 2026 to Aug 14, 2026 \(every sale I have\), newest first \(sale prices\):/);
    assert.match(turn.reply, /#1 \*9001 Sold Street, Pasadena\*\nSold Aug 12, 2026 for \$750,000 \(listed at \$730,000, 102\.7% of final list\)/);
    assert.match(turn.reply, /These homes sold; they are not for sale\./);
    assert.ok(!/What price range/.test(turn.reply), "no budget question for a city with nothing for sale");
    // The coverage check, the sold search, then the check for sales whose home is listed again.
    assert.deepEqual(toolNames(turn), ["listing_coverage", "search_sold", "listings_by_id"]);
    const args = turn.trace.tools![1]!.args;
    assert.equal(args.city, "Pasadena");
    assert.equal(args.beds, undefined);
    assert.equal(args.maxPrice, undefined);
    assert.equal(turn.trace.context?.focusAfter, "listings:sold Pasadena");
  });

  test("IDX-SOLD-010 a sold search uses the filters and window; 'more' pages it and 'under 1m' refines it, never touching active listings", async () => {
    const h = harness();
    const first = await orchestrate("u", "3 bed homes that sold in Pasadena under 1.5m in the last 3 months", h);
    assert.match(first.reply, /Homes that sold: homes in Pasadena, up to \$1,500,000, 3\+ beds, closed in the last 3 months \(May 14, 2026 to Aug 14, 2026\), newest first \(sale prices\):/);
    assert.match(first.reply, /Say "#2" for a sale's details, "more like #2" for homes for sale like it/);
    assert.deepEqual([h.soldSearches[0]!.filters.beds, h.soldSearches[0]!.filters.maxPrice, h.soldSearches[0]!.window.months], [3, 1_500_000, 3]);
    const more = await orchestrate("u", "more", h);
    assert.match(more.reply, /More sales: homes in Pasadena, up to \$1,500,000, 3\+ beds \(page 2, sale prices\):/);
    assert.deepEqual([h.soldSearches.at(-1)!.options.page, h.soldSearches.at(-1)!.window.months], [2, 3]);
    const cheaper = await orchestrate("u", "under 1m", h);
    assert.deepEqual([h.soldSearches.at(-1)!.filters.maxPrice, h.soldSearches.at(-1)!.window.months], [1_000_000, 3]);
    assert.match(cheaper.reply, /Homes that sold: homes in Pasadena, up to \$1,000,000/);
    assert.equal(h.activeSearches.length, 0);
  });

  test("IDX-SOLD-011 '#2' on a sold list opens the grouped sale record, with names only there, a map link, and the relisted note", async () => {
    const h = harness();
    const list = await orchestrate("u", "homes that sold in Pasadena", h);
    for (const name of AGENT_NAMES) assert.ok(!list.reply.includes(name), `${name} in the list`);
    const turn = await orchestrate("u", "#2", h);
    assert.match(turn.reply, /^\*\*#2 9002 Sold Street, Pasadena\*\* \(sold, not for sale\)/);
    assert.match(turn.reply, /\* \*\*Sale:\*\* Sold Aug 12, 2026 for \$800,000, 102\.6% of the \$780,000 final list price\. Originally listed at \$800,000\. Listed Jul 1, 2026, in contract Jul 15, 2026\./);
    assert.match(turn.reply, /\*\*Pool:\*\* no\. \*\*View:\*\* not reported\. \*\*Fireplace:\*\* yes\./);
    assert.ok(!turn.reply.includes("Basement"), "unreported rare flags are omitted");
    assert.match(turn.reply, /\* \*\*Map:\*\* \[View on Google Maps\]\(https:\/\/www\.google\.com\/maps\?q=34\.100000,-118\.100000\)/);
    assert.match(turn.reply, /\* \*\*Representation:\*\* Listed by Agent Example \(Listing Office Inc\)\. Buyer represented by Buyer Person \(Buyer Office LLC\)\./);
    // Sale 9002 closed after active listing 9002 went on the market (Mar 1): it is this listing's own closing, and the feed predates it.
    assert.match(turn.reply, /Still in the listing feed at \$1,200,000 asking, but the feed \(Apr 28, 2026\) predates this sale; it may no longer be available\./);
    assert.ok(!turn.reply.includes("Listed again"));
    assert.match(turn.reply, /Source: MLS closed sale \(sale price\); data through Aug 14, 2026\./);
    assert.deepEqual(turn.trace.tools?.find((t) => t.name === "sold_details")?.args, { id: "sold:9002" });
    assert.equal(turn.session.discourse.lastReferencedId, "sold:9002");
  });

  test("IDX-SOLD-012 'can I offer less?' on a sold home says it sold and how, without looking up comps", async () => {
    const h = harness();
    await orchestrate("u", "homes that sold in Pasadena", h);
    await orchestrate("u", "#2", h);
    const turn = await orchestrate("u", "can I offer less?", h);
    assert.match(turn.reply, /^\*9002 Sold Street, Pasadena already sold\*/);
    assert.match(turn.reply, /It sold on Aug 12, 2026 for \$800,000 \(102\.6% of its \$780,000 final list price\) after 20 days on market, so there is no offer to make on it\./);
    assert.ok(!toolNames(turn).includes("sold_comps"));
  });

  test("IDX-SOLD-013 'similar sales to #2' searches the same city and type, a bedroom either way, within 20% of the size, without the seed or the remembered filters", async () => {
    const h = harness();
    await orchestrate("u", "3 bed homes that sold in Pasadena under 1.5m", h);
    const turn = await orchestrate("u", "similar sales to #2", h);
    const last = h.soldSearches.at(-1)!;
    assert.deepEqual(last.filters, { city: "Pasadena", type: "Condominium", beds: 1, maxBeds: 3 });
    assert.deepEqual(last.options.sqftRange, [880, 1_320]);
    assert.deepEqual(last.options.excludeKeys, [9002]);
    assert.match(turn.reply, /Sales similar to 9002 Sold Street, Pasadena: in Pasadena, same type \(condo\), 1-3 beds, about 880-1,320 sqft, closed Mar 31, 2026 to Aug 14, 2026 \(every sale I have\), newest first \(sale prices\):/);
    assert.deepEqual(turn.trace.context?.filtersAfter, turn.trace.context?.filtersBefore, "the remembered search is untouched");
    await orchestrate("u", "more", h);
    assert.deepEqual([h.soldSearches.at(-1)!.options.page, h.soldSearches.at(-1)!.options.sqftRange, h.soldSearches.at(-1)!.filters.type], [2, [880, 1_320], "Condominium"]);
  });

  test("IDX-SOLD-014 the recent-sales list is numbered and '#2' opens that sale", async () => {
    const h = harness();
    const comps = await orchestrate("u", "what sold recently in La Jolla", h);
    assert.match(comps.reply, /#1 2026-08-10: 7001 Comp Road sold for \$2,000,000/);
    assert.match(comps.reply, /#2 2026-08-10: 7002 Comp Road/);
    assert.deepEqual(comps.session.discourse.focus?.itemIds.slice(0, 2), ["sold:7001", "sold:7002"]);
    const turn = await orchestrate("u", "#2", h);
    assert.match(turn.reply, /^\*\*#2 7002 Sold Street, La Jolla\*\* \(sold, not for sale\)/);
  });

  test("IDX-SOLD-015 an active listing that sold before says when and for how much, on the card and in its details", async () => {
    const h = harness();
    const list = await orchestrate("u", "3 bed homes in Irvine under 1.5m", h);
    // 101 sold before it went on the market (an earlier sale); 102's sale closed after its on-market date (its own closing).
    assert.match(list.reply, /MLS# MLS101\nLast sold Nov 2, 2025 for \$1,650,000 \(sale price\), before this listing\./);
    assert.match(list.reply, /MLS# MLS102\nSold Jun 30, 2026 for \$880,000 \(sale price\), after this listing went on the market\. The listing is historical: its asking price is an old one, and I can't confirm a newer listing\./);
    const opened = await orchestrate("u", "#1", h);
    assert.match(opened.reply, /Last sold Nov 2, 2025 for \$1,650,000 \(sale price\), before this listing\./);
  });

  test("IDX-SOLD-016 lot, year, district, and fireplace filter homes for sale; waterfront and basement say they apply to sales only", async () => {
    const h = harness();
    // "waterfront" and "fireplace" are filters now, so this stays a structured search, not a description search.
    const turn = await orchestrate("u", "waterfront homes in Irvine built after 2000 with a fireplace", h);
    assert.equal(turn.interpretation.intent, "search");
    assert.deepEqual([h.activeSearches.at(-1)!.minYearBuilt, h.activeSearches.at(-1)!.fireplace], [2001, "True"]);
    assert.match(turn.reply, /The listing feed has no waterfront flag, so I can't apply that to homes for sale; say "homes that sold" to filter sales on it\./);
    assert.equal(h.activeSearches.at(-1)!.waterfront, undefined, "not sent to the active search");
    assert.ok(!/Here's what I found for [^\n]*waterfront/.test(turn.reply), "the heading does not claim a filter it did not apply");
    assert.equal(turn.session.waterfront, "True", "remembered for a later sold search");
    const district = await orchestrate("v", "homes in the Walnut Valley Unified school district", h);
    assert.deepEqual([h.activeSearches.at(-1)!.schoolDistrict, h.activeSearches.at(-1)!.city], ["Walnut Valley Unified", undefined]);
    assert.match(district.reply, /homes in the Walnut Valley Unified school district/);
    const soldWater = await orchestrate("w", "waterfront homes that sold in Irvine", h);
    assert.equal(h.soldSearches.at(-1)!.filters.waterfront, "True");
    assert.ok(!soldWater.reply.includes("no waterfront flag"));
  });

  test("IDX-REC-013 'more like #2' on a sold home recommends homes for sale, seeded by the sale and scored on structured facts", async () => {
    const h = harness();
    await orchestrate("u", "homes that sold in Pasadena", h);
    const turn = await orchestrate("u", "more like #2", h);
    assert.equal(h.requests.at(-1)?.seedId, "sold:9002");
    assert.match(turn.reply, /^Homes like 9002 Sold Street, Pasadena \(sold Aug 12, 2026 for \$800,000\)/);
    assert.match(turn.reply, /Match scores compare price, size, bedrooms, type and location only, because a sold home has no description to compare\./);
    assert.match(turn.reply, /#1 \*101 Active Way, Irvine\*\n\$900,000/);
  });

  test("IDX-LOG-002 sold turns trace filters and sold ids only: no addresses or agent names in traces or turn summaries", async () => {
    const h = harness();
    const turns: TurnResult[] = [];
    for (const message of ["homes that sold in Pasadena", "#2", "similar sales", "more like #2", "can I offer less on #1?"]) turns.push(await orchestrate("u", message, h));
    // The turn log and traces: resolved state and tool arguments only.
    const traces = JSON.stringify(turns.map((t) => t.trace));
    for (const secret of [...AGENT_NAMES, "Sold Street", "Active Way", "34.1", "-118.1"]) assert.ok(!traces.includes(secret), `${secret} in a trace`);
    assert.ok(traces.includes("sold:9002"));
    // The user's own session summaries (for "what did we talk about?") may name a home, never an agent.
    const summaries = JSON.stringify(turns.at(-1)!.session.discourse.turns);
    for (const name of AGENT_NAMES) assert.ok(!summaries.includes(name), `${name} in a turn summary`);
  });
});

describe("sold homes: the review's fixes", () => {
  test("IDX-SOLD-017 'more like #2' after a numbered recent-sales list seeds from that sale", async () => {
    const h = harness();
    await orchestrate("u", "what sold recently in La Jolla", h);
    const turn = await orchestrate("u", "more like #2", h);
    assert.equal(h.requests.at(-1)?.seedId, "sold:7002");
    assert.match(turn.reply, /^Homes like 7002 Sold Street, La Jolla \(sold Aug 12, 2026 for \$2,000,000\)/);
  });

  test("IDX-SOLD-018 'which city's sales?' answered with a city stays a sold search; an unknown city gets a suggestion", async () => {
    const h = harness();
    const ask = await orchestrate("u", "what sold under 1m with a pool", h);
    assert.match(ask.reply, /Which city's sales should I show\?/);
    assert.equal(ask.trace.context?.pendingAfter, "sold_city");
    const turn = await orchestrate("u", "Hemet", h);
    assert.equal(turn.interpretation.intent, "sold_search");
    assert.deepEqual([h.soldSearches.at(-1)!.filters.city, h.soldSearches.at(-1)!.filters.maxPrice, h.soldSearches.at(-1)!.filters.pool], ["Hemet", 1_000_000, "True"]);
    assert.equal(h.activeSearches.length, 0, "never an asking-price search");
    assert.match(turn.reply, /Homes that sold: homes in Hemet, up to \$1,000,000, with a pool/);
    const typo = await orchestrate("v", "homes that sold in Pasedena", h);
    assert.match(typo.reply, /I don't have sales for "Pasedena"\. Did you mean Pasadena\?/);
    assert.equal(typo.trace.context?.pendingAfter, "sold_city");
  });

  test("IDX-SOLD-019 refining or undoing on a similar-sales list keeps the comparison", async () => {
    const h = harness();
    await orchestrate("u", "3 bed homes that sold in Pasadena under 1.5m", h);
    await orchestrate("u", "similar sales to #2", h);
    const cheaper = await orchestrate("u", "under 1m", h);
    const last = h.soldSearches.at(-1)!;
    assert.deepEqual([last.filters.type, last.filters.beds, last.filters.maxBeds, last.filters.maxPrice, last.options.sqftRange], ["Condominium", 1, 3, 1_000_000, [880, 1_320]]);
    assert.match(cheaper.reply, /Sales similar to 9002 Sold Street, Pasadena/);
    assert.deepEqual(cheaper.trace.context?.filtersAfter, cheaper.trace.context?.filtersBefore, "the remembered search is untouched");
    await orchestrate("u", "never mind the price", h);
    const undone = h.soldSearches.at(-1)!;
    assert.deepEqual([undone.filters.type, undone.filters.maxPrice, undone.options.sqftRange], ["Condominium", undefined, [880, 1_320]]);
  });

  test("IDX-SOLD-020 an HOA cap on sales lists homes with no fee recorded separately, never as confirmed", async () => {
    const h = harness();
    const turn = await orchestrate("u", "homes that sold in Pasadena with no HOA", h);
    assert.match(turn.reply, /Homes that sold: homes in Pasadena, no HOA/);
    assert.match(turn.reply, /1 reports no HOA fee; 4 have no HOA fee recorded, so I've listed them separately\./);
    assert.match(turn.reply, /#1 \*9003 Sold Street, Pasadena\*/);
    assert.match(turn.reply, /HOA fee not recorded:\n\n#2 \*9001 Sold Street, Pasadena\*/);
    const second = await orchestrate("u", "#2", h);
    assert.match(second.reply, /^\*\*#2 9001 Sold Street/);
  });

  test("IDX-SOLD-021 a sold list's price cap does not become an asking cap on recommendations; likes on a sale-seeded list are explained", async () => {
    const h = harness();
    await orchestrate("u", "homes that sold in Pasadena under 900k", h);
    const rec = await orchestrate("u", "more like #2", h);
    assert.equal(h.requests.at(-1)?.filters?.maxPrice, undefined);
    assert.ok(!rec.reply.includes("up to $900,000"), rec.reply.split("\n")[0]);
    assert.match(rec.reply, /say "same city only" to stay in Pasadena \(if anything is for sale there\)/);
    const liked = await orchestrate("u", "more like #1", h);
    assert.match(liked.reply, /Likes do not change a ranking built from a sale's facts; dropping a home still does\./);
    assert.ok(!liked.reply.includes("(re-ranked)"));
  });

  test("IDX-SOLD-022 a description search in a city with nothing for sale pivots to its sales; a hybrid search never claims a sold-only flag", async () => {
    const h = harness();
    const turn = await orchestrate("u", "cozy craftsman in Pasadena under 1.5m", h);
    assert.match(turn.reply, /^Nothing is for sale in Pasadena in this feed/);
    assert.match(turn.reply, /Here's what sold there instead: homes in Pasadena, up to \$1,500,000/);
    const hybrid = await orchestrate("v", "cozy waterfront cabin in Irvine with a big yard", h);
    assert.match(hybrid.reply, /^The listing feed has no waterfront flag, so I can't apply that to homes for sale/);
    // The heading ("among homes in Irvine ...") never claims waterfront; the quoted description may still say it.
    assert.match(hybrid.reply, /among homes in Irvine that read like/);
    assert.ok(!/among homes[^"]*waterfront/.test(hybrid.reply), hybrid.reply);
  });

  test("IDX-SOLD-023 'can I offer less?' on a sale still in the feed explains the sale, the feed's age, and names its source", async () => {
    const h = harness();
    await orchestrate("u", "homes that sold in Pasadena", h);
    await orchestrate("u", "#2", h);
    const turn = await orchestrate("u", "can I offer less?", h);
    assert.match(turn.reply, /^\*9002 Sold Street, Pasadena already sold\*/);
    assert.match(turn.reply, /\(102\.6% of its \$780,000 final list price\)/);
    assert.match(turn.reply, /Still in the listing feed at \$1,200,000 asking, but the feed \(Apr 28, 2026\) predates this sale/);
    assert.match(turn.reply, /Source: MLS closed sale \(sale price\); data through Aug 14, 2026\./);
  });

  test("IDX-SOLD-024 a named month resolves to its calendar dates and the heading says so; 'similar sales' with no home asks and then takes '#2'", async () => {
    const h = harness();
    const june = await orchestrate("u", "homes that sold in Pasadena in June", h);
    assert.deepEqual([h.soldSearches.at(-1)!.window.start, h.soldSearches.at(-1)!.window.end], ["2026-06-01", "2026-06-30"]);
    assert.match(june.reply, /closed in June \(Jun 1, 2026 to Jun 30, 2026\), newest first/);
    const ask = await orchestrate("u", "similar sales", h);
    assert.match(ask.reply, /Sales like which home do you mean\?/);
    assert.equal(ask.trace.context?.pendingAfter, "similar_sales");
    const picked = await orchestrate("u", "#2", h);
    assert.match(picked.reply, /^Sales similar to 9002 Sold Street, Pasadena/);
  });
});

describe("sold homes: back to homes for sale", () => {
  test("IDX-SOLD-025 'what are the active listings in Los Angeles?' after a sold list with a view returns every listing for sale, with no sold filter carried over", async () => {
    const h = harness();
    await orchestrate("u", "homes that sold in Los Angeles with a view", h);
    const turn = await orchestrate("u", "what are the active listings in Los Angeles?", h);
    assert.equal(turn.interpretation.intent, "search");
    assert.match(turn.reply, /^Here's what I found for homes in Los Angeles \(asking prices\):/);
    assert.ok(!/What price range/.test(turn.reply), "no budget question when everything listed was asked for");
    assert.deepEqual(h.activeSearches.at(-1), { city: "Los Angeles" });
    assert.equal(turn.trace.context?.focusAfter, "listings:search Los Angeles");
    // From a market answer the same question is a listing search too.
    await orchestrate("v", "how's the market in Pasadena?", h);
    const fromMarket = await orchestrate("v", "what are the active listings in Los Angeles?", h);
    assert.equal(fromMarket.interpretation.intent, "search");
    assert.match(fromMarket.reply, /^Here's what I found for homes in Los Angeles/);
  });
});


describe("adding a city to a comparison (D193)", () => {
  test("IDX-MKT-047 D193: 'and Glendale' after 'compare Irvine and Pasadena' answers a three-city comparison, not a Glendale snapshot; adding past five names the city left out; a snapshot's 'and Glendale' is still a snapshot", async () => {
    const h = harness();
    await orchestrate("u", "compare Irvine and Pasadena", h);
    const three = await orchestrate("u", "and Glendale", h);
    assert.match(three.reply, /^\*Glendale vs Irvine vs Pasadena\*/, three.reply);
    assert.doesNotMatch(three.reply, /market snapshot/);
    const six = await orchestrate("u", "add Hemet, Walnut and La Jolla", h);
    assert.match(six.reply, /^\*Glendale vs Hemet vs Irvine vs Pasadena vs Walnut\*/, six.reply);
    assert.match(six.reply, /ask about La Jolla separately\./);

    useSessionStore(new MemorySessionStore());
    await orchestrate("u", "how's the market in Irvine", h);
    const snapshot = await orchestrate("u", "and Glendale", h);
    assert.match(snapshot.reply, /^\*Glendale market snapshot\*/, snapshot.reply);
  });
});

describe("spelling confirmation (Issues-3 R2, D201)", () => {
  test("IDX-CNV-039 D201: 'yes' to 'Did you mean Hemet?' runs the corrected listing search (other filters kept), recent sales or market question; the web gets a Yes button, the text is unchanged; no asks for the city; several suggestions get a button each and a plain yes asks which", async () => {
    const h = harness();
    const ask = await orchestrate("u", "3 bed homes in Hermet under $600k", h);
    assert.match(ask.reply, /^I don't have listings for "Hermet"\. Did you mean Hemet\?$/, ask.reply);
    assert.deepEqual(ask.followUp?.actions.map((a) => [a.label, a.message, a.once]), [["Yes, search Hemet", "yes", true]]);
    const yes = await orchestrate("u", "YES", h);
    assert.equal(yes.interpretation.intent, "search", yes.interpretation.reasoning);
    const searched = h.activeSearches.at(-1)!;
    assert.deepEqual([searched.city, searched.beds, searched.maxPrice], ["Hemet", 3, 600_000]);
    assert.match(yes.reply, /Hemet/);

    const sales = await orchestrate("v", "what sold recently in Hermet", h);
    assert.match(sales.reply, /Did you mean Hemet\?$/, sales.reply);
    assert.deepEqual(sales.followUp?.actions.map((a) => a.label), ["Yes, Hemet"]);
    const salesYes = await orchestrate("v", "yes", h);
    assert.equal(salesYes.interpretation.intent, "comps", salesYes.interpretation.reasoning);
    assert.doesNotMatch(salesYes.reply, /not sure how to help/);
    assert.match(salesYes.reply, /Hemet/);

    await orchestrate("w", "how's the market in Hermet", h);
    const market = await orchestrate("w", "yes please", h);
    assert.match(market.reply, /^\*Hemet market snapshot\*/, market.reply);

    await orchestrate("x", "find homes in Hermet", h);
    const no = await orchestrate("x", "no", h);
    assert.match(no.reply, /^Which California city should I look at\?/, no.reply);

    // A different question in between: the old suggestion no longer answers a yes.
    await orchestrate("y", "find homes in Hermet", h);
    await orchestrate("y", "how's the market in Irvine", h);
    const late = await orchestrate("y", "yes", h);
    assert.notEqual(late.interpretation.reasoning, "confirmed the pending question");

    const wider = { ...h, knownCities: async () => [...CITIES, "Glendora"] };
    const several = await orchestrate("z", "homes in Glendae", wider);
    assert.match(several.reply, /Did you mean one of: Glendale, Glendora\?$/, several.reply);
    assert.deepEqual(several.followUp?.actions.map((a) => [a.label, a.message]), [["Glendale", "homes in Glendale"], ["Glendora", "homes in Glendora"]]);
    const which = await orchestrate("z", "yes", wider);
    assert.match(which.reply, /^Which one did you mean: Glendale or Glendora\?/, which.reply);
    assert.deepEqual(which.followUp?.actions.map((a) => a.label), ["Glendale", "Glendora"]);
  });
});
