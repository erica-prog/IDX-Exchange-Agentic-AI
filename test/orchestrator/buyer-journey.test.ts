// Regression coverage for the performance review of 2026-11-22: one buyer's conversation in which the selected
// home, the numbered references, and an explicit correction were lost, and a sold home was recommended as for sale.
// Each case failed before its fix (reproduced through skills/idx-assistant/scripts/run.sh).
import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { RecommendFn, RecommendItem } from "../../src/agents/recommendation/python-bridge.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import type { ActiveListing, ListingDetails } from "../../src/data/listings.js";
import type { LastSale } from "../../src/data/sold-homes.js";
import type { SoldComp } from "../../src/data/sold.js";
import { MemoryOutbox, useOutbox } from "../../src/email/outbox.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../src/orchestrator/orchestrate.js";
import type { BriefView } from "../../src/presentation/reply-view.js";
import { toWebReply } from "../../src/channels/web/server.js";
import { KNOWN_CITIES } from "./router.test.js";

function home(id: string, address: string, city: string, price: number, beds: number, sqft: number): ActiveListing {
  return {
    listingId: id, displayId: `MLS${id}`, address, city, zip: "90000", type: "SingleFamilyResidence", price, beds, baths: 3, sqft,
    hoa: null, hasHoa: false, pool: false, view: false, garage: true, stories: 2, daysOnMarket: 20, previousPrice: null, priceChangedAt: null, onMarketDate: "2026-03-01", updatedAt: "2026-04-17", photoCount: 5,
  };
}

const BRONZE = home("10", "320 Bronze", "Irvine", 1_790_000, 3, 2_064);
const RIPPLING = home("11", "19 Rippling", "Irvine", 2_999_000, 5, 2_769);
const LORENZANA = home("20", "20226 Lorenzana Drive", "Woodland Hills", 2_999_000, 5, 3_400);
const VISTA = home("21", "44952 Vista Del Mar", "Temecula", 2_993_000, 5, 6_223);
const MANAROLA = home("22", "22085 Manarola Way", "Walnut", 2_791_161, 5, 3_728);
const TATUM = home("23", "2617 E Tatum Lane", "Ontario", 924_900, 5, 3_085);
const ALL = [BRONZE, RIPPLING, LORENZANA, VISTA, MANAROLA, TATUM];
const item = (h: ActiveListing, score: number): RecommendItem => ({ listingId: h.listingId, score, notes: ["reads alike"], why: null, comps: { verdict: "no verdict", compCount: 0, compPrice: null, deltaPct: null } });

interface Harness extends OrchestratorDeps {
  semantics: string[];
  searches: number;
}

