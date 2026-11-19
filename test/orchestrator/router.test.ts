import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { freshSession, type Focus, type UserSession } from "../../src/memory/session.js";
import type { Intent, Interpretation, QuestionSlot } from "../../src/nlu/interpretation.js";
import { classifyByRules, resolveDeixis } from "../../src/orchestrator/router.js";

export const KNOWN_CITIES = [
  "Irvine", "Pasadena", "Glendale", "San Diego", "Los Angeles", "Topanga", "Lake Arrowhead", "La Jolla",
  "Long Beach", "Joshua Tree", "Winters", "Orange", "Orange Cove", "Hemet", "Chico",
];

interface Ctx {
  focus?: Partial<Focus> & { kind: Focus["kind"] };
  pending?: QuestionSlot;
  lastIntent?: Intent;
  city?: string;
}

export function sessionWith(ctx: Ctx = {}): UserSession {
  const session = freshSession(1_000);
  if (ctx.city) session.city = ctx.city;
  if (ctx.focus) {
    session.discourse.focus = { query: "", itemIds: ["a", "b", "c"], page: 1, ...ctx.focus };
  }
  if (ctx.pending) session.discourse.pendingQuestion = { slot: ctx.pending, askedTurn: 1 };
  if (ctx.lastIntent) session.discourse.lastIntent = ctx.lastIntent;
  return session;
}

const LISTINGS: Ctx = { focus: { kind: "listings", mode: "search", city: "Pasadena", filters: { city: "Pasadena" } }, lastIntent: "search" };
const SEMANTIC: Ctx = { focus: { kind: "listings", mode: "describe", description: "quiet cabin" }, lastIntent: "describe" };
const MARKET: Ctx = { focus: { kind: "market", city: "Pasadena" }, lastIntent: "market" };

interface Fixture {
  id: string;
  text: string;
  ctx?: Ctx;
  intent: Intent;
  check?: (interp: Interpretation) => void;
}

