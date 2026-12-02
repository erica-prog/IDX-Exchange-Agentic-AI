// The knowledge agent in conversation (ADR-0008, slice S5): AC-K1 to AC-K10 and AC-K12 of
// docs/plans/knowledge-rag-plan.md, with the retriever replaced by canned passages.
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { KnowledgeFn, KnowledgeHit, KnowledgeResult } from "../../src/agents/knowledge/python-bridge.js";
import { companionOf, formatKnowledgeReply, NOT_COVERED, parseKnowledgeJsonForTests } from "./knowledge-helpers.js";
import type { MarketStats } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { knowledgeProvenance, PRIMER_NOT_COVERED } from "../../src/agents/knowledge/agent.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { toWebReply } from "../../src/channels/web/server.js";
import { KNOWN_CITIES } from "./router.test.js";

function hit(chunkId: string, source: string, term: string, text: string, extra: Partial<KnowledgeHit> = {}): KnowledgeHit {
  const titles: Record<string, string> = { primer: "Real Estate Data Analyst Primer", trestle: "Trestle Property field list (RESO standard)", schema: "IDX Exchange database schema", method: "How this assistant computes its market numbers", metric: "Metric definition used by this assistant's market replies", summary: "This assistant's saved market summary" };
  return { chunkId, source, title: titles[source] ?? source, section: "", term, text, aliases: [], meta: {}, score: 0.5, lexical: 0, ...extra };
}

const DOM = hit("primer:8:row-dom", "primer", "DOM", "DOM: Days on Market. Days from listing date to Pending or Close for a single listing period", { section: "section 8 Days on Market (DOM)", score: 0.49, lexical: 1 });
const DOM_METHOD = hit("method:days-on-market-as-this-assistant-counts-it", "method", "Days on market, as this assistant counts it", "This assistant's days on market is the average of the feed's DaysOnMarket column over closed sales, which counts listing to accepted contract.", { section: "Days on market, as this assistant counts it", score: 0.35, lexical: 0.95 });
const DOM_CALC = hit("primer:8:how-it-is-calculated", "primer", "How It Is Calculated", "DOM is typically calculated as the number of calendar days between the ListingContractDate and either the date the status changed to Pending or the CloseDate.", { section: "section 8 Days on Market (DOM), How It Is Calculated", score: 0.53 });
const STL_METHOD = hit("method:sale-to-list-and-list-to-close", "method", "Sale-to-list and list-to-close", "This assistant's sale-to-list ratio is the closed price as a percentage of the final list price; the handbook calls the same figure the list-to-close ratio.", { section: "Sale-to-list and list-to-close", score: 0.69, lexical: 3 });
const STL_METRIC = hit("metric:sale_to_list", "metric", "sale-to-list ratio", "sale-to-list ratio (sale_to_list, measured in percent): Closed price as a percentage of the final list price.", { section: "sale-to-list ratio", score: 0.62, lexical: 2.85 });
const STL_PRIMER = hit("primer:3:list-price-vs-close-price-why-the-difference-matters-2", "primer", "List Price vs. Close Price: Why the Difference Matters", "The ratio of ClosePrice to ListPrice, often called the sale-to-list ratio, is a key market health indicator.", { section: "section 3 List Price vs. Close Price: Why the Difference Matters", score: 0.6, lexical: 2.85 });
const COLUMNS = hit("schema:columns:california_sold", "schema", "california_sold columns", "The table california_sold holds closed sales (sold homes). california_sold has 46 columns: sale and listing: ListingKey (bigint), ClosePrice (double); home: YearBuilt (double); location: City (varchar); representation (agents and offices): ListAgentFullName (varchar).", { section: "columns of california_sold", score: 0.68 });
const HOA_SCHEMA = hit("schema:rets_property:associationfee", "schema", "AssociationFee", "AssociationFee in rets_property: meaning: monthly HOA fee; a missing fee is unknown, not $0 (the HOA cap keeps those homes, and replies say \"not reported\"); used by: HOA cap", { section: "table rets_property", score: 0.62, lexical: 1.9 });
const HOA_TRESTLE = hit("trestle:AssociationFee", "trestle", "AssociationFee", "AssociationFee (Decimal, size 14.2): A fee paid by the homeowner to the Home Owners Association.", { section: "Fields", score: 0.58, lexical: 1.9 });
const TREND_METRIC = hit("metric:trend", "metric", "price trend", "price trend (trend, measured in percent): Change in the sales-weighted average price between the most recent complete months and the months before them. Partial months are excluded.", { section: "price trend", score: 0.59, lexical: 1 });
const TREND_METHOD = hit("method:price-trend", "method", "Price trend", "The price trend is the change in the sales-weighted average closed price between the most recent complete months and the months before them. It needs at least 20 sales on each side.", { section: "Price trend", score: 0.55, lexical: 0.95 });
const SUMMARY = hit("summary:pasadena-2026-11-04", "summary", "Pasadena summary", "*Full analysis*\n\n*Pasadena market snapshot*\nHomes sold for a median of $1,298,000.", { section: "Pasadena summary generated 2026-11-04, sales data through 2026-08-14", score: 0.57, lexical: 1 });

