import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { freshSession, type Focus, type UserSession } from "../../src/memory/session.js";
import type { Intent, Interpretation, QuestionSlot } from "../../src/nlu/interpretation.js";
import { classifyByRules, resolveDeixis } from "../../src/orchestrator/router.js";
import { LESSONS } from "../../web/src/content/primer.js";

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
  // "thanks" gets the closing message since ADR-0009 (D44); it used to get the welcome text.
  { id: "IDX-RTR-007", text: "thanks!", intent: "close", check: (i) => assert.equal(i.close, "soft") },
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
    const guess = await classifyByRules("tell me a joke", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.ok(command.confidence >= 0.9);
    assert.ok(guess.confidence < 0.6);
    // The weather is recognized for what it is (critique of 2026-11-22), so it no longer needs the model.
    const weather = await classifyByRules("what's the weather tomorrow", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.deepEqual([weather.intent, weather.outOfScope], ["unknown", "weather"]);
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
  // F4 follow-up (IDX-RTR-272): a column-list question names its table rather than going to the retriever as typed.
  { id: "IDX-RTR-172", text: "What columns are in california_sold?", intent: "knowledge", check: (i) => assert.deepEqual([i.knowledge?.query, i.knowledge?.columns], ["columns of california_sold", { table: "california_sold", named: true }]) },
  { id: "IDX-RTR-173", text: "which column holds the HOA fee", intent: "knowledge" },
  { id: "IDX-RTR-174", text: "how do you compute the trend?", intent: "knowledge", check: (i) => assert.equal(i.knowledge?.metric, "trend") },
  { id: "IDX-RTR-175", text: "what did your Pasadena summary say", intent: "knowledge", check: (i) => assert.equal(i.filters.city, undefined) },
  { id: "IDX-RTR-176", text: "define escrow", intent: "knowledge" },
  { id: "IDX-RTR-177", text: "what is a condo", intent: "knowledge", check: (i) => assert.deepEqual(i.filters, {}) },
  { id: "IDX-RTR-178", text: "what is the difference between list price and close price", intent: "knowledge" },
  { id: "IDX-RTR-179", text: "what is DOM in Irvine?", intent: "mixed", check: (i) => assert.deepEqual([i.secondary, i.knowledge?.query, i.market?.scope.cities, i.market?.metrics], ["knowledge", "what is DOM?", ["Irvine"], ["dom"]]) },
  // Issues-3 D197: the city only in focus makes it the definition alone, with the figure offered for that city.
  { id: "IDX-RTR-17A", text: "what does sale-to-list mean?", ctx: MARKET, intent: "knowledge", check: (i) => assert.deepEqual([i.knowledge?.metric, i.knowledge?.figure, i.filters, i.market], ["sale_to_list", { city: "Pasadena" }, {}, undefined]) },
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
  // email (ADR-0009): a request anywhere; goodbyes close; an agent's email address is not a request
  { id: "IDX-RTR-190", text: "can you email me a summary of this?", ctx: MARKET, intent: "email", check: (i) => assert.deepEqual(i.email, { action: "unsupported" }) },
  { id: "IDX-RTR-191", text: "send this conversation to my email", intent: "email", check: (i) => assert.equal(i.email?.action, "unsupported") },
  { id: "IDX-RTR-192", text: "email me a market report for Pasadena", intent: "email", check: (i) => assert.deepEqual(i.email, { action: "request", kind: "report", city: "Pasadena" }) },
  { id: "IDX-RTR-193", text: "email me a report", ctx: MARKET, intent: "email", check: (i) => assert.deepEqual([i.email?.kind, i.email?.city], ["report", "Pasadena"]) },
  { id: "IDX-RTR-194", text: "email me a summary at pat@example.com and include #1 and #3", ctx: LISTINGS, intent: "email", check: (i) => { assert.equal(i.email?.action, "unsupported"); assert.ok(!i.resolvedText.includes("pat@example.com")); } },
  { id: "IDX-RTR-195", text: "bye", ctx: MARKET, intent: "close", check: (i) => assert.equal(i.close, "hard") },
  { id: "IDX-RTR-196", text: "no, that's all thanks", intent: "close", check: (i) => assert.equal(i.close, "hard") },
  { id: "IDX-RTR-197", text: "ok thank you", ctx: LISTINGS, intent: "close", check: (i) => assert.equal(i.close, "soft") },
  { id: "IDX-RTR-198", text: "pat@example.com", intent: "unknown", check: (i) => assert.equal(i.email, undefined) },
  // With no draft waiting, "send" is not an approval of anything.
  { id: "IDX-RTR-199", text: "send", ctx: LISTINGS, intent: "search", check: (i) => assert.equal(i.email, undefined) },
  // Someone else emailing, or a document the assistant does not hold, is not a request for a summary.
  { id: "IDX-RTR-200", text: "can the agent email me the disclosures?", ctx: LISTINGS, intent: "unknown", check: (i) => assert.equal(i.email, undefined) },
  { id: "IDX-RTR-201", text: "no homes with a pool", ctx: LISTINGS, intent: "refine", check: (i) => assert.equal(i.email, undefined) },
  { id: "IDX-RTR-202", text: "don't email me a summary", intent: "email", check: (i) => assert.equal(i.email?.action, "cancel") },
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


// --- Market report by email: wider phrasing (D74-D79) --------------------------------------------------------
// Each phrasing is checked fresh and with Pasadena's market on screen. A report request names its city, or takes
// the city on screen, or asks; a bare "this" follows what is on screen; nothing else turns into an email.

type EmailExpect = { kind: "report"; city?: string; address?: string } | { kind: "listing" } | { action: "unsupported" | "clarify" } | { not: Intent };

interface EmailPhrase {
  id: string;
  text: string;
  fresh: EmailExpect;
  market: EmailExpect;
}

const report = (city?: string, address?: string): EmailExpect => ({ kind: "report", ...(city ? { city } : {}), ...(address ? { address } : {}) });
const onScreen = report("Pasadena");

const emailPhrases: EmailPhrase[] = [
  { id: "IDX-RTR-203", text: "email me the Pasadena market report", fresh: report("Pasadena"), market: onScreen },
  { id: "IDX-RTR-204", text: "email me this", fresh: { action: "clarify" }, market: onScreen },
  { id: "IDX-RTR-205", text: "email it to me", fresh: { action: "clarify" }, market: onScreen },
  { id: "IDX-RTR-206", text: "can you email that?", fresh: { action: "clarify" }, market: onScreen },
  { id: "IDX-RTR-207", text: "send this report to my email", fresh: report(), market: onScreen },
  { id: "IDX-RTR-208", text: "send me the market analysis by email", fresh: report(), market: onScreen },
  { id: "IDX-RTR-209", text: "email me the stats", fresh: report(), market: onScreen },
  { id: "IDX-RTR-210", text: "email me the numbers for San Diego", fresh: report("San Diego"), market: report("San Diego") },
  { id: "IDX-RTR-211", text: "can I get the Pasadena market snapshot by email", fresh: report("Pasadena"), market: onScreen },
  { id: "IDX-RTR-212", text: "I'd like a market overview of Irvine emailed to me", fresh: report("Irvine"), market: report("Irvine") },
  { id: "IDX-RTR-213", text: "send me an email with the market breakdown", fresh: report(), market: onScreen },
  { id: "IDX-RTR-214", text: "share the market data via email", fresh: report(), market: onScreen },
  { id: "IDX-RTR-215", text: "email me the full analysis", fresh: report(), market: onScreen },
  { id: "IDX-RTR-216", text: "email me a report on San Diego home prices", fresh: report("San Diego"), market: report("San Diego") },
  { id: "IDX-RTR-217", text: "mail me the report", fresh: report(), market: onScreen },
  { id: "IDX-RTR-218", text: "send the report to pat@example.com", fresh: report(undefined, "pat@example.com"), market: report("Pasadena", "pat@example.com") },
  { id: "IDX-RTR-219", text: "forward this to my inbox", fresh: { action: "clarify" }, market: onScreen },
  { id: "IDX-RTR-220", text: "shoot me an email with the stats", fresh: report(), market: onScreen },
  { id: "IDX-RTR-221", text: "I want this report emailed to me", fresh: report(), market: onScreen },
  { id: "IDX-RTR-222", text: "a market report by email please", fresh: report(), market: onScreen },
  { id: "IDX-RTR-223", text: "email me how the market is doing in Pasadena", fresh: report("Pasadena"), market: onScreen },
  { id: "IDX-RTR-224", text: "can you send the Pasadena numbers to my email", fresh: report("Pasadena"), market: onScreen },
  { id: "IDX-RTR-225", text: "email me the Pasadena market summary", fresh: report("Pasadena"), market: onScreen },
  // Not a report by email: these keep what they meant before.
  { id: "IDX-RTR-226", text: "what's the market report for Pasadena", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-227", text: "show me the full analysis for Pasadena", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-228", text: "is the data current?", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-229", text: "send me more homes", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-230", text: "share some insights on Irvine", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-231", text: "can the agent email me the disclosures?", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-232", text: "drop the price filter", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-233", text: "what does the report say about days on market", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-234", text: "I need homes with good data on schools sent over", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-235", text: "export", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-236", text: "send me a copy of the disclosure", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-237", text: "how is the snapshot computed", fresh: { not: "email" }, market: { not: "email" } },
  { id: "IDX-RTR-238", text: "my email is pat@example.com", fresh: { not: "email" }, market: { not: "email" } },
  // The removed summary keeps its reply, even with a market on screen (D75).
  { id: "IDX-RTR-239", text: "email me a summary of this conversation", fresh: { action: "unsupported" }, market: { action: "unsupported" } },
  { id: "IDX-RTR-240", text: "email me a summary", fresh: { action: "unsupported" }, market: { action: "unsupported" } },
];

function expectEmail(interp: Interpretation, want: EmailExpect, where: string): void {
  const got = `${interp.intent} ${JSON.stringify(interp.email ?? null)} (${interp.reasoning})`;
  if ("not" in want) return assert.notEqual(interp.intent, want.not, `${where}: ${got}`);
  assert.equal(interp.intent, "email", `${where}: ${got}`);
  if ("action" in want) return assert.equal(interp.email?.action, want.action, `${where}: ${got}`);
  assert.equal(interp.email?.action, "request", `${where}: ${got}`);
  assert.equal(interp.email?.kind, want.kind, `${where}: ${got}`);
  if (want.kind === "report") {
    assert.equal(interp.email?.city, want.city, `${where}: city ${got}`);
    assert.equal(interp.email?.address, want.address, `${where}: address ${got}`);
  }
}

describe("router rules: market report by email, wider phrasing (D74-D79)", () => {
  for (const p of emailPhrases) {
    test(`${p.id} "${p.text}"`, async () => {
      expectEmail(await classifyByRules(p.text, { session: sessionWith(), knownCities: KNOWN_CITIES }), p.fresh, "fresh");
      expectEmail(await classifyByRules(p.text, { session: sessionWith(MARKET), knownCities: KNOWN_CITIES }), p.market, "Pasadena market on screen");
    });
  }

  test("IDX-RTR-241 a bare 'email me this' follows what is on screen: a home open or a list gives the listing email", async () => {
    const opened = sessionWith(LISTINGS);
    opened.discourse.lastReferencedId = "b";
    expectEmail(await classifyByRules("email me this", { session: opened, knownCities: KNOWN_CITIES }), { kind: "listing" }, "home open");
    expectEmail(await classifyByRules("can you email that?", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES }), { kind: "listing" }, "list shown");
    // A report word still means the report, with the list's city.
    expectEmail(await classifyByRules("email me the stats", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES }), { kind: "report" }, "list shown, stats");
  });
});

// Review of D74-D79: lines that mention email but are not asking for one stay what they are.
describe("router rules: email mentioned, not asked for (review of D74-D79)", () => {
  const notEmail: Array<[string, string, Intent | null]> = [
    ["IDX-RTR-242", "Show me 3 bed homes in Irvine under 900k and email me when something new comes up", "unknown"],
    ["IDX-RTR-243", "Email me when a new home hits the market", "unknown"],
    ["IDX-RTR-244", "Can I email them?", null],
    ["IDX-RTR-245", "Can I email this agent?", null],
    ["IDX-RTR-246", "The seller mailed me the disclosures, is 123 Main fair for Irvine?", null],
    ["IDX-RTR-247", "The agent told me by email the price dropped, is that a good deal?", null],
    ["IDX-RTR-248", "I'd rather talk by email", null],
    ["IDX-RTR-249", "email me the HOA documents", null],
    ["IDX-RTR-250", "email me the price history", null],
    ["IDX-RTR-251", "email me the tax records", null],
  ];
  for (const [id, text, intent] of notEmail) {
    test(`${id} "${text}" is not an email request`, async () => {
      for (const ctx of [undefined, LISTINGS, MARKET]) {
        const i = await classifyByRules(text, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });
        assert.notEqual(i.intent, "email", `${i.intent} ${JSON.stringify(i.email)} (${i.reasoning})`);
        if (intent) assert.equal(i.intent, intent);
      }
    });
  }

  test("IDX-RTR-252 alerts on new listings are answered as not available, not as a report", async () => {
    const i = await classifyByRules("Email me when a new home hits the market", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(i.outOfScope, "alerts");
    const j = await classifyByRules("can you set up email alerts for Irvine?", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(j.outOfScope, "alerts");
  });

  test("IDX-RTR-253 a report word outweighs a listing word: 'the home price analysis' is the market report", async () => {
    const i = await classifyByRules("Email me the home price analysis", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES });
    assert.deepEqual([i.intent, i.email?.kind], ["email", "report"]);
    const homes = await classifyByRules("Send those homes to my email, the market moves fast", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES });
    assert.deepEqual([homes.intent, homes.email?.kind], ["email", "listing"], "homes named and no strong report word: the listings");
  });

  test("IDX-RTR-254 a school district or place phrase is not read as a city for the report", async () => {
    const i = await classifyByRules("email me the report for homes in Walnut Valley Unified", { session: sessionWith(), knownCities: [...KNOWN_CITIES, "Walnut"] });
    assert.equal(i.email?.kind, "report");
    assert.equal(i.email?.city, undefined, "asked, not guessed");
  });
});

