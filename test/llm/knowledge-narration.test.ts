// The grounded rewrite of a knowledge reply (ADR-0008, D19-A, slice S6): sent only when every
// sentence cites a passage and every number appears in one; otherwise the template is sent.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import type { KnowledgeFn, KnowledgeHit } from "../../src/agents/knowledge/python-bridge.js";
import { checkCitations, narrateKnowledge, wordCount, type KnowledgeFacts } from "../../src/llm/knowledge-narrator.js";
import { useNarrator } from "../../src/llm/narrative.js";
import { installNarrators } from "../../src/llm/narrators.js";
import { StubLlm } from "../../src/llm/stub.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "../orchestrator/router.test.js";

function hit(chunkId: string, source: string, title: string, section: string, term: string, text: string, score: number, lexical = 0): KnowledgeHit {
  return { chunkId, source, title, section, term, text, aliases: [], meta: {}, score, lexical };
}

const HITS = [
  hit("primer:8:row-dom", "primer", "Real Estate Data Analyst Primer", "section 8 Days on Market (DOM)", "DOM", "DOM: Days on Market. Days from listing date to Pending or Close for a single listing period", 0.49, 1),
  hit("method:days-on-market-as-this-assistant-counts-it", "method", "How this assistant computes its market numbers", "Days on market, as this assistant counts it", "Days on market, as this assistant counts it", "This assistant's days on market is the average of the feed's DaysOnMarket column over closed sales, which counts listing to accepted contract. Quoted without a caution only with at least 5 sales.", 0.35, 0.95),
  hit("primer:8:how-to-interpret-dom", "primer", "Real Estate Data Analyst Primer", "section 8 Days on Market (DOM), How to Interpret DOM", "How to Interpret DOM", "Very Low: 1-7 days: Extremely competitive. High: 60+ days: Weak demand.", 0.45),
];
const FACTS: KnowledgeFacts = { kind: "knowledge", query: "What does DOM mean?", hits: HITS, shown: ["primer:8:row-dom", "method:days-on-market-as-this-assistant-counts-it"], abstain: false };
const TEMPLATE = "*DOM*\nDOM: Days on Market...";

