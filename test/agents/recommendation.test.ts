import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import { parseRecommendJson, type RecommendFn, type RecommendRequest } from "../../src/agents/recommendation/python-bridge.js";
import { AGENT_REGISTRY, agentFor } from "../../src/agents/registry.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import type { ActiveListing, ListingDetails } from "../../src/data/listings.js";
import type { MarketStats, SoldComp } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "../orchestrator/router.test.js";

const CITY_BY_ID: Record<string, string> = { "1": "Hemet", "2": "Hemet", "3": "Hemet", "4": "San Jacinto", "5": "Menifee", "6": "Hemet", "7": "Perris", "8": "Hemet", "9": "Hemet", "10": "Hemet" };

function listing(id: string, overrides: Partial<ActiveListing> = {}): ActiveListing {
  const n = Number(id);
  return {
    listingId: id, displayId: `MLS${id}`, address: `${id} Test Ave`, city: CITY_BY_ID[id] ?? "Hemet", zip: "92543", type: "SingleFamilyResidence",
    price: 400_000 + n * 10_000, beds: 3, baths: 2, sqft: 1_400 + n * 20, hoa: null, hasHoa: false, pool: false, view: false, garage: true, stories: 1,
    daysOnMarket: 30, previousPrice: null, priceChangedAt: null, onMarketDate: "2026-03-01", updatedAt: "2026-04-28", photoCount: 10, ...overrides,
  };
}