// D80: a term the reference material explains is a definition question in any phrasing and on any screen.
describe("router rules: definition questions by named term (D80)", () => {
  const contexts: Array<[string, Ctx | undefined]> = [["fresh", undefined], ["market on screen", MARKET], ["after a listing search", LISTINGS]];
  const definitions: Array<[string, string, string]> = [
    ["IDX-RTR-255", "What does days on market mean?", "days on market"],
    ["IDX-RTR-256", "What is List Price vs. Close Price?", "List Price vs. Close Price"],
    ["IDX-RTR-257", "What are the property types?", "property types"],
    ["IDX-RTR-258", "What is the The Transaction Lifecycle?", "Transaction Lifecycle"],
  ];
  for (const [id, text, subject] of definitions) {
    test(`${id} "${text}" is a definition, not data`, async () => {
      for (const [where, ctx] of contexts) {
        const i = await classifyByRules(text, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });
        assert.ok(i.intent === "knowledge" || (i.intent === "mixed" && i.secondary === "knowledge"), `${where}: ${i.intent} (${i.reasoning})`);
        assert.ok(i.knowledge?.query.toLowerCase().includes(subject.toLowerCase()), `${where}: query ${i.knowledge?.query}`);
        assert.doesNotMatch(i.knowledge?.query ?? "", /\bthe the\b/i, "a repeated word is read once");
      }
    });
  }
  test("IDX-RTR-260 review of D80: data phrases named in the reference material stay requests for homes or figures", async () => {
    for (const text of ["what are the active listings", "what are the new listings", "what are the pending sales", "what is the asking price", "what is the square footage", "what is the price range", "what is the median price"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.notEqual(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
    }
  });
  test("IDX-RTR-259 'the' before a data question still means data: the median price, the trend, and the condos stay market or search", async () => {
    for (const text of ["what is the median price in Pasadena", "what is the trend in Pasadena", "what are the condos in Irvine", "what's the market like in San Diego"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.notEqual(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
    }
  });
});

// Issues-2 parity, slice R1 (AC-R8): every primer concept, asked the way a reader asks it, reaches the knowledge agent.
describe("router rules: primer concepts by any phrasing (Issues-2 R1)", () => {
  const isDefinition = (i: Interpretation) => i.intent === "knowledge" || (i.intent === "mixed" && i.secondary === "knowledge");

  test("IDX-RTR-265 'what is the sale-to-list ratio?' defines the ratio; a city in focus is offered (D197), a named one adds the figure", async () => {
    for (const text of ["What is the sale-to-list ratio?", "What is the list-to-close ratio?"]) {
      const fresh = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(fresh.intent, "knowledge", `${text}: ${fresh.intent} (${fresh.reasoning})`);
    }
    const metric = await classifyByRules("What is the sale-to-list ratio?", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(metric.knowledge?.metric, "sale_to_list", "this assistant's own rule is shown beside the document's");
    const inFocus = await classifyByRules("What is the sale-to-list ratio?", { session: sessionWith(MARKET), knownCities: KNOWN_CITIES });
    assert.deepEqual([inFocus.intent, inFocus.knowledge?.figure], ["knowledge", { city: "Pasadena" }], "after a Pasadena snapshot (D197): the definition, with Pasadena's figure offered");
    const named = await classifyByRules("What is sale-to-list in Pasadena?", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.deepEqual([named.intent, named.secondary, named.filters.city], ["mixed", "knowledge", "Pasadena"], "the city named: definition plus the figure");
  });

  test("IDX-RTR-266 'how do commissions work?' is an explanation question; 'how does this work?' is not", async () => {
    for (const [text, subject] of [["How do commissions work?", "commissions"], ["How does escrow work?", "escrow"], ["how does a contingency work", "contingency"]] as const) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
      assert.match(i.knowledge?.query ?? "", new RegExp(subject, "i"));
    }
    for (const text of ["how does this work?", "how does it work", "how does the search work?", "how do you work?", "how does the market work in Pasadena?"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.notEqual(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
    }
  });

  test("IDX-RTR-267 every Guides lesson's 'Ask the primer' question is a definition on any screen", async () => {
    const contexts: Array<[string, Ctx | undefined]> = [["fresh", undefined], ["market on screen", MARKET], ["after a listing search", LISTINGS]];
    for (const lesson of LESSONS) {
      for (const [where, ctx] of contexts) {
        const i = await classifyByRules(lesson.ask, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });
        assert.ok(isDefinition(i), `lesson ${lesson.number} "${lesson.ask}" ${where}: ${i.intent} (${i.reasoning})`);
      }
    }
  });

  test("IDX-RTR-268 primer terms that start like data or skip a qualifier are still definitions", async () => {
    for (const text of ["What is price per square foot?", "What is home financing?", "What are the status codes?", "What is cumulative days on market?", "what does cumulative days on market mean?"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
    }
    // CDOM is its own measure: this assistant's days-on-market rule is not attached to it.
    const cdom = await classifyByRules("What is cumulative days on market?", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(cdom.knowledge?.metric, undefined);
    const dom = await classifyByRules("What is days on market?", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(dom.knowledge?.metric, "dom", "the metric's own name keeps its rule");
  });

  test("IDX-RTR-269 the R1 terms keep data questions as data: a city, a filter, or an everyday figure", async () => {
    const expected: Array<[string, Intent]> = [
      ["what is price per square foot in Pasadena", "market"],
      ["what are homes in Irvine", "search"],
    ];
    for (const [text, intent] of expected) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(i.intent, intent, `${text}: ${i.intent} (${i.reasoning})`);
    }
    for (const text of ["what is the median price", "what is the price range", "what is the median sale price", "what is the average sale price"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.notEqual(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
    }
  });
});

describe("router rules: empty recommendation relaxations (UI formatting F3)", () => {
  test("IDX-RTR-270 F3, D180: the empty recommendation's buttons route to a new recommendation: a raised budget keeps the numbered home as the seed with the new cap, and 'recommend homes like it' on a list keeps its seed with no new filter", async () => {
    const raised = await classifyByRules("homes like #2 under $650,000", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES });
    assert.equal(raised.intent, "recommend", raised.reasoning);
    assert.equal(raised.reference?.index, 2);
    assert.equal(raised.filters.maxPrice, 650_000);
    const wider = await classifyByRules("recommend homes like it", { session: sessionWith(RECOMMENDING), knownCities: KNOWN_CITIES });
    assert.equal(wider.intent, "recommend", wider.reasoning);
    assert.equal(wider.feedback, undefined, "no 'same city only' is carried");
    assert.deepEqual(Object.entries(wider.filters).filter(([, v]) => v != null), [], "no new filter, so the list's seed is kept");
    assert.equal(wider.description, undefined);
  });

  test("IDX-RTR-271 defect: a bare new city on a recommendation list starts a search, not a re-run of the list; on a search list it is still the same search in another city, and 'cheaper' on a recommendation list is still a refinement", async () => {
    const leave = await classifyByRules("homes in Pasadena", { session: sessionWith(RECOMMENDING), knownCities: KNOWN_CITIES });
    assert.equal(leave.intent, "search", leave.reasoning);
    assert.equal(leave.filters.city, "Pasadena");
    const move = await classifyByRules("homes in Glendale", { session: sessionWith(LISTINGS), knownCities: KNOWN_CITIES });
    assert.equal(move.intent, "refine", move.reasoning);
    const cheaper = await classifyByRules("cheaper", { session: sessionWith(RECOMMENDING), knownCities: KNOWN_CITIES });
    assert.equal(cheaper.intent, "refine", cheaper.reasoning);
  });
});

describe("router rules: a table's column list (UI formatting F4 follow-up)", () => {
  test("IDX-RTR-272 F4 (owner-approved): 'what columns are in the dataset?', 'what columns are in the sold homes table?' and 'list the columns of the dataset' ask for a table's column list, the sales table by default; a named table is kept; a question about one column, or a column phrase with a city, is not one", async () => {
    const expected: Array<[string, string, boolean]> = [
      ["what columns are in the dataset?", "california_sold", false],
      ["what columns are in the sold homes table?", "california_sold", true],
      ["list the columns of the dataset", "california_sold", false],
      ["what columns does california_sold have?", "california_sold", true],
      ["what columns does rets_property have?", "rets_property", true],
      ["what are the columns of the listings table?", "rets_property", true],
      ["show me the columns", "california_sold", false],
      ["what fields are there?", "california_sold", false],
    ];
    for (const [text, table, named] of expected) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
      assert.deepEqual(i.knowledge?.columns, { table, named }, text);
    }
    for (const text of ["which column holds the HOA fee?", "what columns hold the price?", "what columns are there for price?"]) {
      const i = await classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });
      assert.equal(i.knowledge?.columns, undefined, `${text}: ${i.reasoning}`);
    }
    const search = await classifyByRules("list the homes in Pasadena", { session: sessionWith(), knownCities: KNOWN_CITIES });
    assert.equal(search.knowledge?.columns, undefined, search.reasoning);
  });
});

describe("router rules: adding a city to a comparison (D193)", () => {
  const COMPARED = (cities: string[], extra: Partial<Focus> = {}): Ctx => ({
    focus: { kind: "market", market: { metrics: ["sale_to_list"], scope: { cities, windowMonths: 6, windowLabel: "the last 6 months" }, comparison: "cities", depth: "quick" }, ...extra },
    lastIntent: "market",
  });

  test("IDX-RTR-273 D193: after a city comparison, 'and Glendale', 'add Glendale', 'also Glendale too' and 'add Orange and Hemet to the comparison' widen it, keeping its metrics and window; past five the new cities are left out; 'what about Glendale', a snapshot, a types comparison or a message with its own question keep today's routing", async () => {
    const widen = async (text: string, cities: string[]) => {
      const i = await classifyByRules(text, { session: sessionWith(COMPARED(cities)), knownCities: KNOWN_CITIES });
      assert.equal(i.intent, "market", `${text}: ${i.intent} (${i.reasoning})`);
      return i.market!;
    };
    for (const text of ["and Glendale", "add Glendale", "also Glendale too", "Add Glendale please.", "plus Glendale", "include Glendale as well", "and Glendale?"]) {
      const m = await widen(text, ["Irvine", "Pasadena"]);
      assert.equal(m.comparison, "cities", text);
      assert.deepEqual(m.scope.cities, ["Glendale", "Irvine", "Pasadena"], text);
      assert.deepEqual(m.metrics, ["sale_to_list"], `${text}: the comparison's metrics are kept`);
      assert.equal(m.scope.windowMonths, 6, `${text}: the comparison's window is kept`);
      assert.equal(m.leftOutCities, undefined, text);
    }
    const two = await widen("add Orange and Hemet to the comparison", ["Irvine", "Pasadena"]);
    assert.deepEqual(two.scope.cities, ["Hemet", "Irvine", "Orange", "Pasadena"]);
    const already = await widen("and Pasadena", ["Irvine", "Pasadena"]);
    assert.deepEqual(already.scope.cities, ["Irvine", "Pasadena"], "a city already compared is not added twice");
    const full = await widen("add Hemet and Chico", ["Glendale", "Irvine", "Orange", "Pasadena"]);
    assert.deepEqual(full.scope.cities, ["Glendale", "Hemet", "Irvine", "Orange", "Pasadena"]);
    assert.deepEqual(full.leftOutCities, ["Chico"], "past five, the new city that does not fit is named as left out");

    const snapshot = async (text: string, ctx: Ctx) => {
      const i = await classifyByRules(text, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });
      assert.notEqual(i.market?.comparison, "cities", `${text}: ${i.intent} (${i.reasoning})`);
    };
    await snapshot("what about Glendale", COMPARED(["Irvine", "Pasadena"]));
    await snapshot("and Glendale", MARKET);
    await snapshot("and Glendale", { focus: { kind: "market", market: { metrics: [], scope: { cities: ["Irvine"] }, comparison: "types", types: ["Condominium", "SingleFamilyResidence"], depth: "quick" } }, lastIntent: "market" });
    const own = await classifyByRules("and how are condos doing in Glendale", { session: sessionWith(COMPARED(["Irvine", "Pasadena"])), knownCities: KNOWN_CITIES });
    assert.notDeepEqual(own.market?.scope.cities, ["Glendale", "Irvine", "Pasadena"], own.reasoning);
  });
});

describe("router rules: the F8 routing defects (Issues-3 R1, D184)", () => {
  const route = (text: string) => classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });

  test("IDX-RTR-274 F8: 'how have prices changed in Irvine this year?' and its variants ask for the price trend, not a budget; 'this year' is the last 12 months", async () => {
    for (const text of [
      "how have prices changed in Irvine this year?",
      "how have home prices changed in Irvine?",
      "how much have prices changed in Irvine over the last 6 months?",
      "how did prices change in Irvine this year",
      "have prices gone up in Irvine?",
      "have home values gone down in Irvine?",
    ]) {
      const i = await route(text);
      assert.equal(i.intent, "market", `${text}: ${i.intent} (${i.reasoning})`);
      assert.ok(i.market?.metrics.includes("trend"), `${text}: metrics ${JSON.stringify(i.market?.metrics)}`);
      assert.deepEqual(i.market?.scope.cities, ["Irvine"], text);
    }
    assert.equal((await route("how have prices changed in Irvine this year?")).market?.scope.windowMonths, 12);
    assert.equal((await route("3 bed homes in Irvine under $1.2M")).intent, "search", "a plain search stays a search");
  });

  test("IDX-RTR-275 F8: 'which cities are the most expensive?' and the same question in other words rank cities, not the greeting", async () => {
    const expected: Array<[string, string, "asc" | "desc"]> = [
      ["which cities are the most expensive?", "median_price", "desc"],
      ["which cities are the cheapest?", "median_price", "asc"],
      ["what cities are the most affordable?", "median_price", "asc"],
      ["which towns are the priciest", "median_price", "desc"],
      ["which areas are the hottest right now?", "dom", "asc"],
    ];
    for (const [text, by, order] of expected) {
      const i = await route(text);
      assert.equal(i.intent, "market", `${text}: ${i.intent} (${i.reasoning})`);
      assert.deepEqual([i.market?.ranking?.by, i.market?.ranking?.order], [by, order], text);
      assert.deepEqual(i.market?.scope.cities, [], text);
    }
  });

  test("IDX-RTR-276 F8: 'what are the stages of a home sale?' asks for the primer's transaction lifecycle section, not a description search", async () => {
    for (const text of [
      "what are the stages of a home sale?",
      "what are the steps in buying a home?",
      "what are the transaction stages?",
      "how does a home sale work?",
      "what are the phases of a real estate transaction",
    ]) {
      const i = await route(text);
      assert.equal(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
      assert.equal(i.knowledge?.section, "primer:2", text);
    }
    assert.equal((await route("what property types are there?")).knowledge?.section, "primer:9", "the property types section is unchanged");
    assert.equal((await route("What is the transaction lifecycle?")).knowledge?.section, undefined, "the term question keeps its definition card and its own tell-me-more");
    assert.notEqual((await route("homes in escrow in Irvine")).knowledge?.section, "primer:2", "a listing request is not the section");
  });
});

describe("router rules: a spelling suggestion can be confirmed (Issues-3 R2, D201)", () => {
  const cities = [...KNOWN_CITIES, "Glendora"];
  const asked = async (text: string, choose: boolean) => {
    const original = await classifyByRules(text, { session: sessionWith(), knownCities: cities });
    const session = sessionWith();
    const suggestions = original.unknownCity?.suggestions ?? [];
    session.discourse.pendingConfirmation = choose
      ? { kind: "spelling", city: suggestions[0], interpretation: { ...original, unknownCity: undefined, filters: { ...original.filters, city: suggestions[0] } } }
      : { kind: "spelling", choices: suggestions, interpretation: original };
    return (reply: string) => classifyByRules(reply, { session, knownCities: cities });
  };

  test("IDX-RTR-277 D201: after 'Did you mean Hemet?', yes runs the corrected request with its other filters, no asks for the city, a named city replaces it, and an unrelated message is routed on its own", async () => {
    const reply = await asked("3 bed homes in Hermet under $600k", true);
    const yes = await reply("YES");
    assert.equal(yes.intent, "search", yes.reasoning);
    assert.deepEqual([yes.filters.city, yes.filters.beds, yes.filters.maxPrice, yes.confirmation], ["Hemet", 3, 600_000, "yes"]);
    assert.equal(yes.unknownCity, undefined);

    const no = await reply("no");
    assert.equal(no.intent, "search", `a plain no keeps the request and asks for its city, not small talk (${no.reasoning})`);
    assert.deepEqual([no.filters.city, no.confirmation, no.unknownCity], [undefined, "no", undefined]);
    const named = await reply("no, Glendale");
    assert.deepEqual([named.intent, named.filters.city, named.filters.beds], ["search", "Glendale", 3]);

    const market = await (await asked("how's the market in Hermet", true))("no");
    assert.deepEqual([market.intent, market.confirmation, market.market?.scope.cities], ["market", "no", []]);

    // Several suggestions: a plain yes keeps the place unresolved, so the reply asks which one.
    const several = await (await asked("homes in Glendae", false))("yes");
    assert.deepEqual([several.intent, several.confirmation, several.filters.city, several.unknownCity?.suggestions], ["search", "yes", undefined, ["Glendale", "Glendora"]]);

    const other = await reply("condos in Irvine");
    assert.deepEqual([other.intent, other.filters.city, other.confirmation], ["search", "Irvine", undefined]);
  });
});

describe("router rules: a column name asks for its field card (Issues-3 R3, D194)", () => {
  const afterList = (table: string) => {
    const session = sessionWith({ lastIntent: "knowledge" });
    session.discourse.lastKnowledge = { query: `columns of ${table}`, columns: { table, named: true }, seen: [] };
    return (text: string) => classifyByRules(text, { session, knownCities: KNOWN_CITIES });
  };
  const cold = (text: string) => classifyByRules(text, { session: sessionWith(), knownCities: KNOWN_CITIES });

  test("IDX-RTR-278 D194: 'tell me more about X', 'what is X', 'explain X', 'define X', a bare 'X' and 'X?' name a column; the table comes from the message, the last column list, or the table that has it", async () => {
    const listings = afterList("rets_property");
    for (const text of ["tell me more about LA1_UserLastName", "what is LA1_UserLastName", "explain LA1_UserLastName", "define LA1_UserLastName", "LA1_UserLastName", "LA1_UserLastName?", "la1_userlastname", "what does LA1_UserLastName mean?"]) {
      const i = await listings(text);
      assert.equal(i.intent, "knowledge", `${text}: ${i.intent} (${i.reasoning})`);
      assert.deepEqual(i.knowledge?.field, { name: "LA1_UserLastName", table: "rets_property" }, text);
    }
    assert.deepEqual((await listings("latlonfill")).knowledge?.field, { name: "latlonfill", table: "rets_property" }, "a plain-word column after its table's list");
    assert.deepEqual((await afterList("california_sold")("City")).knowledge?.field, { name: "City", table: "california_sold" });
    // A column in both tables follows the list that was shown, or the table named.
    assert.deepEqual((await afterList("california_sold")("AssociationFee")).knowledge?.field, { name: "AssociationFee", table: "california_sold" });
    assert.deepEqual((await cold("Explain AssociationFee (california_sold)")).knowledge?.field, { name: "AssociationFee", table: "california_sold" });
    assert.deepEqual((await cold("explain AssociationFee in table rets_property")).knowledge?.field, { name: "AssociationFee", table: "rets_property" });
    // With no list in the thread, an identifier-shaped name is still a column.
    assert.deepEqual((await cold("BuyerAgentLastName")).knowledge?.field, { name: "BuyerAgentLastName", table: "california_sold" });
    assert.deepEqual((await cold("what is BuyerAgentLastName?")).knowledge?.field, { name: "BuyerAgentLastName", table: "california_sold" });
    assert.deepEqual((await cold("what is latlonfill")).knowledge?.field, { name: "latlonfill", table: "rets_property" }, "a cue with the column's exact spelling");
    // Review F1/F4: a column in both tables, with no list or table named, is the table this assistant's notes explain
    // ("meaning"), and the sales table when both do.
    assert.deepEqual((await cold("what is DaysOnMarket?")).knowledge?.field, { name: "DaysOnMarket", table: "california_sold" });
    assert.deepEqual((await cold("AssociationFee")).knowledge?.field, { name: "AssociationFee", table: "rets_property" });
    assert.deepEqual((await cold("ViewYN")).knowledge?.field, { name: "ViewYN", table: "rets_property" });
    // Not columns.
    assert.equal((await cold("latlonfill")).knowledge?.field, undefined, "a bare plain word needs its table's list");
    assert.equal((await cold("what is a view?")).knowledge?.field, undefined, "an ordinary word stays a term question");
    assert.equal((await cold("homes in Irvine")).intent, "search");
    assert.equal((await listings("what columns does california_sold have?")).knowledge?.columns?.table, "california_sold");
  });
});

// Issues-3 U2 (D197; AC-I4): a definition asked after a snapshot is the definition; the figure is a button away.
describe("router rules: a definition after a snapshot (Issues-3 U2, D197)", () => {
  const MARKET_IRVINE: Ctx = { focus: { kind: "market", city: "Irvine", market: { metrics: [], scope: { cities: ["Irvine"] }, depth: "quick" } }, lastIntent: "market" };
  const ask = (text: string, ctx: Ctx = {}) => classifyByRules(text, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });

  test("IDX-RTR-279 D197: the city only in focus gives the definition with that city's figure offered; a city named or said as 'there' still adds the figure; every metric's figure button asks for that metric in that city", async () => {
    const focusOnly = await ask("what does days on market mean?", MARKET_IRVINE);
    assert.deepEqual([focusOnly.intent, focusOnly.knowledge?.metric, focusOnly.knowledge?.figure, focusOnly.filters, focusOnly.market], ["knowledge", "dom", { city: "Irvine" }, {}, undefined], focusOnly.reasoning);
    assert.equal((await ask("what is the sale-to-list ratio?", MARKET_IRVINE)).knowledge?.figure?.city, "Irvine");
    for (const [text, city] of [["what is DOM there?", "Irvine"], ["what is sale-to-list in Pasadena?", "Pasadena"], ["what is DOM in Irvine?", "Irvine"]] as const) {
      const named = await ask(text, MARKET_IRVINE);
      assert.deepEqual([named.intent, named.secondary, named.market?.scope.cities, named.knowledge?.figure], ["mixed", "knowledge", [city], undefined], `${text}: ${named.reasoning}`);
    }
    const cold = await ask("what does days on market mean?");
    assert.deepEqual([cold.intent, cold.knowledge?.figure], ["knowledge", undefined], "no city anywhere: no offer");
    // Review F1: a place the message names but this assistant does not know is never replaced by the focus city.
    for (const text of ["what is DOM in Fresno?", "what is DOM in Irvin?"]) {
      const unknown = await ask(text, MARKET_IRVINE);
      assert.deepEqual([unknown.intent, unknown.knowledge?.figure, unknown.market?.scope.cities], ["knowledge", undefined, undefined], `${text}: ${unknown.reasoning}`);
    }
    // Review F2: after a comparison or a ranking, no one city is the subject, so none is offered or added.
    const COMPARED: Ctx = { focus: { kind: "market", city: "Irvine", market: { metrics: [], scope: { cities: ["Irvine", "Pasadena"] }, depth: "quick" } }, lastIntent: "market" };
    const RANKED: Ctx = { focus: { kind: "market", city: "Irvine", market: { metrics: [], scope: { cities: [] }, depth: "quick", ranking: { by: "median_price", order: "desc" } } as never }, lastIntent: "market" };
    for (const [ctx, where] of [[COMPARED, "comparison"], [RANKED, "ranking"]] as const) {
      const after = await ask("what does sale-to-list mean?", ctx);
      assert.deepEqual([after.intent, after.knowledge?.metric, after.knowledge?.figure], ["knowledge", "sale_to_list", undefined], `after a ${where}: ${after.reasoning}`);
    }
    const { METRICS } = await import("../../src/agents/market-analytics/metrics.js");
    const { figureAction } = await import("../../src/agents/knowledge/figure.js");
    for (const [id, metric] of Object.entries(METRICS)) {
      const action = figureAction(id, "Irvine");
      assert.equal(action.label, `Irvine ${metric.label}`);
      const sent = await ask(action.message);
      assert.equal(sent.intent, "market", `${id}: "${action.message}" is ${sent.intent} (${sent.reasoning})`);
      assert.deepEqual(sent.market?.scope.cities, ["Irvine"], id);
      assert.ok(sent.market?.metrics.includes(id), `${id}: "${action.message}" asks for ${JSON.stringify(sent.market?.metrics)}`);
    }
  });
});

// Issues-3 U2 follow-up: "what does X mean in <city>?" and "… mean there?" name the city, so they are a definition plus
// the figure (AC-K6), not a plain snapshot.
describe("router rules: 'what does X mean in <city>?' (Issues-3 U2 follow-up)", () => {
  const ask = (text: string, ctx: Ctx = {}) => classifyByRules(text, { session: sessionWith(ctx), knownCities: KNOWN_CITIES });

  test("IDX-RTR-280 AC-K6: 'what does DOM mean in Irvine?' and 'what does DOM mean there?' are a definition plus that city's figure; a place that is not a city keeps the definition alone; data questions with 'what does' stay as they were", async () => {
    for (const [text, ctx, city, query] of [
      ["what does DOM mean in Irvine?", {}, "Irvine", "what does DOM mean?"],
      ["What does days on market mean in Irvine", {}, "Irvine", "What does days on market mean"],
      ["what does sale-to-list mean in Pasadena?", { focus: { kind: "market", city: "Irvine" }, lastIntent: "market" }, "Pasadena", "what does sale-to-list mean?"],
      ["what does DOM mean there?", MARKET, "Pasadena", undefined],
    ] as const) {
      const i = await ask(text, ctx as Ctx);
      assert.deepEqual([i.intent, i.secondary, i.market?.scope.cities, i.knowledge?.metric], ["mixed", "knowledge", [city], i.knowledge?.metric ?? "missing"], `${text}: ${i.intent} (${i.reasoning})`);
      assert.ok(i.knowledge?.metric, `${text}: the metric is kept`);
      if (query) assert.equal(i.knowledge?.query, query, `${text}: the city phrase is taken out of the question`);
    }
    // "it", "that" with a place still refers to the last answer's metric, never a term called "it".
    const DOM_FOCUS: Ctx = { focus: { kind: "market", city: "Irvine", market: { metrics: ["dom"], scope: { cities: ["Irvine"] }, depth: "quick" } }, lastIntent: "market" };
    for (const text of ["what does it mean in Irvine?", "what does that mean there?"]) {
      const d = await ask(text, DOM_FOCUS);
      assert.deepEqual([d.intent, d.knowledge?.deictic, d.knowledge?.metric], ["knowledge", true, "dom"], `${text}: ${d.reasoning}`);
    }
    const practice = await ask("what does escrow mean in real estate?");
    assert.deepEqual([practice.intent, practice.knowledge?.figure], ["knowledge", undefined], practice.reasoning);
    for (const [text, intent] of [["what does the market look like in Irvine?", "market"], ["how's DOM in Irvine?", "market"]] as const) {
      assert.equal((await ask(text)).intent, intent, text);
    }
    assert.notEqual((await ask("what does $1M get you in Irvine?")).intent, "knowledge");
  });
});
