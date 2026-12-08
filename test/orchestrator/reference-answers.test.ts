// Issues-2 parity, slice R2 (docs/plans/issues-2-parity-plan.md, AC-R1 to AC-R7): every answer from the reference
// material carries one view, the lesson card, whatever the phrasing, the primer setting or the follow-up. The
// retriever is replaced by passages read from the real chunk files, in the orders the live retriever returned on
// 2026-12-03 ("what is DOM?" ranks the primer's row first; "what does days on market mean?" ranks this assistant's
// metric first), so the matrix covers both orders the owner saw.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, test } from "node:test";

import type { KnowledgeFn, KnowledgeHit, KnowledgeResult } from "../../src/agents/knowledge/python-bridge.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";
import { LESSONS, lessonForChunk } from "../../src/presentation/primer-lessons.js";
import type { ReferenceAnswerView } from "../../src/presentation/reply-view.js";
import { toWebReply } from "../../src/channels/web/server.js";
import { NOT_COVERED, PRIMER_NOT_COVERED, UNAVAILABLE } from "../../src/agents/knowledge/agent.js";
import { KNOWN_CITIES } from "./router.test.js";
import { toView } from "../../web/src/view-check.js";
import { loadChats, saveChats } from "../../web/src/store.js";
import type { ReferenceAnswerView as WebReferenceAnswerView } from "../../web/src/types.js";

const CHUNKS = new Map<string, KnowledgeHit>();
for (const file of ["primer", "method", "trestle", "schema", "summaries"]) {
  const path = fileURLToPath(new URL(`../../knowledge/chunks/${file}.jsonl`, import.meta.url));
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const c = JSON.parse(line) as Record<string, unknown>;
    CHUNKS.set(String(c.chunk_id), {
      chunkId: String(c.chunk_id), source: String(c.source), title: String(c.title), section: String(c.section ?? ""), term: String(c.term ?? ""),
      text: String(c.text), aliases: [], meta: {}, score: 0.6, lexical: 1,
    });
  }
}
const chunk = (id: string): KnowledgeHit => {
  const hit = CHUNKS.get(id);
  assert.ok(hit, `chunk ${id} exists`);
  return hit;
};
const primerOf = (section: number) => [...CHUNKS.values()].filter((h) => h.chunkId.startsWith(`primer:${section}:`));

function result(hits: KnowledgeHit[], abstain = false): KnowledgeResult {
  return { hits, abstain, reason: "", bestCosine: hits[0]?.score ?? 0.1, sources: [], floors: { abs: 0.27, gap: 0.12, lexical_min: 0.15 }, stale: [] };
}

type Ranker = (query: string, sources?: readonly string[]) => KnowledgeHit[];

/** A retriever over the real chunks: `rank` orders the passages; a source filter keeps only those sources. */
function harness(rank: Ranker, extra: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
  const knowledge: KnowledgeFn = async (query, options) => {
    const sources = options?.sources;
    const hits = rank(query, sources).filter((h) => !sources || sources.includes(h.source)).slice(0, options?.topK ?? 3);
    return result(hits, hits.length === 0);
  };
  return { knowledge, knownCities: async () => KNOWN_CITIES, asOf: async () => "2026-04-28", ...extra };
}

const DOM_RANK: Ranker = (q, sources) => {
  if (sources?.every((s) => s === "method" || s === "metric")) return [chunk("metric:dom")];
  // The live orders: an acronym question ranks the primer's row first; the spelled-out name ranks this assistant's metric first.
  return /days on market/i.test(q)
    ? [chunk("metric:dom"), chunk("method:days-on-market-as-this-assistant-counts-it"), chunk("primer:8:row-dom"), chunk("primer:8:how-it-is-calculated")]
    : [chunk("primer:8:row-dom"), chunk("primer:8:how-it-is-calculated"), chunk("primer:8:days-on-market-dom"), chunk("metric:dom")];
};

/** Issues-3 D197: closed sales for the definition-plus-figure card, so the fixture's figure block is the server's. */
const FIGURE_MARKET: OrchestratorDeps["market"] = {
  dataThrough: async () => "2026-08-14",
  stats: async (city) => ({
    city, group: null, soldCount: 794, avgClosePrice: 1_749_742, avgPricePerSqft: 812, avgDaysOnMarket: 38, medianDaysOnMarket: 23, listToClosePct: 98, overAskingPct: 17,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-13", monthsCovered: 5, activeListings: 0,
    quantiles: { min: 400_000, p25: 1_100_000, p50: 1_486_500, p75: 2_100_000, max: 9_000_000 },
    window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  }),
  monthly: async () => [],
  trend: async () => null,
  ranking: async () => [],
  comps: async () => [],
  qualifiedComps: async () => [],
  knownCities: async () => KNOWN_CITIES,
};