const fixtures: Fixture[] = [
  // reset / help / smalltalk
  { id: "IDX-RTR-001", text: "reset", intent: "reset" },
  { id: "IDX-RTR-002", text: "start over", intent: "reset" },
  { id: "IDX-RTR-003", text: "new search please", intent: "reset" },
  { id: "IDX-RTR-004", text: "help", intent: "help" },
  { id: "IDX-RTR-005", text: "what can you do?", intent: "help" },
  { id: "IDX-RTR-006", text: "hi", intent: "smalltalk" },
  { id: "IDX-RTR-007", text: "thanks!", intent: "smalltalk" },
  { id: "IDX-RTR-008", text: "ok cool", intent: "smalltalk" },
  // continue
  { id: "IDX-RTR-010", text: "more", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-011", text: "show me more", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-012", text: "next page", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-013", text: "what else?", ctx: SEMANTIC, intent: "continue" },
  { id: "IDX-RTR-014", text: "any others", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-015", text: "keep going", ctx: MARKET, intent: "continue" },
  { id: "IDX-RTR-016", text: "more listings", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-017", text: "the rest", ctx: LISTINGS, intent: "continue" },
  { id: "IDX-RTR-018", text: "more bedrooms", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.refinement?.beds, "more") },
  // explain
  { id: "IDX-RTR-020", text: "why?", ctx: MARKET, intent: "explain" },
  { id: "IDX-RTR-021", text: "what's that based on?", ctx: MARKET, intent: "explain" },
  { id: "IDX-RTR-022", text: "where do those numbers come from", ctx: MARKET, intent: "explain" },
  { id: "IDX-RTR-023", text: "show me the data", ctx: MARKET, intent: "explain" },
  { id: "IDX-RTR-024", text: "how did you get that", ctx: MARKET, intent: "explain" },
  { id: "IDX-RTR-025", text: "explain", ctx: MARKET, intent: "explain" },
  // undo
  { id: "IDX-RTR-030", text: "never mind the pool", ctx: LISTINGS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, ["pool"]) },
  { id: "IDX-RTR-031", text: "go back", ctx: LISTINGS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, []) },
  { id: "IDX-RTR-032", text: "undo", ctx: LISTINGS, intent: "undo" },
  { id: "IDX-RTR-033", text: "forget the budget", ctx: LISTINGS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, ["maxPrice"]) },
  { id: "IDX-RTR-034", text: "drop the HOA limit", ctx: LISTINGS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, ["maxHoa"]) },
  // reference
  { id: "IDX-RTR-040", text: "#2", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-041", text: "the second one", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-042", text: "tell me about the Topanga one", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.word, "topanga") },
  { id: "IDX-RTR-043", text: "details on number 3", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.index, 3) },
  { id: "IDX-RTR-044", text: "that cabin", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.word, "cabin") },
  { id: "IDX-RTR-045", text: "more like that", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.reference?.wantsSimilar, true) },
  { id: "IDX-RTR-046", text: "more like #2", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-047", text: "something like the first one", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.reference?.index, 1) },
  { id: "IDX-RTR-048", text: "the cheapest one", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.word, "cheapest") },
  { id: "IDX-RTR-049", text: "the last one", ctx: LISTINGS, intent: "reference", check: (i) => assert.equal(i.reference?.index, -1) },
  // search
  { id: "IDX-RTR-050", text: "homes in Pasadena under $1M", intent: "search", check: (i) => assert.deepEqual(i.filters, { city: "Pasadena", maxPrice: 1_000_000 }) },
  { id: "IDX-RTR-051", text: "3 bed condo in Irvine under 900k", intent: "search", check: (i) => assert.equal(i.filters.type, "Condominium") },
  { id: "IDX-RTR-052", text: "Find homes in Irvine", intent: "search", check: (i) => assert.equal(i.filters.city, "Irvine") },
  { id: "IDX-RTR-053", text: "Pasadena", intent: "search", check: (i) => assert.equal(i.filters.city, "Pasadena") },
  { id: "IDX-RTR-054", text: "under $1.2M", ctx: { ...LISTINGS, pending: "budget" }, intent: "search", check: (i) => assert.equal(i.answersQuestion, "budget") },
  { id: "IDX-RTR-055", text: "no preference", ctx: { ...LISTINGS, pending: "type" }, intent: "search", check: (i) => assert.equal(i.declinedQuestion, true) },
  { id: "IDX-RTR-056", text: "single family with at least 3 beds", ctx: { ...LISTINGS, pending: "type" }, intent: "search", check: (i) => assert.equal(i.answersQuestion, "type") },
  { id: "IDX-RTR-057", text: "show me what's for sale in Glendale", intent: "search", check: (i) => assert.equal(i.filters.city, "Glendale") },
  { id: "IDX-RTR-058", text: "homes in Pasedena", intent: "search", check: (i) => assert.deepEqual(i.unknownCity?.suggestions, ["Pasadena"]) },
  { id: "IDX-RTR-059", text: "no max", ctx: { ...LISTINGS, pending: "budget" }, intent: "search", check: (i) => assert.equal(i.noMaxPrice, true) },
  { id: "IDX-RTR-05A", text: "3 bed house in Pasadena with no HOA under 900k", intent: "search", check: (i) => assert.equal(i.filters.maxHoa, 0) },
  // describe
  { id: "IDX-RTR-060", text: "somewhere quiet among tall trees, far from traffic", intent: "describe" },
  { id: "IDX-RTR-061", text: "a charming craftsman with character", intent: "describe" },
  { id: "IDX-RTR-062", text: "glamorous estate for entertaining poolside", intent: "describe" },
  { id: "IDX-RTR-063", text: "a place where I can hear the ocean", intent: "describe" },
  { id: "IDX-RTR-064", text: "cozy cabin vibes", intent: "describe" },
  { id: "IDX-RTR-065", text: "modern loft downtown, walkable", intent: "describe" },
  { id: "IDX-RTR-066", text: "I'm looking for a peaceful retreat in the mountains", intent: "describe", check: (i) => assert.match(i.description ?? "", /^a peaceful retreat/) },
  // hybrid
  { id: "IDX-RTR-070", text: "cozy craftsman in Pasadena under $1.5M", intent: "hybrid", check: (i) => assert.deepEqual(i.filters, { city: "Pasadena", maxPrice: 1_500_000 }) },
  { id: "IDX-RTR-071", text: "3 bed in Irvine with a big backyard for entertaining", intent: "hybrid", check: (i) => assert.equal(i.filters.beds, 3) },
  { id: "IDX-RTR-072", text: "quiet retreat in Lake Arrowhead under 700k", intent: "hybrid", check: (i) => assert.equal(i.filters.city, "Lake Arrowhead") },
  { id: "IDX-RTR-073", text: "a modern condo in Long Beach with ocean views", intent: "hybrid", check: (i) => assert.equal(i.filters.type, "Condominium") },
  { id: "IDX-RTR-074", text: "single family home in Pasadena with a pool under 900k", intent: "search" },
  { id: "IDX-RTR-075", text: "something closer to the beach", ctx: LISTINGS, intent: "hybrid", check: (i) => assert.equal(i.filters.city, "Pasadena") },
  // market
  { id: "IDX-RTR-080", text: "how's the market in Pasadena?", intent: "market", check: (i) => assert.deepEqual(i.market?.scope.cities, ["Pasadena"]) },
  { id: "IDX-RTR-081", text: "Is now a good time to buy in San Diego?", intent: "market" },
  { id: "IDX-RTR-082", text: "price per square foot in Pasadena", intent: "market", check: (i) => assert.deepEqual(i.market?.metrics, ["ppsf"]) },
  { id: "IDX-RTR-083", text: "are prices rising in Glendale", intent: "market", check: (i) => assert.ok(i.market?.metrics.includes("trend")) },
  { id: "IDX-RTR-084", text: "Pasadena vs Glendale", intent: "market", check: (i) => assert.equal(i.market?.comparison, "cities") },
  { id: "IDX-RTR-085", text: "which cities are selling fastest?", intent: "market", check: (i) => assert.equal(i.market?.ranking?.by, "dom") },
  { id: "IDX-RTR-086", text: "how fast do homes sell in Irvine", intent: "market", check: (i) => assert.ok(i.market?.metrics.includes("dom")) },
  { id: "IDX-RTR-087", text: "what do homes go for in La Jolla", intent: "market" },
  { id: "IDX-RTR-088", text: "market analysis for San Diego, full breakdown", intent: "market", check: (i) => assert.equal(i.market?.depth, "analysis") },
  { id: "IDX-RTR-089", text: "how's the market there?", ctx: LISTINGS, intent: "market", check: (i) => { assert.equal(i.pivot, true); assert.deepEqual(i.market?.scope.cities, ["Pasadena"]); } },
  { id: "IDX-RTR-08A", text: "Glendale", ctx: { ...MARKET, pending: "city" }, intent: "market", check: (i) => assert.deepEqual(i.market?.scope.cities, ["Glendale"]) },
  { id: "IDX-RTR-08B", text: "what about Glendale", ctx: MARKET, intent: "market", check: (i) => assert.deepEqual(i.market?.scope.cities, ["Glendale"]) },
  { id: "IDX-RTR-08C", text: "median price for 3 bedroom condos in San Diego over the last 3 months", intent: "market", check: (i) => { assert.equal(i.market?.scope.segment?.beds, 3); assert.equal(i.market?.scope.windowMonths, 3); } },
  // comps and price checks
  { id: "IDX-RTR-090", text: "what sold recently in La Jolla?", intent: "comps" },
  { id: "IDX-RTR-091", text: "recent sales in Pasadena", intent: "comps" },
  { id: "IDX-RTR-092", text: "show me comps in Irvine", intent: "comps" },
  { id: "IDX-RTR-093", text: "what have homes sold for in Glendale lately", intent: "comps" },
  { id: "IDX-RTR-094", text: "is $950k fair for a 3 bed in Pasadena?", intent: "price_check", check: (i) => assert.equal(i.market?.targetPrice, 950_000) },
  { id: "IDX-RTR-095", text: "is 1.2 million reasonable in Irvine", intent: "price_check", check: (i) => assert.equal(i.market?.targetPrice, 1_200_000) },
  { id: "IDX-RTR-096", text: "would $800k be overpriced for a condo in Long Beach", intent: "price_check" },
  // refine
  { id: "IDX-RTR-100", text: "cheaper", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.refinement?.price, "lower") },
  { id: "IDX-RTR-101", text: "with a pool", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.filters.pool, "True") },
  { id: "IDX-RTR-102", text: "what about Glendale", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.filters.city, "Glendale") },
  { id: "IDX-RTR-103", text: "how about condos", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.filters.type, "Condominium") },
  { id: "IDX-RTR-104", text: "bigger", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.refinement?.size, "bigger") },
  { id: "IDX-RTR-105", text: "under 900k", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.filters.maxPrice, 900_000) },
  { id: "IDX-RTR-106", text: "no HOA limit", ctx: LISTINGS, intent: "refine", check: (i) => assert.deepEqual(i.refinement?.remove, ["maxHoa"]) },
  { id: "IDX-RTR-107", text: "good schools nearby", ctx: LISTINGS, intent: "refine", check: (i) => assert.deepEqual(i.refinement?.unsupported, ["school quality"]) },
  { id: "IDX-RTR-108", text: "actually over $1M", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.filters.minPrice, 1_000_000) },
  // mixed
  { id: "IDX-RTR-110", text: "Find affordable homes in Pasadena and tell me whether prices are rising", intent: "mixed", check: (i) => { assert.equal(i.secondary, "market"); assert.equal(i.filters.city, "Pasadena"); } },
  { id: "IDX-RTR-111", text: "show me condos in Irvine under $1M and how's the market there", intent: "mixed" },
  { id: "IDX-RTR-112", text: "homes in Glendale under 800k, also is it a buyer's market?", intent: "mixed" },
  // unknown
  { id: "IDX-RTR-120", text: "what's the weather tomorrow", intent: "unknown" },
  { id: "IDX-RTR-121", text: "tell me a joke", intent: "unknown" },
  { id: "IDX-RTR-122", text: "", intent: "unknown" },
];

