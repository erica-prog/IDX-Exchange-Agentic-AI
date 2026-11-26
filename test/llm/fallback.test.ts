import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { cityFactsFrom, type MarketFacts } from "../../src/agents/market-analytics/facts.js";
import type { MarketStats } from "../../src/data/sold.js";
import { discourseSummary } from "../../src/llm/intent.js";
import { installMarketNarrator, narrateMarket, shouldNarrate } from "../../src/llm/market-narrator.js";
import { useNarrator } from "../../src/llm/narrative.js";
import { StubLlm } from "../../src/llm/stub.js";
import { freshSession, MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate } from "../../src/orchestrator/orchestrate.js";
import { classify } from "../../src/orchestrator/router.js";
import { KNOWN_CITIES, sessionWith } from "../orchestrator/router.test.js";

const STATS: MarketStats = {
  city: "Pasadena", group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61.2,
  firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 6, activeListings: 2,
  quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 1_900_000, max: 9_000_000 },
  window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
};

function facts(): MarketFacts {
  return {
    kind: "snapshot", requestedMetrics: [], depth: "quick",
    window: { start: "2025-08-14", end: "2026-08-14", months: 12, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
    segmentLabel: null, cities: [cityFactsFrom(STATS, null)], flags: [],
  };
}

describe("LLM fallback for the router", () => {
  test("IDX-LLM-010 the model is consulted only below the confidence threshold, and its intent is used", async () => {
    const llm = new StubLlm({ json: [{ intent: "describe", confidence: 0.8, description: "a home with good energy", reasoning: "vibe request" }] });
    const sure = await classify("reset", { session: sessionWith(), knownCities: KNOWN_CITIES, llm });
    assert.equal(sure.source, "rules");
    assert.equal(llm.calls.length, 0);
    const unsure = await classify("hmm, honestly not sure yet", { session: sessionWith(), knownCities: KNOWN_CITIES, llm });
    assert.equal(llm.calls.length, 1);
    assert.equal(unsure.source, "llm");
    assert.equal(unsure.intent, "describe");
    assert.equal(unsure.description, "a home with good energy");
    assert.match(llm.calls[0]!.user, /Rule-based guess: \w+ \(0\.[0-5]\)/);
  });

  test("IDX-LLM-011 a failing or nonsensical model answer keeps the rule result", async () => {
    const broken = new StubLlm();
    const kept = await classify("tell me a joke", { session: sessionWith(), knownCities: KNOWN_CITIES, llm: broken });
    assert.equal(kept.source, "rules");
    const nonsense = new StubLlm({ json: [{ intent: "teleport", confidence: 1, reasoning: "?" }] });
    const kept2 = await classify("tell me a joke", { session: sessionWith(), knownCities: KNOWN_CITIES, llm: nonsense });
    assert.equal(kept2.intent, "unknown");
  });

  test("IDX-LLM-012 the model sees summaries and focus, never phone numbers", () => {
    const session = freshSession();
    session.discourse.turns = [{ user: "homes in Irvine, call me at [number]", summary: "showed 5 listings" }];
    session.discourse.focus = { kind: "listings", mode: "search", query: "homes in Irvine", city: "Irvine", itemIds: ["1", "2"], page: 1 };
    const text = discourseSummary(session);
    assert.match(text, /Focus: listings \(search\); city Irvine; 2 items shown/);
    assert.match(text, /assistant: showed 5 listings/);
    assert.ok(!/\+?\d{10}/.test(text));
  });
});

describe("market narration with grounding", () => {
  beforeEach(() => useSessionStore(new MemorySessionStore()));
  afterEach(() => useNarrator(null));

  test("IDX-LLM-020 a grounded narrative replaces the template and carries a provenance tail", async () => {
    const llm = new StubLlm({ text: ["*Pasadena is a seller's market.* Homes closed at a median of $1,298,000, about $831 per sq ft, in 34 days, at 103.2% of list. Based on 441 sales through Aug 12, 2026. Ask what sold recently."] });
    const out = await narrateMarket("TEMPLATE", facts(), llm);
    assert.equal(out.outcome, "narrated");
    assert.match(out.text, /^\*Pasadena is a seller's market\.\*/);
    assert.match(out.text, /441 closed sales, data through 2026-08-14/);
    assert.deepEqual(out.usage, { calls: 1, inputTokens: 100, outputTokens: 20 });
  });

  test("IDX-LLM-021 a narrative with a number that is not in the facts is replaced by the template", async () => {
    const llm = new StubLlm({ text: ["*Pasadena is hot.* Prices are up 12.5% and homes sell in 9 days, with a median of $1,298,000 across 441 sales."] });
    const out = await narrateMarket("TEMPLATE", facts(), llm);
    assert.equal(out.outcome, "template");
    assert.equal(out.text, "TEMPLATE");
    assert.deepEqual(out.ungrounded, [12.5]);
  });

  test("IDX-LLM-022 only snapshots and comparisons with real samples are narrated", () => {
    assert.equal(shouldNarrate(facts()), true);
    assert.equal(shouldNarrate({ ...facts(), kind: "ranking" }), false);
    assert.equal(shouldNarrate({ ...facts(), cities: [{ ...facts().cities[0]!, n: 3 }] }), false);
    assert.equal(shouldNarrate(undefined), false);
  });

  test("IDX-LLM-023 end to end: the orchestrator narrates a market reply when a narrator and model are installed", async () => {
    installMarketNarrator();
    const llm = new StubLlm({ text: ["*Pasadena leans toward sellers.* Median $1,298,000 at $831 per sq ft; 34 days on market; 103.2% of list. 441 sales through Aug 12, 2026."] });
    const turn = await orchestrate("u", "how's the market in Pasadena?", {
      llm,
      knownCities: async () => KNOWN_CITIES,
      market: { dataThrough: async () => "2026-08-14", stats: async () => STATS, monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES },
    });
    assert.match(turn.reply, /^\*Pasadena leans toward sellers\.\*/);
    assert.equal(llm.calls.filter((c) => c.kind === "text").length, 1);
    const why = await orchestrate("u", "why?", { llm, knownCities: async () => KNOWN_CITIES });
    assert.match(why.reply, /Closed residential sales for Pasadena/);
    assert.ok(!why.reply.includes("california_sold"), "no table names in replies");
  });
});