const view = (turn: TurnResult): ReferenceAnswerView => {
  assert.equal(turn.view?.kind, "referenceAnswer", `"${turn.reply.slice(0, 60)}" carries the lesson card`);
  return turn.view as ReferenceAnswerView;
};

const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").replace(/\s+/g, " ").trim();
const LESSON_TEXT = norm(JSON.stringify(LESSONS));

/** Risk check of the plan: what the card says is in the reply text, or is the Guides lesson's own content. */
function assertGrounded(turn: TurnResult): void {
  const v = view(turn);
  const said = norm(turn.reply);
  const inText = (s: string, what: string) => assert.ok(said.includes(norm(s)), `${what} is in the text: "${s.slice(0, 80)}"`);
  const inTextOrLesson = (s: string, what: string) => assert.ok(said.includes(norm(s)) || LESSON_TEXT.includes(norm(s)), `${what} is in the text or the lesson: "${s.slice(0, 80)}"`);
  if (v.lead) inText(v.lead, "the lead");
  for (const p of v.passages) {
    for (const para of p.paragraphs) inText(para, "a passage paragraph");
    for (const item of p.items ?? []) inText(item.text, "a passage item");
  }
  for (const card of v.cards ?? []) inText(card.definition, `the ${card.name} card`);
  // A call-out repeats a line of the text, or is the lesson's own note or "In this assistant's numbers" block.
  for (const c of v.callouts) inTextOrLesson(c.text, `the "${c.label}" call-out`);
  if (v.takeaway) assert.ok(LESSON_TEXT.includes(norm(v.takeaway)), "the takeaway is the lesson's");
  if (v.visual?.kind === "flow") for (const s of v.visual.steps) assert.ok(LESSON_TEXT.includes(norm(s)));
  if (v.visual?.kind === "table") for (const r of v.visual.rows) assert.ok(LESSON_TEXT.includes(norm(r[2])));
}

