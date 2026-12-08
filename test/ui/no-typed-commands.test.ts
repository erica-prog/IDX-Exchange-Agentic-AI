// UI formatting F5 (D179, AC-U1 to AC-U3, AC-U11): no typed command, "#N" or scoring debug on the web. A fixed corpus
// of conversations runs through the real orchestrator with canned data, as the web server runs it (webGrid), and
// every string the page would draw is checked; the WhatsApp text of the same turns keeps its typed hints (D178).
import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { RecommendFn } from "../../src/agents/recommendation/python-bridge.js";
import type { ActiveListing } from "../../src/data/listings.js";
import type { MarketStats } from "../../src/data/sold.js";
import { toWebReply, type WebReply } from "../../src/channels/web/server.js";
import { MemoryOutbox, useOutbox } from "../../src/email/outbox.js";
import { useEmailTransport } from "../../src/email/send.js";
import { freshSession, MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";
import { closePool } from "../../src/data/db.js";
import { RecordingTransport } from "../email/core.test.js";
import { KNOWN_CITIES } from "../orchestrator/router.test.js";

function listing(n: number, city = "Hemet"): ActiveListing {
  return {
    listingId: String(n), displayId: `MLS${n}`, address: `${n} Sample Ave`, city, zip: null, type: "SingleFamilyResidence", price: 400_000 + n * 1_000, beds: 3, baths: 2,
    sqft: 1_500 + n, hoa: null, pool: false, view: false, daysOnMarket: 5, photoCount: 4, hasHoa: null, garage: null, stories: null, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
  };
}

const search: SearchFn = async (filters, opts) => ({ listings: [1, 2, 3].map((n) => listing(n, filters.city ?? "Hemet")), page: opts.page ?? 1, limit: opts.limit ?? 5 });
const soldSearches: unknown[] = [];
const engine: RecommendFn = async (request) => ({
  seedKind: request.seedId ? "listing" : "criteria", ...(request.seedId ? { seedId: request.seedId } : {}), profile: "baseline", candidates: 40, dataThrough: "2026-08-14",
  items: ["10", "11", "12"].map((id, i) => ({ listingId: id, score: 80 - i, notes: ["price within $50k"], why: null, comps: { verdict: "in line with comps", compCount: 12, compPrice: 415_000, deltaPct: 1, window: { start: "2026-02-14", end: "2026-08-14", months: 6, dataThrough: "2026-08-14" } } })),
});
const deps = (): OrchestratorDeps => ({
  webGrid: true,
  search,
  knownCities: async () => KNOWN_CITIES,
  asOf: async () => "2026-04-28",
  coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
  cities: async () => [],
  lastSales: async () => new Map(),
  byIds: async (ids) => ids.map((id) => listing(Number(id))),
  details: async (id) => ({ ...listing(Number(id)), remarks: "A quiet home.", yearBuilt: 1990 }) as never,
  recommendation: { engine },
  sold: {
    search: async (filters: unknown) => { soldSearches.push(filters); return { homes: [], page: 1, limit: 5 }; },
    byIds: async () => [],
    details: async () => null,
    dataThrough: async () => "2026-08-14",
    dataFrom: async () => "2025-08-14",
  } as never,
});

/** The F5 review's conversations also need market figures, an empty city list and a recording mail transport. */
const stats = (city: string) => ({
  city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 61, firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12",
  monthsCovered: 5, activeListings: 0, quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 2_000_000, max: 9_000_000 }, window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
}) as MarketStats;
const reviewDeps = (): OrchestratorDeps => ({
  ...deps(), now: () => Date.UTC(2026, 10, 19, 20),
  market: { dataThrough: async () => "2026-08-14", stats: async (city: string) => stats(city), monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES } as never,
});