const ESCROW = hit("primer:2:stage-3-purchase-agreement-escrow", "primer", "Stage 3 — Purchase Agreement & Escrow", "Escrow is a neutral third-party account managed by a title company or escrow officer that holds the buyer's deposit and all transaction funds until every condition has been met.", { section: "section 2 The Transaction Lifecycle, Stage 3 — Purchase Agreement & Escrow", score: 0.5 });

const CANNED: Array<[RegExp, KnowledgeHit[]]> = [
  [/escrow/i, [ESCROW]],
  [/\bDOM\b|days on market/i, [DOM, DOM_METHOD, DOM_CALC]],
  [/sale.to.list|list.to.close/i, [STL_METHOD, STL_METRIC, STL_PRIMER]],
  [/columns.*california_sold/i, [COLUMNS]],
  [/HOA/i, [HOA_SCHEMA, HOA_TRESTLE]],
  [/trend/i, [TREND_METRIC, TREND_METHOD]],
  [/pasadena summary|say about pasadena/i, [SUMMARY]],
];

function result(hits: KnowledgeHit[], abstain = false): KnowledgeResult {
  return { hits, abstain, reason: abstain ? "best cosine 0.18 is under the floor 0.27" : hits[0]?.lexical ? `exact match on '${hits[0].term}'` : "best cosine clears both floors", bestCosine: hits[0]?.score ?? 0.18, sources: ["method", "metric", "primer", "schema", "summary", "trestle"], floors: { abs: 0.27, gap: 0.12, lexical_min: 0.15 }, stale: [] };
}