async function primerOn(user: string, deps: OrchestratorDeps): Promise<void> {
  await orchestrate(user, "enable the primer", deps);
  const on = await orchestrate(user, "yes", deps);
  assert.equal(on.session.prefs?.primer, "on");
}

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("Issues-2 R2: one lesson card for every reference answer", () => {
  test("IDX-KB-063 AC-R1: every phrasing of DOM, with the primer off, on, or selected, gets the same lesson card: Lesson 08, 'Days on market', both definitions side by side", async () => {
    const forms = ["what is DOM?", "what does DOM mean?", "What does days on market mean?", "what is days on market?", "define days on market", "explain DOM"];
    const modes = ["off", "on", "selected"] as const;
    for (const mode of modes) {
      for (const [i, form] of forms.entries()) {
        const user = `${mode}-${i}`;
        const deps = harness(DOM_RANK, mode === "selected" ? { primerOnly: true } : {});
        if (mode === "on") await primerOn(user, deps);
        const turn = await orchestrate(user, form, deps);
        const v = view(turn);
        const where = `${mode} "${form}"`;
        assert.equal(v.origin, "primer", where);
        assert.equal(v.title, "Days on market", where);
        assert.equal(v.header, "Lesson 08 of 11 · Real Estate Data Analyst Primer", where);
        assert.equal(v.badge, "Reference guide", `${where}: D167, never "verified"`);
        assert.deepEqual([v.lesson?.number, v.lesson?.slug, v.lesson?.next?.ask], [8, "days-on-market", "What are the property types?"], where);
        assert.ok(v.compare, `${where}: this assistant's rule beside the primer's definition (D164)`);
        assert.equal(v.compare?.order, mode === "off" ? "assistant-first" : "document-first", where);
        assert.equal(v.visual?.kind, "table", `${where}: the lesson's DOM/CDOM table`);
        assert.equal(v.takeaway, LESSONS[7]!.takeaway, where);
        assertGrounded(turn);
        assert.deepEqual(toWebReply(turn).view, v, `${where}: the view reaches the web reply`);
      }
    }
  });

  test("IDX-KB-064 AC-R2: each Guides lesson's question, asked with the primer selected, draws that lesson's card; typed lesson 04 answers from the primer, not a Trestle field", async () => {
    const asks = new Map(LESSONS.map((l) => [l.ask, l.primerSection]));
    const rank: Ranker = (q) => primerOf(asks.get(q) ?? 0);
    for (const lesson of LESSONS) {
      const turn = await orchestrate(`l${lesson.number}`, lesson.ask, harness(rank, { primerOnly: true }));
      const v = view(turn);
      assert.equal(v.lesson?.number, lesson.number, `lesson ${lesson.number} "${lesson.ask}"`);
      assert.equal(v.header, `Lesson ${String(lesson.number).padStart(2, "0")} of 11 · Real Estate Data Analyst Primer`);
      assert.equal(v.lesson?.next?.ask, LESSONS.find((l) => l.number === lesson.number + 1)?.ask);
      assert.ok(v.title.length > 0);
      assertGrounded(turn);
    }
    // Primer off, typed: the live retriever ranks two Trestle commission fields first for this question.
    const trestleFirst: Ranker = (_q, sources) =>
      sources?.includes("primer") && sources.length === 1 ? primerOf(4) : [chunk("trestle:DualOrVariableRateCommissionYN"), chunk("trestle:SubAgencyCompensation"), ...primerOf(4)];
    const typed = await orchestrate("typed", "Explain the commission structure and agent fields", harness(trestleFirst));
    assert.equal(view(typed).lesson?.number, 4);
    assert.match(typed.reply, /^\*Commission Structure and Agent Fields\*/);
  });

  test("IDX-KB-065 AC-R3: the lesson's stepper or table is in the answer: lesson 02 marks its stage, 03 the two prices, 07 the statuses, 10 the workflow, 09 one card per type", async () => {
    const cases: Array<[string, string[], (v: ReferenceAnswerView) => void]> = [
      ["What is escrow?", ["primer:2:stage-3-purchase-agreement-escrow", "primer:2:the-transaction-lifecycle"], (v) => {
        assert.deepEqual(v.visual, { kind: "flow", steps: ["Listing", "Preapproval and offers", "Purchase agreement and escrow", "Close"], current: 2 });
        assert.ok(v.callouts.some((c) => c.label === "When deals fall through"), "the stage's own note");
      }],
      ["What is List Price vs. Close Price?", ["primer:3:list-price-vs-close-price-why-the-difference-matters-2", "primer:3:row-listprice"], (v) => {
        assert.equal(v.visual?.kind, "table");
        if (v.visual?.kind === "table") assert.deepEqual(v.visual.rows.map((r) => r[0]), ["ListPrice", "ClosePrice"]);
      }],
      ["What does Pending mean?", ["primer:7:row-pending", "primer:7:mls-status-codes"], (v) => {
        if (v.visual?.kind !== "table") return assert.fail("a table");
        assert.ok(v.visual.rows.some((r) => r[0] === "Pending"));
      }],
      ["What is the analytics workflow?", ["primer:10:the-analytics-workflow"], (v) => assert.equal(v.visual?.kind, "flow")],
    ];
    for (const [q, ids, check] of cases) {
      const turn = await orchestrate(q, q, harness(() => ids.map(chunk)));
      const v = view(turn);
      check(v);
      assertGrounded(turn);
    }
    const types = view(await orchestrate("t", "What are the main property types?", harness(() => [])));
    assert.equal(types.lesson?.number, 9);
    assert.deepEqual(types.cards?.map((c) => c.name), ["Single Family", "Condo", "Townhouse", "Multi-Family", "Manufactured"]);
    assert.equal(types.visual, undefined, "the cards are the lesson's table");
    const pair = view(await orchestrate("p", "What's the difference between a condo and a townhouse?", harness(() => [chunk("primer:9:row-townhouse"), chunk("primer:9:row-condo")])));
    assert.deepEqual([pair.title, pair.cards?.map((c) => c.name), pair.lesson?.number], ["Condo vs. Townhouse", ["Condo", "Townhouse"], 9]);
  });

  test("IDX-KB-066 AC-R5: 'tell me more' is the same card marked continued, each passage under its own heading, inline bullets as items, and nothing repeats", async () => {
    const deps = harness(() => [chunk("primer:2:the-transaction-lifecycle"), chunk("primer:2:stage-3-purchase-agreement-escrow"), chunk("primer:2:stage-2-buyer-preapproval-offers")]);
    const first = await orchestrate("m", "What is the transaction lifecycle?", deps);
    assert.equal(view(first).lesson?.number, 2);
    const more = await orchestrate("m", "tell me more", deps);
    const v = view(more);
    assert.equal(v.continued, true);
    assert.equal(v.lesson?.number, 2);
    const escrow = v.passages.find((p) => /Stage 3/.test(p.heading));
    assert.ok(escrow, "the Stage 3 passage has its own heading");
    assert.ok((escrow.items ?? []).some((i) => i.term === "Inspection contingency"), "the inline bullets are items, not one paragraph");
    assertGrounded(more);
    const again = view(await orchestrate("m", "tell me more", deps));
    const before = new Set(v.passages.map((p) => p.heading));
    assert.ok(again.passages.every((p) => !before.has(p.heading)), "D142: nothing shown twice");
  });

  test("IDX-KB-067 AC-R6: Trestle fields, schema notes, this assistant's methods and saved summaries use the same card with their own header, and a summary says it is not live", async () => {
    // Issues-3 D194: a table column ("AssociationFee") is answered by exact name; a Trestle field the tables do not have
    // is still ranked, and keeps the field card.
    const field = view(await orchestrate("f", "What is AboveGradeFinishedArea?", harness(() => [chunk("trestle:AboveGradeFinishedArea")])));
    assert.deepEqual([field.origin, field.header, field.lesson], ["trestle", "Trestle Property field list (RESO standard) · AboveGradeFinishedArea", undefined]);
    const column = await orchestrate("c", "which column holds the HOA fee", harness(() => [chunk("schema:rets_property:associationfee"), chunk("trestle:AssociationFee")]));
    assert.deepEqual([view(column).origin, view(column).header], ["schema", "This assistant's database notes · table rets_property"]);
    assertGrounded(column);
    const method = view(await orchestrate("m", "How do you compute the price trend?", harness(() => [chunk("method:price-trend"), chunk("metric:trend")])));
    assert.deepEqual([method.origin, method.header], ["method", "How this assistant computes it"]);
    const summary = await orchestrate("s", "What did your Pasadena summary say?", harness(() => [chunk("summary:pasadena-2026-11-04")]));
    const s = view(summary);
    assert.equal(s.origin, "summary");
    assert.match(s.header, /^Saved market summary · Pasadena summary generated 2026-11-04, sales data through 2026-08-14 · not a live read$/);
    assert.ok(s.callouts.some((c) => c.label === "Not a live read"));
    assertGrounded(summary);
  });

  test("IDX-KB-068 AC-R7: 'not covered', 'unavailable' and 'the primer doesn't cover that' are distinct notices in the same frame", async () => {
    const none = view(await orchestrate("n", "What is a widget clause?", harness(() => [])));
    assert.deepEqual([none.origin, none.title, none.lead], ["notice", "Not in my reference material", NOT_COVERED]);
    const failing: OrchestratorDeps = { ...harness(() => []), knowledge: async () => ({ ...result([]), error: "worker down" }) };
    const down = view(await orchestrate("d", "What is escrow?", failing));
    assert.deepEqual([down.origin, down.title, down.lead], ["notice", "Reference material unavailable", UNAVAILABLE]);
    const strict = view(await orchestrate("p", "What is a widget clause?", harness(() => [], { primerOnly: true })));
    assert.deepEqual([strict.origin, strict.title, strict.lead], ["notice", "Not in the primer", PRIMER_NOT_COVERED]);
  });

  test("IDX-KB-069 the passage-to-lesson map covers every primer passage, and every listed passage exists", () => {
    const primerIds = [...CHUNKS.keys()].filter((id) => id.startsWith("primer:"));
    assert.ok(primerIds.length > 50, "the primer's chunk file is present");
    for (const id of primerIds) {
      const found = lessonForChunk(id);
      assert.ok(found, `${id} belongs to a lesson`);
      assert.equal(`primer:${found.lesson.primerSection}`, id.split(":").slice(0, 2).join(":"), `${id} is in its own section's lesson`);
    }
    for (const lesson of LESSONS) {
      for (const section of lesson.sections) {
        for (const pattern of section.chunks ?? []) {
          const slugs = primerIds.filter((id) => id.startsWith(`primer:${lesson.primerSection}:`)).map((id) => id.split(":")[2]!);
          const hit = pattern.endsWith("*") ? slugs.some((s) => s.startsWith(pattern.slice(0, -1))) : slugs.includes(pattern);
          assert.ok(hit, `lesson ${lesson.number} section ${section.id} lists "${pattern}", which is a primer passage`);
        }
      }
    }
    assert.equal(lessonForChunk("primer:2:stage-3-purchase-agreement-escrow")?.section.id, "escrow");
    assert.equal(lessonForChunk("trestle:AssociationFee"), null);
  });
});

