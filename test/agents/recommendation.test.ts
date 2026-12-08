import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import { parseRecommendJson, type RecommendFn, type RecommendRequest } from "../../src/agents/recommendation/python-bridge.js";
import { AGENT_REGISTRY, agentFor } from "../../src/agents/registry.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import type { ActiveListing, ListingDetails } from "../../src/data/listings.js";
import type { MarketStats, SoldComp } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";
import type { BriefView } from "../../src/presentation/reply-view.js";
import { emptyRecommendationBrief, scoringMethodBrief } from "../../src/presentation/recommendation-brief.js";
import { toWebReply } from "../../src/channels/web/server.js";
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
    assert.match(not3.reply, /^Less like 7 Test Ave\. Homes like 2 Test Ave, Hemet .*\(re-ranked\)/);
    const both = await orchestrate("u", "more like #1 and less like #2", h);
    assert.deepEqual(h.requests[2]?.like, ["4"]);
    assert.ok(h.requests[2]?.dislike?.includes("7"));
    assert.ok(h.requests[2]?.dislike?.length === 2);
    assert.match(both.reply, /^More like 4 Test Ave/);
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
    assert.match(why.reply, /^\*Why 4 Test Ave, San Jacinto\* \(match 80\/100, compared with 2 Test Ave, Hemet\)/);
    assert.match(why.reply, /• price within \$50k/);
    assert.match(why.reply, /description that matched best: "quiet and tranquil community"/);
    assert.match(why.reply, /12 similar sales suggest about \$415,000 \(estimate\); the asking price is in line with comps \(-1\.2%\)/);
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

  // UI formatting F2 (Intent B, D175-D178, AC-U6): the why answer as a brief from the stored breakdown.
  const brief = (turn: TurnResult): BriefView => {
    assert.equal(turn.view?.kind, "brief", "the answer carries a brief");
    return turn.view as BriefView;
  };

  test("IDX-REC-028 'why #1?' is a brief: the score as a badge, a one-sentence lead naming what it matched on, strengths and trade-offs as tinted label rows in words, cautions, and a source caption; the similarity number becomes words on both channels; the closing line becomes two buttons", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const calls = h.requests.length;
    const why = await orchestrate("u", "why #1?", h);
    assert.equal(h.requests.length, calls, "no engine call");
    const view = brief(why);
    assert.equal(view.title, "Why 4 Test Ave, San Jacinto");
    assert.deepEqual(view.status, { label: "80 / 100 match", tone: "neutral" });
    assert.equal(view.lead, "Compared with 2 Test Ave, Hemet, it matches on price, bed count, city and how its description reads.");
    assert.deepEqual(view.cards, [
      {
        title: "Why it matched",
        tone: "strength",
        rows: [
          { label: "Price", value: "Within $50k of the reference home's asking price" },
          { label: "Bedrooms", value: "Same bed count" },
          { label: "Location", value: "Same city" },
          { label: "Description", value: "Reads very much alike", notes: ["Best-matching line: “quiet and tranquil community”"] },
        ],
      },
      // The comp check is not a matching criterion: in line with comps is a neutral price check, not a strength.
      { title: "Price check", rows: [{ label: "Price against comps", value: "Asking is in line with comps (-1.2%)", notes: ["12 similar sales suggest about $415,000", "An estimate, not an appraisal"] }] },
    ]);
    assert.equal(view.source, "Source: MLS listing feed (asking price, as of Apr 28, 2026) and MLS closed sales (comparable sale prices, Feb 14, 2026 to Aug 14, 2026).");
    const json = JSON.stringify(view);
    assert.ok(!/#\d|0\.81|baseline|Scoring/.test(json), "no #N, no similarity number, no profile name in the brief");

    // WhatsApp: the same text as before, apart from D178's one exception, and the closing line stays in place.
    assert.match(why.reply, /^\*Why 4 Test Ave, San Jacinto\* \(match 80\/100, compared with 2 Test Ave, Hemet\)\n• price within \$50k\n• same bed count\n• same city\n• descriptions read very much alike\n/);
    assert.ok(!/reads alike \(/.test(why.reply));
    assert.match(why.reply, /\nScoring: baseline profile\. Say "why\?" for the full method\.$/);
    assert.deepEqual(why.followUp?.actions, [
      { label: "Can I offer less on 4 Test Ave?", message: "can I offer less?", once: true },
      { label: "How match scoring works", message: "why?", once: true },
    ]);
    // The web's text (kept for Copy) loses the closing line: no profile name and no typed command.
    const web = toWebReply(why);
    assert.equal(web.view?.kind, "brief");
    assert.ok(!/Scoring:|Say "/.test(web.text));
    assert.match(web.text, /• Comps: 12 similar sales suggest about \$415,000 \(estimate\); the asking price is in line with comps \(-1\.2%\)\.\n\nSource: /);

    // The first button's message is about this home: the explained home is now "it".
    const offer = await orchestrate("u", why.followUp!.actions[0]!.message, h);
    assert.match(offer.reply, /^\*4 Test Ave, San Jacinto: the negotiating picture\*/);

    // A home above comps: a coral "Key trade-off" card and a lead that says so.
    const above = brief(await orchestrate("u", "why #3?", h));
    assert.match(above.lead, /, but its asking price is well above comps\.$/);
    assert.deepEqual(above.cards.find((c) => c.tone === "alert"), {
      title: "Key trade-off",
      tone: "alert",
      rows: [{ label: "Price against comps", value: "Asking is well above comps (+22.4%)", notes: ["12 similar sales suggest about $415,000", "An estimate, not an appraisal"] }],
    });
    // Too few comps: no verdict either way, said as a caution.
    const thin = brief(await orchestrate("u", "why #2?", h));
    assert.deepEqual(thin.notes, ["No price check: only 2 comparable sales in the 6 months to the latest sale on record."]);
    assert.ok(!thin.cards.some((c) => c.tone === "alert"));
    // A 0.62 similarity is "somewhat", on both channels.
    assert.deepEqual(thin.cards[0]!.rows.find((r) => r.label === "Description"), { label: "Description", value: "Reads somewhat alike" });
  });

  test("IDX-REC-031 the WhatsApp why answer names its source, period and freshness and labels the comp figure an estimate; the closing line stays last, and the web keeps the source while dropping the closing line", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const why = await orchestrate("u", "why #1?", h);
    assert.match(why.reply, /• Comps: 12 similar sales suggest about \$415,000 \(estimate\); the asking price is in line with comps \(-1\.2%\)\.\n\nSource: MLS listing feed \(asking price, as of Apr 28, 2026\) and MLS closed sales \(comparable sale prices, Feb 14, 2026 to Aug 14, 2026\)\.\nScoring: baseline profile\. Say "why\?" for the full method\.$/);
    assert.equal(brief(why).source, why.reply.split("\n").at(-2), "the brief's caption is the text's source line");
    const web = toWebReply(why);
    assert.match(web.text, /\n\nSource: MLS listing feed \(asking price, as of Apr 28, 2026\)[^\n]*\.$/);
    assert.ok(!/Scoring:/.test(web.text));
  });

  /** A Hemet search capped at $500,000, then "more like #2" where the engine's first list is only homes priced far away. */
  const farOnly = (cap = "500k") => {
    const h = harness();
    h.byIds = async (ids) => ids.map((id) => (id === "9" || id === "10" ? listing(id, { price: 900_000 }) : listing(id)));
    const base = h.recommendation!.engine!;
    let calls = 0;
    h.recommendation = { engine: async (r) => { calls += 1; const res = await base(r); return calls === 1 ? { ...res, items: res.items.slice(0, 2).map((it, i) => ({ ...it, listingId: i ? "10" : "9" })) } : res; } };
    return { h, start: async () => { await orchestrate("u", `homes in Hemet under ${cap}`, h); return orchestrate("u", "more like #2", h); } };
  };

  test("IDX-REC-032 F3, AC-U7: nothing close enough is a brief: '0 close matches near' the home, what was held back, the reference home, and the limits as stacked rows; the WhatsApp text is unchanged and the web shows no typed ask", async () => {
    const { start } = farOnly();
    const empty = await start();
    assert.equal(empty.reply, "I couldn't find active listings close enough to 2 Test Ave, Hemet to recommend within up to $500,000: 2 were left out for being more than 30% away in price, more than one bedroom apart, or more than 40% away in size. Tell me what may differ (a higher budget, another city, fewer bedrooms) and I'll look again.");
    const v = brief(empty);
    assert.equal(v.title, "0 close matches near 2 Test Ave, Hemet");
    assert.equal(v.lead, "No active listing was close enough to 2 Test Ave, Hemet in price, bedrooms and size to recommend.");
    const card = (title: string) => v.cards.find((c) => c.title === title)!.rows;
    assert.deepEqual(card("Reference home"), [
      { label: "Home", value: "2 Test Ave, Hemet" },
      { label: "Asking price", value: "$420,000" },
      { label: "Bedrooms", value: "3" },
      { label: "Size", value: "1,440 sq ft" },
    ]);
    assert.deepEqual(card("Held back"), [{ label: "Outside the limits", value: "2 homes", notes: ["Top-ranked by the match scoring, then outside the price, bedroom or size limits below"] }]);
    assert.deepEqual(card("Limits"), [
      { label: "Price", value: "Within 30% of $420,000", notes: ["$294,000 to $546,000 asking"] },
      { label: "Bedrooms", value: "Within one of 3", notes: ["2 to 4 beds"] },
      { label: "Size", value: "Within 40% of 1,440 sq ft", notes: ["864 to 2,016 sq ft"] },
      { label: "Your filters", value: "Up to $500,000" },
    ]);
    assert.match(v.source, /^Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 \(a snapshot, so availability may have changed\)\.$/, "no sale is shown, so closed sales are not named");
    assert.equal(v.notes, undefined, "the button carries the next step");
    const web = toWebReply(empty);
    assert.ok(web.view, "the brief replaces the text on the web");
    assert.ok(!/#\d|Tell me what|say "/.test(JSON.stringify(web.view)));
    assert.deepEqual(web.actions, [{ label: "Raise the budget to $650,000", message: "homes like #2 under $650,000", once: true }]);
  });

  test("IDX-REC-033 F3, D180: 'Raise the budget' returns a new recommendation from the same home under the higher cap; it is offered only when the cap, not the limits, held homes back, and a criteria list's empty state offers nothing it cannot do", async () => {
    const { h, start } = farOnly();
    await start();
    const raised = await orchestrate("u", "homes like #2 under $650,000", h);
    assert.equal(raised.agent, "recommendation");
    assert.equal(h.requests.at(-1)!.seedId, "2");
    assert.equal(h.requests.at(-1)!.filters?.maxPrice, 650_000);
    assert.match(raised.reply, /^Homes like 2 Test Ave, Hemet within up to \$650,000, ranked/);
    assert.ok((raised.shown?.length ?? 0) > 0);
    // A $600,000 cap is already past the price limit ($546,000), so a higher budget would change nothing.
    useSessionStore(new MemorySessionStore());
    const wide = farOnly("600k");
    const limited = await wide.start();
    assert.equal(brief(limited).title, "0 close matches near 2 Test Ave, Hemet");
    assert.equal(toWebReply(limited).actions, undefined, "no button that cannot change the answer");
    assert.deepEqual(brief(limited).notes, ["Ask again with a higher budget, another city or fewer requirements to widen the search."], "said plainly, not as a typed command");
    // A $200,000 cap raised 30% ($260,000) still sits under the price limit's floor ($294,000): no button (review F3-4).
    useSessionStore(new MemorySessionStore());
    const low = await farOnly("200k").start();
    assert.equal(toWebReply(low).actions, undefined, "a raise that cannot reach the price limit is not offered");
    // A list built from criteria has no closeness limits; an empty one is said plainly, with no buttons.
    useSessionStore(new MemorySessionStore());
    const c = harness();
    c.recommendation = { engine: async (r) => ({ ...(await harness().recommendation!.engine!(r)), items: [] }) };
    const none = await orchestrate("u", "recommend homes in Hemet under $500,000", c);
    assert.equal(none.reply, 'I couldn\'t find active listings to recommend. Loosen a filter or say "reset".');
    const nv = brief(none);
    assert.equal(nv.title, "0 matches for your criteria");
    assert.deepEqual(nv.cards.map((card) => card.title), ["Held back"]);
    assert.deepEqual(nv.notes, ["Ask again with a higher budget, another city or fewer requirements."]);
    assert.equal(none.followUp, undefined);
  });

  test("IDX-REC-034 F3, D180: after 'same city only' finds nothing, the brief says the city it kept to and 'Include other cities' re-runs the same home everywhere", async () => {
    const h = harness();
    h.byIds = async (ids) => ids.map((id) => listing(id, { city: id === "2" ? "Hemet" : "Riverside" }));
    const base = h.recommendation!.engine!;
    h.recommendation = { engine: async (r) => { const res = await base(r); return r.filters?.city ? { ...res, items: [] } : res; } };
    await orchestrate("u", "homes in Hemet under 500k", h);
    const list = await orchestrate("u", "more like #2", h);
    assert.match(list.reply, /None of these is in Hemet; the rest are the closest matches in other cities; say "same city only" to stay in Hemet\./);
    const web = toWebReply(list);
    assert.ok(![web.text, web.after ?? ""].join("\n").includes('say "same city only"'), "the button carries the ask on the web");
    assert.match(web.after ?? web.text, /None of these is in Hemet; the rest are the closest matches in other cities\./);
    assert.ok(web.actions?.some((a) => a.label === "Same city only (Hemet)"));
    // A why answer makes another home "it" first; the button must still re-run the list's own seed (review F3-5).
    await orchestrate("u", "why #1?", h);
    const kept = await orchestrate("u", "same city only", h);
    const v = brief(kept);
    assert.equal(v.lead, "No active listing in Hemet within your filters could be recommended from 2 Test Ave, Hemet.");
    const limits = v.cards.find((c) => c.title === "Limits")!.rows;
    assert.deepEqual(limits.slice(-2), [{ label: "Location", value: "Hemet only", notes: ["You asked for the same city only"] }, { label: "Your filters", value: "Up to $500,000" }]);
    assert.deepEqual(toWebReply(kept).actions, [{ label: "Include other cities", message: "recommend homes like it", once: true }]);
    const wider = await orchestrate("u", "recommend homes like it", h);
    assert.equal(wider.agent, "recommendation");
    assert.equal(h.requests.at(-1)!.seedId, "2");
    assert.equal(h.requests.at(-1)!.filters?.city, undefined);
    assert.ok((wider.shown?.length ?? 0) > 0);
  });

  test("IDX-REC-035 F3: a sale-seeded empty state heads '0 active listings like' the short address, keeps the sale price and date in the lead and the reference card as a sale, draws no closeness limits, blames no filter the user did not set, and names closed sales as a source", () => {
    const v = emptyRecommendationBrief({
      home: "235 Spinks Canyon Road, Bradbury",
      label: "235 Spinks Canyon Road, Bradbury (sold Jul 8, 2026 for $1,375,000)",
      seedKind: "sold",
      reference: { price: 1_375_000, priceKind: "sale", closed: "Jul 8, 2026", beds: 3, sqft: 1_800 },
      bands: { price: 0.3, bedsApart: 1, size: 0.4 },
      filters: "",
      sameCity: "Bradbury",
      heldBack: { laterSale: 0, outsideLimits: 0 },
      source: "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed).",
      salesThrough: "2026-08-14",
      buttons: true,
    });
    assert.equal(v.title, "0 active listings like 235 Spinks Canyon Road, Bradbury", "no closeness limits ran, so no 'close matches'");
    assert.equal(v.lead, "No active listing in Bradbury could be recommended from 235 Spinks Canyon Road, Bradbury (sold Jul 8, 2026 for $1,375,000).", "no filter the user did not set");
    assert.deepEqual(v.cards.find((c) => c.title === "Held back")!.rows, [{ label: "Candidates", value: "None for sale in Bradbury" }]);
    assert.equal(v.source, "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed). Sale prices and later sales: MLS closed sales, data through Aug 14, 2026.");
    // On a recommendation list the sale is not loaded, so only its label carries the price; closed sales are still named.
    const bare = emptyRecommendationBrief({ home: "235 Spinks Canyon Road, Bradbury", label: "235 Spinks Canyon Road, Bradbury (sold Jul 8, 2026 for $1,375,000)", seedKind: "sold", reference: null, bands: null, filters: "", sameCity: "Bradbury", heldBack: { laterSale: 0, outsideLimits: 0 }, source: "Source: MLS listing feed.", salesThrough: "2026-08-14", buttons: true });
    assert.equal(bare.source, "Source: MLS listing feed. Sale prices and later sales: MLS closed sales, data through Aug 14, 2026.");
    assert.deepEqual(v.cards[0]!.rows[1], { label: "Sale price", value: "$1,375,000", notes: ["Closed Jul 8, 2026; a sale, not a listing"] });
    assert.deepEqual(v.cards.find((c) => c.title === "Limits")!.rows, [{ label: "Location", value: "Bradbury only", notes: ["You asked for the same city only"] }]);
  });

  test("IDX-REC-036 defect: a seed with no street address is named by its MLS number, never \"Homes like , Hemet\"; the why title and its button do the same", async () => {
    const h = harness();
    h.byIds = async (ids) => ids.map((id) => listing(id, id === "2" || id === "4" ? { address: "" } : {}));
    const base: SearchFn = async (filters, opts) => ({ listings: ["1", "2", "3"].map((id) => listing(id, id === "2" ? { address: "" } : {})), page: opts.page ?? 1, limit: 5 });
    h.search = base;
    await orchestrate("u", "homes in Hemet under 500k", h);
    const recs = await orchestrate("u", "more like #2", h);
    assert.match(recs.reply, /^Homes like MLS# MLS2, Hemet within up to \$500,000, ranked/);
    assert.ok(!/like , /.test(recs.reply));
    const why = await orchestrate("u", "why #1?", h);
    assert.match(why.reply, /^\*Why MLS# MLS4, San Jacinto\* \(match 80\/100, compared with MLS# MLS2, Hemet\)/);
    assert.equal(why.followUp?.actions[0]?.label, "Can I offer less on MLS# MLS4?", "never \"Can I offer less on ?\"");
  });

  test("IDX-REC-037 defect: 'homes in <another city>' or 'cheaper in <another city>' on a recommendation list searches that city instead of re-running the old list", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const engineCalls = h.requests.length;
    const searchesBefore = h.searches;
    const moved = await orchestrate("u", "homes in Chico", h);
    assert.equal(moved.interpretation.intent, "search");
    assert.equal(moved.agent, "propertySearchAgent");
    assert.equal(h.requests.length, engineCalls, "the recommendation engine is not run again");
    assert.equal(h.searches, searchesBefore + 1);
    assert.match(moved.reply, /homes in Chico/);
    assert.ok(!/^Homes like 2 Test Ave/.test(moved.reply));
    // A change that names another city leaves the list the same way (review): a capped search in Hemet.
    await orchestrate("u", "more like #2", h);
    const calls = h.requests.length;
    const cheaper = await orchestrate("u", "cheaper in Hemet", h);
    assert.equal(cheaper.agent, "property-search");
    assert.equal(h.requests.length, calls, "the old list is not re-run");
    assert.match(cheaper.reply, /homes in Hemet, up to \$\d/);
    // The same city keeps the list: "cheaper in <its city>" re-ranks it under a cap.
    await orchestrate("u", "more like #2", h);
    const same = await orchestrate("u", "cheaper in Hemet", h);
    assert.equal(same.agent, "recommendation");
  });

  test("IDX-REC-030 the why brief stays honest about weak and missing evidence: a loose description match is a trade-off, a missing price is a caution, a budget-built list names its price reference, and 'there' after a why is the explained home's city", async () => {
    const h = harness();
    const base = h.recommendation!.engine!;
    h.recommendation = {
      engine: async (request) => {
        const result = await base(request);
        result.items[0] = { ...result.items[0]!, notes: ["no price to compare", "same bed count", "reads alike (0.31)"], why: null };
        result.items[1] = { ...result.items[1]!, notes: ["price differs by $400,000", "reads alike (0.66)"] };
        return result;
      },
    };
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    const loose = await orchestrate("u", "why #1?", h);
    const lv = brief(loose);
    assert.equal(lv.lead, "Compared with 2 Test Ave, Hemet, it matches on bed count, though its description reads only loosely alike.");
    assert.deepEqual(lv.cards.find((c) => c.tone === "alert")!.rows, [{ label: "Description", value: "Reads only loosely alike" }]);
    assert.deepEqual(lv.notes, ["No price to compare with, so price was not scored."]);
    assert.ok(!JSON.stringify(lv.cards).includes("No price"), "missing data is not drawn as a trade-off");
    assert.match(loose.reply, /• descriptions read only loosely alike\n/);
    // "there" is the explained home's city (San Jacinto), not the list's seed city (Hemet).
    const there = await orchestrate("u", "how's the market there?", h);
    assert.equal(there.interpretation.market?.scope.cities[0], "San Jacinto");

    const differs = brief(await orchestrate("u", "why #2?", h));
    assert.match(differs.lead, /, but its price differs by \$400,000 from the reference home's asking price\.$/);

    // A list built from what the user asked for: the price is measured from a price set by the budget.
    const criteria = harness();
    await orchestrate("c", "recommend something in Hemet under 500k", criteria);
    const cw = await orchestrate("c", "why #1?", criteria);
    assert.ok(criteria.requests.at(-1)?.criteria, "the list was built from criteria, not a listing");
    assert.equal(brief(cw).cards[0]!.rows[0]!.value, "Within $50k of a price set by your budget");
  });

  test("IDX-REC-029 'How match scoring works' says the method in words on the web, with the points and formula left to the drawer; it is only drawn for the scoring method's own lines, and a sale-seeded list says the description is not used", async () => {
    const h = harness();
    await orchestrate("u", "homes in Hemet under 500k", h);
    await orchestrate("u", "more like #2", h);
    await orchestrate("u", "why #1?", h);
    const method = await orchestrate("u", "why?", h);
    const view = brief(method);
    assert.equal(view.title, "How match scoring works");
    assert.equal(view.lead, "Each home earns points for what it shares with 2 Test Ave, Hemet, then its asking price is checked against recent sales.");
    assert.deepEqual(view.cards.map((c) => c.title), ["What earns points", "Price check", "Variety"]);
    assert.deepEqual(view.cards[0]!.rows.map((r) => r.label), ["Price", "Bedrooms", "Location", "Description"]);
    assert.ok(!/x40|20\/12\/5|baseline|embedding/.test(JSON.stringify(view)), "no formula or profile name in the brief");
    // The drawer keeps the exact method; WhatsApp keeps its bullets.
    assert.ok(method.provenance.some((l) => /^Hybrid score \(baseline profile\): price tier \(20\/12\/5/.test(l)));
    assert.match(method.reply, /^\*Where that came from\*\n• Seed: /);

    // After a negotiation on a recommended home the list stays in focus, but "why?" explains the negotiation, not the
    // scoring method: the provenance card (owner, 2026-12-07: every answer draws a card), never "How match scoring works".
    await orchestrate("u", "can I offer less on #1?", h);
    const other = await orchestrate("u", "why?", h);
    assert.equal(brief(other).title, "Where that came from");
    assert.match(other.reply, /Comparables: closed sales matching/);

    assert.equal(view.source, "Source: match scoring of the MLS listing feed (asking prices, as of Apr 28, 2026), checked against MLS closed sales (sale prices, data through Aug 14, 2026).");
    const sold = scoringMethodBrief("239 S Marengo Avenue 201, Pasadena (sold Aug 12, 2026 for $840,000)", "structured", "sold", { asOf: null, through: null });
    assert.deepEqual(sold.cards[0]!.rows.at(-1), { label: "Description", value: "Not used: a sold home has no description to compare" });
    assert.ok(sold.cards[0]!.rows.some((r) => r.label === "Property type"));
  });
});