function stats(city: string): MarketStats {
  return {
    city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 5, activeListings: 0,
    quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 2_000_000, max: 9_000_000 },
    window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

interface Harness extends OrchestratorDeps {
  queries: Array<{ query: string; topK?: number }>;
}

function harness(): Harness {
  const queries: Harness["queries"] = [];
  const knowledge: KnowledgeFn = async (query, options) => {
    queries.push({ query, topK: options?.topK });
    const canned = CANNED.find(([re]) => re.test(query));
    return canned ? result(canned[1]) : result([], true);
  };
  return {
    queries,
    knowledge,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city) => stats(city),
      monthly: async () => [],
      trend: async () => null,
      ranking: async () => [],
      comps: async () => [], qualifiedComps: async () => [],
      knownCities: async () => KNOWN_CITIES,
    },
  };
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("knowledge agent (ADR-0008)", () => {
  test("IDX-KB-010 AC-K1/K9: 'What does DOM mean?' returns the primer's definition cited to section 8, this assistant's own count, and which one the numbers follow, with no market figures", async () => {
    const h = harness();
    const turn = await orchestrate("u", "What does DOM mean?", h);
    assert.equal(turn.interpretation.intent, "knowledge");
    assert.equal(turn.agent, "ragAgent");
    assert.deepEqual(h.queries, [{ query: "What does DOM mean?", topK: 3 }]);
    // D81: a plain answer first, then the source line naming the primer's own definition, detail after "tell me more".
    assert.match(turn.reply, /^\*Days on market\*\nDays on market \(DOM\) measures how long a home is on the market\. In this assistant's market statistics, it means the days from listing to an accepted contract; the market snapshot gives the median first, and comparison and trend lines use the average\./);
    assert.match(turn.reply, /\nSource: this assistant's rule "Days on market, as this assistant counts it"\. The Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\), defines it as: "Days from listing date to Pending or Close for a single listing period\." The numbers I quote follow this assistant's rule\./);
    assert.match(turn.reply, /Say "tell me more" for the full passage, or "why\?" for where it came from\.$/);
    assert.ok(!/cautions|minimum|fewer than 10 sales/.test(turn.reply), "sample-size rules wait for 'tell me more'");
    assert.ok(!/\$[\d,]+|\d+ days on average|closed residential sales/.test(turn.reply), "no market numbers in a definition");
    assert.equal(turn.session.discourse.focus, undefined, "a definition does not take the focus");
  });

  test("IDX-KB-011 AC-K2: 'What is a list-to-close ratio?' shows both names, this assistant's rule and the primer passage", async () => {
    const turn = await orchestrate("u", "What is a list-to-close ratio?", harness());
    assert.match(turn.reply, /the handbook calls the same figure the list-to-close ratio/);
    assert.match(turn.reply, /Source: this assistant's rule "Sale-to-list and list-to-close"\./);
    assert.match(turn.reply, /The Real Estate Data Analyst Primer, section 3 [^,]+, defines it as: /);
    assert.ok(!turn.reply.includes("metric:sale_to_list"), "chunk ids stay out of the reply");
  });

  test("IDX-KB-012 AC-K3: 'What columns are in california_sold?' lists the grouped columns from the schema source", async () => {
    const turn = await orchestrate("u", "What columns are in california_sold?", harness());
    assert.match(turn.reply, /^\*california_sold columns\*/m);
    assert.match(turn.reply, /california_sold has 46 columns: sale and listing: ListingKey \(bigint\)/);
    assert.match(turn.reply, /representation \(agents and offices\)/);
    assert.match(turn.reply, /Source: this assistant's database schema notes \(columns of california_sold\)/);
  });

  test("IDX-KB-013 AC-K4: 'which column holds the HOA fee' names the column in this project's table and the Trestle field", async () => {
    const turn = await orchestrate("u", "which column holds the HOA fee", harness());
    assert.match(turn.reply, /AssociationFee in rets_property: meaning: monthly HOA/);
    assert.match(turn.reply, /Trestle Property field list \(RESO standard\): A fee paid by the homeowner to the Home Owners Association/);
    assert.ok(!turn.reply.includes("size 14.2"), "field sizes wait for 'tell me more'");
    assert.ok(!turn.reply.includes("Where the two definitions differ"), "a column and its field are not a disagreement");
  });

  test("IDX-KB-014 AC-K5: 'how do you compute the trend' returns the method rule matching facts.ts", async () => {
    const turn = await orchestrate("u", "how do you compute the trend", harness());
    assert.match(turn.reply, /most recent complete months and the months before them/);
    assert.match(turn.reply, /It needs at least 20 sales on each side/);
    assert.match(turn.reply, /Source: this assistant's rule "Price trend"\./);
  });

  test("IDX-KB-015 AC-K6: 'what does sale-to-list mean?' after a snapshot gives the definition and the city's current value, each with its source line", async () => {
    const h = harness();
    await orchestrate("u", "how's the market in Pasadena?", h);
    const turn = await orchestrate("u", "what does sale-to-list mean?", h);
    assert.equal(turn.interpretation.intent, "mixed");
    assert.equal(turn.interpretation.secondary, "knowledge");
    assert.equal(turn.agent, "mixed");
    assert.deepEqual(h.queries.at(-1), { query: "what does sale-to-list mean?", topK: 3 });
    assert.match(turn.reply, /^\*Sale-to-list ratio\*\nThe sale-to-list ratio is each sale's closed price as a percentage of its final list price, averaged across sales/m);
    assert.doesNotMatch(turn.reply, /In this assistant's numbers/, "asked by its own name: no second name to explain");
    assert.match(turn.reply, /\*In Pasadena, sales through Aug 14, 2026\*\n\*Pasadena market snapshot\*/);
    assert.ok(!/\bnow\b/i.test(turn.reply.split("*In Pasadena")[1] ?? ""), "the figure is historical, never 'now'");
    assert.match(turn.reply, /Based on 441 closed residential sales \(sale prices, not asking prices\)/);
    assert.match(turn.reply, /Sellers got 103\.2% of list price/);
    assert.ok(!/median of \$/.test(turn.reply), "only the asked metric's figure");
    assert.equal(turn.session.discourse.focus?.kind, "market");
    assert.ok(turn.session.discourse.provenance?.some((l) => l.startsWith("This assistant's rule \"Sale-to-list and list-to-close\"")));
    assert.ok(turn.session.discourse.provenance?.some((l) => l.startsWith("Closed residential sales for Pasadena")));
  });

  test("IDX-KB-016 AC-K7: 'what did your Pasadena summary say' returns the saved summary with its generation and data-through dates and points to the live numbers", async () => {
    const turn = await orchestrate("u", "what did your Pasadena summary say", harness());
    assert.equal(turn.interpretation.intent, "knowledge", "not a recap of this conversation");
    assert.match(turn.reply, /^\*Pasadena summary \(generated 2026-11-04, sales data through 2026-08-14\)\*/m);
    assert.match(turn.reply, /From this assistant's saved market summary: Pasadena summary generated 2026-11-04, sales data through 2026-08-14\./);
    assert.match(turn.reply, /That is a saved document, not a live read\. Ask "how's the market in Pasadena\?" for the current numbers\./);
    const now = await orchestrate("u", "how's the market in Pasadena?", harness());
    assert.match(now.reply, /\*Pasadena market snapshot\*/);
  });

  test("IDX-KB-017 AC-K8: a question the sources do not cover gets the not-covered reply, never a guess", async () => {
    const h = harness();
    const turn = await orchestrate("u", "define quantum entanglement", h);
    assert.equal(turn.interpretation.intent, "knowledge");
    assert.equal(turn.reply, NOT_COVERED);
    assert.equal(turn.session.discourse.turns.at(-1)?.summary, "no reference material for that question");
    const weather = await orchestrate("u", "what is the weather tomorrow", h);
    assert.equal(weather.interpretation.intent, "unknown");
    assert.match(weather.reply, /^I don't have weather information\./);
  });

  test("IDX-KB-018 AC-K10, D82: 'why?' after a definition names each source and what it contributed, without retrieval scores or chunk ids", async () => {
    const h = harness();
    await orchestrate("u", "What does DOM mean?", h);
    const why = await orchestrate("u", "why?", h);
    assert.match(why.reply, /\*Where that came from\*/);
    assert.match(why.reply, /• This assistant's rule "Days on market, as this assistant counts it": how this assistant measures it; the numbers I quote follow this rule\./);
    assert.match(why.reply, /• Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\): its own definition, given for comparison\./);
    assert.doesNotMatch(why.reply, /cosine|floors|lexical|primer:8:|metric:dom|Knowledge index/, "diagnostics stay in the turn log");
    assert.ok(!why.reply.includes("Days from listing date"), "why? shows ids and sources, not the passages again");
  });

  test("IDX-KB-019 AC-K12: the turn record carries the chunk ids and scores but never the question or chunk text", async () => {
    const turn = await orchestrate("u", "What does DOM mean?", harness());
    const call = turn.trace.tools?.find((t) => t.name === "knowledge_search");
    assert.ok(call, "the retrieval is traced");
    assert.deepEqual(call?.args, { topK: 3 });
    assert.deepEqual(call?.result, { abstain: false, chunks: ["primer:8:row-dom", "method:days-on-market-as-this-assistant-counts-it", "primer:8:how-it-is-calculated"], scores: [0.49, 0.35, 0.53], stale: 0 });
    const record = JSON.stringify(turn.trace);
    assert.ok(!record.includes("What does DOM"));
    assert.ok(!record.includes("DOM mean"));
    assert.ok(!record.includes("Days on Market."));
    assert.equal(turn.trace.agent, "ragAgent");
  });

  test("IDX-KB-01A 'what does that mean?' resolves to the metric just quoted, or asks which term when nothing is in focus", async () => {
    const h = harness();
    const cold = await orchestrate("u", "what does that mean?", h);
    assert.equal(cold.interpretation.intent, "knowledge");
    assert.match(cold.reply, /^Which term do you mean\? For example median sale price, average sale price, price per square foot, days on market, sale-to-list ratio, price trend, or a field like AssociationFee\.$/);
    assert.equal(h.queries.length, 0);
    await orchestrate("u", "days on market in Pasadena", h);
    const warm = await orchestrate("u", "what does that mean?", h);
    assert.equal(warm.interpretation.knowledge?.deictic, true);
    assert.equal(h.queries.at(-1)?.query, "what does days on market mean");
    assert.match(warm.reply, /^\*Days on market\*/m);
  });

  test("IDX-KB-01B the retriever's JSON parses into hits, abstention, floors, and freshness; a stale index is named in the provenance, not the answer (D143)", () => {
    const parsed = parseKnowledgeJsonForTests('{"query":"x","abstain":false,"reason":"exact match on \'DOM\'","best_cosine":0.49,"sources":["primer"],"floors":{"abs":0.27},"stale":["method: knowledge/method.md changed after the chunks were built"],"results":[{"chunk_id":"primer:8:row-dom","source":"primer","title":"Real Estate Data Analyst Primer","section":"section 8","term":"DOM","text":"DOM: Days on Market.","aliases":["days on market"],"meta":{},"score":0.4858,"lexical":1.0},{"text":"no id"}]}');
    assert.equal(parsed.hits.length, 1);
    assert.deepEqual([parsed.hits[0]?.chunkId, parsed.hits[0]?.aliases, parsed.bestCosine, parsed.stale.length], ["primer:8:row-dom", ["days on market"], 0.49, 1]);
    const { text, shown } = formatKnowledgeReply(parsed);
    assert.doesNotMatch(text, /older than its sources/);
    assert.ok(knowledgeProvenance("x", parsed, shown).some((line) => /older than its sources/.test(line)), "still said under \"why?\" and in the web's source disclosure");
    assert.equal(shown.length, 1);
    assert.equal(companionOf([STL_METHOD, STL_METRIC, STL_PRIMER])?.chunkId, STL_PRIMER.chunkId, "a document passage is preferred next to this assistant's own rule");
    assert.equal(companionOf([TREND_METRIC, TREND_METHOD])?.chunkId, TREND_METHOD.chunkId, "else any other source the question named");
    assert.equal(companionOf([COLUMNS]), undefined);
  });
});

describe("knowledge agent: the review round of 2026-11-04", () => {
  test("IDX-KB-040 the definition-plus-figure header names the data date, the market half's own question survives, and the model never replaces the reply", async () => {
    const { installNarrators } = await import("../../src/llm/narrators.js");
    const { useNarrator } = await import("../../src/llm/narrative.js");
    const { StubLlm } = await import("../../src/llm/stub.js");
    const h = harness();
    installNarrators();
    try {
      const llm = new StubLlm({ text: ["*Pasadena is a seller's market.* Model text that must not be shown."] });
      await orchestrate("u", "how's the market in Pasadena?", { ...h, llm: new StubLlm({ text: ["ignored"] }) });
      const turn = await orchestrate("u", "what does sale-to-list mean?", { ...h, llm });
      assert.equal(turn.agent, "mixed");
      assert.match(turn.reply, /\*In Pasadena, sales through Aug 14, 2026\*/);
      assert.match(turn.reply, /Source: this assistant's rule "Sale-to-list and list-to-close"\./);
      assert.ok(!turn.reply.includes("Model text"), "the definition and its sources are kept");
      assert.equal(llm.calls.length, 0, "no narration call for a definition plus figure");
      assert.equal(turn.trace.llm, undefined);
    } finally {
      useNarrator(null);
    }
    // No city anywhere: the market half asks which city, and that question stays pending.
    const cold = await orchestrate("v", "what is DOM in Fresno?", harness());
    assert.equal(cold.interpretation.intent, "knowledge", "an unknown city is not a figure to pair");
  });

  test("IDX-KB-041 a retriever that cannot run gives the unavailable reply, not 'not covered', and the trace carries a code only", async () => {
    const { unavailable } = await import("../../src/agents/knowledge/python-bridge.js");
    const { UNAVAILABLE } = await import("../../src/agents/knowledge/agent.js");
    const h = harness();
    h.knowledge = async () => unavailable("timeout");
    const turn = await orchestrate("u", "What does DOM mean?", h);
    assert.equal(turn.reply, UNAVAILABLE);
    assert.ok(!turn.reply.includes("reference material, so I won't guess"), "unavailable is not 'no'");
    assert.equal(turn.session.discourse.turns.at(-1)?.summary, "reference material unavailable");
    assert.deepEqual(turn.trace.tools?.[0]?.result, { abstain: true, chunks: [], scores: [], stale: 0 });
    // The mixed path keeps the market figure when the definition is unavailable.
    await orchestrate("w", "how's the market in Pasadena?", h);
    const mixed = await orchestrate("w", "what does sale-to-list mean?", h);
    assert.match(mixed.reply, /^My reference material isn't available right now/);
    assert.match(mixed.reply, /Sellers got 103\.2% of list price/);
  });

  test("IDX-KB-042 the real bridge never throws or logs the question when the Python side fails", async () => {
    const { runKnowledgeSearch } = await import("../../src/agents/knowledge/python-bridge.js");
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    const previous = process.env.IDX_PYTHON;
    process.env.IDX_PYTHON = "/usr/bin/false";
    try {
      const result = await runKnowledgeSearch("What does 42 Ocean Ave mean? call 310-555-0142", { topK: 3 });
      assert.equal(result.abstain, true);
      assert.equal(result.error, "exit 1");
      assert.equal(result.hits.length, 0);
    } finally {
      console.error = original;
      if (previous === undefined) delete process.env.IDX_PYTHON;
      else process.env.IDX_PYTHON = previous;
    }
    assert.deepEqual(logged, ["knowledge: retriever unavailable (exit 1)"]);
  });

  test("IDX-KB-043 a saved-summary reply is an excerpt with a pointer to the whole analysis, makes the city the subject, and 'and now?' gives the live snapshot", async () => {
    const { excerpt, SUMMARY_EXCERPT_WORDS } = await import("../../src/agents/knowledge/agent.js");
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i + 1} of the saved analysis is here.`).join(" ");
    const cut = excerpt(long);
    assert.ok(cut.truncated);
    assert.ok(cut.text.split(/\s+/).length <= SUMMARY_EXCERPT_WORDS + 12, "cut at the sentence after the limit");
    assert.deepEqual(excerpt("Short. Text."), { text: "Short. Text.", truncated: false });
    const h = harness();
    const turn = await orchestrate("u", "what did your Pasadena summary say", h);
    assert.match(turn.reply, /Ask "the full analysis for Pasadena" for the whole picture\./);
    assert.equal(turn.session.discourse.focus?.kind, "market");
    assert.equal(turn.session.discourse.focus?.city, "Pasadena");
    const now = await orchestrate("u", "and now?", h);
    assert.equal(now.interpretation.intent, "market");
    assert.match(now.reply, /^\*Pasadena market snapshot\*/);
    assert.match(now.reply, /historical data through Aug 14, 2026/);
  });

  test("IDX-KB-044 AC-K9 on the mixed path: a metric's own rule is fetched when the retriever ranked only documents", async () => {
    const h = harness();
    const calls: Array<{ query: string; sources?: readonly string[] }> = [];
    h.knowledge = async (query, options) => {
      calls.push({ query, sources: options?.sources });
      if (options?.sources?.includes("method")) return result([DOM_METHOD]);
      return result([DOM, DOM_CALC, hit("primer:8:days-on-market-dom", "primer", "Days on Market (DOM)", "Days on Market is one of the most widely used metrics.", { section: "section 8 Days on Market (DOM)", score: 0.42 })]);
    };
    const turn = await orchestrate("u", "what is DOM in Irvine?", h);
    assert.equal(turn.interpretation.intent, "mixed");
    assert.deepEqual(calls.map((c) => c.sources ?? null), [null, ["method", "metric"]]);
    assert.match(turn.reply, /Source: this assistant's rule "Days on market, as this assistant counts it"\. The Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\), defines it as: /);
    assert.match(turn.reply, /The numbers I quote follow this assistant's rule\./);
    assert.match(turn.reply, /\*In Irvine, sales through Aug 14, 2026\*/);
    assert.match(turn.reply, /They took 34 days on average to go under contract/);
    assert.equal(turn.trace.tools?.filter((t) => t.name === "knowledge_search").length, 2);
  });

  test("IDX-KB-045 a model-classified knowledge intent carries the question, and a mixed reading with no city becomes a plain definition", async () => {
    const { classifyWithLlm } = await import("../../src/llm/intent.js");
    const { StubLlm } = await import("../../src/llm/stub.js");
    const { freshSession } = await import("../../src/memory/session.js");
    const { emptyInterpretation } = await import("../../src/nlu/interpretation.js");
    const message = "can you spell out what a list-to-close ratio is";
    const byRules = { ...emptyInterpretation(message), confidence: 0.3 };
    const plain = await classifyWithLlm(message, byRules, { session: freshSession(1000), llm: new StubLlm({ json: [{ intent: "knowledge", confidence: 0.9, reasoning: "definition" }] }) });
    assert.equal(plain.intent, "knowledge");
    assert.deepEqual(plain.knowledge, { query: message });
    const mixed = await classifyWithLlm(message, byRules, { session: freshSession(1000), llm: new StubLlm({ json: [{ intent: "mixed", secondary: "knowledge", confidence: 0.8, reasoning: "definition" }] }) });
    assert.equal(mixed.intent, "knowledge");
    assert.equal(mixed.secondary, undefined);
    assert.deepEqual(mixed.knowledge, { query: message });
    // End to end: a phrasing the rules cannot place goes to the model, and its answer reaches the retriever instead of a "which term?" question.
    const h = harness();
    const odd = "spell out what escrow means for me, please";
    const turn = await orchestrate("u", odd, { ...h, llm: new StubLlm({ json: [{ intent: "knowledge", confidence: 0.9, reasoning: "definition" }] }) });
    assert.equal(turn.interpretation.source, "llm");
    assert.deepEqual(h.queries, [{ query: odd, topK: 3 }]);
    assert.match(turn.reply, /Escrow is a neutral third-party account/);
  });
  test("IDX-KB-050 D81: 'tell me more' right after a definition shows the full passages for the same question; elsewhere it is not a definition", async () => {
    const h = harness();
    await orchestrate("u", "What does DOM mean?", h);
    const more = await orchestrate("u", "tell me more", h);
    assert.equal(more.interpretation.intent, "knowledge");
    assert.equal(more.interpretation.knowledge?.full, true);
    assert.equal(h.queries.at(-1)?.query, "What does DOM mean?");
    assert.match(more.reply, /^\*DOM\*\nDOM: Days on Market\. Days from listing date to Pending or Close/m);
    assert.match(more.reply, /From the Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\)\./);
    const other = await orchestrate("w", "tell me more", harness());
    assert.notEqual(other.interpretation.intent, "knowledge", "with no definition before it, 'tell me more' is not one");
  });

  test("IDX-KB-051 D83: the HOA column note says a missing fee is unknown, never $0", async () => {
    const turn = await orchestrate("u", "which column holds the HOA fee", harness());
    assert.match(turn.reply, /a missing fee is unknown, not \$0/);
    assert.doesNotMatch(turn.reply, /missing counts as \$0/);
  });
  test("IDX-KB-052 D85: 'enable the primer always' describes the primer and asks first; 'yes' turns it on, and definitions then come from the primer first", async () => {
    const h = harness();
    const sources: Array<readonly string[] | null> = [];
    const base = h.knowledge!;
    h.knowledge = async (query, options) => { sources.push(options?.sources ?? null); return base(query, options); };
    const offer = await orchestrate("u", "enable the primer always", h);
    assert.equal(offer.interpretation.intent, "primer");
    assert.match(offer.reply, /^\*The Real Estate Data Analyst Primer\*\nA reference guide to real-estate data, written for analysts\. Its 11 sections cover /);
    assert.match(offer.reply, /Home searches, sold homes and market figures work as before\./);
    assert.match(offer.reply, /Reply "yes" to turn it on, or "no" to leave it off\./);
    assert.equal(offer.session.prefs?.primer, undefined, "nothing changes before the yes");
    const yes = await orchestrate("u", "yes", h);
    assert.equal(yes.session.prefs?.primer, "on");
    assert.match(yes.reply, /^The primer is on\./);
    const dom = await orchestrate("u", "What does DOM mean?", h);
    assert.deepEqual(sources[0], ["primer"], "the primer is searched first");
    assert.match(dom.reply, /^\*DOM\*\nDays from listing date to Pending or Close for a single listing period\./m);
    assert.match(dom.reply, /In this assistant's numbers: /);
    assert.match(dom.reply, /Source: Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\)\./);
    const off = await orchestrate("u", "primer off", h);
    assert.equal(off.session.prefs?.primer, "off");
    assert.match(off.reply, /^The primer is off\./);
  });

  test("IDX-KB-053 D85: 'no' leaves the primer off, and a later 'yes' is not taken as an answer to an old offer", async () => {
    const h = harness();
    await orchestrate("u", "turn on the primer", h);
    const no = await orchestrate("u", "no", h);
    assert.equal(no.interpretation.primer, "decline");
    assert.equal(no.session.prefs?.primer, undefined);
    await orchestrate("v", "enable the primer", h);
    await orchestrate("v", "what does DOM mean?", h);
    const late = await orchestrate("v", "yes", h);
    assert.notEqual(late.interpretation.intent, "primer", "the offer lasts one message");
    assert.equal(late.session.prefs?.primer, undefined);
  });

  test("IDX-KB-054 D84: with 'Ask the primer' selected, questions are answered from the primer only, and an uncovered one says so instead of searching homes", async () => {
    const h = harness();
    const sources: Array<readonly string[] | null> = [];
    const base = h.knowledge!;
    h.knowledge = async (query, options) => { sources.push(options?.sources ?? null); return base(query, options); };
    let searched = 0;
    h.search = async () => { searched += 1; return { listings: [], page: 1, limit: 5 }; };
    const dom = await orchestrate("u", "What does DOM mean?", { ...h, primerOnly: true });
    assert.equal(dom.interpretation.knowledge?.strict, true);
    assert.deepEqual(sources[0], ["primer"]);
    assert.match(dom.reply, /Source: Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\)\./);
    const homes = await orchestrate("u", "homes in Irvine under 900k", { ...h, primerOnly: true });
    assert.equal(homes.reply, PRIMER_NOT_COVERED);
    assert.equal(searched, 0, "no home search with the primer selected");
    const why = await orchestrate("u", "why?", { ...h, primerOnly: true });
    assert.equal(why.interpretation.intent, "explain", "'why?' still explains");
    await orchestrate("u", "What does DOM mean?", { ...h, primerOnly: true });
    const moreCleared = await orchestrate("u", "tell me more", h);
    assert.equal(moreCleared.interpretation.knowledge?.sources, undefined, "after Clear, 'tell me more' searches every source");
    const moreKept = await orchestrate("u", "tell me more", { ...h, primerOnly: true });
    assert.deepEqual(moreKept.interpretation.knowledge?.sources, ["primer"], "with the primer still selected, it stays primer-only");
    const cleared = await orchestrate("u", "homes in Irvine under 900k", h);
    assert.notEqual(cleared.interpretation.intent, "knowledge", "cleared: a search again");
  });
  test("IDX-KB-055 review of D81: a bare 'more' after a definition pages the homes on screen; 'tell me more' still gives the passages", async () => {
    const h = harness();
    const home = { listingId: "1", displayId: "1", address: "1 Test Ave", city: "Pasadena", zip: null, type: "SingleFamilyResidence", price: 900_000, beds: 3, baths: 2, sqft: 1500, hoa: null, hasHoa: null, pool: false, view: false, garage: null, stories: null, daysOnMarket: 10, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null, photoCount: 0 };
    h.search = async (_f, o) => ({ listings: [home], page: o?.page ?? 1, limit: 5 });
    // No database: the sale lookup for the cards is stubbed too, so the test neither needs MySQL nor leaves a pool open.
    h.lastSales = async () => new Map();
    await orchestrate("u", "homes in Pasadena under 2m", h);
    await orchestrate("u", "What does DOM mean?", h);
    const more = await orchestrate("u", "more", h);
    assert.notEqual(more.interpretation.intent, "knowledge", "homes are on screen: 'more' pages them");
    await orchestrate("u", "What does DOM mean?", h);
    const tell = await orchestrate("u", "tell me more", h);
    assert.equal(tell.interpretation.knowledge?.full, true);
  });

  test("IDX-KB-056 review of D85: only a plain yes answers the primer offer; 'show me' is left for the question still open", async () => {
    const h = harness();
    await orchestrate("u", "enable the primer", h);
    const showMe = await orchestrate("u", "show me", h);
    assert.notEqual(showMe.interpretation.intent, "primer");
    assert.equal(showMe.session.prefs?.primer, undefined);
    await orchestrate("u", "enable the primer", h);
    const sure = await orchestrate("u", "sure", h);
    assert.equal(sure.session.prefs?.primer, "on");
  });
});

describe("knowledge answers: follow-ups and freshness (chat UX refresh D139, D140, D143)", () => {
  test("IDX-KB-057 a first definition has no welcome and one closing hint, which the web shows as a 'Tell me more' button; a stale index stays out of the answer", async () => {
    const h = harness();
    const first = await orchestrate("u", "What does days on market mean?", h);
    assert.equal(first.welcome, undefined, "AC-C1");
    assert.equal((first.reply.match(/Say "/g) ?? []).length, 1, "AC-C7: one hint line on WhatsApp");
    assert.match(first.reply, /\n\nSay "tell me more" for the full passage, or "why\?" for where it came from\.$/);
    assert.deepEqual(first.followUp?.actions, [{ label: "Tell me more", message: "tell me more" }]);
    const web = toWebReply(first);
    assert.doesNotMatch(web.text, /Say "/, "AC-C7: no typed hint on the web");
    assert.deepEqual(web.actions, [{ label: "Tell me more", message: "tell me more" }]);
    const more = await orchestrate("u", "tell me more", h);
    assert.equal((more.reply.match(/Say "/g) ?? []).length, 1);
    assert.equal(toWebReply(more).actions, undefined, "'why?' is the web's source disclosure, not a button");
    assert.doesNotMatch(toWebReply(more).text, /Say "/);
    const staleIndex: Harness = { ...harness(), knowledge: async () => ({ ...result([DOM, DOM_METHOD]), stale: ["method: knowledge/method.md changed after the chunks were built"] }) };
    const old = await orchestrate("s", "What does DOM mean?", staleIndex);
    assert.doesNotMatch(old.reply, /older than its sources/, "AC-C6");
    assert.ok(old.provenance.some((line) => /older than its sources/.test(line)), "AC-C6: still in the provenance");
  });
});
