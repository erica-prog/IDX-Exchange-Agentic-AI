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
      "Inside: asking $1,790,000 (asking price), 3 bd, 3 ba, 2,064 sq ft, MLS# MLS10, the listing feed date, and next steps. No photos or agent description.",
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
    assert.ok(!/market snapshot|You asked|19 Rippling|A remodeled home\./.test(body), "only this listing: no conversation, no other home, no agent remarks");
    // D67, D69: the only link is the WhatsApp chat the request came from; no photo link.
    assert.deepEqual(body.match(/https?:\/\/\S+/g), ["https://wa.me/12029148570"]);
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
    assert.match(body, /7559 MIDFIELD AVENUE, LOS ANGELES\nStatus: sold Jun 4, 2026 for \$1,285,000 \(sale price\), after this listing went on the market\. The listing is historical; it is not known to be for sale\.\n\nAsking price \(historical\): \$1,375,000/);
    assert.ok(!/320 Bronze|Radford|You asked/.test(body), "exactly the two named homes and no transcript");
    assert.match(body, /HOA: \$0 reported in the listing/, "a zero fee is reported as reported, not as 'none'");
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
});

