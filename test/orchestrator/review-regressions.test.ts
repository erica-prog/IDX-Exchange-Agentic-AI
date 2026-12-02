// Regression coverage for the review of 2026-10-23: the twelve validation
// conversations, with injected agents so each runs without a database.

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { RecommendFn } from "../../src/agents/recommendation/python-bridge.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import { buildActiveListingsQuery, buildCityDiscoveryQuery, type ActiveListing, type ListingDetails } from "../../src/data/listings.js";
import type { MarketStats, SoldComp } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { parsePropertyQuery } from "../../src/nlu/property-filters.js";
import { orchestrate, WELCOME, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "./router.test.js";

const CITIES = [...KNOWN_CITIES, "Malibu", "Mountain House", "San Francisco", "Walnut"];

function listing(id: string, city: string, price: number): ActiveListing {
  return {
    listingId: id, displayId: `MLS${id}`, address: `${id} Test Ave`, city, zip: "90000", type: "SingleFamilyResidence", price, beds: 3, baths: 2, sqft: 1_500,
    hoa: null, hasHoa: false, pool: false, view: false, garage: true, stories: 1, daysOnMarket: 20, previousPrice: null, priceChangedAt: null, onMarketDate: "2026-03-01", updatedAt: "2026-04-28", photoCount: 5,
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
  searches: Array<Record<string, unknown>>;
  markets: string[];
  semantics: Array<{ query: string; filters?: Record<string, unknown> }>;
  cities_calls: Array<Record<string, unknown>>;
  comps: number;
}

function harness(): Harness {
  const h = { searches: [], markets: [], semantics: [], cities_calls: [], comps: 0 } as unknown as Harness;
  h.cities = async () => [];
  const search: SearchFn = async (filters, opts) => {
    h.searches.push(filters as Record<string, unknown>);
    const city = filters.city ?? "Irvine";
    const base = city === "Malibu" ? [listing("m1", "Malibu", 2_500_000), listing("m2", "Malibu", 3_000_000), listing("m3", "Malibu", 3_250_000)] : ["1", "2", "3"].map((id) => listing(id, city, 900_000 + Number(id) * 100_000));
    const kept = base.filter((l) => (filters.maxPrice == null ? true : filters.maxPriceExclusive ? l.price < filters.maxPrice : l.price <= filters.maxPrice));
    return { listings: kept, page: opts.page ?? 1, limit: 5 };
  };
  const semantic: SemanticFn = async (query, opts) => {
    h.semantics.push({ query, filters: opts?.filters as Record<string, unknown> | undefined });
    const city = (opts?.filters?.city as string | undefined) ?? "Irvine";
    return { listings: ["7", "8"].map((id) => listing(id, city, 1_200_000)), matches: [{ listingId: "7", score: 0.5, why: "a yard for the kids", matchedTerms: ["yard"] }, { listingId: "8", score: 0.45, matchedTerms: [] }], filtered: Boolean(opts?.filters?.city) };
  };
  const engine: RecommendFn = async () => ({ seedKind: "listing", profile: "baseline", candidates: 1, dataThrough: "2026-08-14", items: [] });
  Object.assign(h, {
    search,
    semantic,
    knownCities: async () => CITIES,
    asOf: async () => "2026-04-28",
    byIds: async (ids: readonly string[]) => ids.map((id) => listing(id, id.startsWith("m") ? "Malibu" : (h.searches.at(-1)?.city as string | undefined) ?? "Mountain House", 1_000_000)),
    details: async (id: string): Promise<ListingDetails | null> => ({ ...listing(id, id.startsWith("m") ? "Malibu" : (h.searches.at(-1)?.city as string | undefined) ?? "Mountain House", 1_000_000), remarks: "Nice.", yearBuilt: 1990 }),
    recommendation: { engine },
    // Sold-homes data (ADR-0007): every city has listings and nothing sold unless a test says otherwise.
    coverage: async (city: string | null) => ({ city, inCity: 3, statewide: 100 }),
    lastSales: async () => new Map(),
    sold: { search: async (_f: unknown, _w: unknown, o: { page?: number; limit?: number }) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city: string) => { h.markets.push(city); return stats(city); },
      monthly: async () => [],
      trend: async () => null,
      ranking: async () => [],
      comps: async (_c: string, _w: unknown, o: { limit: number }): Promise<SoldComp[]> => { h.comps += 1; return Array.from({ length: Math.min(o.limit, 5) }, (_, i) => ({ listingKey: i, address: `${i} Sold`, city: "Hemet", closeDate: "2026-07-01", closePrice: 400_000, listPrice: 399_000, livingArea: 1_400, beds: 3, baths: 2, daysOnMarket: 10, pricePerSqft: 285 })); },
      qualifiedComps: async (subject: { city: string }, _w: unknown, _r: unknown, limit = 5): Promise<SoldComp[]> => { h.comps += 1; return Array.from({ length: Math.min(limit, 5) }, (_, i) => ({ listingKey: i, address: `${i} Sold`, city: subject.city, closeDate: "2026-07-01", closePrice: 400_000, listPrice: 399_000, livingArea: 1_400, beds: 3, baths: 2, daysOnMarket: 10, pricePerSqft: 285 })); },
      knownCities: async () => CITIES,
    },
  });
  (h as unknown as { search: SearchFn }).search = search;
  return h;
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("review regressions: location and context", () => {
  test("IDX-REV-001 an explicitly named city overrides 'there' (Los Angeles market -> 'there in Malibu')", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Los Angeles?", h);
    const turn = await orchestrate("u", "How is the market there in Malibu?", h);
    assert.deepEqual(h.markets, ["Los Angeles", "Malibu"]);
    assert.match(turn.reply, /^\*Malibu market snapshot\*/);
  });

  test("IDX-REV-002 'the full analysis' after a San Diego metric stays in San Diego even after a Mountain House listing was opened", async () => {
    const h = harness();
    await orchestrate("u", "homes in Mountain House under 2m", h);
    await orchestrate("u", "#1", h);
    await orchestrate("u", "price per sq ft in San Diego", h);
    const full = await orchestrate("u", "give me the full analysis", h);
    assert.deepEqual(h.markets, ["San Diego", "San Diego"]);
    assert.match(full.reply, /^\*San Diego market snapshot\*/);
    // the property-search context is intact
    const back = await orchestrate("u", "show me more homes there", h);
    assert.equal(back.interpretation.intent, "search");
    assert.equal(h.searches.at(-1)?.city, "San Diego");
  });

  test("IDX-REV-003 a new city replaces the old one in the descriptive text too (Irvine -> San Francisco)", async () => {
    const h = harness();
    await orchestrate("u", "3 bed homes in Irvine with a big backyard under 2m", h);
    const sf = await orchestrate("u", "homes in San Francisco with a big backyard", h);
    assert.equal(h.semantics.at(-1)?.filters?.city, "San Francisco");
    assert.ok(!(h.semantics.at(-1)?.query ?? "").includes("Irvine"), h.semantics.at(-1)?.query);
    assert.match(sf.reply, /among homes in San Francisco/);
    const check = await orchestrate("u", "check homes in San Francisco", h);
    assert.equal(check.interpretation.intent, "search");
  });

  test("IDX-REV-004 a statewide city-discovery request does not reuse the old city and honors the strict budget", async () => {
    const h = harness();
    h.cities = async (filters) => { h.cities_calls.push(filters as Record<string, unknown>); return [{ city: "Walnut", count: 3, minPrice: 1_995_930, maxPrice: 2_791_161 }, { city: "Hemet", count: 4, minPrice: 335_000, maxPrice: 625_000 }]; };
    await orchestrate("u", "3 bed homes in Irvine under 2m", h);
    const turn = await orchestrate("u", "Which cities in California have homes that are less than $3M?", h);
    assert.equal(turn.interpretation.intent, "search");
    assert.equal(turn.interpretation.discoverCities, true);
    assert.equal(turn.interpretation.filters.city, undefined);
    assert.equal(turn.interpretation.filters.maxPrice, 3_000_000);
    assert.equal(turn.interpretation.filters.maxPriceExclusive, true);
    assert.deepEqual(h.cities_calls[0], { beds: 3, maxPrice: 3_000_000, maxPriceExclusive: true });
    assert.match(turn.reply, /^Cities with active listings matching homes, below \$3,000,000 \(strictly less\), 3\+ beds/);
    assert.match(turn.reply, /• Walnut: 3 listings, asking \$1,995,930 to \$2,791,161/);
    assert.equal(turn.session.city, null);
  });

  test("IDX-REV-005 strict 'less than $3M' excludes $3,000,000; 'under' and 'up to' include it", async () => {
    const strict = await parsePropertyQuery("homes in Malibu less than $3M");
    assert.equal(strict.maxPrice, 3_000_000);
    assert.equal(strict.maxPriceExclusive, true);
    assert.equal((await parsePropertyQuery("homes under $3M")).maxPriceExclusive, null);
    assert.equal((await parsePropertyQuery("homes up to $3M")).maxPriceExclusive, null);
    const q = buildActiveListingsQuery({ city: "Malibu", maxPrice: 3_000_000, maxPriceExclusive: true });
    assert.match(q.sql, /L_SystemPrice < \?/);
    assert.ok(!/L_SystemPrice <= \?/.test(q.sql));
    const h = harness();
    const turn = await orchestrate("u", "homes in Malibu less than $3M", h);
    assert.match(turn.reply, /below \$3,000,000 \(strictly less\)/);
    assert.ok(!turn.reply.includes("$3,000,000 |"), "the $3,000,000 listing must not appear");
    assert.match(turn.reply, /\$2,500,000/);
    const discovery = buildCityDiscoveryQuery({ maxPrice: 3_000_000, maxPriceExclusive: true });
    assert.match(discovery.sql, /L_SystemPrice < \?/);
    assert.match(discovery.sql, /GROUP BY L_City/);
    assert.deepEqual(discovery.params, [3_000_000, 10]);
  });
});

describe("review regressions: confirmations, recall, onboarding, numbering", () => {
  test("IDX-REV-006 'yes, please' executes the offered comparable sales", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "#2", h);
    const offer = await orchestrate("u", "can I offer less?", h);
    assert.match(offer.reply, /Would you like to see those comparable sales, with how each one differs\?/);
    const yes = await orchestrate("u", "yes, please", h);
    assert.equal(yes.interpretation.intent, "comps");
    assert.match(yes.reply, /^\*Sales most like /);
  });

  test("IDX-REV-007 'What was the last conversation?' and 'What did we talk about?' both recap; recaps use plain words", async () => {
    const h = harness();
    await orchestrate("u", "tell me a joke", h);
    await orchestrate("u", "homes in Hemet under 500k", h);
    const a = await orchestrate("u", "What was the last conversation?", h);
    const b = await orchestrate("u", "What did we talk about?", h);
    assert.equal(a.interpretation.intent, "recall");
    assert.equal(b.interpretation.intent, "recall");
    assert.match(a.reply, /\*This conversation\*/);
    assert.ok(!a.reply.includes("fallback"));
    assert.match(a.reply, /didn't understand that one/);
  });

  test("IDX-REV-008 reset clears filters, pending confirmations, and the opened listing", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "#2", h);
    await orchestrate("u", "can I offer less?", h);
    const reset = await orchestrate("u", "reset", h);
    assert.equal(reset.session.city, undefined);
    assert.equal(reset.session.discourse.pendingConfirmation, undefined);
    assert.equal(reset.session.discourse.lastReferencedId, undefined);
    const yes = await orchestrate("u", "yes", h);
    assert.notEqual(yes.interpretation.intent, "comps");
  });

  test("IDX-REV-009 separate users never share state", async () => {
    const h = harness();
    await orchestrate("alice", "homes in Hemet under 500k", h);
    await orchestrate("alice", "#2", h);
    const bob = await orchestrate("bob", "can I offer less?", h);
    assert.match(bob.reply, /Which listing\? Show me some homes first/);
    const bobRecall = await orchestrate("bob", "what did we talk about?", h);
    assert.ok(!bobRecall.reply.includes("Hemet"));
  });

  test("IDX-REV-010 a new conversation gets the welcome once; 'How do I get started?' is help; help needs no market data", async () => {
    const h = harness();
    // Since D140 a direct question is answered without the introduction (IDX-REV-041); a message that is not a question (here a reference with nothing shown) still gets it.
    const first = await orchestrate("u", "#2", h);
    assert.equal(first.welcome, WELCOME);
    const second = await orchestrate("u", "more", h);
    assert.equal(second.welcome, undefined);
    const help = await orchestrate("u", "How do I get started?", { knownCities: async () => CITIES });
    assert.equal(help.interpretation.intent, "help");
    assert.match(help.reply, /\*What I can do\*/);
  });

  test("IDX-REV-011 listings are numbered on the card and '#2' maps to the displayed card after paging and after a new search", async () => {
    const h = harness();
    h.search = async (filters, opts) => {
      h.searches.push(filters as Record<string, unknown>);
      const page = opts.page ?? 1;
      return { listings: Array.from({ length: 5 }, (_, i) => listing(String((page - 1) * 5 + i + 1), filters.city ?? "Irvine", 1_000_000)), page, limit: 5 };
    };
    const first = await orchestrate("u", "homes in Irvine under 2m", h);
    assert.match(first.reply, /#1 \*1 Test Ave, Irvine\*/);
    assert.match(first.reply, /#5 \*5 Test Ave, Irvine\*/);
    const second = await orchestrate("u", "more", h);
    assert.match(second.reply, /#1 \*6 Test Ave, Irvine\*/);
    const pick = await orchestrate("u", "#2", h);
    assert.match(pick.reply, /^#2 \*7 Test Ave, Irvine\*/);
    await orchestrate("u", "homes in Glendale under 2m", h);
    const pick2 = await orchestrate("u", "#2", h);
    assert.match(pick2.reply, /^#2 \*2 Test Ave, Glendale\*/);
  });

  test("IDX-REV-012 requested features are marked unverified when the description does not confirm them; the source line is plain", async () => {
    const h = harness();
    const turn = await orchestrate("u", "homes in Irvine with a big backyard and a view of the lake", h);
    assert.match(turn.reply, /Not confirmed in the description: lake \(verify with the agent\)/);
    assert.ok(!turn.reply.includes("rets_property"));
    assert.match(turn.reply, /Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026/);
  });
});

describe("debug brief 2026-10-23", () => {
  test("IDX-REV-013 Los Angeles → under $3M → buying, 1–3 bedrooms searches with every accumulated preference and never re-asks the city", async () => {
    const h = harness();
    const first = await orchestrate("u", "I am searching for homes in Los Angeles.", h);
    assert.match(first.reply, /price|budget/i);
    const second = await orchestrate("u", "My budget is under $3M.", h);
    assert.equal(h.searches.at(-1)?.city, "Los Angeles");
    assert.equal(h.searches.at(-1)?.maxPrice, 3_000_000);
    assert.ok(!/which city/i.test(second.reply));
    const third = await orchestrate("u", "I am buying and would like 1–3 bedrooms.", h);
    const used = h.searches.at(-1)!;
    assert.equal(used.city, "Los Angeles");
    assert.equal(used.maxPrice, 3_000_000);
    assert.equal(used.beds, 1);
    assert.equal(used.maxBeds, 3);
    assert.ok(!/which city/i.test(third.reply), third.reply);
    assert.match(third.reply, /Got it, you're buying/);
    assert.match(third.reply, /1-3 beds/);
    assert.equal(third.trace.context?.cityBefore, "Los Angeles");
    assert.equal(third.trace.context?.cityAfter, "Los Angeles");
    // The search, then the lookup of earlier sales of the shown listings (the "Last sold" notes, ADR-0007).
    assert.deepEqual(third.trace.tools?.map((t) => t.name), ["search_listings", "last_sales"]);
    assert.equal(third.trace.tools?.[0]?.args.maxBeds, 3);
  });

  test("IDX-REV-014 a renter is told only sales are covered; the monthly rent is never turned into a purchase price", async () => {
    const h = harness();
    const turn = await orchestrate("u", "I'm renting, under $3,000 a month in Los Angeles", h);
    assert.match(turn.reply, /I only cover homes for sale in California/);
    assert.ok(!/treating \$3,000 a month/.test(turn.reply), turn.reply);
    assert.equal(turn.session.maxPrice ?? null, null);
    assert.match(turn.reply, /price|budget/i);
    const buyer = await orchestrate("v", "I'm looking to buy a condo in Irvine under $900k", h);
    assert.match(buyer.reply, /Got it, you're buying/);
    assert.equal(h.searches.at(-1)?.city, "Irvine");
  });

  test("IDX-LOG-001 the turn record carries context and tool arguments but never message text, addresses, or phone numbers", async () => {
    const h = harness();
    const message = "call me at 310-555-0142 about 3 bed homes near 42 Ocean Ave in Glendale under $1.5M";
    const turn = await orchestrate("u", message, h);
    const record = JSON.stringify(turn.trace);
    assert.ok(!record.includes("310-555-0142"));
    assert.ok(!record.includes("Ocean Ave"));
    assert.ok(!record.includes("call me"));
    assert.ok(!record.includes("u\""), "the raw user id is hashed");
    assert.equal(turn.trace.context?.cityBefore, null);
    assert.equal(turn.trace.context?.cityAfter, "Glendale");
    // A description plus filters is a hybrid search: the coverage check first, then the semantic search,
    // whose filters travel on the tool call while the query text does not.
    assert.equal(turn.trace.tools?.[0]?.name, "listing_coverage");
    const tool = turn.trace.tools?.[1];
    assert.equal(tool?.name, "semantic_search");
    assert.deepEqual([tool?.args.city, tool?.args.maxPrice, tool?.args.beds], ["Glendale", 1_500_000, 3]);
    assert.ok(!("query" in (tool?.args ?? {})));
    assert.equal(turn.trace.context?.pendingAfter, null);
    const market = await orchestrate("u", "how's the market in Glendale?", h);
    assert.ok(market.trace.tools?.some((t) => t.name === "market_stats" && t.args.city === "Glendale" && typeof t.args.window === "string"));
    assert.match(market.trace.context?.focusAfter ?? "", /^market/);
  });
});

describe("sold-homes plan S0: the review of the Pasadena turn", () => {
  test("IDX-REV-015 a search verb naming a new city starts from that message's filters (Irvine 3-bed $1.5M -> 'search for homes at Pasadena')", async () => {
    const h = harness();
    await orchestrate("u", "3 bed homes in Irvine under 1.5m", h);
    assert.equal(h.searches.at(-1)?.beds, 3);
    const turn = await orchestrate("u", "search for homes at Pasadena", h);
    assert.deepEqual(turn.trace.context?.filtersAfter, { city: "Pasadena" });
    assert.ok(!turn.trace.tools?.some((t) => t.name === "search_listings" && (t.args.beds != null || t.args.maxPrice != null)), JSON.stringify(turn.trace.tools));
    assert.ok(!/3\+ beds|\$1,500,000/.test(turn.reply), turn.reply);
    // A bare constraint still refines the current search, as ADR-0005 says.
    await orchestrate("v", "3 bed homes in Irvine under 1.5m", h);
    await orchestrate("v", "what about Glendale", h);
    assert.deepEqual([h.searches.at(-1)?.city, h.searches.at(-1)?.beds], ["Glendale", 3]);
  });

  test("IDX-REV-016 a relaxed result names every relaxation applied, and 'no max' is offered only when a cap exists", async () => {
    const h = harness();
    h.search = async (filters, opts) => {
      h.searches.push(filters as Record<string, unknown>);
      const fits = (filters.beds ?? 0) <= 2 && (filters.maxPrice ?? Infinity) >= 1_950_000;
      return { listings: fits ? [listing("r1", filters.city ?? "Irvine", 1_790_000)] : [], page: opts.page ?? 1, limit: 5 };
    };
    const turn = await orchestrate("u", "3 bed homes in Irvine under 1.5m", h);
    assert.match(turn.reply, /Here's the closest, with 2\+ beds and the budget raised to \$1,950,000/);
    const h2 = harness();
    h2.search = async (filters, opts) => {
      h2.searches.push(filters as Record<string, unknown>);
      return { listings: [], page: opts.page ?? 1, limit: 5 };
    };
    const none = await orchestrate("w", "3 bed condos in Irvine", h2);
    assert.match(none.reply, /couldn't find any active listings/);
    assert.ok(!none.reply.includes("no max"), none.reply);
  });
});

describe("chat UX refresh: answer first (D140, AC-C1)", () => {
  test("IDX-REV-041 a first message that asks something is answered without the welcome; one that asks nothing still gets it", async () => {
    for (const [user, message] of [["a", "homes in Hemet under 500k"], ["b", "how's the market in Irvine?"]] as const) {
      const turn = await orchestrate(user, message, harness());
      assert.equal(turn.welcome, undefined, message);
      assert.ok(!turn.reply.includes("I'm AI IDXExchange"), message);
    }
    assert.equal((await orchestrate("c", "#2", harness())).welcome, WELCOME, "nothing was asked: the introduction helps");
    assert.match((await orchestrate("d", "hi", harness())).reply, /I'm AI IDXExchange/, "a greeting is still answered with it");
  });
});

describe("routing: a recent-sales question after a market answer", () => {
  test("IDX-REV-042 'what sold recently in Pasadena' after a Pasadena market snapshot lists the sales, as it does as a first message", async () => {
    const h = harness();
    const market = await orchestrate("u", "How is the market in Pasadena?", h);
    assert.equal(market.interpretation.intent, "market");
    const turn = await orchestrate("u", "what sold recently in Pasadena", h);
    assert.equal(turn.interpretation.intent, "comps", turn.interpretation.reasoning);
    assert.equal(h.comps, 1);
    assert.deepEqual(h.markets, ["Pasadena"], "no second market snapshot");
    const tools = turn.trace.tools ?? [];
    assert.ok(tools.some((t) => t.name === "sold_comps" && t.args.city === "Pasadena"), JSON.stringify(tools));
    assert.ok(!tools.some((t) => t.name === "market_stats"), JSON.stringify(tools));
    assert.match(turn.reply, /\*Recent sales in Pasadena\*/);
    assert.ok(!/market snapshot/.test(turn.reply), turn.reply);
    // A bare city reply and a statistics question after a market answer are still market questions.
    const bare = await orchestrate("v", "How is the market in Pasadena?", h);
    assert.equal(bare.interpretation.intent, "market");
    assert.equal((await orchestrate("v", "Irvine", h)).interpretation.intent, "market");
    assert.equal((await orchestrate("v", "median sale price in Glendale", h)).interpretation.intent, "market");
  });
});