/** AC-U1: the typed-command forms the spec names, and the ones this assistant used. */
const TYPED = /\b[Ss]ay ["\u201c]|\b[Rr]eply ["\u201c]|\b[Rr]eply with\b|\b[Tt]ype ["\u201c]|\b[Tt]ype help\b|\b[Aa]sk (?:for |me )?["\u201c]|\b[Tt]ry ["\u201c]|Tell me what may differ|\b[Ss]ay (?:the |a |an )?(?:address|number|city|price|yes|no)\b/;
/** AC-U3: scoring debug. */
const DEBUG = /Scoring: |reads alike \(\d|baseline profile|profile\)|embedding similarity/;

/** Every string the page draws or reads aloud: the text, the after-text, the buttons and the view; not the drawer. */
function drawn(reply: WebReply): string {
  return [reply.view ? "" : reply.text, reply.after ?? "", ...(reply.actions ?? []).map((a) => a.label), reply.view ? JSON.stringify(reply.view) : ""].join("\n");
}

async function chat(user: string, messages: Array<string | ((last: WebReply) => { message: string; resultAction: NonNullable<OrchestratorDeps["resultAction"]> })>): Promise<Array<{ message: string; turn: TurnResult; web: WebReply }>> {
  const out: Array<{ message: string; turn: TurnResult; web: WebReply }> = [];
  for (const m of messages) {
    const step = typeof m === "string" ? { message: m, resultAction: undefined } : m(out.at(-1)!.web);
    const turn = await orchestrate(user, step.message, { ...deps(), ...(step.resultAction ? { resultAction: step.resultAction } : {}) });
    out.push({ message: step.message, turn, web: toWebReply(turn) });
  }
  return out;
}

/** The corpus: one conversation per typed hint F5 replaced (docs/test-cases.md, "UI formatting, slice F5"). */
const CORPUS: string[][] = [
  ["homes in Hemet"],
  ["homes in Hemet under 600k", "similar sales"],
  ["similar sales"],
  ["homes in Hemet under 600k", "can I offer less?"],
  ["what can you do?"],
  ["what can I afford?"],
  ["hi"],
  ["homes in Hemet under 600k", "the Sample one"],
  ["which cities have homes under $20k with a pool"],
  ["audio on"],
  ["audio off"],
  ["is audio on?"],
  ["recommend homes"],
  ["homes in Hemet under 600k", "more like #1"],
  ["email me"],
  ["email me a market report"],
  ["send"],
  ["cancel"],
  ["enable the primer"],
  ["enable the primer always"],
  ["primer off"],
  ["what is the primer?"],
  ["who is the listing agent?"],
  ["homes in Hemet under 600k", "I want to buy 1 Sample Ave"],
  ["homes in Hemet around 500k"],
  ["waterfront homes in Hemet under 600k"],
];

describe("no typed commands on the web (UI formatting F5)", () => {
  after(() => closePool());
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    process.env.IDX_VOICE = "off";
    soldSearches.length = 0;
  });

  test("IDX-UI-076 AC-U1/U2/U3, D179: across the corpus no web reply draws a typed command, a '#N' or scoring debug in its text, after-text, buttons or view, and every hint is still in the WhatsApp text of the same turn (AC-U11)", async () => {
    let i = 0;
    for (const flow of CORPUS) {
      const turns = await chat(`web:f5-${i++}`, flow);
      for (const { message, turn, web } of turns) {
        const page = drawn(web);
        assert.doesNotMatch(page, TYPED, `${flow.join(" → ")} [${message}]: typed command on the web:\n${page}`);
        assert.doesNotMatch(page, /#\d/, `${flow.join(" → ")} [${message}]: '#N' on the web:\n${page}`);
        assert.doesNotMatch(page, DEBUG, `${flow.join(" → ")} [${message}]: scoring debug on the web:\n${page}`);
        // The drawer may hold the method (D177), never a typed command.
        assert.doesNotMatch((web.sourceLines ?? []).join("\n"), TYPED, `${flow.join(" → ")} [${message}]: typed command in the drawer`);
        // D178: the text channel is unchanged, so each replaced hint is still in the WhatsApp text (welcome included).
        for (const hint of turn.followUp?.replace ?? []) assert.ok(`${turn.welcome ?? ""}\n\n${turn.reply}`.includes(hint.text), `${message}: the WhatsApp text keeps "${hint.text}"`);
      }
    }
  });

  test("IDX-UI-077 D179: a question gets answer buttons: the budget question offers Under $800k, $3,500 a month and Show me a few in place of its typed hint; 'Sales like which home?' offers each shown home's card, and the button runs similar sales for that home", async () => {
    const [budget] = await chat("web:f5-budget", ["homes in Hemet"]);
    assert.equal(budget!.web.text, "What price range should I search in Hemet? Pick one below, or tell me a maximum price or a monthly budget.");
    assert.deepEqual(budget!.web.actions?.map((a) => [a.label, a.message]), [["Under $800k", "under $800k"], ["$3,500 a month", "$3,500 a month"], ["Show me a few", "show me"]]);
    assert.match(budget!.turn.reply, /or say "show me" to see a few options first\.$/, "WhatsApp keeps the typed hint");
    const answered = await orchestrate("web:f5-budget", "under $800k", deps());
    assert.equal(answered.interpretation.filters.maxPrice, 800_000, "the button's words answer the question");

    const [, ask] = await chat("web:f5-sales", ["homes in Hemet under 600k", "similar sales"]);
    assert.equal(ask!.web.text, "Sales like which home do you mean? Choose one below, or write its address.");
    const buttons = ask!.web.actions ?? [];
    assert.deepEqual(buttons.map((a) => [a.label, a.resultAction?.kind, (a.resultAction as { home?: string } | undefined)?.home]), [["Sales like 1 Sample Ave", "sales", "1"], ["Sales like 2 Sample Ave", "sales", "2"], ["Sales like 3 Sample Ave", "sales", "3"]]);
    const run = await orchestrate("web:f5-sales", buttons[1]!.message, { ...deps(), resultAction: buttons[1]!.resultAction! });
    assert.equal(run.interpretation.intent, "sold_search", run.interpretation.reasoning);
    // 2 Sample Ave is the 1,502 sqft home: similar sales search 1,202-1,802 sqft around it (1 Sample Ave would be 1,201-1,801).
    assert.match(run.reply, /1,202-1,802 sqft/, "similar sales for the chosen card's home");
    assert.equal(soldSearches.length > 0, true);

    const [none] = await chat("web:f5-none", ["similar sales"]);
    assert.equal(none!.web.text, "Sales like which home? Search for homes first, then choose one.");
  });

  test("IDX-UI-078 D179: Help on the web is grouped example buttons with no '#N', the WhatsApp help text is unchanged, and the fallback offers its examples as buttons", async () => {
    const [help] = await chat("web:f5-help", ["what can you do?"]);
    const view = help!.web.view;
    assert.equal(view?.kind, "examples");
    if (view?.kind !== "examples") return;
    assert.deepEqual(view.groups.map((g) => g.title), ["Find homes", "Market numbers", "Recent sales", "Definitions", "Memory"]);
    assert.ok(view.groups.every((g) => g.examples.length >= 1 && g.examples.length <= 4));
    assert.ok(view.groups.flatMap((g) => g.examples).some((e) => e.message === "how's the market in Pasadena?"));
    assert.match(help!.turn.reply, /^\*What I can do\*\n• Find homes:/, "WhatsApp keeps the typed list");
    assert.match(help!.turn.reply, /email me listings #1 and #3/);

    const [fallback] = await chat("web:f5-unknown", ["what can I afford?"]);
    assert.match(fallback!.web.text, /I can find homes, describe a market, or show recent sales\.$/);
    assert.deepEqual(fallback!.web.actions?.map((a) => a.label), ["Condos in Irvine under $1M", "How's the market in Pasadena?", "What sold recently in Pasadena?", "Help"]);
    assert.match(fallback!.turn.reply, /Say "help" for more\.$/);
  });

  test("IDX-UI-080 F5 review: the welcome, a returning visitor's line under a view, an ambiguous home, no matching cities, the email nudge and an email set aside draw no typed command or '#N' on the web, keep their asks as buttons, and keep the WhatsApp text", async () => {
    process.env.EMAIL_USER = "assistant@example.com";
    const store = new MemorySessionStore();
    useSessionStore(store);
    useEmailTransport(new RecordingTransport());
    useOutbox(new MemoryOutbox());
    const returning = () => freshSession(Date.UTC(2026, 10, 19, 19), [{ startedAt: "2026-11-01T00:00:00Z", endedAt: "2026-11-01T01:00:00Z", city: "Hemet", filters: { city: "Hemet" }, shownCount: 3, turns: [] }]);
    store.save("web:f5r-ret", returning());
    store.save("web:f5r-ret2", returning());
    const run = async (user: string, messages: string[]) => {
      const out: Array<{ turn: TurnResult; web: WebReply }> = [];
      for (const m of messages) {
        const turn = await orchestrate(user, m, reviewDeps());
        const web = toWebReply(turn);
        const page = drawn(web);
        assert.doesNotMatch(page, TYPED, `[${m}]: typed command on the web:\n${page}`);
        assert.doesNotMatch(page, /#\d/, `[${m}]: '#N' on the web:\n${page}`);
        assert.doesNotMatch((web.sourceLines ?? []).join("\n"), TYPED, `[${m}]: typed command in the drawer`);
        assert.ok(web.text.trim() || web.view, `[${m}]: the web reply is not empty`);
        out.push({ turn, web });
      }
      return out;
    };

    const [hi] = await run("web:f5r-hi", ["hi"]);
    assert.match(hi!.turn.reply, /Type help anytime for examples\.$/, "WhatsApp keeps the welcome's typed help");
    assert.match(hi!.web.text, /"How's the market in San Diego\?"$/);
    assert.deepEqual(hi!.web.actions?.map((a) => a.label), ["Help"]);

    const [help] = await run("web:f5r-ret", ["help"]);
    assert.equal(help!.web.view?.kind, "examples");
    assert.equal(help!.web.after, "Last time (Nov 1, 2026: homes in Hemet (3 listings shown)).", "the line under the view has no typed ask");
    assert.deepEqual(help!.web.actions?.map((a) => a.label), ["Pick up where we left off", "Recap"]);
    assert.match(help!.turn.reply, /Say "pick up where we left off" to continue/);

    const [fallback] = await run("web:f5r-ret2", ["what can I afford?"]);
    assert.deepEqual(fallback!.web.actions?.map((a) => a.label), ["Condos in Irvine under $1M", "How's the market in Pasadena?", "Pick up where we left off", "Recap"], "the visitor's buttons fit the page's four");

    const [, ambiguous] = await run("web:f5r-amb", ["homes in Hemet under 600k", "the Sample one"]);
    assert.match(ambiguous!.turn.reply, /^Which one did you mean\?\n#1 1 Sample Ave, Hemet \(\$401,000\)/, "WhatsApp keeps the numbered candidates");
    assert.equal(ambiguous!.web.text, "Which one did you mean?\nChoose one below.");
    assert.deepEqual(ambiguous!.web.actions?.map((a) => [a.label, a.resultAction?.kind, (a.resultAction as { home?: string } | undefined)?.home]), [["Open 1 Sample Ave", "open", "1"], ["Open 2 Sample Ave", "open", "2"], ["Open 3 Sample Ave", "open", "3"]]);

    const [cities] = await run("web:f5r-disc", ["which cities have homes under $20k with a pool"]);
    assert.match(cities!.turn.reply, /Loosen a requirement or say "no max"\.$/);
    assert.match(cities!.web.text, /Loosen a requirement\.$/);
    assert.deepEqual(cities!.web.actions?.map((a) => [a.label, a.message]), [["No price limit", "no max"]]);

    const email = await run("web:f5r-em", ["email me a market report for Pasadena", "pat@example.com", "yes", "ok", "homes in Hemet under 600k"]);
    assert.match(email[0]!.web.text, /^Hi! I'm AI IDXExchange/, "the welcome on a first email turn");
    assert.equal(email[3]!.web.text, "Send the email or drop it with the buttons below.", "the nudge is not an empty bubble");
    assert.deepEqual(email[3]!.web.actions?.map((a) => [a.label, a.once]), [["Send", true], ["Cancel", true]]);
    assert.match(email[4]!.web.after ?? "", /I haven't sent the Pasadena market report\.$/);
    assert.match(email[4]!.turn.reply, /Say "email me a market report for Pasadena" to see it again\./);

    const clarify = await run("web:f5r-em2", ["email me a market report for Pasadena", "pat@example.com", "yes", "email me this"]);
    assert.equal(clarify[3]!.web.text, "I haven't sent the Pasadena market report. What should I email? A market report for a city, or a listing: open a home and choose Email me this listing.");
    assert.deepEqual(clarify[3]!.web.actions?.map((a) => a.label), ["Email the Pasadena report"]);
  });
});
