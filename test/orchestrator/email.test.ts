// Email with an approval gate, in conversation (ADR-0009; docs/plans/email-summary-plan.md AC-E3 to AC-E11).
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { CLOSING_THANKS, DELIVERY_FAILED, DELIVERY_UNCONFIRMED, EMAIL_WHICH, SEND_WORD } from "../../src/agents/email/agent.js";
import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { ActiveListing, ListingDetails } from "../../src/data/listings.js";
import type { MarketStats } from "../../src/data/sold.js";
import { contentHash, MemoryOutbox, useOutbox } from "../../src/email/outbox.js";
import { approveAndSend } from "../../src/email/workflow.js";
import { useEmailTransport } from "../../src/email/send.js";
import { getSession, updateSession, MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { hashUser } from "../../src/observability/turn-log.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";
import { classifyByRules } from "../../src/orchestrator/router.js";
import { RecordingTransport } from "../email/core.test.js";
import { KNOWN_CITIES, sessionWith } from "./router.test.js";

function listing(n: number, city = "Hemet"): ActiveListing {
  return {
    listingId: String(n), displayId: `MLS${n}`, address: `${n} Sample Ave`, city, zip: null, type: "SingleFamilyResidence", price: 400_000 + n * 1_000, beds: 3, baths: 2,
    sqft: 1_500 + n, hoa: null, pool: false, view: false, daysOnMarket: 5, photoCount: 4, hasHoa: null, garage: null, stories: null, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
  };
}

function stats(city: string): MarketStats {
  return {
    city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61,
    firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 5, activeListings: 0,
    quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 2_000_000, max: 9_000_000 },
    window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
  };
}

const ADDRESS = "pat@example.com";
let transport: RecordingTransport;
let outbox: MemoryOutbox;