// Issues-2 R3: the web page draws these views. The browser tests (web/test/reference-card.test.ts) open saved chats
// built from the fixture file written here, so what they draw is exactly what the server sends today.
const FIXTURES = fileURLToPath(new URL("../../web/test/fixtures/reference-views.json", import.meta.url));

async function serverViews(): Promise<Record<string, { text: string; view: ReferenceAnswerView }>> {
  const out: Record<string, { text: string; view: ReferenceAnswerView }> = {};
  const keep = (name: string, turn: TurnResult) => (out[name] = { text: turn.reply, view: view(turn) });
  keep("domOff", await orchestrate("fx1", "What does days on market mean?", harness(DOM_RANK)));
  keep("domPrimer", await orchestrate("fx2", "what is DOM?", harness(DOM_RANK, { primerOnly: true })));
  keep("escrow", await orchestrate("fx3", "What is escrow?", harness(() => ["primer:2:stage-3-purchase-agreement-escrow", "primer:2:the-transaction-lifecycle"].map(chunk))));
  const lifecycle = harness(() => [chunk("primer:2:the-transaction-lifecycle"), chunk("primer:2:stage-3-purchase-agreement-escrow"), chunk("primer:2:stage-2-buyer-preapproval-offers")]);
  await orchestrate("fx4", "What is the transaction lifecycle?", lifecycle);
  keep("more", await orchestrate("fx4", "tell me more", lifecycle));
  keep("types", await orchestrate("fx5", "What are the main property types?", harness(() => [])));
  keep("field", await orchestrate("fx6", "What is AboveGradeFinishedArea?", harness(() => [chunk("trestle:AboveGradeFinishedArea")])));
  keep("summary", await orchestrate("fx7", "What did your Pasadena summary say?", harness(() => [chunk("summary:pasadena-2026-11-04")])));
  keep("primerNotCovered", await orchestrate("fx8", "What is a widget clause?", harness(() => [], { primerOnly: true })));
  // Issues-3 D197: the city named, so the definition card carries the city's figure under it.
  keep("domIrvine", await orchestrate("fx9", "what is DOM in Irvine?", harness(DOM_RANK, { market: FIGURE_MARKET })));
  return out;
}