describe("router rules", () => {
  const ids = new Set<string>();
  for (const fixture of fixtures) {
    assert.ok(!ids.has(fixture.id), `duplicate fixture id ${fixture.id}`);
    ids.add(fixture.id);
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }

  test("rule confidence is high for anchored commands and low for guesses", async () => {
    const command = await classifyByRules("reset", { session: sessionWith(), knownCities: KNOWN_CITIES });
    const guess = await classifyByRules("what's the weather tomorrow", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.ok(command.confidence >= 0.9);
    assert.ok(guess.confidence < 0.6);
  });
});

describe("deixis", () => {
  test("'there' becomes the remembered city, except in existential phrases", () => {
    assert.deepEqual(resolveDeixis("how's the market there?", "Pasadena"), { text: "how's the market in Pasadena?", resolved: true });
    assert.deepEqual(resolveDeixis("show me homes in that city", "Glendale"), { text: "show me homes in Glendale", resolved: true });
    assert.equal(resolveDeixis("is there anything cheaper", "Pasadena").resolved, false);
    assert.equal(resolveDeixis("how's the market there?", undefined).resolved, false);
  });
});

const extra: Fixture[] = [
  { id: "IDX-RTR-130", text: "Can I offer less than asking?", ctx: LISTINGS, intent: "negotiate" },
  { id: "IDX-RTR-131", text: "is there wiggle room on #2", ctx: LISTINGS, intent: "negotiate", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-132", text: "would they take less?", ctx: LISTINGS, intent: "negotiate" },
  { id: "IDX-RTR-133", text: "what did we talk about?", intent: "recall" },
  { id: "IDX-RTR-134", text: "summarize our conversation", intent: "recall" },
  { id: "IDX-RTR-135", text: "where were we?", intent: "recall" },
  { id: "IDX-RTR-136", text: "pick up where we left off", intent: "resume" },
  { id: "IDX-RTR-137", text: "continue from last time", intent: "resume" },
  { id: "IDX-RTR-138", text: "Need a house in Pasadena.", intent: "search", check: (i) => assert.deepEqual(i.filters, { city: "Pasadena" }) },
  { id: "IDX-RTR-139", text: "$3,000 a month", ctx: { ...LISTINGS, pending: "budget" }, intent: "search", check: (i) => { assert.equal(i.monthlyBudget, 3000); assert.equal(i.answersQuestion, "budget"); } },
  { id: "IDX-RTR-13A", text: "show me", ctx: { ...LISTINGS, pending: "budget" }, intent: "search", check: (i) => assert.equal(i.declinedQuestion, true) },
  { id: "IDX-RTR-13B", text: "Are houses getting cheaper here?", ctx: LISTINGS, intent: "market", check: (i) => { assert.deepEqual(i.needsConfirmation, { city: "Pasadena" }); assert.ok(i.market?.metrics.includes("trend")); } },
  { id: "IDX-RTR-13C", text: "Too much info. Is it good for buyers or sellers?", ctx: MARKET, intent: "market", check: (i) => assert.equal(i.market?.depth, "brief") },
  { id: "IDX-RTR-13D", text: "Compare condos and detached houses over the last year. Is the overall trend hiding anything?", ctx: MARKET, intent: "market", check: (i) => { assert.equal(i.market?.comparison, "types"); assert.deepEqual(i.market?.types, ["Condominium", "SingleFamilyResidence"]); assert.equal(i.market?.scope.windowMonths, 12); } },
  { id: "IDX-RTR-13E", text: "three-bedroom homes under $450,000 in Glendale with a garage, no HOA, listed within the last two weeks", intent: "search", check: (i) => assert.deepEqual(i.filters, { city: "Glendale", maxPrice: 450_000, beds: 3, maxHoa: 0, garage: "True", maxDaysOnMarket: 14 }) },
  { id: "IDX-RTR-13F", text: "single story with a 2-car garage in Irvine", intent: "search", check: (i) => { assert.equal(i.filters.stories, 1); assert.equal(i.filters.garage, "True"); } },
  { id: "IDX-RTR-140", text: "yes", ctx: { ...LISTINGS, pending: "confirm_city" }, intent: "unknown" },
];

describe("router rules: standards additions", () => {
  for (const fixture of extra) {
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }

  test("IDX-RTR-141 yes/no resolve a pending confirmation into the stored interpretation", async () => {
    const session = sessionWith(LISTINGS);
    session.discourse.pendingConfirmation = { kind: "city", city: "Pasadena", interpretation: { ...(await classifyByRules("how's the market in Pasadena?", { session: sessionWith(), knownCities: KNOWN_CITIES })) } };
    const yes = await classifyByRules("yes", { session, knownCities: KNOWN_CITIES });
    assert.equal(yes.intent, "market");
    assert.equal(yes.confirmation, "yes");
    assert.deepEqual(yes.market?.scope.cities, ["Pasadena"]);
    const no = await classifyByRules("no, a different city", { session, knownCities: KNOWN_CITIES });
    assert.equal(no.intent, "market");
    assert.equal(no.confirmation, "no");
    assert.deepEqual(no.market?.scope.cities, []);
  });
});

const RECOMMENDING: Ctx = { focus: { kind: "listings", mode: "recommend", city: "Hemet", itemIds: ["1", "2", "3"], recommendation: { seedId: "9", seedLabel: "x", like: [], dislike: [], profile: "baseline", items: {} } }, lastIntent: "recommend" };

const recommendFixtures: Fixture[] = [
  { id: "IDX-RTR-150", text: "more like that", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.reference?.wantsSimilar, true) },
  { id: "IDX-RTR-151", text: "recommend something like #2", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-152", text: "what else would I like?", ctx: LISTINGS, intent: "recommend" },
  { id: "IDX-RTR-153", text: "recommend me something in Hemet under 500k", intent: "recommend", check: (i) => assert.deepEqual(i.filters, { city: "Hemet", maxPrice: 500_000 }) },
  { id: "IDX-RTR-154", text: "similar to the Topanga one but cheaper", ctx: LISTINGS, intent: "recommend", check: (i) => { assert.equal(i.reference?.word, "topanga"); assert.equal(i.refinement?.price, "lower"); } },
  { id: "IDX-RTR-155", text: "homes like this but with a pool", ctx: LISTINGS, intent: "recommend", check: (i) => assert.equal(i.filters.pool, "True") },
  { id: "IDX-RTR-156", text: "more recommendations", ctx: RECOMMENDING, intent: "recommend" },
  { id: "IDX-RTR-157", text: "not #3", ctx: RECOMMENDING, intent: "recommend", check: (i) => assert.equal(i.feedback?.dislike[0]?.index, 3) },
  { id: "IDX-RTR-158", text: "more like #1 and less like #3", ctx: RECOMMENDING, intent: "recommend", check: (i) => { assert.equal(i.feedback?.like[0]?.index, 1); assert.equal(i.feedback?.dislike[0]?.index, 3); } },
  { id: "IDX-RTR-159", text: "why #2?", ctx: RECOMMENDING, intent: "explain", check: (i) => assert.equal(i.feedback?.explain?.index, 2) },
  { id: "IDX-RTR-15A", text: "why did you pick the second one", ctx: RECOMMENDING, intent: "explain", check: (i) => assert.equal(i.feedback?.explain?.index, 2) },
  { id: "IDX-RTR-15B", text: "same city only", ctx: RECOMMENDING, intent: "recommend", check: (i) => assert.equal(i.feedback?.sameCityOnly, true) },
  { id: "IDX-RTR-15C", text: "I'd like 3 beds in Irvine", intent: "search", check: (i) => assert.equal(i.filters.beds, 3) },
  { id: "IDX-RTR-15D", text: "why?", ctx: RECOMMENDING, intent: "explain", check: (i) => assert.equal(i.feedback, undefined) },
  { id: "IDX-RTR-15E", text: "can I offer less on #1?", ctx: RECOMMENDING, intent: "negotiate", check: (i) => assert.equal(i.reference?.index, 1) },
  { id: "IDX-RTR-15F", text: "suggest a few good options for a young family", intent: "recommend" },
];

describe("router rules: recommendations", () => {
  for (const fixture of recommendFixtures) {
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }
});

// Sold homes as homes (ADR-0007): sold searches, similar sales, the new filters, and "#2" on a recent-sales list.
const SOLD: Ctx = { focus: { kind: "listings", mode: "sold", city: "Pasadena", filters: { city: "Pasadena" }, itemIds: ["sold:1", "sold:2", "sold:3"] }, lastIntent: "sold_search", city: "Pasadena" };
const COMPS: Ctx = { focus: { kind: "comps", city: "La Jolla", itemIds: ["sold:1", "sold:2"] }, lastIntent: "comps" };
const IRVINE_SEARCH: Ctx = { focus: { kind: "listings", mode: "search", city: "Irvine", filters: { city: "Irvine", beds: 3, maxPrice: 1_500_000 } }, lastIntent: "search", city: "Irvine" };

const soldFixtures: Fixture[] = [
  { id: "IDX-RTR-160", text: "3 bed homes that sold in Pasadena under 1.5m", intent: "sold_search", check: (i) => assert.deepEqual([i.filters.city, i.filters.beds, i.filters.maxPrice], ["Pasadena", 3, 1_500_000]) },
  { id: "IDX-RTR-161", text: "sold condos in Irvine in the last 3 months", intent: "sold_search", check: (i) => { assert.equal(i.filters.type, "Condominium"); assert.equal(i.soldWindow?.months, 3); } },
  { id: "IDX-RTR-162", text: "what sold under $1.5M with 3 beds in Pasadena", intent: "sold_search" },
  { id: "IDX-RTR-163", text: "average price of homes that sold in Pasadena", intent: "market" },
  { id: "IDX-RTR-164", text: "what did homes like #2 sell for", ctx: LISTINGS, intent: "sold_search", check: (i) => assert.equal(i.similarTo?.index, 2) },
  { id: "IDX-RTR-165", text: "similar sales", ctx: SOLD, intent: "sold_search", check: (i) => assert.equal(i.similarTo?.word, "this one") },
  { id: "IDX-RTR-166", text: "more like #2", ctx: SOLD, intent: "recommend", check: (i) => assert.equal(i.reference?.index, 2) },
  { id: "IDX-RTR-167", text: "#2", ctx: SOLD, intent: "reference" },
  { id: "IDX-RTR-168", text: "under 1m", ctx: SOLD, intent: "refine", check: (i) => assert.equal(i.filters.maxPrice, 1_000_000) },
  { id: "IDX-RTR-169", text: "search for homes at Pasadena", ctx: IRVINE_SEARCH, intent: "search", check: (i) => { assert.equal(i.freshSearch, true); assert.equal(i.filters.city, "Pasadena"); } },
  { id: "IDX-RTR-16A", text: "show me more homes there", ctx: IRVINE_SEARCH, intent: "search", check: (i) => assert.equal(i.freshSearch, undefined) },
  { id: "IDX-RTR-16B", text: "homes in the Walnut Valley Unified school district built after 2000", intent: "search", check: (i) => { assert.equal(i.filters.schoolDistrict, "Walnut Valley Unified"); assert.equal(i.filters.minYearBuilt, 2001); assert.equal(i.filters.city, undefined); assert.equal(i.unsupported, undefined); } },
  { id: "IDX-RTR-16C", text: "homes in Irvine near good schools", intent: "search", check: (i) => assert.deepEqual(i.unsupported, ["school quality"]) },
  { id: "IDX-RTR-16D", text: "3 bed homes in Irvine on half an acre", intent: "search", check: (i) => { assert.equal(i.filters.minLotSqft, 21_780); assert.equal(i.unsupported, undefined); } },
  { id: "IDX-RTR-16E", text: "#2", ctx: COMPS, intent: "reference", check: (i) => assert.equal(i.confidence, 0.9) },
];

describe("router rules: sold homes and the new filters", () => {
  for (const fixture of soldFixtures) {
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }
});

// The review's fixes: statistics words beat the sold rule, sold requests with a count or type, undo on the new filters.
const SOLD_WITH_FILTERS: Ctx = { focus: { kind: "listings", mode: "sold", city: "Irvine", filters: { city: "Irvine", fireplace: "True", minLotSqft: 21_780 }, itemIds: ["sold:1"] }, lastIntent: "sold_search", city: "Irvine" };
const SOLD_CITY_PENDING: Ctx = { pending: "sold_city" };

const soldFixFixtures: Fixture[] = [
  { id: "IDX-RTR-16F", text: "did most homes sold in Irvine go over asking", intent: "market" },
  { id: "IDX-RTR-16G", text: "are prices of homes that sold in Pasadena falling", intent: "market" },
  { id: "IDX-RTR-16H", text: "compare homes sold in Pasadena vs Glendale", intent: "market" },
  { id: "IDX-RTR-16I", text: "show homes that sold in Pasadena and are prices rising?", intent: "mixed", check: (i) => assert.equal(i.soldListings, true) },
  { id: "IDX-RTR-16J", text: "what sold recently in La Jolla around 2000 sqft?", intent: "comps" },
  { id: "IDX-RTR-16K", text: "sold 3 bedroom houses in Irvine", intent: "sold_search", check: (i) => assert.equal(i.filters.beds, 3) },
  { id: "IDX-RTR-16L", text: "never mind the fireplace", ctx: SOLD_WITH_FILTERS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, ["fireplace"]) },
  { id: "IDX-RTR-16M", text: "drop the lot size", ctx: SOLD_WITH_FILTERS, intent: "undo", check: (i) => assert.deepEqual(i.refinement?.remove, ["minLotSqft"]) },
  { id: "IDX-RTR-16N", text: "Hemet", ctx: SOLD_CITY_PENDING, intent: "sold_search", check: (i) => assert.equal(i.filters.city, "Hemet") },
  { id: "IDX-RTR-16O", text: "show me homes that sold in Pasadena", ctx: IRVINE_SEARCH, intent: "sold_search", check: (i) => assert.equal(i.freshSearch, true) },
];

describe("router rules: sold homes after review", () => {
  for (const fixture of soldFixFixtures) {
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }
});

// "Active listings" switches back to homes for sale from any context; words may sit between the home noun and "sold".
const SOLD_LA_VIEW: Ctx = { focus: { kind: "listings", mode: "sold", city: "Los Angeles", filters: { city: "Los Angeles", view: "True" }, itemIds: ["sold:1"] }, lastIntent: "sold_search", city: "Los Angeles" };
const LA_SEARCH: Ctx = { focus: { kind: "listings", mode: "search", city: "Los Angeles", filters: { city: "Los Angeles", beds: 3 } }, lastIntent: "search", city: "Los Angeles" };

const forSaleFixtures: Fixture[] = [
  { id: "IDX-RTR-16P", text: "what are the active listings in Los Angeles?", ctx: SOLD_LA_VIEW, intent: "search", check: (i) => { assert.equal(i.freshSearch, true); assert.equal(i.noMaxPrice, true); } },
  { id: "IDX-RTR-16Q", text: "what are the active listings in Los Angeles?", ctx: MARKET, intent: "search", check: (i) => assert.equal(i.freshSearch, true) },
  { id: "IDX-RTR-16R", text: "what are the active listings in Los Angeles?", ctx: LA_SEARCH, intent: "search", check: (i) => assert.equal(i.freshSearch, undefined) },
  { id: "IDX-RTR-16S", text: "homes with a view that sold in Pasadena", intent: "sold_search", check: (i) => assert.deepEqual([i.filters.view, i.filters.city], ["True", "Pasadena"]) },
  { id: "IDX-RTR-16T", text: "condos under 1m that sold in Irvine", intent: "sold_search", check: (i) => assert.equal(i.filters.maxPrice, 1_000_000) },
  { id: "IDX-RTR-16U", text: "homes in Pasadena sold for over asking", intent: "market" },
  // knowledge (ADR-0008): definitions before the market rules; a city plus a metric is mixed
  { id: "IDX-RTR-170", text: "What does DOM mean?", intent: "knowledge", check: (i) => assert.deepEqual([i.knowledge?.query, i.knowledge?.metric], ["What does DOM mean?", "dom"]) },
  { id: "IDX-RTR-171", text: "what is a list-to-close ratio?", intent: "knowledge", check: (i) => assert.equal(i.knowledge?.metric, "sale_to_list") },
  { id: "IDX-RTR-172", text: "What columns are in california_sold?", intent: "knowledge", check: (i) => assert.equal(i.knowledge?.query, "What columns are in california_sold?") },
  { id: "IDX-RTR-173", text: "which column holds the HOA fee", intent: "knowledge" },
  { id: "IDX-RTR-174", text: "how do you compute the trend?", intent: "knowledge", check: (i) => assert.equal(i.knowledge?.metric, "trend") },
  { id: "IDX-RTR-175", text: "what did your Pasadena summary say", intent: "knowledge", check: (i) => assert.equal(i.filters.city, undefined) },
  { id: "IDX-RTR-176", text: "define escrow", intent: "knowledge" },
  { id: "IDX-RTR-177", text: "what is a condo", intent: "knowledge", check: (i) => assert.deepEqual(i.filters, {}) },
  { id: "IDX-RTR-178", text: "what is the difference between list price and close price", intent: "knowledge" },
  { id: "IDX-RTR-179", text: "what is DOM in Irvine?", intent: "mixed", check: (i) => assert.deepEqual([i.secondary, i.knowledge?.query, i.market?.scope.cities, i.market?.metrics], ["knowledge", "what is DOM?", ["Irvine"], ["dom"]]) },
  { id: "IDX-RTR-17A", text: "what does sale-to-list mean?", ctx: MARKET, intent: "mixed", check: (i) => assert.deepEqual([i.secondary, i.market?.scope.cities, i.knowledge?.metric], ["knowledge", ["Pasadena"], "sale_to_list"]) },
  { id: "IDX-RTR-17B", text: "what does that mean?", ctx: { focus: { kind: "market", city: "Pasadena", market: { metrics: ["dom"], scope: { cities: ["Pasadena"] }, depth: "quick" } }, lastIntent: "market" }, intent: "knowledge", check: (i) => assert.deepEqual([i.knowledge?.deictic, i.knowledge?.metric, i.knowledge?.query], [true, "dom", "what does days on market mean"]) },
  { id: "IDX-RTR-17C", text: "what does that mean?", ctx: LISTINGS, intent: "knowledge", check: (i) => assert.equal(i.knowledge?.query, "") },
  // ... and what stays where it was
  { id: "IDX-RTR-17D", text: "what is the median price in Pasadena?", intent: "market" },
  { id: "IDX-RTR-17E", text: "how's DOM in Irvine?", intent: "market", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17F", text: "what is a 3 bed condo in Irvine going for", intent: "search", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17G", text: "what are homes in Irvine under $1M", intent: "search" },
  { id: "IDX-RTR-17H", text: "what did we talk about?", intent: "recall" },
  // ... the review round of 2026-11-04: figures, opinions, recaps, and clarifications are not definitions
  { id: "IDX-RTR-17I", text: "what's a good price in Pasadena", intent: "search", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17J", text: "what's a fair price in Irvine", intent: "price_check" },
  { id: "IDX-RTR-17K", text: "what's Irvine like", intent: "search", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17L", text: "what did you show me", intent: "describe", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17M", text: "what did you mean by that", intent: "unknown", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17N", text: "explain why prices dropped in Irvine", intent: "search", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17O", text: "how did you pick these", intent: "unknown", check: (i) => assert.equal(i.knowledge, undefined) },
  { id: "IDX-RTR-17P", text: "what did you say about La Jolla", intent: "knowledge" },
  { id: "IDX-RTR-17Q", text: "how do you decide it's a seller's market", intent: "knowledge", check: (i) => assert.equal(i.knowledge?.query, "how do you decide it's a seller's market") },
  { id: "IDX-RTR-17R", text: "What does Xyzzy mean?", intent: "knowledge", check: (i) => assert.ok(!i.reasoning.includes("Xyzzy"), "the reasoning names the form, not the user's words") },
  { id: "IDX-RTR-17S", text: "and now?", ctx: MARKET, intent: "market", check: (i) => assert.deepEqual(i.market?.scope.cities, ["Pasadena"]) },
  { id: "IDX-RTR-17T", text: "the current numbers?", ctx: MARKET, intent: "market" },
  { id: "IDX-RTR-17U", text: "and now?", ctx: LISTINGS, intent: "unknown" },
  // voice notes are the user's choice (plan D33): explicit commands anywhere, a bare yes or no only right after the offer
  { id: "IDX-RTR-180", text: "audio on", intent: "audio", check: (i) => assert.equal(i.audio, "on") },
  { id: "IDX-RTR-181", text: "turn off the voice notes please", ctx: LISTINGS, intent: "audio", check: (i) => assert.equal(i.audio, "off") },
  { id: "IDX-RTR-182", text: "text only", ctx: MARKET, intent: "audio", check: (i) => assert.equal(i.audio, "off") },
  { id: "IDX-RTR-183", text: "read that to me", ctx: MARKET, intent: "audio", check: (i) => assert.equal(i.audio, "once") },
  { id: "IDX-RTR-184", text: "is audio on?", intent: "audio", check: (i) => assert.equal(i.audio, "status") },
  { id: "IDX-RTR-185", text: "I can't read", intent: "audio", check: (i) => assert.equal(i.audio, "on") },
  { id: "IDX-RTR-186", text: "yes", intent: "unknown", check: (i) => assert.equal(i.audio, undefined) },
  { id: "IDX-RTR-187", text: "homes in Irvine with a sound system", intent: "search", check: (i) => assert.equal(i.audio, undefined) },
  { id: "IDX-RTR-188", text: "read more about the Pasadena market", intent: "market", check: (i) => assert.equal(i.audio, undefined) },
];

describe("router rules: back to homes for sale", () => {
  for (const fixture of forSaleFixtures) {
    test(`${fixture.id} "${fixture.text}" -> ${fixture.intent}`, async () => {
      const interp = await classifyByRules(fixture.text, { session: sessionWith(fixture.ctx), knownCities: KNOWN_CITIES });
      assert.equal(interp.intent, fixture.intent, `got ${interp.intent} (${interp.reasoning})`);
      fixture.check?.(interp);
    });
  }
});