function harness(): Harness {
  const h = { semantics: [], searches: 0 } as unknown as Harness;
  const search: SearchFn = async (_filters, opts) => {
    h.searches++;
    return { listings: [BRONZE, RIPPLING], page: opts.page ?? 1, limit: 5 };
  };
  const semantic: SemanticFn = async (query) => {
    h.semantics.push(query);
    return { listings: [], matches: [], filtered: 0 } as never;
  };
  const engine: RecommendFn = async () => ({ seedKind: "listing", profile: "baseline", candidates: 6, dataThrough: "2026-08-14", items: [item(LORENZANA, 60), item(VISTA, 58), item(BRONZE, 44), item(MANAROLA, 42), item(TATUM, 40)] });
  Object.assign(h, {
    search,
    semantic,
    recommendation: { engine },
    knownCities: async () => [...KNOWN_CITIES, "Woodland Hills", "Temecula", "Walnut", "Ontario"],
    asOf: async () => "2026-04-28",
    market: {
      dataThrough: async () => "2026-08-14",
      stats: async (city: string) => ({ city, group: null, soldCount: 400, avgClosePrice: 1_000_000, avgPricePerSqft: 650, avgDaysOnMarket: 30, listToClosePct: 99.5, overAskingPct: 30, firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-13", monthsCovered: 6, activeListings: 2, quantiles: { min: 1, p25: 2, p50: 3, p75: 4, max: 5 }, window: { start: "2025-08-14", end: "2026-08-14", months: 12 } }),
      monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES,
    },
    coverage: async (city: string | null) => ({ city, inCity: 2, statewide: 100 }),
    byIds: async (ids: readonly string[]) => ids.flatMap((id) => ALL.find((l) => l.listingId === id) ?? []),
    agentContact: async (id: string) => (id === "11" ? { listingId: "11", name: "Pat Lister", office: "Sample Realty", email: "pat.lister@example.com", phone: "949-555-0100", officePhone: null, updatedAt: "2026-04-17" } : { listingId: id, name: null, office: null, email: null, phone: null, officePhone: null, updatedAt: null }),
    details: async (id: string): Promise<ListingDetails | null> => ({ ...ALL.find((l) => l.listingId === id)!, remarks: "A remodeled home.", yearBuilt: 2005 }) as ListingDetails,
    // Lorenzana closed after it was listed; Bronze has only an older sale.
    lastSales: async (ids: readonly string[]) => new Map<string, LastSale>([["20", { closeDate: "2026-06-04", closePrice: 2_820_000 }], ["10", { closeDate: "2019-05-01", closePrice: 1_200_000 }]].filter(([id]) => ids.includes(id as string)) as Array<[string, LastSale]>),
    sold: { search: async (_f: unknown, _w: unknown, o: { page?: number; limit?: number }) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
  } satisfies Partial<OrchestratorDeps>);
  return h;
}

async function talk(messages: string[], h: Harness, user = "u"): Promise<TurnResult[]> {
  const turns: TurnResult[] = [];
  for (const message of messages) turns.push(await orchestrate(user, message, h));
  return turns;
}

describe("the buyer journey: search, select, investigate", () => {
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    // No test here may reach the real outbox table, even to count.
    useOutbox(new MemoryOutbox());
    process.env.IDX_VOICE = "off";
  });

  test("IDX-REV-030 'I want home #1' and 'can you share more details on #1' open that home; they never restart a search or run a description search", async () => {
    const h = harness();
    await talk(["Find three-bedroom homes in Irvine"], h);
    const searches = h.searches;
    for (const text of ["I want home #1", "Can you share more details on #1", "no, I meant the first one", "show me #1", "I'll take number 1"]) {
      const [turn] = await talk([text], h);
      assert.equal(turn!.interpretation.intent, "reference", text);
      assert.match(turn!.reply, /^#1 \*320 Bronze, Irvine\*/, text);
      assert.equal(turn!.session.discourse.lastReferencedId, "10");
    }
    assert.equal(h.searches, searches, "no search was run again");
    assert.deepEqual(h.semantics, [], "and no description search");
    // A wish that is not a number stays what it was.
    const [bigger] = await talk(["I want the bigger one"], h);
    assert.notEqual(bigger!.interpretation.intent, "reference");
  });

  test("IDX-REV-031 a home named by its address is selected, on screen or seen earlier, and the next question is about it", async () => {
    const h = harness();
    await talk(["Find three-bedroom homes in Irvine", "#2", "more like this"], h);
    const searches = h.searches;
    const [named] = await talk(["No, I want 320 Bronze, Irvine"], h);
    assert.equal(named!.interpretation.intent, "reference");
    assert.match(named!.reply, /^\*320 Bronze, Irvine\*/, "it is not in the list on screen, so it has no number");
    assert.match(named!.reply, /Last sold May 1, 2019 for \$1,200,000 \(sale price\), before this listing\./);
    assert.equal(named!.session.discourse.lastReferencedId, "10");
    assert.equal(h.searches, searches);
    assert.equal(named!.session.discourse.focus?.mode, "recommend", "the list on screen is still there");
    const [negotiate] = await talk(["can I offer less?"], h);
    assert.match(negotiate!.reply, /\*320 Bronze, Irvine: the negotiating picture\*/, "'it' is the home just selected");
    // An address nobody was shown is not guessed at.
    const [unknown] = await talk(["I want 999 Nowhere Street"], h);
    assert.notEqual(unknown!.interpretation.intent, "reference");
  });

  test("IDX-REV-032 a search that finds nothing does not erase the list: '#1' still opens the home it numbered", async () => {
    const h = harness();
    const [, , empty, first] = await talk(["Find three-bedroom homes in Irvine", "#2", "somewhere with a moat and a drawbridge", "#1"], h);
    assert.match(empty!.reply, /I couldn't find active listings/);
    assert.match(first!.reply, /^#1 \*320 Bronze, Irvine\*/);
    assert.ok(!/nothing shown yet/.test(first!.reply));
  });

  test("IDX-REV-033 'more like this' leaves out a home with a later sale on record and homes far from the one selected, and says so", async () => {
    const h = harness();
    const [, , recs] = await talk(["Find three-bedroom homes in Irvine", "#2", "more like this"], h);
    assert.deepEqual(recs!.shown?.map((l) => l.address), ["22085 Manarola Way"], "within 30% of the price, one bedroom, and 40% of the size");
    assert.ok(!recs!.reply.includes("Lorenzana"), "a home that closed after it was listed is not offered as for sale");
    assert.ok(!recs!.reply.includes("Tatum") && !recs!.reply.includes("320 Bronze") && !recs!.reply.includes("Vista Del Mar"));
    assert.match(recs!.reply, /None of these is in Irvine; the rest are the closest matches in other cities; say "same city only" to stay in Irvine\./);
    assert.match(recs!.reply, /Not shown: 1 home was left out because a later sale is on record; 3 were left out for being more than 30% away in price, more than one bedroom apart, or more than 40% away in size\./);
    const [one] = await talk(["#1"], h);
    assert.match(one!.reply, /^#1 \*22085 Manarola Way, Walnut\*/);
    // When nothing is close enough, the reply says why instead of padding the list.
    const strict = harness();
    strict.recommendation = { engine: async () => ({ seedKind: "listing", profile: "baseline", candidates: 2, dataThrough: "2026-08-14", items: [item(LORENZANA, 60), item(TATUM, 40)] }) };
    const [, , none] = await talk(["Find three-bedroom homes in Irvine", "#2", "more like this"], strict, "v");
    assert.match(none!.reply, /^I couldn't find active listings close enough to 19 Rippling, Irvine to recommend/);
    const [still] = await talk(["#2"], strict, "v");
    assert.match(still!.reply, /^#2 \*19 Rippling, Irvine\*/, "and the earlier list is still numbered");
  });

  test("IDX-REV-034 buying a numbered home opens it with next steps; weather is answered for what it is; nothing becomes a description search", async () => {
    const h = harness();
    await talk(["Find three-bedroom homes in Irvine"], h);
    const searches = h.searches;
    const [buy] = await talk(["I want to buy #2 house."], h);
    assert.equal(buy!.interpretation.intent, "reference");
    assert.equal(buy!.interpretation.purchase, true);
    assert.match(buy!.reply, /^#2 \*19 Rippling, Irvine\*/);
    assert.match(buy!.reply, /\*Buying 19 Rippling, Irvine\*\nThis listing comes from the MLS feed as of Apr 28, 2026, so first check that it is still for sale\./);
    assert.ok(buy!.reply.indexOf("*Buying") < buy!.reply.indexOf("Source: active MLS listing"), "the source line stays last");
    const [weather] = await talk(["What is the weather like in Irvine?"], h);
    assert.match(weather!.reply, /^I don't have weather information\. I can help with homes and the housing market in Irvine/);
    assert.ok(!(weather!.session.discourse.record ?? []).some((r) => /weather/.test(r.question)), "a summary email does not recount it");
    assert.equal(h.searches, searches);
    assert.deepEqual(h.semantics, []);
    const [ocean] = await talk(["a place where I can hear the ocean"], h);
    assert.equal(ocean!.interpretation.intent, "describe", "a description with no command in it is still one");
    // Buying a home named by its address gets the same next steps.
    const [named] = await talk(["Find three-bedroom homes in Irvine", "I want to buy 320 Bronze"], h, "w").then((t) => [t[1]]);
    assert.match(named!.reply, /\*Buying 320 Bronze, Irvine\*/);
  });

  test("IDX-REV-036 the listing agent's business contact is shown on request, from the feed and dated, and is never spoken or put in a summary email", async () => {
    process.env.IDX_VOICE = "on";
    const h = harness();
    h.voiceInput = true;
    const turns = await talk(["Find three-bedroom homes in Irvine", "#2", "what's the agent's email?"], h);
    const agent = turns[2]!;
    assert.equal(agent.interpretation.agentContact, true);
    assert.equal(agent.reply, [
      "*Listing agent for 19 Rippling, Irvine*",
      "Agent: Pat Lister",
      "Office: Sample Realty",
      "Email: pat.lister@example.com",
      "Phone: 949-555-0100",
      "",
      "These are the agent's business details from the listing, so buyers can reach them about this home. The listing agent represents the seller; your own agent can represent you.",
      "",
      "Source: the MLS listing feed (updated Apr 28, 2026); contact details may have changed since.",
    ].join("\n"));
    assert.equal(agent.spoken, "The listing agent's contact details are in the text message.");
    assert.ok(!JSON.stringify(agent.session.discourse.record ?? []).includes("Pat Lister"), "not in the summary record");
    assert.ok(!JSON.stringify(agent.session.discourse).includes("pat.lister@"), "not remembered anywhere in the session");
    assert.ok(!JSON.stringify(agent.trace).includes("Pat Lister") && !JSON.stringify(agent.trace).includes("949-555"), "not in the turn log");
    assert.deepEqual(agent.trace.tools?.find((t) => t.name === "listing_agent")?.args, { listingId: "11" });
    // A listing with no contact in the feed says so; a question with no home in view asks which.
    const [none] = await talk(["#1", "who is the listing agent?"], h).then((t) => [t[1]]);
    assert.match(none!.reply, /^The listing feed has no contact details for the listing agent of 320 Bronze, Irvine\./);
    const [which] = await talk(["how do I contact the seller?"], h, "fresh");
    assert.match(which!.reply, /^Which home's listing agent\?/);
    delete process.env.IDX_VOICE;
  });

  test("IDX-REV-037 'email me this listing' drafts one listing, not a conversation summary, and sends only on 'send'", async () => {
    const { useEmailTransport } = await import("../../src/email/send.js");
    const outbox = new MemoryOutbox();
    // A local stand-in: importing the one in test/email/core.test.ts would run that file's tests here too.
    const transport = { sent: [] as Array<{ to: string; subject: string; html: string; text?: string }>, async sendMail(m: { to: string; subject: string; html: string; text?: string }) { this.sent.push(m); return {}; } };
    useOutbox(outbox);
    useEmailTransport(transport);
    process.env.EMAIL_USER = "assistant@example.com";
    const h = harness();
    h.now = () => Date.UTC(2026, 10, 22, 20, 0, 0);
    const turns = await talk(["Find three-bedroom homes in Irvine", "how's the market in Irvine?", "Can you email me the listing of 320 Bronze?", "pat@example.com", "yes"], h);
    assert.equal(turns[2]!.interpretation.email?.kind, "listing");
    assert.equal(turns[2]!.reply, "Sure. What email address should I use?");
    assert.equal(turns[3]!.reply, "I'll send the listing for 320 Bronze, Irvine to pat@example.com. Is that address right?");
    assert.equal(turns[4]!.reply, [
      "*Ready to send to pat@example.com*",
      "Subject: 320 Bronze, Irvine: listing details",
      "Inside: asking $1,790,000 (asking price), 3 bd, 3 ba, 2,064 sq ft, MLS# MLS10, the listing feed date, the agent's description, and buttons to carry on in WhatsApp or on the web. No photos.",
      'To email it, reply "send". To drop it, reply "cancel".',
    ].join("\n"));
    assert.equal(transport.sent.length, 0);
    const [sent] = await talk(["send"], h);
    assert.equal(sent!.reply, "The listing for 320 Bronze, Irvine was accepted for delivery to your confirmed email address.");
    assert.notEqual(sent!.session.conversationStep, 0, "a listing email does not end the conversation");
    assert.equal(transport.sent.length, 1);
    const body = transport.sent[0]!.text ?? "";
    assert.match(body, /^320 Bronze, Irvine: listing details/);
    assert.match(body, /Asking price: \$1,790,000 \(an asking price, not a sale price\)/);
    assert.match(body, /MLS number: MLS10/);
    assert.match(body, /Last sold May 1, 2019 for \$1,200,000 \(sale price\), before this listing\./);
    assert.match(body, /These details come from the MLS listing feed as it stood on Apr 28, 2026\. Availability and price may have changed since/);
    assert.ok(!/market snapshot|You asked|19 Rippling/.test(body), "only this listing: no conversation, no other home");
    // The agent's description is there, marked as theirs.
    assert.match(body, /FROM THE LISTING AGENT \(their words, not checked by us\)\nA remodeled home\./);
    // The only links are the two buttons, both about this home; no photo link.
    assert.deepEqual(body.match(/https?:\/\/\S+/g), ["https://wa.me/12029148570?text=Tell%20me%20about%20320%20Bronze%2C%20Irvine%20(MLS%23%20MLS10)", "https://chat.idxagentteamchat.com/chat?home=10"]);
    // With no home in view, it asks which one.
    const [which] = await talk(["email me the listing"], h, "fresh");
    assert.match(which!.reply, /^Which home should I email\?/);
    useEmailTransport(null);
  });

  test("IDX-REV-035 a misspelled city is asked about, not searched as a description", async () => {
    const h = harness();
    // With an Irvine search remembered, as in the critique: the misspelled city is asked about, Irvine is not searched again.
    await talk(["Find three-bedroom homes in Irvine"], h);
    const searches = h.searches;
    const [typo] = await talk(["How is the homes in Pasenda?"], h);
    assert.equal(h.searches, searches);
    assert.notEqual(typo!.interpretation.intent, "describe");
    assert.match(typo!.reply, /Did you mean Pasadena\?/);
    assert.deepEqual(h.semantics, []);
  });

  // Section 9 of the review of 2026-11-22: a Midfield-like home whose own closing is on record, and a Sierra-like home for sale.
  function laHarness(): Harness {
    const h = harness();
    const sierra = { ...home("30", "2617 Sierra Street", "Los Angeles", 949_900, 5, 3_131), onMarketDate: "2026-02-01" };
    const radford = home("31", "7745 Radford Ave", "Los Angeles", 1_150_000, 5, 1_982);
    const midfield = { ...home("32", "7559 Midfield Avenue", "Los Angeles", 1_375_000, 3, 1_579), baths: 2.5, onMarketDate: "2025-06-27", previousPrice: 1_425_000, hoa: 0, hasHoa: null };
    const la = [sierra, radford, midfield];
    h.search = async (filters, opts) => {
      h.searches++;
      return { listings: filters.city === "Los Angeles" ? la : [BRONZE, RIPPLING], page: opts.page ?? 1, limit: 5 };
    };
    h.byIds = async (ids) => ids.flatMap((id) => [...ALL, ...la].find((l) => l.listingId === id) ?? []);
    h.details = async (id) => ({ ...[...ALL, ...la].find((l) => l.listingId === id)!, remarks: "A renovated home.", yearBuilt: 1950 }) as ListingDetails;
    h.lastSales = async (ids) => new Map<string, LastSale>([["32", { closeDate: "2026-06-04", closePrice: 1_285_000 }]].filter(([id]) => ids.includes(id as string)) as Array<[string, LastSale]>);
    return h;
  }

  test("IDX-REV-038 a listing whose own closing is on record is history everywhere: details lead with the sale, buying and 'can I offer less?' make no offer", async () => {
    const h = laHarness();
    const [list, details, buy, offer] = await talk(["homes in Los Angeles under 1.5m", "#3", "I want to buy #3", "can I offer less?"], h);
    assert.match(list!.reply, /#3 \*7559 Midfield Avenue, Los Angeles\*[\s\S]*Sold Jun 4, 2026 for \$1,285,000 \(sale price\), after this listing went on the market\. The listing is historical/);
    assert.match(details!.reply, /^\*7559 Midfield Avenue, Los Angeles sold on Jun 4, 2026 for \$1,285,000\* \(sale price\)\. The details below are from its earlier listing: \$1,375,000 is an old asking price, and I can't confirm a newer listing\./);
    assert.ok(!/can I offer less/.test(details!.reply), "no offer prompt on a sold home");
    assert.match(details!.reply, /Source: MLS listing \(historical asking price\) and MLS closed sale \(sale price\)/);
    assert.ok(!/\*Buying/.test(buy!.reply), "no buying steps");
    assert.match(buy!.reply, /There is no offer to make on it unless it is listed again\./);
    assert.match(offer!.reply, /^\*7559 Midfield Avenue, Los Angeles already sold\*\n\nThe records here show it closed on Jun 4, 2026 for \$1,285,000 \(sale price\)\. \$1,375,000 is an older asking price, so there is no offer to make on it unless it is listed again/);
    assert.ok(!/could support an offer below asking|comparable/.test(offer!.reply), "no negotiation advice and no comps used to justify one");
    assert.equal(offer!.session.discourse.pendingConfirmation, undefined, "no 'see those comparable sales?' offer left open");
  });

  test("IDX-REV-039 'email me these listings: A and B' drafts exactly those two homes with their status, not a conversation summary", async () => {
    const { useEmailTransport } = await import("../../src/email/send.js");
    const outbox = new MemoryOutbox();
    const transport = { sent: [] as Array<{ to: string; subject: string; html: string; text?: string }>, async sendMail(m: { to: string; subject: string; html: string; text?: string }) { this.sent.push(m); return {}; } };
    useOutbox(outbox);
    useEmailTransport(transport);
    process.env.EMAIL_USER = "assistant@example.com";
    const h = laHarness();
    h.now = () => Date.UTC(2026, 10, 22, 20, 0, 0);
    const turns = await talk(["Find three-bedroom homes in Irvine", "#1", "homes in Los Angeles under 1.5m", "#3", "email me these listings: 2617 Sierra Street, Los Angeles and 7559 Midfield Avenue, Los Angeles", "pat@example.com", "yes"], h);
    assert.equal(turns[4]!.interpretation.email?.kind, "listing");
    assert.equal(turns[5]!.reply, "I'll send the listings for 2617 Sierra Street, Los Angeles and 7559 Midfield Avenue, Los Angeles to pat@example.com. Is that address right?");
    const preview = turns[6]!.reply;
    assert.match(preview, /Subject: Your selected homes: 2617 Sierra Street, Los Angeles & 7559 Midfield Avenue, Los Angeles/);
    assert.match(preview, /1\. 2617 Sierra Street, Los Angeles: asking \$949,900 \(asking price\)/);
    assert.match(preview, /2\. 7559 Midfield Avenue, Los Angeles: sold Jun 4, 2026 for \$1,285,000 \(sale price\); \$1,375,000 is an old asking price/);
    assert.ok(!/questions and answers|320 Bronze/.test(preview));
    await talk(["send"], h);
    const body = transport.sent[0]!.text ?? "";
    assert.match(body, /2617 SIERRA STREET, LOS ANGELES\nStatus: listed for sale in the feed; availability not verified since\./);
    assert.match(body, /7559 MIDFIELD AVENUE, LOS ANGELES\nStatus: sold Jun 4, 2026 for \$1,285,000 \(sale price\), after this listing went on the market\. The listing is historical; it is not known to be for sale\.\nSold for: \$1,285,000 \(sale price\)\n\nPRICE AND HISTORY\nAsking price \(historical\): \$1,375,000/);
    assert.ok(!/320 Bronze|Radford|You asked/.test(body), "exactly the two named homes and no transcript");
    assert.match(body, /HOA fee: \$0 reported/, "a zero fee is reported as reported, not as 'none'");
    // An address that matches no home shown is said, not silently dropped.
    const [partial] = await talk(["email me these listings: 2617 Sierra Street and 99 Nowhere Lane"], h);
    assert.match(partial!.reply, /^I couldn't match one of the addresses you named to a home I've shown, so it is not included\./);
    useEmailTransport(null);
  });

  test("IDX-REV-040 'want to buy #1 house' keeps the home; 'email the last listing' uses the home just opened; 'homes at Pasanda' asks about Pasadena", async () => {
    const h = harness();
    await talk(["Find three-bedroom homes in Irvine", "#1"], h);
    const searches = h.searches;
    const [buy] = await talk(["want to buy #1 house"], h);
    assert.equal(buy!.interpretation.intent, "reference");
    assert.match(buy!.reply, /^#1 \*320 Bronze, Irvine\*/);
    const [last] = await talk(["can you email the last listing?"], h);
    assert.equal(last!.interpretation.email?.kind, "listing");
    assert.equal(last!.reply, "Sure. What email address should I use?");
    assert.equal(last!.session.discourse.email?.listingLabel, "320 Bronze, Irvine");
    assert.equal(h.searches, searches, "no search was restarted");
    await talk(["cancel"], h);
    const [typo] = await talk(["look for homes at Pasanda"], h);
    assert.match(typo!.reply, /Did you mean Pasadena\?|Did you mean one of: .*Pasadena/);
    assert.deepEqual(h.semantics, []);
  });

  // D63-D65 (2026-11-22): 19 Rippling as the feed has it, with comparable sales stubbed by radius.
  function ripplingHarness(compsAt: (radius: number | null) => SoldComp[], overrides: Partial<ListingDetails> = {}): Harness & { radii: Array<number | null> } {
    const h = harness() as Harness & { radii: Array<number | null> };
    h.radii = [];
    const rippling: ListingDetails = {
      ...RIPPLING, previousPrice: 3_199_000, priceChangedAt: "2025-07-19", onMarketDate: "2025-06-15", updatedAt: "2026-04-11", daysOnMarket: 299, cumulativeDaysOnMarket: null,
      remarks: "A home.", yearBuilt: 1976, latitude: 33.68, longitude: -117.82, ...overrides,
    };
    h.search = async (_f, opts) => { h.searches++; return { listings: [BRONZE, rippling], page: opts.page ?? 1, limit: 5 }; };
    h.byIds = async (ids) => ids.flatMap((id) => (id === "11" ? [rippling] : ALL.filter((l) => l.listingId === id)));
    h.details = async (id) => (id === "11" ? rippling : ({ ...ALL.find((l) => l.listingId === id)!, remarks: null, yearBuilt: 2005 } as ListingDetails));
    h.market = { ...h.market!, qualifiedComps: async (_s, _w, radius, limit = 5) => { h.radii.push(radius); return compsAt(radius).slice(0, limit); } };
    return h;
  }
  const sale = (n: number, price: number, ppsf: number, extra: Partial<SoldComp> = {}): SoldComp => ({ listingKey: 9000 + n, address: `${n} Comp Lane`, city: "Irvine", closeDate: `2026-0${4 + n}-1${n}`, closePrice: price, listPrice: price, livingArea: 2_769, beds: 5, baths: 3, daysOnMarket: 9, pricePerSqft: ppsf, distanceMiles: 1.2 + n / 10, yearBuilt: 1976, ...extra });
  const NEAR_SALES = [sale(1, 2_950_000, 1_065), sale(2, 3_050_000, 1_042), sale(3, 3_730_000, 1_317), sale(4, 3_160_000, 1_048, { beds: 4, livingArea: 3_014 })];

  test("IDX-NEG-001 offer advice uses the nearest qualified sales, widens and says so, dates the day count, and notes the sales came after the price", async () => {
    const h = ripplingHarness((r) => (r === 2 ? NEAR_SALES : []));
    const [list, , offer, yes] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?", "yes"], h);
    assert.match(list!.reply, /Single family \| 5 photos \| 299 days on market as of Apr 11, 2026/);
    assert.deepEqual(h.radii, [1, 2, 1, 2], "1 mile first, then 2; the list after 'yes' runs the same rules");
    const text = offer!.reply;
    assert.ok(!/It has been listed for|last 12 months/.test(text), "no undated day count and no 'last 12 months'");
    assert.match(text, /The feed counted 299 days on market as of Apr 11, 2026 \(listed Jun 15, 2025\); I can't confirm it is still listed\./);
    assert.match(text, /4 comparable sales closed May 11, 2026 to Aug 14, 2026 for \$2,950,000 to \$3,730,000 \(sale prices\), matched on same property type, beds and baths within one, size within 20% of 2,769 sq ft, built within 20 years of 1976, within 2 miles\./);
    assert.match(text, /At their \$1,042 to \$1,317 per sq ft, this home's 2,769 sq ft implies about \$2,885,000 to \$3,647,000 \(an estimate, not an appraisal\)\./);
    assert.match(text, /All of them closed after this asking price was set \(Jul 19, 2025\), so they show what similar homes fetched later, not what the seller was pricing against\./);
    assert.match(text, /Mixed: the asking price is within what the comparable homes sold for, while the earlier price cut \(Jul 19, 2025\) and the long time on market \(as of Apr 11, 2026\) suggest some room to negotiate\./);
    assert.match(text, /\n\nSource: MLS listing feed \(asking price, as of Apr 11, 2026\) and MLS closed sales \(sale prices; data through Aug 14, 2026\)\.$/);
    assert.ok(!/could support an offer below asking/.test(text), "a price inside the comparables' range is not 'room below asking'");
    const call = offer!.trace.tools?.find((t) => t.name === "qualified_comps");
    assert.ok(call, "the comparables call is traced");
    assert.ok(!JSON.stringify(offer!.trace.tools).includes("33.68"), "coordinates stay out of the turn log");
    assert.match(yes!.reply, /^\*Sales most like 19 Rippling, Irvine\*\nMatched on: .*within 2 miles\. Sale prices, nearest first\.\n#1 2026-05-11: 1 Comp Lane sold for \$2,950,000 .*\(1\.3 mi away; similar size and layout\)/);
    assert.match(yes!.reply, /#4 .*\(1\.6 mi away; 1 fewer bed, 250 sq ft larger\)/);
    assert.match(yes!.reply, /Source: MLS closed sales, data through Aug 14, 2026\. The numbers now point to these sales/);
    assert.match(yes!.reply, /\n\nSay "#2" for a sale's details\.$/, "D139: the hint is the reply's one closing line");
    // "more" does not page on with sales that don't match.
    const [more] = await talk(["more"], h);
    // D139: the invitation is the reply's closing line (a button on the web).
    assert.equal(more!.reply, 'Those are all the sales that match 19 Rippling, Irvine by the rules shown.\n\nSay "what sold recently in Irvine" for other sales there.');
    assert.deepEqual(more!.followUp?.actions, [{ label: "Recent sales in Irvine", message: "what sold recently in Irvine" }]);
  });

  test("IDX-NEG-002 fewer than three qualified sales gives no lean either way", async () => {
    const h = ripplingHarness((r) => (r === 1 ? NEAR_SALES.slice(0, 2) : []));
    const [, , offer] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], h);
    assert.deepEqual(h.radii, [1, 2, null], "it tried 1 mile, 2 miles, and the city");
    assert.match(offer!.reply, /2 comparable sales closed .* within 1 mile\. That is too few to judge the asking price\./);
    assert.match(offer!.reply, /Without enough close comparable sales, I can't say whether there is room below asking/);
    assert.ok(!/could support an offer below asking|implies about/.test(offer!.reply), "no lean and no implied range");
  });

  test("IDX-NEG-003 an asking price below the comparables gets no 'offer less'; a reset day count is not printed; totals across relistings are", async () => {
    const pricey = NEAR_SALES.map((c) => ({ ...c, closePrice: c.closePrice + 1_000_000, pricePerSqft: (c.pricePerSqft ?? 0) + 400 }));
    const h = ripplingHarness((r) => (r === 1 ? pricey : []), { daysOnMarket: 0, onMarketDate: "2025-06-25", updatedAt: "2025-10-09" });
    const [list, , offer] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], h);
    assert.ok(!/\| 0 days on market/.test(list!.reply), "a reset count of 0 is not a fact");
    assert.match(offer!.reply, /Listed Jun 25, 2025; the feed's day count was reset, so I can't say how long it has been for sale\./);
    assert.ok(!/long time on market|competitive/.test(offer!.reply), "an unknown day count is not a signal");
    assert.match(offer!.reply, /The asking price is below what the comparable homes sold for, so the comparable sales don't support a lower offer\./);
    const relisted = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 189, cumulativeDaysOnMarket: 329, updatedAt: "2025-12-31" });
    const [list2, , offer2] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], relisted, "u2");
    assert.match(list2!.reply, /329 days on market across relistings as of Dec 31, 2025/);
    assert.ok(!/long time on market/.test(offer2!.reply), "a total across relistings is not one listing's time on market");
    // A price set after some of the sales: the later ones are counted, not called all.
    const partial = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { priceChangedAt: "2026-06-01" });
    const [, , offer3] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], partial, "u3");
    assert.match(offer3!.reply, /3 of them closed after this asking price was set \(Jun 1, 2026\), so they show later prices than the seller had\./);
  });

  // UI formatting F1 (Intent A, D175-D178, AC-U1..U3): the same figures as the text, drawn as a brief on the web.
  const brief = (turn: TurnResult): BriefView => {
    assert.equal(turn.view?.kind, "brief", "the negotiating picture carries a brief");
    return turn.view as BriefView;
  };
  const rows = (view: BriefView, card: string) => view.cards.find((c) => c.title === card)?.rows ?? [];

  test("IDX-NEG-004 the negotiating picture is a brief: status pill, one-sentence lead, four dated KPIs, the comparable sales as label rows with the matching rules stacked, the other facts, what the feed can't show, and the text's own source line; the closing question becomes buttons and the WhatsApp text is unchanged", async () => {
    const h = ripplingHarness((r) => (r === 2 ? NEAR_SALES : []));
    const [, , offer, yes] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?", "yes"], h);
    const view = brief(offer!);
    assert.equal(view.title, "19 Rippling, Irvine");
    assert.deepEqual(view.status, { label: "Mixed signals", tone: "neutral" });
    assert.equal(view.lead, "The asking price is within what the comparable homes sold for, while other facts suggest some room to negotiate.");
    assert.equal(view.lead.split(/[.!?](\s|$)/).filter((p) => p && p.trim()).length, 1, "the lead is one sentence");
    assert.deepEqual(view.kpis, [
      { label: "Asking price", value: "$2,999,000", detail: "In the listing feed as of Apr 11, 2026; not confirmed still listed" },
      { label: "Days on market", value: "299 days", detail: "Feed's count as of Apr 11, 2026; listed Jun 15, 2025" },
      { label: "Price reductions", value: "Reduced", detail: "From $3,199,000 on Jul 19, 2025; the latest change the feed shows" },
      { label: "Irvine sale-to-list", value: "99.5%", detail: "Sale ÷ final list price, mean of 400 sales of all types, closed Mar 31, 2026 to Aug 13, 2026" },
    ]);
    assert.deepEqual(rows(view, "Comparable sales"), [
      { label: "Sales found", value: "4 comparable sales, $2,950,000 to $3,730,000 (sale prices)", notes: ["Closed May 11, 2026 to Aug 14, 2026"] },
      { label: "Matched on", value: "", items: ["Same property type", "Beds and baths within one", "Size within 20% of 2,769 sq ft", "Built within 20 years of 1976", "Within 2 miles"] },
      { label: "Implied value", value: "About $2,885,000 to $3,647,000", notes: ["At $1,042 to $1,317 per sq ft for 2,769 sq ft", "An estimate, not an appraisal"] },
      { label: "Timing", value: "All closed after the asking price was set (Jul 19, 2025)", notes: ["They show what similar homes fetched later, not what the seller priced against"] },
    ]);
    // Mixed signals are not a strength: the card is untinted, and its two items read as one value (fewer than three).
    const other = view.cards.find((c) => c.title === "Other facts")!;
    assert.equal(other.tone, undefined);
    assert.deepEqual(other.rows, [{ label: "Suggesting some room", value: "The earlier price cut (Jul 19, 2025) and the long time on market (as of Apr 11, 2026)" }]);
    assert.deepEqual(rows(view, "What the feed can't show").map((r) => r.label), ["Condition", "Seller's situation", "Competing offers"]);
    const sourceLine = offer!.reply.split("\n\n").at(-1)!;
    assert.match(sourceLine, /^Source: MLS listing feed \(asking price, as of Apr 11, 2026\) and MLS closed sales/);
    assert.equal(view.source, sourceLine, "the caption is the text's source line, word for word");
    assert.ok(!/#\d/.test(JSON.stringify(view)), "no #N anywhere in the brief");

    // D178: WhatsApp keeps the closing question in place, before the source line, and nothing is appended after it.
    assert.match(offer!.reply, /\n\nWould you like to see those comparable sales, with how each one differs\?\n\nSource: [^\n]*$/);
    assert.equal(offer!.followUp?.inReply, true);
    // The bare "yes" only answers this reply's question, so the web shows it on the latest answer only.
    assert.deepEqual(offer!.followUp?.actions, [
      { label: "See the 4 comparable sales", message: "yes", once: true },
      { label: "Compare with the Irvine market", message: "how is the market in Irvine?" },
    ]);
    const web = toWebReply(offer!);
    assert.equal(web.view?.kind, "brief");
    assert.deepEqual(web.actions?.map((a) => a.label), ["See the 4 comparable sales", "Compare with the Irvine market"]);
    assert.equal(web.actions?.[0]?.once, true);
    // The web's text (kept for Copy) loses the question the buttons answer, and keeps the source line.
    assert.ok(!/Would you like/.test(web.text));
    assert.match(web.text, /\n\nSource: MLS listing feed/);
    // The first button's message is the pending confirmation's yes, so it opens the comparable sales.
    assert.match(yes!.reply, /^\*Sales most like 19 Rippling, Irvine\*/);
    // The second, sent instead of yes, reaches the city's market answer, not the pending confirmation.
    const h2 = ripplingHarness((r) => (r === 2 ? NEAR_SALES : []));
    const [, , , market] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?", offer!.followUp!.actions[1]!.message], h2, "u-market");
    assert.equal(market!.interpretation.intent, "market");
    assert.ok(!/Sales most like/.test(market!.reply));
  });

  test("IDX-NEG-005 each verdict gets its own status and lead, and missing facts read Unavailable, not zero: a thin sample, a price below the comps, a hot market, a reset day count, no price history, and no comparable sales at all", async () => {
    // A thin sample: no lean, an alert pill, a sample row, no implied value, and the city's ratio still shown.
    const thin = ripplingHarness((r) => (r === 1 ? NEAR_SALES.slice(0, 2) : []));
    const [, , t] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], thin);
    const tv = brief(t!);
    assert.deepEqual(tv.status, { label: "Limited comp sample", tone: "alert" });
    assert.equal(tv.lead, "There are too few close comparable sales to say whether there is room below asking.");
    assert.deepEqual(rows(tv, "Comparable sales").find((r) => r.label === "Sample"), { label: "Sample", value: "Too few to judge the asking price", notes: ["At least 3 are needed before leaning either way"] });
    assert.ok(!rows(tv, "Comparable sales").some((r) => r.label === "Implied value"));
    assert.ok(!tv.cards.some((c) => c.title === "Other facts"), "no lean, so no list of facts leaning one way");

    // Below the comps, with a reset day count: Unavailable with the reason, never "0 days".
    const pricey = NEAR_SALES.map((c) => ({ ...c, closePrice: c.closePrice + 1_000_000, pricePerSqft: (c.pricePerSqft ?? 0) + 400 }));
    const below = ripplingHarness((r) => (r === 1 ? pricey : []), { daysOnMarket: 0, onMarketDate: "2025-06-25", updatedAt: "2025-10-09", previousPrice: 2_900_000 });
    const [, , b] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], below, "u2");
    const bv = brief(b!);
    assert.deepEqual(bv.status, { label: "Priced below comps", tone: "alert" });
    assert.equal(bv.lead, "The asking price is below what the comparable homes sold for, so they don't support a lower offer.");
    assert.deepEqual(bv.kpis[1], { label: "Days on market", value: "Unavailable", detail: "Listed Jun 25, 2025; the feed's day count was reset" });
    // A raise is not "0 cuts": the feed keeps one earlier price, so an earlier cut cannot be ruled out.
    assert.deepEqual(bv.kpis[2], { label: "Price reductions", value: "None seen", detail: "Raised from $2,900,000; earlier changes are not shown" });
    assert.match(b!.reply, /No price reduction recorded\./, "the text's wording for the same case is unchanged");

    // A hot market: fresh listing, no cut, the city at or above list.
    const hot = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 9, previousPrice: null, priceChangedAt: null });
    hot.market = { ...hot.market!, stats: async (city: string) => ({ ...(await harness().market!.stats!(city, { start: "2025-08-14", end: "2026-08-14", months: 12 })), listToClosePct: 101.2 }) };
    const [, , w] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], hot, "u3");
    const wv = brief(w!);
    assert.deepEqual(wv.status, { label: "Low offer less likely", tone: "alert" });
    assert.equal(wv.lead, "The asking price is within what the comparable homes sold for, it has been listed under 3 weeks, and Irvine homes of all types sold at or above list on average, so a low offer is less likely to land.");
    assert.match(w!.reply, /homes in the city sold at or above list on average, so a low offer is less likely to land/, "the text took the same branch");
    // No recorded history is unavailable, not "none".
    assert.deepEqual(wv.kpis[2], { label: "Price reductions", value: "Unavailable", detail: "No price history is recorded for this listing" });
    // A count across relistings says so, and is not taken for one listing's time (so not "hot").
    const relisted = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 9, cumulativeDaysOnMarket: 329, previousPrice: null, priceChangedAt: null, updatedAt: "2025-12-31" });
    relisted.market = hot.market;
    const [, , rl] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], relisted, "u5");
    const rv = brief(rl!);
    assert.deepEqual(rv.kpis[1], { label: "Days on market", value: "329 days", detail: "Total across relistings, as of Dec 31, 2025; not one listing's time" });
    assert.deepEqual(rv.status, { label: "In line with comps", tone: "neutral" });

    // No comparable sales: the card says so, and the one button asks for recent sales.
    const none = ripplingHarness(() => []);
    const [, , n] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], none, "u4");
    const nv = brief(n!);
    assert.deepEqual(nv.status, { label: "No comparable sales", tone: "alert" });
    assert.equal(nv.lead, "No close comparable sales were found, so there is no basis to judge the asking price.");
    assert.deepEqual(rows(nv, "Comparable sales")[0], { label: "Sales found", value: "None like it", notes: ["So there is no comparable range"] });
    assert.deepEqual(n!.followUp?.actions, [{ label: "Recent sales in Irvine", message: "what sold recently in Irvine" }]);
    assert.match(n!.reply, /\n\nSay "what sold recently there" for the nearest sales I do have\.\n\nSource: [^\n]*$/, "WhatsApp text unchanged");
    // The typed command leaves the web's text; the button carries it.
    assert.ok(!/Say "/.test(toWebReply(n!).text), "no typed command in the web text or Copy");
  });

  test("IDX-NEG-006 a city ratio from fewer than 10 sales decides nothing: it neither makes a fresh listing 'less likely to land' nor adds a 'mixed' signal, in the text or the brief, and the ratio KPI says why it is missing", async () => {
    const fewSales = (pct: number) => async (city: string) => ({ ...(await harness().market!.stats!(city, { start: "2025-08-14", end: "2026-08-14", months: 12 })), soldCount: 6, listToClosePct: pct });
    // 6 sales at 101.2% and a 9-day-old listing: was "Low offer less likely".
    const hot = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 9, previousPrice: null, priceChangedAt: null });
    hot.market = { ...hot.market!, stats: fewSales(101.2) };
    const [, , a] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], hot);
    assert.ok(!/sold at or above list on average/.test(a!.reply), "the text draws no conclusion from 6 sales");
    assert.match(a!.reply, /The asking price is within what the comparable homes sold for, so there is no strong basis for a lower offer\./);
    const av = brief(a!);
    assert.deepEqual(av.status, { label: "In line with comps", tone: "neutral" });
    assert.deepEqual(av.kpis[3], { label: "Irvine sale-to-list", value: "Unavailable", detail: "Only 6 sales in the period" });
    // 6 sales at 97% and nothing else leaning: was "Mixed signals" on the ratio alone.
    const soft = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 30, previousPrice: null, priceChangedAt: null });
    soft.market = { ...soft.market!, stats: fewSales(97) };
    const [, , b] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], soft, "u2");
    assert.ok(!/sale-to-list ratio suggest|Mixed:/.test(b!.reply), "no signal from 6 sales in the text");
    assert.deepEqual(brief(b!).status, { label: "In line with comps", tone: "neutral" });
    assert.ok(!brief(b!).cards.some((c) => c.title === "Other facts"));
    // With 10 or more sales the same 97% still counts.
    const enoughSales = ripplingHarness((r) => (r === 1 ? NEAR_SALES : []), { daysOnMarket: 30, previousPrice: null, priceChangedAt: null });
    enoughSales.market = { ...enoughSales.market!, stats: async (city: string) => ({ ...(await fewSales(97)(city)), soldCount: 10 }) };
    const [, , c] = await talk(["Find three-bedroom homes in Irvine", "#2", "can I offer less?"], enoughSales, "u3");
    assert.match(c!.reply, /Mixed: the asking price is within what the comparable homes sold for, while the city-wide sale-to-list ratio suggests? some room to negotiate\./);
    assert.deepEqual(brief(c!).status, { label: "Mixed signals", tone: "neutral" });
  });
});