describe("Issues-2 R3: the web accepts the lesson card", () => {
  test("IDX-UI-056 every reference view the server builds passes the page's check unchanged, survives a saved chat, and the browser fixtures match today's server; malformed cards are dropped", async () => {
    const views = await serverViews();
    for (const [name, { view: v }] of Object.entries(views)) {
      const same: WebReferenceAnswerView = v; // the web's mirror of the type accepts the server's
      assert.deepEqual(toView(same), v, `${name}: drawn as sent`);
    }
    const values = new Map<string, string>();
    const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, val: string) => void values.set(k, val) };
    const messages = Object.entries(views).map(([name, { text, view: v }]) => ({ id: name, role: "assistant" as const, text, live: true, view: v }));
    saveChats(storage, [{ id: "c", title: "Reference", updatedAt: 1, messages }]);
    assert.deepEqual(loadChats(storage).chats[0]?.messages.map((m) => m.view), messages.map((m) => m.view), "saved chats keep the card");

    const current = JSON.stringify(views, null, 2) + "\n";
    if (process.env.UPDATE_REFERENCE_FIXTURES === "1") writeFileSync(FIXTURES, current);
    assert.equal(readFileSync(FIXTURES, "utf8"), current, "web/test/fixtures/reference-views.json is current (UPDATE_REFERENCE_FIXTURES=1 npm test rewrites it)");

    const dom = views.domOff!.view;
    const broken: unknown[] = [
      { ...dom, origin: "verified" },
      { ...dom, lesson: { ...dom.lesson, slug: "javascript:alert(1)" } },
      { ...dom, callouts: [{ label: "x", text: "y", tone: "loud" }] },
      { ...dom, visual: { kind: "flow", steps: ["a", "b"], current: 2 } },
      { ...dom, passages: Array.from({ length: 11 }, () => ({ heading: "h", paragraphs: [], source: "" })) },
      { ...dom, compare: { ...dom.compare, order: "sideways" } },
      { ...dom, cards: [] },
    ];
    for (const b of broken) assert.equal(toView(b), undefined, JSON.stringify(b).slice(0, 120));
  });
});