describe("knowledge narration with citation grounding", () => {
  test("IDX-KB-030 every sentence must end with a citation of an existing passage", () => {
    assert.deepEqual(checkCitations("DOM is days on market [1]. This assistant counts listing to contract [2].", 3), { ok: true, uncited: [], uncitedAt: [], sentences: 2, cited: [1, 2] });
    assert.deepEqual(checkCitations("DOM is days on market [1][3]. Sixty days is high [3].", 3), { ok: true, uncited: [], uncitedAt: [], sentences: 2, cited: [1, 3] });
    const missing = checkCitations("DOM is days on market [1]. It is widely used.", 3);
    assert.deepEqual([missing.ok, missing.uncited, missing.uncitedAt], [false, ["It is widely used."], [2]]);
    const outside = checkCitations("DOM is days on market [4].", 3);
    assert.equal(outside.ok, false);
    assert.equal(checkCitations("", 3).ok, false);
    assert.equal(wordCount("DOM is days on market [1]. Short [2]."), 6);
  });

  test("IDX-KB-031 a cited, grounded rewrite replaces the template and lists the cited sources", async () => {
    const llm = new StubLlm({ text: ["DOM means days on market: the days from the listing date to pending or close for one listing period [1]. This assistant counts listing to accepted contract, averaged over closed sales [2]. Where the two differ, its numbers follow its own rule [2]."] });
    const outcome = await narrateKnowledge(TEMPLATE, FACTS, llm);
    assert.equal(outcome.outcome, "narrated");
    assert.match(outcome.text, /^DOM means days on market/);
    assert.match(outcome.text, /\n\[1\] From the Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\)\.\n\[2\] How this assistant computes it \(its rule "Days on market, as this assistant counts it"\)\./);
    // D139: the follow-up hint is the agent's, appended by the orchestrator after narration; the rewrite carries none.
    assert.doesNotMatch(outcome.text, /Say "/);
    assert.deepEqual(outcome.usage, { calls: 1, inputTokens: 100, outputTokens: 20 });
    assert.match(llm.calls[0]?.system ?? "", /Answer using\nonly the context below/);
    assert.match(llm.calls[0]?.user ?? "", /\[1\] Real Estate Data Analyst Primer, section 8 Days on Market \(DOM\): DOM: Days on Market\./);
    assert.match(llm.calls[0]?.user ?? "", /QUESTION: What does DOM mean\?$/);
  });

  test("IDX-KB-032 an uncited sentence, a foreign number, an over-long answer, or 'not in the passages' sends the template", async () => {
    const cases: Array<[string, RegExp]> = [
      ["DOM is days on market [1]. Most agents quote it daily.", /^uncited sentence 2 of 2$/],
      ["DOM is days on market [1]. Anything over 45 days is slow [3].", /^ungrounded numbers \(1\)$/],
      [`${"DOM is days on market [1]. ".repeat(30)}`, /words, over the limit/],
      ["NOT IN THE PASSAGES", /no answer in the passages/],
    ];
    for (const [text, reason] of cases) {
      const outcome = await narrateKnowledge(TEMPLATE, FACTS, new StubLlm({ text: [text] }));
      assert.equal(outcome.outcome, "template", text.slice(0, 40));
      assert.equal(outcome.text, TEMPLATE);
      assert.match(outcome.reason ?? "", reason);
    }
    // Numbers that appear in a passage pass: "1-7 days" and "60+ days" are in passage 3.
    const grounded = await narrateKnowledge(TEMPLATE, FACTS, new StubLlm({ text: ["Under 7 days is extremely competitive and over 60 days is weak demand [3]."] }));
    assert.equal(grounded.outcome, "narrated");
  });

  describe("end to end", () => {
    beforeEach(() => useSessionStore(new MemorySessionStore()));
    afterEach(() => useNarrator(null));

    test("IDX-KB-033 with the narrators installed, a knowledge reply is rewritten and a market reply still goes to the market narrator; a definition-plus-figure reply stays the template", async () => {
      installNarrators();
      const knowledge: KnowledgeFn = async () => ({ hits: HITS, abstain: false, reason: "exact match on 'DOM'", bestCosine: 0.49, sources: ["primer"], floors: { abs: 0.27 }, stale: [] });
      const llm = new StubLlm({ text: ["DOM is the days from listing to pending or close [1]. This assistant counts listing to accepted contract [2]."] });
      const turn = await orchestrate("u", "What does DOM mean?", { knowledge, llm, knownCities: async () => KNOWN_CITIES });
      assert.equal(turn.agent, "ragAgent");
      assert.match(turn.reply, /^DOM is the days from listing to pending or close \[1\]/);
      assert.match(turn.reply, /\[2\] How this assistant computes it/);
      assert.deepEqual(turn.trace.llm, { calls: 1, inputTokens: 100, outputTokens: 20 });
      assert.equal(llm.calls.length, 1);
      // The abstention reply is never rewritten.
      const none = await orchestrate("u", "define quantum entanglement", { knowledge: async () => ({ hits: [], abstain: true, reason: "under the floor", bestCosine: 0.1, sources: [], floors: {}, stale: [] }), llm, knownCities: async () => KNOWN_CITIES });
      assert.match(none.reply, /I don't have that in my reference material/);
      assert.equal(llm.calls.length, 1);
    });
  });
});

describe("knowledge narration: the review round of 2026-11-04", () => {
  test("IDX-KB-046 the saved-document line survives a rewrite, the stale note stays out of it (D143), and the fallback log carries codes only", async () => {
    const summary = hit("summary:pasadena-2026-11-04", "summary", "This assistant's saved market summary", "Pasadena summary generated 2026-11-04, sales data through 2026-08-14", "Pasadena summary", "Pasadena sold for a median of $1,298,000 in 441 sales.", 0.57, 1);
    const facts: KnowledgeFacts = { kind: "knowledge", query: "what did your Pasadena summary say", hits: [summary], shown: [summary.chunkId], abstain: false, stale: ["schema_doc: docs/data-schema.md changed after the chunks were built"] };
    const narrated = await narrateKnowledge("template", facts, new StubLlm({ text: ["Pasadena's median was $1,298,000 across 441 sales [1]."] }));
    assert.equal(narrated.outcome, "narrated");
    assert.match(narrated.text, /\[1\] From this assistant's saved market summary: Pasadena summary generated 2026-11-04, sales data through 2026-08-14\./);
    assert.match(narrated.text, /That is a saved document, not a live read\. Ask "how's the market in Pasadena\?" for the current numbers\./);
    assert.doesNotMatch(narrated.text, /older than its sources/, "D143: the stale notice is in the provenance, not the answer");
    assert.doesNotMatch(narrated.text, /Say "/);
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    try {
      await narrateKnowledge("template", FACTS, new StubLlm({ text: ["DOM is days on market [1]. My number is 310-555-0142 and 42 Ocean Ave."] }));
      await narrateKnowledge("template", FACTS, new StubLlm({ text: ["Call 310-555-0142 about 42 Ocean Ave [1]."] }));
    } finally {
      console.error = original;
    }
    assert.equal(logged[0], "knowledge narrative: template sent instead (uncited sentence 2 of 2)");
    assert.match(logged[1] ?? "", /^knowledge narrative: template sent instead \(ungrounded numbers \(\d+\)\)$/);
    assert.ok(!logged.join(" ").includes("310-555") && !logged.join(" ").includes("Ocean Ave"), "no sentence text in the log");
  });
});