function stats(city: string): MarketStats {
  return {
    city, group: null, soldCount: 500, avgClosePrice: 420_000, avgPricePerSqft: 290, avgDaysOnMarket: 40, listToClosePct: 99.8, overAskingPct: 30,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-13", monthsCovered: 6, activeListings: 4,
    quantiles: { min: 200_000, p25: 350_000, p50: 420_000, p75: 500_000, max: 900_000 }, window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

function comp(n: number): SoldComp {
  return { listingKey: n, address: `${n} Sold St`, city: "Hemet", closeDate: `2026-07-${String(n).padStart(2, "0")}`, closePrice: 400_000 + n * 1_000, listPrice: 399_000, livingArea: 1_400, beds: 3, baths: 2, daysOnMarket: 20, pricePerSqft: 290 };
}

interface Harness extends OrchestratorDeps {
  requests: RecommendRequest[];
  searches: number;
}

function harness(): Harness {
  const requests: RecommendRequest[] = [];
  const h: Harness = { requests, searches: 0 };
  const search: SearchFn = async (filters, opts) => {
    h.searches += 1;
    return { listings: ["1", "2", "3", "4", "5"].map((id) => listing(id, { city: filters.city ?? CITY_BY_ID[id] ?? "Hemet" })), page: opts.page ?? 1, limit: 5 };
  };
  const semantic: SemanticFn = async () => ({ listings: ["6", "7", "8"].map((id) => listing(id)), matches: [], filtered: false });
  const engine: RecommendFn = async (request) => {
    requests.push(request);
    const excluded = new Set([...(request.exclude ?? []), ...(request.dislike ?? []), ...(request.seedId ? [request.seedId] : [])]);
    const pool = ["2", "4", "6", "7", "8", "3", "9", "10"].filter((id) => !excluded.has(id) && (!request.filters?.city || CITY_BY_ID[id] === request.filters.city));
    return {
      seedKind: request.seedId ? "listing" : "criteria",
      ...(request.seedId ? { seedId: request.seedId } : {}),
      profile: "baseline",
      candidates: 99,
      dataThrough: "2026-08-14",
      items: pool.slice(0, 5).map((id, i) => ({
        listingId: id,
        score: 80 - i * 7,
        notes: i === 0 ? ["price within $50k", "same bed count", "same city", "reads alike (0.81)"] : ["price within $150k", "reads alike (0.62)"],
        why: i === 0 ? "quiet and tranquil community" : null,
        comps: i === 1 ? { verdict: "not enough comparable sales", compCount: 2, compPrice: null, deltaPct: null } : { verdict: i === 0 ? "in line with comps" : "well above comps", compCount: 12, compPrice: 415_000, deltaPct: i === 0 ? -1.2 : 22.4, window: { start: "2026-02-14", end: "2026-08-14", months: 6, dataThrough: "2026-08-14" } },
      })),
    };
  };
  Object.assign(h, {
    search,
    semantic,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    byIds: async (ids: readonly string[]) => ids.map((id) => listing(id)),
    details: async (id: string): Promise<ListingDetails | null> => ({ ...listing(id), remarks: "A quiet home.", yearBuilt: 1985 }),
    recommendation: { engine },
    // Sold-homes data (ADR-0007): every city has listings and nothing sold unless a test says otherwise.
    coverage: async (city: string | null) => ({ city, inCity: 3, statewide: 100 }),
    lastSales: async () => new Map(),
    sold: { search: async (_f: unknown, _w: unknown, o: { page?: number; limit?: number }) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city: string) => stats(city),
      monthly: async () => [],
      trend: async () => null,
      ranking: async () => [],
      comps: async (_c: string, _w: unknown, o: { limit: number }) => Array.from({ length: Math.min(o.limit, 8) }, (_, i) => comp(i + 1)),
      qualifiedComps: async (_s: unknown, _w: unknown, radius: number | null, limit = 5) => Array.from({ length: Math.min(limit, 5) }, (_, i) => ({ ...comp(i + 1), distanceMiles: radius == null ? null : 0.2 * (i + 1) })),
      knownCities: async () => KNOWN_CITIES,
    },
  });
  return h;
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("agent registry", () => {
  test("IDX-REC-010 the registry names the agents and routes each intent to one agent", () => {
    assert.deepEqual(Object.keys(AGENT_REGISTRY), ["propertySearchAgent", "marketStatsAgent", "recommendationAgent", "semanticSearchAgent", "emailDraftAgent", "ragAgent"]);
    assert.equal(agentFor("email")?.name, "emailDraftAgent");
    assert.equal(agentFor("knowledge")?.name, "ragAgent");
    assert.equal(agentFor("search")?.name, "propertySearchAgent");
    assert.equal(agentFor("market")?.name, "marketStatsAgent");
    assert.equal(agentFor("comps")?.name, "marketStatsAgent");
    assert.equal(agentFor("recommend")?.name, "recommendationAgent");
    assert.equal(agentFor("describe")?.name, "semanticSearchAgent");
    assert.equal(agentFor("continue"), undefined);
  });

  test("IDX-REC-011 the bridge parses the engine's JSON and tolerates missing fields", () => {
    const parsed = parseRecommendJson('{"seed":{"kind":"listing","id":"9"},"profile":"tuned","candidates":42,"data_through":"2026-08-14","results":[{"listing_id":"2","score":76.8,"breakdown":{"notes":["same city"]},"why":"quiet","comps":{"verdict":"below comps","comp_count":129,"comp_price":449000,"delta_pct":-8.7}},{"score":1}]}');
    assert.equal(parsed.seedId, "9");
    assert.equal(parsed.profile, "tuned");
    assert.equal(parsed.items.length, 1);
    assert.deepEqual(parsed.items[0]?.comps, { verdict: "below comps", compCount: 129, compPrice: 449_000, deltaPct: -8.7 });
    assert.equal(parseRecommendJson('{"error":"listing x is not in the index","results":[]}').error, "listing x is not in the index");
  });
});

describe("recommendationAgent in conversation", () => {
  test("IDX-REC-020 'more like #2' recommends from that listing with comp validation on every card", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    const turn = await orchestrate("u", "more like #2", h);
    assert.equal(turn.interpretation.intent, "recommend");
    assert.equal(turn.agent, "recommendation");
    assert.equal(h.requests[0]?.seedId, "2");
    assert.match(turn.reply, /^Homes like 2 Test Ave, Hemet within up to \$500,000, ranked by how closely they match and checked against recent sales:/);
    assert.match(turn.reply, /#1 \*4 Test Ave, San Jacinto\*/);
    assert.match(turn.reply, /Match 80\/100: price within \$50k, same bed count, same city, reads alike\./);
    assert.match(turn.reply, /Why: "quiet and tranquil community"/);
    assert.match(turn.reply, /Comps: 12 similar sales suggest about \$415,000 \(estimate\); asking \$440,000 is in line with comps \(-1\.2%\)/);
    assert.match(turn.reply, /Comps: only 2 comparable sales in the last 6 months, so no price check/);
    assert.match(turn.reply, /well above comps \(\+22\.4%\)/);
    assert.match(turn.reply, /in Hemet; the rest are the closest matches in other cities; say "same city only" to stay in Hemet/);
    assert.match(turn.reply, /Source: MLS listing feed, asking prices; listings were active as of/);
    assert.equal(turn.session.discourse.focus?.mode, "recommend");
    assert.deepEqual(h.requests[0]?.filters, { maxPrice: 500_000 });
  });

  test("IDX-REC-021 'recommend me something' with nothing known asks for criteria; with criteria it builds a synthetic seed (D7-B)", async () => {
    const h = harness();
    const ask = await orchestrate("u", "recommend me something", h);
    assert.match(ask.reply, /Tell me a city and either a budget or what you like/);
    assert.equal(h.requests.length, 0);
    const turn = await orchestrate("u", "something quiet with a yard in Hemet under 500k", h);
    assert.equal(turn.interpretation.intent, "hybrid");
    const rec = await orchestrate("u", "recommend a few good options", h);
    assert.equal(rec.interpretation.intent, "recommend");
    assert.equal(h.requests[0]?.seedId, undefined);
    assert.deepEqual(h.requests[0]?.criteria, { city: "Hemet", maxPrice: 500_000, description: "something quiet with a yard in Hemet under 500k" });
    assert.match(rec.reply, /^Homes like what you described \(homes in Hemet, up to \$500,000\)/);
  });

  test("IDX-REC-022 criteria from a market pivot: 'recommend something there' after a market question", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Hemet?", h);
    const rec = await orchestrate("u", "recommend something there under 450k", h);
    assert.equal(rec.interpretation.intent, "recommend");
    assert.deepEqual(h.requests[0]?.criteria, { city: "Hemet", maxPrice: 450_000 });
    assert.match(rec.reply, /Homes like what you asked for \(homes in Hemet, up to \$450,000\)/);
  });

  test("IDX-REC-023 feedback re-ranks without losing the seed: 'not #3', 'more like #1 and less like #2', 'same city only'", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const not3 = await orchestrate("u", "not #3", h);
    assert.equal(h.requests[1]?.seedId, "2");
    assert.deepEqual(h.requests[1]?.dislike, ["7"]);
    assert.match(not3.reply, /less like 7 Test Ave\. Homes like 2 Test Ave, Hemet .*\(re-ranked\)/);
    const both = await orchestrate("u", "more like #1 and less like #2", h);
    assert.deepEqual(h.requests[2]?.like, ["4"]);
    assert.ok(h.requests[2]?.dislike?.includes("7"));
    assert.ok(h.requests[2]?.dislike?.length === 2);
    assert.match(both.reply, /more like 4 Test Ave/);
    const same = await orchestrate("u", "same city only", h);
    assert.equal(h.requests[3]?.filters?.city, "Hemet");
    assert.ok(same.reply.includes("within homes in Hemet, up to $500,000"));
  });

  test("IDX-REC-024 'why #1?' explains the score and the comp check from stored facts, with no engine call", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const calls = h.requests.length;
    const why = await orchestrate("u", "why #1?", h);
    assert.equal(h.requests.length, calls);
    assert.match(why.reply, /^\*Why #1, 4 Test Ave, San Jacinto\* \(match 80\/100, compared with 2 Test Ave, Hemet\)/);
    assert.match(why.reply, /• price within \$50k/);
    assert.match(why.reply, /description that matched best: "quiet and tranquil community"/);
    assert.match(why.reply, /12 similar sales suggest about \$415,000; the asking price is in line with comps \(-1\.2%\)/);
    const generic = await orchestrate("u", "why?", h);
    assert.match(generic.reply, /Hybrid score \(baseline profile\)/);
  });

  test("IDX-REC-025 'more' pages the recommendations excluding what was shown; 'cheaper' re-recommends within a cap", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    const first = await orchestrate("u", "more like #2", h);
    const more = await orchestrate("u", "more", h);
    assert.equal(more.agent, "recommendation");
    assert.deepEqual(h.requests[1]?.exclude, first.session.discourse.shownIds);
    assert.match(more.reply, /More homes like 2 Test Ave, Hemet/);
    const cheaper = await orchestrate("u", "cheaper", h);
    assert.equal(cheaper.agent, "recommendation");
    assert.ok(Number(h.requests[2]?.filters?.maxPrice ?? 0) < 500_000);
  });

  test("IDX-REC-026 cross-agent: recommend -> negotiate on a recommended home -> market pivot -> search again, with the listing search untouched", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const nego = await orchestrate("u", "can I offer less on #1?", h);
    assert.match(nego.reply, /\*4 Test Ave, San Jacinto: the negotiating picture\*/);
    const market = await orchestrate("u", "how's the market there?", h);
    assert.match(market.reply, /Do you mean San Jacinto, where we've been searching\?/);
    const yes = await orchestrate("u", "yes", h);
    assert.match(yes.reply, /\*San Jacinto market snapshot\*/);
    const back = await orchestrate("u", "show me more homes in Hemet", h);
    assert.equal(back.agent, "propertySearchAgent");
    assert.match(back.reply, /homes in Hemet, up to \$500,000/);
  });

  test("IDX-REC-027 the engine's error surfaces plainly and a reset forgets the recommendation", async () => {
    const h = harness();
    h.recommendation = { engine: async () => ({ seedKind: "listing", profile: "baseline", candidates: 0, dataThrough: null, items: [], error: "listing 2 is no longer active" }) };
    await orchestrate("u", "homes in Hemet under 500k", h);
    const turn = await orchestrate("u", "more like #2", h);
    assert.match(turn.reply, /I couldn't build recommendations from that: listing 2 is no longer active/);
    const reset = await orchestrate("u", "reset", h);
    assert.equal(reset.session.discourse.focus, undefined);
  });
});