// Issues-3 U3 (docs/plans/issues-3-plan.md, D198, AC-I5): the buttons on one home's details name that home and carry
// its ID, so they act on it even after another home took the focus, or in a chat opened from Saved Homes with nothing
// on screen. WhatsApp keeps its closing line, word for word.
describe("buttons on a home's details carry the home (Issues-3 U3)", () => {
  const PASADENA_SALE = {
    ...home("sold:900", "308 N Oak Avenue", "Pasadena", 1_200_000, 3, 1_800), status: "sold", listingKey: 900, closePrice: 1_200_000, listPrice: 1_150_000,
    originalListPrice: 1_150_000, closeDate: "2026-08-01", yearBuilt: 1950, lotSqft: null, levels: "One", garageSpaces: 2,
  } as unknown as ActiveListing;
  function soldHarness(): Harness {
    const h = harness();
    h.sold = {
      ...h.sold!,
      byIds: async (ids: readonly string[]) => (ids.includes("sold:900") ? [PASADENA_SALE as never] : []),
      details: async (id: string) => (id === "sold:900" ? ({ ...PASADENA_SALE, state: "CA", listingContractDate: "2026-06-01", purchaseContractDate: "2026-07-01", lotAcres: null, parkingTotal: 2, flags: { pool: false, view: false, attachedGarage: true, fireplace: false, newConstruction: false, basement: null, waterfront: null }, latitude: null, longitude: null, subdivision: null, highSchoolDistrict: null, highSchool: null, middleSchool: null, listAgent: null, listOffice: null, buyerAgent: null, buyerOffice: null } as never) : null),
    };
    return h;
  }
  const bound = (h: Harness, action: { ask: string; home: string; status: "Active" | "Sold" }) => ({ ...h, resultAction: { kind: "homeAsk", ...action } as never });

  test("IDX-UI-090 AC-I5, D198: an active home's buttons are 'More like <address>', 'Can I offer less on <address>?' and '<City> market summary', each bound to the listing ID; they act on that home after another home is opened; WhatsApp's line is unchanged", async () => {
    const h = harness();
    const [, bronze, rippling] = await talk(["Find three-bedroom homes in Irvine", "tell me about #1", "tell me about #2"], h);
    assert.match(bronze!.reply, /Say "more like this" for similar homes, "can I offer less\?" for the negotiating picture, or "how's the market there" for the numbers\./, "WhatsApp: the same closing line");
    assert.deepEqual(bronze!.followUp?.actions, [
      { label: "More like 320 Bronze", message: "More like 320 Bronze", resultAction: { kind: "homeAsk", ask: "similar", home: "10", status: "Active" } },
      { label: "Can I offer less on 320 Bronze?", message: "Can I offer less on 320 Bronze?", resultAction: { kind: "homeAsk", ask: "negotiate", home: "10", status: "Active" } },
      { label: "Irvine market summary", message: "Irvine market summary", resultAction: { kind: "homeAsk", ask: "market", home: "10", status: "Active" } },
    ]);
    assert.equal(rippling!.followUp?.actions[1]?.label, "Can I offer less on 19 Rippling?");
    assert.deepEqual(toWebReply(bronze!).actions?.map((a) => a.resultAction), bronze!.followUp?.actions.map((a) => a.resultAction), "the web keeps the binding");

    // 19 Rippling is now the home in focus; the buttons on 320 Bronze's details still mean 320 Bronze.
    const offer = await orchestrate("u", "Can I offer less on 320 Bronze?", bound(h, { ask: "negotiate", home: "10", status: "Active" }));
    assert.equal(offer.interpretation.intent, "negotiate");
    assert.match(offer.reply, /320 Bronze/);
    assert.ok(!/19 Rippling/.test(offer.reply), "not the home opened last");
    const market = await orchestrate("u", "Irvine market summary", bound(h, { ask: "market", home: "10", status: "Active" }));
    assert.equal(market.interpretation.intent, "market");
    assert.deepEqual(market.interpretation.market?.scope.cities, ["Irvine"]);

    // A chat opened from Saved Homes has no list on screen: "More like" still starts from the bound home.
    await orchestrate("saved", "View details for 320 Bronze", { ...h, resultAction: { kind: "openHome", home: "10", status: "Active" } });
    await orchestrate("saved", "View details for 19 Rippling", { ...h, resultAction: { kind: "openHome", home: "11", status: "Active" } });
    const like = await orchestrate("saved", "More like 320 Bronze", bound(h, { ask: "similar", home: "10", status: "Active" }));
    assert.equal(like.interpretation.intent, "recommend");
    assert.match(like.reply, /like 320 Bronze/i);
    assert.ok(!/like 19 Rippling/i.test(like.reply));
  });

  test("IDX-UI-092 AC-I5, D198: a sold home's buttons are 'Homes for sale like <address>', 'Sales like <address>' and '<City> market summary', bound to the sale; 'Sales like' finds sales like that home; a gone listing says so", async () => {
    const h = soldHarness();
    const sold = await orchestrate("u", "View details for 308 N Oak Avenue", { ...h, resultAction: { kind: "openHome", home: "sold:900", status: "Sold" } });
    assert.match(sold.reply, /Say \*\*"more like this"\*\* for homes for sale like it, \*\*"similar sales"\*\* for what homes like it sold for, or \*\*"how's the market there"\*\* for the numbers\./);
    assert.deepEqual(sold.followUp?.actions, [
      { label: "Homes for sale like 308 N Oak Avenue", message: "Homes for sale like 308 N Oak Avenue", resultAction: { kind: "homeAsk", ask: "similar", home: "sold:900", status: "Sold" } },
      { label: "Sales like 308 N Oak Avenue", message: "Sales like 308 N Oak Avenue", resultAction: { kind: "homeAsk", ask: "sales", home: "sold:900", status: "Sold" } },
      { label: "Pasadena market summary", message: "Pasadena market summary", resultAction: { kind: "homeAsk", ask: "market", home: "sold:900", status: "Sold" } },
    ]);
    await talk(["Find three-bedroom homes in Irvine", "tell me about #1"], h);
    const sales = await orchestrate("u", "Sales like 308 N Oak Avenue", bound(h, { ask: "sales", home: "sold:900", status: "Sold" }));
    assert.equal(sales.interpretation.intent, "sold_search");
    // 320 Bronze, Irvine is the home in focus; the button means the Pasadena sale (the stub has no sales to show).
    assert.match(sales.reply, /no sales matching in Pasadena, same type \(single family\), 2-4 beds, about 1,440-2,160 sqft/);
    assert.ok(!/Irvine/.test(sales.reply));
    // A listing that has left the feed is said plainly, as Saved Homes does; nothing runs on another home.
    const gone = await orchestrate("u", "Can I offer less on 1 Gone Street?", bound(h, { ask: "negotiate", home: "99", status: "Active" }));
    assert.match(gone.reply, /^That home is no longer in the active listings\./);
  });

  test("IDX-RTR-281 'is it a good price?' about the home in view is the negotiating picture for that home, not 'I'm not sure' or a city snapshot; with a price named it stays a price check", async () => {
    const h = harness();
    await talk(["Find three-bedroom homes in Irvine", "tell me about #1"], h);
    for (const ask of ["is it a good price?", "is this a fair price?", "is that a good deal?", "is the price reasonable?"]) {
      const turn = await orchestrate("u", ask, h);
      assert.equal(turn.interpretation.intent, "negotiate", ask);
      assert.match(turn.reply, /320 Bronze/, ask);
    }
    const named = await orchestrate("u", "is $900k a good price for a 3 bed in Irvine?", h);
    assert.equal(named.interpretation.intent, "price_check");
    // With no home in view, a city's price question keeps its old route.
    await orchestrate("m", "how's the market in Irvine?", h);
    assert.equal((await orchestrate("m", "is this a fair price?", h)).interpretation.intent, "price_check");
    // Review F1: a city named in the message beats the home in view.
    await talk(["Find three-bedroom homes in Irvine", "tell me about #1"], h, "p");
    assert.notEqual((await orchestrate("p", "is it a good price to buy in Pasadena right now?", h)).interpretation.intent, "negotiate");
  });

  test("IDX-RTR-283 right after one city's market answer, 'what about condos?' is that city's condo market, not a home search that asks for the city; a search or 'for sale' stays a search", async () => {
    const h = harness();
    for (const [i, ask] of ["what about condos?", "how about townhouses?", "just condos", "condos only"].entries()) {
      const user = `t${i}`;
      await talk(["Give me the full analysis for Irvine"], h, user);
      const turn = await orchestrate(user, ask, h);
      assert.equal(turn.interpretation.intent, "market", ask);
      assert.deepEqual(turn.interpretation.market?.scope.cities, ["Irvine"], ask);
      assert.equal(turn.interpretation.market?.scope.segment?.type, ask.includes("town") ? "Townhouse" : "Condominium", ask);
      assert.equal(turn.interpretation.market?.depth, "analysis", `${ask} keeps the depth asked for`);
      assert.doesNotMatch(turn.reply, /Which city should I search/, ask);
    }
    // A comparison keeps its cities.
    await talk(["compare Irvine and Pasadena on days on market"], h, "c");
    const compared = await orchestrate("c", "what about condos?", h);
    assert.equal(compared.interpretation.intent, "market");
    assert.deepEqual(compared.interpretation.market?.scope.cities, ["Irvine", "Pasadena"]);
    assert.equal(compared.interpretation.market?.scope.segment?.type, "Condominium");
    // Asking for homes stays a home search.
    for (const ask of ["condos for sale", "show me condos"]) {
      await talk(["how's the market in Irvine?"], h, `s${ask}`);
      assert.equal((await orchestrate(`s${ask}`, ask, h)).interpretation.intent, "search", ask);
    }
    // After a list of homes, it still narrows the list.
    await talk(["Find three-bedroom homes in Irvine"], h, "l");
    assert.notEqual((await orchestrate("l", "what about condos?", h)).interpretation.intent, "market");
  });

  test("IDX-RTR-284 'condos for sale' right after one city's market answer searches that city instead of asking which city; a named city or a comparison does not carry", async () => {
    const h = harness();
    for (const ask of ["condos for sale", "what's for sale?", "show me active listings"]) {
      const user = `a${ask}`;
      await talk(["Give me the full analysis for Irvine"], h, user);
      const turn = await orchestrate(user, ask, h);
      assert.equal(turn.interpretation.intent, "search", ask);
      assert.equal(turn.interpretation.filters?.city, "Irvine", ask);
      assert.doesNotMatch(turn.reply, /Which city should I search/, ask);
    }
    await talk(["Give me the full analysis for Irvine"], h, "named");
    assert.equal((await orchestrate("named", "condos for sale in Pasadena", h)).interpretation.filters?.city, "Pasadena");
    await talk(["compare Irvine and Pasadena on days on market"], h, "two");
    assert.equal((await orchestrate("two", "condos for sale", h)).interpretation.filters?.city, undefined);
  });

  test("IDX-RTR-285 'give me the short version' right after a market answer is the short read of the same market, with its cities and type", async () => {
    const h = harness();
    for (const ask of ["Give me the short version", "short version please", "just the bottom line", "tl;dr"]) {
      const user = `b${ask}`;
      await talk(["Give me the full analysis for Irvine", "what about condos?"], h, user);
      const turn = await orchestrate(user, ask, h);
      assert.equal(turn.interpretation.intent, "market", ask);
      assert.equal(turn.interpretation.market?.depth, "brief", ask);
      assert.deepEqual(turn.interpretation.market?.scope.cities, ["Irvine"], ask);
      assert.equal(turn.interpretation.market?.scope.segment?.type, "Condominium", ask);
    }
    // With no market on screen it is not a market question.
    await talk(["Find homes in Irvine"], h, "nomarket");
    assert.notEqual((await orchestrate("nomarket", "Give me the short version", h)).interpretation.intent, "market");
  });

  test("IDX-RTR-286 'more like #1 and less like #2' on a search list recommends from #1 and pushes #2 down, in one message", async () => {
    const h = harness();
    await talk(["Find homes in Irvine under $3 million"], h, "m");
    const turn = await orchestrate("m", "More like #1 and less like #2", h);
    assert.equal(turn.interpretation.intent, "recommend");
    assert.equal(turn.interpretation.reference?.index, 1);
    assert.deepEqual(turn.interpretation.feedback?.dislike.map((r) => r.index), [2]);
    assert.match(turn.reply, /^Less like 19 Rippling\. Homes like 320 Bronze/);
    assert.doesNotMatch(turn.reply, /not sure how to help/);
  });

  test("IDX-RTR-287 'where is it?' with a home open says where that home is: address, community, ZIP and the listing source; with no home open it asks which", async () => {
    const h = harness();
    await talk(["Find homes in Irvine under $3 million", "Tell me about #1"], h, "w");
    for (const ask of ["Where is it?", "where's this home?", "what's the address?"]) {
      const turn = await orchestrate("w", ask, h);
      assert.match(turn.reply, /Where 320 Bronze, Irvine is/, ask);
      assert.match(turn.reply, /Address: 320 Bronze/, ask);
      assert.match(turn.reply, /ZIP code: 90000/, ask);
      assert.match(turn.reply, /Source: /, ask);
      assert.equal(turn.trace.tools?.find((c) => c.name === "listing_details")?.args.listingId, "10", ask);
    }
    const none = await orchestrate("none", "Where is it?", h);
    assert.match(none.reply, /Which home/);
    assert.doesNotMatch(none.reply, /not sure how to help/);
  });

  test("IDX-RTR-288 typing 'Show me listing <id>' opens that listing, as the web link does; an unknown ID says so", async () => {
    const h = harness();
    const turn = await orchestrate("s", "Show me listing 10", h);
    assert.match(turn.reply, /320 Bronze/);
    assert.doesNotMatch(turn.reply, /Which city should I search/);
    assert.match((await orchestrate("s", "who is the listing agent?", h)).reply, /320 Bronze/);
    const gone = await orchestrate("g", "Show me listing 999", h);
    assert.doesNotMatch(gone.reply, /Which city should I search/);
  });

  test("IDX-RTR-282 a message with an MLS number opens that active listing in a new chat, as an email's 'Open WhatsApp' button types it; a number with no active listing says so", async () => {
    const h = harness();
    const asked: string[] = [];
    Object.assign(h, { byMls: async (n: string) => (asked.push(n), n === "1118375601" ? BRONZE : null) });
    const turn = await orchestrate("e", "Tell me about 320 Bronze, Irvine (MLS# 1118375601)", h);
    assert.deepEqual(asked, ["1118375601"]);
    assert.match(turn.reply, /320 Bronze/);
    assert.doesNotMatch(turn.reply, /not sure how to help|Close matches/);
    assert.equal(turn.trace.tools?.find((c) => c.name === "listing_by_mls")?.args.mlsNumber, "1118375601");
    // The home opened this way is the subject of the next question.
    assert.match((await orchestrate("e", "can I offer less?", h)).reply, /320 Bronze/);

    const gone = await orchestrate("g", "MLS number 1999999999", h);
    assert.match(gone.reply, /^I couldn't find an active listing with MLS# 1999999999\./);
    // Without the word MLS, a long number is not read as one.
    asked.length = 0;
    await orchestrate("n", "homes under 1118375601", h);
    assert.deepEqual(asked, []);
  });
});