function harness(extra: Partial<OrchestratorDeps> = {}): OrchestratorDeps {
  const search: SearchFn = async (filters, opts) => ({ listings: [1, 2, 3].map((n) => listing(n, filters.city ?? "Hemet")), page: opts.page ?? 1, limit: opts.limit ?? 5 });
  return {
    now: () => Date.UTC(2026, 10, 19, 20, 0, 0),
    search,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
    lastSales: async () => new Map(),
    details: async (id): Promise<ListingDetails | null> => ({ ...listing(Number(id)), remarks: "A quiet home.", yearBuilt: 1990 }) as ListingDetails,
    byIds: async (ids) => ids.map((id) => listing(Number(id))),
    sold: { search: async (_f: unknown, _w: unknown, o: { page?: number; limit?: number }) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
    market: { dataThrough: async () => "2026-08-14", stats: async (city) => stats(city), monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES },
    ...extra,
  };
}

/** Runs the messages in order for one user and returns every turn. */
async function talk(user: string, messages: string[], deps: OrchestratorDeps): Promise<TurnResult[]> {
  const turns: TurnResult[] = [];
  for (const message of messages) turns.push(await orchestrate(user, message, deps));
  return turns;
}


describe("email with an approval gate", () => {
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    transport = new RecordingTransport();
    outbox = new MemoryOutbox();
    useEmailTransport(transport);
    useOutbox(outbox);
    process.env.EMAIL_USER = "assistant@example.com";
    process.env.IDX_VOICE = "off";
    delete process.env.EMAIL_ALLOWED_RECIPIENTS;
  });
  afterEach(() => {
    delete process.env.IDX_VOICE;
    delete process.env.EMAIL_ALLOWED_RECIPIENTS;
  });

  test("IDX-EML-011 AC-E6: with no email request there is no email and no promise; 'bye' ends the conversation, 'thanks' does not", async () => {
    const h = harness();
    const [, thanks, after] = await talk("u", ["how's the market in Pasadena?", "thanks!", "more"], h);
    assert.equal(thanks!.reply, CLOSING_THANKS);
    assert.ok(!thanks!.reply.includes("email"), "no delivery promise");
    assert.equal(thanks!.session.discourse.focus?.kind, "market", "thanks keeps the conversation open");
    assert.notEqual(after!.interpretation.intent, "unknown");
    const [bye] = await talk("u", ["bye"], h);
    assert.equal(bye!.reply, CLOSING_THANKS);
    assert.equal(bye!.session.conversationStep, 0);
    assert.equal(bye!.session.discourse.focus, undefined);
    assert.equal(transport.sent.length, 0);
    assert.equal(outbox.rows.size, 0);
  });

  test("IDX-EML-014 AC-E3: a market report is drafted from real figures, previewed, and sent only on 'send'; the confirmed address is reused", async () => {
    const h = harness();
    const [ask, readBack, preview] = await talk("u", ["email me a market report for Pasadena", ADDRESS, "yes"], h);
    assert.equal(ask!.interpretation.email?.kind, "report");
    assert.equal(readBack!.reply, `I'll send the Pasadena market report to ${ADDRESS}. Is that address right?`);
    assert.equal(preview!.reply, [`*Ready to send to ${ADDRESS}*`, "Subject: Pasadena market report, Nov 19, 2026", "Inside: the Pasadena market report: 441 closed sales, median sale price $1,298,000, data through Aug 14, 2026 (sale prices, not asking prices), with buttons to carry on in WhatsApp or on the web.", SEND_WORD].join("\n"));
    assert.equal(transport.sent.length, 0);
    const [sent] = await talk("u", ["yes, send it"], h);
    assert.equal(sent!.reply, "Your Pasadena market report is on its way to your confirmed email address.");
    assert.equal(transport.sent.length, 1);
    assert.equal(transport.sent[0]!.subject, "Pasadena market report, Nov 19, 2026");
    assert.match(transport.sent[0]!.html, />Pasadena market snapshot</);
    assert.match(transport.sent[0]!.html, />\$1\.30M<\/td>[\s\S]*>Median Sale Price</, "the KPI card carries the real median");
    assert.match(transport.sent[0]!.html, /Based on 441 closed residential sales from Mar 31 to Aug 12, 2026\. Sale prices, not asking prices; data through Aug 14, 2026\./);
    assert.match(transport.sent[0]!.html, /How these numbers were computed/);
    assert.notEqual(sent!.session.conversationStep, 0, "a report does not end the conversation");
    const [second] = await talk("u", ["email me a market report for Glendale"], h);
    assert.match(second!.reply, new RegExp(`^\\*Ready to send to ${ADDRESS.replace(".", "\\.")}\\*\\nSubject: Glendale market report`), "no second address question");
    const [dup] = await talk("u", ["send", "send"], h).then((t) => [t[1]]);
    assert.notEqual(dup!.interpretation.email?.action, "send", "with nothing waiting, send is not an approval");
    assert.equal(transport.sent.length, 2, "one per report, never more");
  });

  test("IDX-EML-023 only the word send approves: yes, sure, ok, and a repeated yes in the report flow send nothing", async () => {
    const h = harness();
    const turns = await talk("u", ["email me a market report for Pasadena", ADDRESS, "yes", "yes", "sure", "ok", "please"], h);
    assert.match(turns[2]!.reply, /^\*Ready to send to/);
    for (const turn of turns.slice(3)) {
      assert.equal(turn.interpretation.email?.action, "nudge");
      assert.equal(turn.reply, SEND_WORD);
    }
    assert.equal(transport.sent.length, 0);
    assert.equal([...outbox.rows.values()].filter((r) => r.status === "pending_approval").length, 1, "the draft is still waiting for the word");
    for (const word of ["go ahead", "approved"]) {
      const interp = await classifyByRules(word, { session: turns.at(-1)!.session, knownCities: KNOWN_CITIES });
      assert.notEqual(interp.email?.action, "send", `"${word}" is not an approval`);
    }
    await talk("u", ["yes, send it"], h);
    assert.equal(transport.sent.length, 1);
  });

  test("IDX-EML-025 an address typed outside the email workflow is never remembered or passed on", async () => {
    const h = harness();
    const seen: string[] = [];
    const llm = { completeJson: async (req: { user: string }) => { seen.push(req.user); return { value: { intent: "unknown", confidence: 0.4, reasoning: "x" }, usage: undefined }; } } as never;
    const turns = await talk("u", [`homes in Hemet near ${ADDRESS} under 600k`, `is ${ADDRESS} the right person to ask?`, "write to pat@exampel"], { ...h, llm });
    for (const turn of turns) {
      assert.ok(!JSON.stringify(turn.session).includes("pat@"), `the session after "${turn.interpretation.intent}"`);
      assert.ok(!JSON.stringify(turn.interpretation).includes("pat@"));
      assert.ok(!JSON.stringify(turn.trace).includes("pat@"));
    }
    assert.ok(seen.length > 0, "the fallback model was consulted");
    assert.ok(seen.every((text) => !text.includes("pat@")), "and never saw the address");
    assert.equal(turns[0]!.session.discourse.focus?.query.includes("[email]"), true);
  });

  test("IDX-EML-031 conversation-summary email requests are declined without preparing or sending mail", async () => {
    const h = harness();
    await talk("removed", ["homes in Irvine under 900k"], h);
    for (const message of ["email me a summary", "send this conversation to my email"]) {
      const result = await orchestrate("removed", message, h);
      assert.match(result.reply, /conversation summaries by email.*no longer available/i);
      assert.equal(result.session.discourse.email, undefined);
    }
    assert.equal(outbox.rows.size, 0);
    assert.equal(transport.sent.length, 0);
    const recap = await orchestrate("removed", "what did we talk about?", h);
    assert.match(recap.reply, /This conversation/);
  });

  test("IDX-EML-032 legacy summary previews and outbox drafts cannot send after removal", async () => {
    const h = harness();
    const now = h.now!();
    const draft = { to: ADDRESS, subject: "Old conversation summary", body: "<p>Old answers</p>", text: "Old answers" };
    const hash = contentHash(draft);
    await outbox.create({ draftId: "legacy", owner: hashUser("legacy"), kind: "summary", draft, hash, status: "pending_approval", attempts: 0, createdAt: now, sentAt: null });
    const session = getSession("legacy", now);
    updateSession("legacy", { discourse: { ...session.discourse, email: { kind: "summary", stage: "preview", draftId: "legacy", draftHash: hash, summaryDue: true, confirmed: true, to: ADDRESS }, record: [{ step: 1, question: "private question", intent: "search", agent: "search", digest: "private answer" }], closingAsked: true } }, now);
    const result = await orchestrate("legacy", "send", h);
    assert.equal(result.session.discourse.email, undefined);
    assert.equal(result.session.discourse.record, undefined);
    assert.equal(result.session.discourse.closingAsked, undefined);
    assert.equal(await approveAndSend("legacy", hashUser("legacy"), hash, now), "cancelled");
    assert.equal((await outbox.get("legacy"))?.status, "cancelled");
    assert.equal(transport.sent.length, 0);
  });

  test("IDX-EML-033 selected listing email contains only the selected homes and no conversation transcript", async () => {
    const h = harness();
    const turns = await talk("selected", ["homes in Irvine under 900k", "email me listings #1 and #3", ADDRESS, "yes"], h);
    assert.deepEqual(turns.at(-1)!.session.discourse.email?.listingIds, ["1", "3"]);
    assert.equal(transport.sent.length, 0);
    await talk("selected", ["send"], h);
    assert.equal(transport.sent.length, 1);
    const body = transport.sent[0]!.html;
    assert.match(body, /1 Sample Ave/);
    assert.match(body, /3 Sample Ave/);
    assert.doesNotMatch(body, /2 Sample Ave|Questions and answers|Your search|Homes you asked about|You asked:/);
  });

  test("IDX-EML-050 'email me this' sends what is on screen: the market report for the city shown, or a question when nothing is shown (D76)", async () => {
    const h = harness();
    const turns = await talk("report-this", ["how's the market in Pasadena?", "email me this", ADDRESS, "yes"], h);
    assert.equal(turns[1]!.interpretation.email?.kind, "report");
    assert.equal(turns[2]!.reply, `I'll send the Pasadena market report to ${ADDRESS}. Is that address right?`);
    assert.match(turns[3]!.reply, /^\*Ready to send to [^*]+\*\nSubject: Pasadena market report, /);
    await talk("report-this", ["send"], h);
    assert.equal(transport.sent.length, 1);
    assert.match(transport.sent[0]!.html, />Pasadena market report</);
    const [which] = await talk("nothing-shown", ["email me this"], h);
    assert.equal(which!.reply, EMAIL_WHICH);
    assert.equal(transport.sent.length, 1, "a question sends nothing");
    const [stats] = await talk("stats-by-email", ["can you send the Pasadena numbers to my email"], h);
    assert.equal(stats!.reply, "Sure. What email address should I use?");
    assert.equal(stats!.session.discourse.email?.city, "Pasadena");
  });

  test("IDX-EML-051 a request for alerts gets a plain 'not available', with a search to try, and prepares no email", async () => {
    const h = harness();
    const [turn] = await talk("alerts", ["email me when new homes in Irvine come up"], h);
    assert.match(turn!.reply, /^I can't send alerts when new homes are listed: the listing feed here is a snapshot, not a live feed\. I can search it now, for example "homes in [A-Za-z ]+ under \$900k", or email you a listing or a market report\.$/);
    assert.equal(turn!.session.discourse.email, undefined);
    assert.equal(transport.sent.length, 0);
  });

  test("IDX-EML-056 a listing email from either channel ends with 'Open WhatsApp' (the question typed, with the MLS number) and 'Open web' (that listing on the web chat)", async () => {
    const h = harness();
    await talk("15551230000", ["homes in Irvine under 900k", "email me listing #1", ADDRESS, "yes", "send"], h);
    await talk("web:visitor01:conv01", ["homes in Irvine under 900k", "email me listing #1", ADDRESS, "yes", "send"], h);
    assert.equal(transport.sent.length, 2);
    for (const m of transport.sent) {
      assert.match(m.html, /<a href="https:\/\/wa\.me\/12029148570\?text=Tell%20me%20about%20[^"]*%20\(MLS%23%20[A-Za-z0-9]+\)"[^>]*>Open WhatsApp<\/a>/);
      assert.match(m.html, /<a href="https:\/\/chat\.idxagentteamchat\.com\/chat\?home=[A-Za-z0-9_-]+"[^>]*>Open web<\/a>/);
      assert.match(m.text ?? "", /\nOpen WhatsApp: https:\/\/wa\.me\/12029148570\?text=.+\nOpen web: https:\/\/chat\.idxagentteamchat\.com\/chat\?home=/);
      assert.equal(m.attachments?.[0]?.cid, "idx-logo");
    }
  });

  test("IDX-EML-058 a market report from either channel has 'Open WhatsApp' (the full analysis typed) and 'Open web' (that city's market on the web chat), and the preview says so", async () => {
    const h = harness();
    const [, , preview] = await talk("15551239999", ["email me a market report for Pasadena", ADDRESS, "yes", "send"], h);
    assert.match(preview!.reply, /\(sale prices, not asking prices\), with buttons to carry on in WhatsApp or on the web\.\n/);
    await talk("web:visitor02:conv02", ["email me a market report for Pasadena", ADDRESS, "yes", "send"], h);
    assert.equal(transport.sent.length, 2);
    for (const m of transport.sent) {
      assert.match(m.html, /<a href="https:\/\/wa\.me\/12029148570\?text=Give%20me%20the%20full%20analysis%20for%20Pasadena"[^>]*>Open WhatsApp<\/a>/);
      assert.match(m.html, /<a href="https:\/\/chat\.idxagentteamchat\.com\/chat\?market=Pasadena"[^>]*>Open web<\/a>/);
      assert.match(m.text ?? "", /\nOpen WhatsApp: https:\/\/wa\.me\/12029148570\?text=Give%20me%20the%20full%20analysis%20for%20Pasadena\nOpen web: https:\/\/chat\.idxagentteamchat\.com\/chat\?market=Pasadena\n/);
    }
  });

  test("IDX-EML-034 listing previews retain cancellation, failure handling and recipient privacy", async () => {
    const h = harness();
    const turns = await talk("privacy", ["homes in Irvine under 900k", "email me listings #1 and #3", ADDRESS, "yes"], h);
    for (const turn of turns) assert.ok(!JSON.stringify(turn.trace).includes(ADDRESS));
    await talk("privacy", ["cancel", "send"], h);
    assert.equal(transport.sent.length, 0);
    await talk("privacy", ["email me listings #1 and #3"], h);
    transport.failWith = Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    const [failed] = await talk("privacy", ["send"], h);
    assert.equal(failed!.reply, DELIVERY_FAILED);
    assert.equal(transport.sent.length, 0);
  });

  test("IDX-EML-035 listing email still validates typed addresses, enforces the allowlist, and never speaks the recipient", async () => {
    process.env.IDX_VOICE = "on";
    process.env.EMAIL_ALLOWED_RECIPIENTS = ADDRESS;
    const h = harness({ voiceInput: true });
    await talk("address", ["homes in Irvine under 900k", "email me listings #1 and #3"], h);
    const [spoken, malformed, denied, readback] = await talk("address", ["pat at example dot com", "pat@example", "other@example.com", ADDRESS], h);
    assert.match(spoken!.reply, /Please type it/);
    assert.match(malformed!.reply, /doesn't look like an email address/);
    assert.match(denied!.reply, /only send to approved addresses/);
    assert.doesNotMatch(readback!.spoken ?? "", /pat@example/);
    assert.ok(!JSON.stringify(readback!.trace).includes(ADDRESS));
    assert.equal(transport.sent.length, 0);
  });

  test("IDX-EML-036 a removed summary request invalidates a previously shown listing preview", async () => {
    const h = harness();
    await talk("interrupted", ["homes in Irvine under 900k", "email me listings #1 and #3", ADDRESS, "yes", "email me a summary", "send"], h);
    assert.equal(transport.sent.length, 0);
    assert.ok([...outbox.rows.values()].every((row) => row.status === "cancelled"));
  });

});

