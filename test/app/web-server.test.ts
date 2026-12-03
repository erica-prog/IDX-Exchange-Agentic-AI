// The web chat server (D47 to D53): the browser reaches the same orchestrator as WhatsApp, a visitor is a
// server-set cookie, each chat is its own conversation, and requests from other sites are refused.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import { followUp, mergeFollowUps } from "../../src/presentation/follow-up.js";
import { createWebServer, MAX_BODY_BYTES, toWebReply, TURNS_PER_MINUTE, VISITOR_COOKIE, withoutFollowUp, type WebReply } from "../../src/channels/web/server.js";
import type { ActiveListing } from "../../src/data/listings.js";
import type { SoldHome, SoldHomeDetails } from "../../src/data/sold-homes.js";
import { getSession, MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "../orchestrator/router.test.js";

function listing(n: number, city = "Hemet"): ActiveListing {
  return {
    listingId: String(n), displayId: `MLS${n}`, address: `${n} Sample Ave`, city, zip: null, type: "SingleFamilyResidence", price: 400_000 + n * 1_000, beds: 3, baths: 2,
    sqft: n === 2 ? null : 1_500 + n, hoa: null, pool: false, view: false, daysOnMarket: 5, photoCount: 4, hasHoa: null, garage: null, stories: null, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
  };
}

const search: SearchFn = async (filters, opts) => ({ listings: [1, 2, 3].map((n) => listing(n, filters.city ?? "Hemet")), page: opts.page ?? 1, limit: opts.limit ?? 5 });
const deps = (): OrchestratorDeps => ({
  search,
  knownCities: async () => KNOWN_CITIES,
  asOf: async () => "2026-04-28",
  coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
  lastSales: async () => new Map(),
  byIds: async (ids) => ids.map((id) => listing(Number(id))),
  details: async (id) => ({ ...listing(Number(id)), ...(id === "3" ? { photoUrl: "https://photos.example/home3/1.jpg", photoUrls: ["https://photos.example/home3/1.jpg", "https://photos.example/home3/2.jpg"], photoCount: 2 } : {}), remarks: id === "2" ? "A spacious home with a garden. ".repeat(30) + "The final sentence remains available." : "A quiet home.", yearBuilt: 1990 }) as never,
});

const CHAT_A = "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAT_B = "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
let base = "";
const server = createWebServer({ deps });

async function post(body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; reply: WebReply & { error?: string }; cookie: string | null }> {
  const response = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const set = response.headers.get("set-cookie");
  return { status: response.status, reply: (await response.json()) as WebReply & { error?: string }, cookie: set ? set.split(";")[0]! : null };
}

describe("web chat server", () => {
  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((resolve) => void server.close(() => resolve())));
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    process.env.IDX_VOICE = "off";
  });

  test("IDX-WEB-001 a browser message reaches the real orchestrator: homes come back as cards with labelled prices, and '#2' follows up in the same chat", async () => {
    const first = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    assert.equal(first.status, 200);
    assert.match(first.cookie ?? "", new RegExp(`^${VISITOR_COOKIE}=[a-f0-9]{32}$`));
    assert.deepEqual(first.reply.homes?.map((h) => [h.position, h.address, h.city, h.price, h.priceKind, h.sqft]), [[1, "1 Sample Ave", "Hemet", 401_000, "asking", 1_501], [2, "2 Sample Ave", "Hemet", 402_000, "asking", null], [3, "3 Sample Ave", "Hemet", 403_000, "asking", 1_503]]);
    assert.ok(!/^#1 /m.test(`${first.reply.text}\n${first.reply.after ?? ""}`), "the list is drawn as cards, not repeated in the text");
    assert.match(first.reply.after ?? "", /Source: MLS listing feed, asking prices/);
    assert.match(first.reply.sourceLines?.[0] ?? "", /Active listings from the MLS listing feed.*asking prices, not sale prices/);
    const detail = await post({ conversationId: CHAT_A, message: "#2" }, { Cookie: first.cookie! });
    assert.match(detail.reply.text, /2 Sample Ave/);
    assert.equal(detail.cookie, null, "a known visitor keeps their cookie");
  });

  test("IDX-WEB-002 a second browser cannot see the first one's conversation, and each chat is its own conversation", async () => {
    const mine = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    const stranger = await post({ conversationId: CHAT_A, message: "#2" });
    assert.notEqual(stranger.cookie, mine.cookie);
    assert.ok(!/2 Sample Ave/.test(stranger.reply.text), "the same chat id from another browser opens nothing");
    const forged = await post({ conversationId: CHAT_A, message: "#2" }, { Cookie: `${VISITOR_COOKIE}=not-a-real-id` });
    assert.ok(!/2 Sample Ave/.test(forged.reply.text), "a made-up cookie is replaced, not trusted");
    assert.ok(forged.cookie);
    const otherChat = await post({ conversationId: CHAT_B, message: "#2" }, { Cookie: mine.cookie! });
    assert.ok(!/2 Sample Ave/.test(otherChat.reply.text), "a new chat does not remember the old search");
  });

  test("IDX-WEB-003 requests from another site, oversized or malformed bodies, and unknown routes are refused", async () => {
    const cross = await post({ conversationId: CHAT_A, message: "hello" }, { Origin: "https://evil.example" });
    assert.equal(cross.status, 403);
    assert.equal((await post({ conversationId: CHAT_A, message: "x".repeat(MAX_BODY_BYTES) })).status, 413);
    assert.equal((await post("{not json")).status, 400);
    assert.equal((await post({ conversationId: "../../etc", message: "hello" })).status, 400);
    assert.equal((await post({ conversationId: CHAT_A, message: "   " })).status, 400);
    assert.equal((await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" })).status, 415);
    assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
    assert.equal((await fetch(`${base}/chat`)).status, 404, "with no built page the server says how to build it");
  });

  test("IDX-WEB-004 deleting a chat forgets it on the server, only for the visitor who owns it", async () => {
    const mine = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    const visitor = mine.cookie!.split("=")[1]!;
    assert.equal(getSession(`web:${visitor}:${CHAT_A}`).city, "Hemet");
    await fetch(`${base}/api/chat/${CHAT_A}`, { method: "DELETE" });
    assert.equal(getSession(`web:${visitor}:${CHAT_A}`).city, "Hemet", "someone without the cookie deletes nothing");
    assert.equal((await fetch(`${base}/api/chat/${CHAT_A}`, { method: "DELETE", headers: { Cookie: mine.cookie!, Origin: "https://evil.example" } })).status, 403);
    assert.equal((await fetch(`${base}/api/chat/${CHAT_A}`, { method: "DELETE", headers: { Cookie: mine.cookie! } })).status, 200);
    assert.equal(getSession(`web:${visitor}:${CHAT_A}`).city, undefined);
  });

  test("IDX-WEB-005 one visitor is limited to a number of messages a minute", async () => {
    const first = await post({ conversationId: CHAT_A, message: "help" });
    let last = first;
    for (let i = 0; i < TURNS_PER_MINUTE; i++) last = await post({ conversationId: CHAT_A, message: "help" }, { Cookie: first.cookie! });
    assert.equal(last.status, 429);
    assert.match(last.reply.error ?? "", /Too many messages/);
  });

  test("IDX-WEB-016 D139: the closing hint leaves the web text and its actions come back as buttons; WhatsApp keeps the line", () => {
    const followUp = { text: 'Say "#2" for a sale\'s details, "more" for older sales.', actions: [{ label: "Older sales", message: "more" }] };
    const reply = `*Recent sales in Pasadena*\n#1 7 Sample Ave\n\n${followUp.text}`;
    const web = toWebReply({ reply, provenance: [], followUp });
    assert.equal(web.text, "*Recent sales in Pasadena*\n#1 7 Sample Ave");
    assert.deepEqual(web.actions, followUp.actions);
    assert.equal(withoutFollowUp(`${reply}\n\nAn aside.`, followUp), "*Recent sales in Pasadena*\n#1 7 Sample Ave\n\nAn aside.");
    assert.equal(withoutFollowUp(followUp.text, followUp), "");
    assert.equal(withoutFollowUp("No hint here.", followUp), "No hint here.");
    assert.equal(toWebReply({ reply, provenance: [] }).actions, undefined, "no follow-up, no buttons, text as written");
    assert.equal(toWebReply({ reply, provenance: [] }).text, reply);
  });

  test("IDX-WEB-017 D138: a reply's view reaches the page unchanged beside its text; a reply without one has none", () => {
    const view = { kind: "metricCompare" as const, title: "Days on market", lead: "Lead.", assistant: { title: "Assistant calculation", badge: "Used for assistant statistics", text: "Rule." }, document: { title: "Primer definition", badge: "Primer, section 8", text: "Definition." }, note: "Note." };
    const web = toWebReply({ reply: "*Days on market*\nRule.", provenance: ["Primer, section 8."], view });
    assert.deepEqual(web.view, view);
    assert.equal(web.text, "*Days on market*\nRule.", "the text stays for Copy and for WhatsApp");
    assert.equal(toWebReply({ reply: "Plain.", provenance: [] }).view, undefined);
  });

  test("IDX-WEB-019 review F1: when a view replaces the text, what the text said after the answer (a set-aside email step) is still shown under it", () => {
    const view = { kind: "metricCompare" as const, title: "Days on market", lead: "Lead.", assistant: { title: "A", badge: "B", text: "Rule." }, document: { title: "C", badge: "D", text: "Definition." }, note: "Note." };
    const aside = "I haven't sent the Irvine market report. Say \"email me a market report for Irvine\" to see it again.";
    const web = toWebReply({ reply: `*Days on market*\nRule.\n\n${aside}`, provenance: [], view, trailing: aside });
    assert.equal(web.after, aside);
    assert.equal(toWebReply({ reply: "*Days on market*\nRule.", provenance: [], view }).after, undefined, "nothing extra, nothing under the view");
    assert.equal(toWebReply({ reply: `Plain.\n\n${aside}`, provenance: [], trailing: aside }).after, undefined, "without a view the text already carries it");
  });

  test("IDX-WEB-020 review F8/F10: a hint no button can carry becomes a plain sentence on the web, and a combined reply keeps both invitations", () => {
    const hint = followUp('Say "why?" for how these are computed, or name a third city.', [], "Name a third city to add it to the comparison.");
    const web = toWebReply({ reply: `*Irvine vs Pasadena*\nRows.\n\n${hint.text}`, provenance: [], followUp: hint });
    assert.equal(web.text, "*Irvine vs Pasadena*\nRows.\n\nName a third city to add it to the comparison.");
    assert.equal(web.actions, undefined);
    const merged = mergeFollowUps(followUp('Reply "more" for the next page.', [{ label: "More homes", message: "more" }]), followUp('Say "why?" for the numbers.', [{ label: "Full analysis", message: "full analysis" }]))!;
    assert.equal(merged.text, 'Reply "more" for the next page. Say "why?" for the numbers.');
    assert.deepEqual(merged.actions.map((a) => a.message), ["more", "full analysis"]);
    assert.equal(mergeFollowUps(undefined, undefined), undefined);
  });

  test("IDX-WEB-021 D150/D155: each card carries its ZIP, illustration type, HOA as recorded (fee, none, or not reported, never $0), days on market, and for a sold home its close date and year built", () => {
    const base = listing(1, "Pasadena");
    const fee = { ...base, listingId: "a", zip: "91105", type: "Condominium", hoa: 908, hasHoa: true };
    const none = { ...base, listingId: "b", type: "Townhouse", hoa: null, hasHoa: false };
    const unreported = { ...base, listingId: "c", hoa: 0, hasHoa: true };
    const unknown = { ...base, listingId: "d", type: null, hoa: null, hasHoa: null, daysOnMarket: null };
    const sold = { ...base, listingId: "sold:9", status: "sold", listingKey: 9, closeDate: "2026-08-12", closePrice: 910_000, listPrice: 880_000, yearBuilt: 2007 } as unknown as ActiveListing;
    const shown = [fee, none, unreported, unknown, sold] as ActiveListing[];
    const reply = ["*Homes*", ...shown.map((h, i) => `#${i + 1} *${h.address}*\nfacts`)].join("\n\n");
    const homes = toWebReply({ reply, shown, provenance: [] }).homes!;
    assert.deepEqual(homes.map((h) => [h.kind, h.hoaStatus ?? null, h.hoa ?? null]), [["condo", "fee", 908], ["townhouse", "none", null], ["house", "unreported", null], ["other", null, null], ["house", null, null]]);
    assert.equal(homes[0]!.zip, "91105");
    assert.equal(homes[3]!.daysOnMarket, undefined, "a missing day count is left out, not 0");
    assert.deepEqual([homes[4]!.closeDate, homes[4]!.yearBuilt, homes[4]!.price, homes[4]!.priceKind], ["2026-08-12", 2007, 910_000, "sale"]);
    assert.ok(!JSON.stringify(homes).includes('"hoa":0'), "no $0 HOA");
  });

  test("IDX-WEB-022 D152/D154: /api/config gives the Maps key only when one is set; the page sends its origin as referrer while the API keeps none; homes carry their pins", async () => {
    const none = await fetch(`${base}/api/config`);
    assert.deepEqual(await none.json(), { maps: null });
    assert.equal(none.headers.get("referrer-policy"), "no-referrer");
    const withKey = createWebServer({ deps, maps: { key: "AIzaTEST_key-0123456789abcdef", mapId: "testmap" }, staticDir: fileURLToPath(new URL("../../web/dist", import.meta.url)) });
    await new Promise<void>((resolve) => withKey.listen(0, "127.0.0.1", resolve));
    try {
      const at = `http://127.0.0.1:${(withKey.address() as AddressInfo).port}`;
      const config = await fetch(`${at}/api/config`);
      assert.deepEqual(await config.json(), { maps: { key: "AIzaTEST_key-0123456789abcdef", mapId: "testmap" } });
      assert.equal(config.headers.get("cache-control"), "no-store");
      const page = await fetch(`${at}/chat`);
      if (page.status === 200) assert.equal(page.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    } finally {
      await new Promise<void>((resolve) => withKey.close(() => resolve()));
    }
    const pinned = { ...listing(1, "Pasadena"), latitude: 34.1412345678, longitude: -118.15 };
    const reply = toWebReply({ reply: "*Homes*\n\n#1 *1 Sample Ave*\nfacts\n\n#2 *2 Sample Ave*\nfacts", shown: [pinned, listing(2, "Pasadena")], provenance: [] });
    assert.deepEqual([reply.homes![0]!.lat, reply.homes![0]!.lng], [34.141235, -118.15]);
    assert.equal(reply.homes![1]!.lat, undefined, "no coordinates, no pin");
  });

  test("IDX-WEB-006 a reply that is not a list of homes is passed through as written, and sold homes are labelled as sale prices", () => {
    const plain = toWebReply({ reply: "*Pasadena market snapshot*\nBased on 441 closed residential sales.", provenance: ["Closed residential sales for Pasadena."], welcome: "Hi!" });
    assert.deepEqual(plain, { text: "Hi!\n\n*Pasadena market snapshot*\nBased on 441 closed residential sales.", sourceLines: ["Closed residential sales for Pasadena."] });
    const sold = { ...listing(7, "Pasadena"), status: "sold", listingId: "sold:7", listingKey: 7, closePrice: 700_000, closeDate: "2026-08-07", listPrice: 710_000 } as unknown as ActiveListing;
    const list = toWebReply({ reply: "*Homes that sold*\n\n#1 *7 Sample Ave*\nSold for $700,000\n\nSource: MLS closed sales.", shown: [sold], provenance: [] });
    assert.deepEqual(list.homes?.map((h) => [h.price, h.priceKind]), [[700_000, "sale"]]);
    assert.deepEqual([list.text, list.after], ["*Homes that sold*", "Source: MLS closed sales."], "what follows the list stays below the cards");
    const detail = toWebReply({ reply: "#2 *19 Rippling, Irvine*\n$2,999,000 | 5bd/3ba\nPhoto (1 of 6, from the MLS feed; links can expire): https://media.example.com/a/b.jpg\n\nRemarks.", provenance: [] });
    assert.deepEqual(detail.photo, { url: "https://media.example.com/a/b.jpg", alt: "Listing photo of 19 Rippling, Irvine", count: 6 });
    assert.ok(!detail.text.includes("https://"), "the long link is not shown as text");
    // D112: the server cannot know how many of the feed's photos still exist, so the text gives no count; the page's caption does.
    assert.match(detail.text, /The listing’s first MLS photo is shown above\./);
    assert.doesNotMatch(detail.text, /Photo 1 of 6/);
    assert.equal(toWebReply({ reply: "*Home*\nPhoto (1 of 2, from the MLS feed; links can expire): http://insecure.example/x.jpg", provenance: [] }).photo, undefined, "only an https link becomes a picture");
    const mismatch = toWebReply({ reply: "#1 *7 Sample Ave*\nfacts\n\n#2 *8 Sample Ave*\nfacts", shown: [sold], provenance: [] });
    assert.equal(mismatch.homes, undefined, "when the cards and the homes do not line up, the text is left alone");
  });

  test("IDX-WEB-007 each home card carries its own first MLS photo when the feed has an https link, and none otherwise", () => {
    const withPhoto = { ...listing(1), photoUrl: "https://media.example.com/1/first.jpg" };
    const insecure = { ...listing(2), photoUrl: "http://media.example.com/2/first.jpg" };
    const none = listing(3);
    const reply = toWebReply({ reply: "*Homes*\n\n#1 *1 Sample Ave*\nfacts\n\n#2 *2 Sample Ave*\nfacts\n\n#3 *3 Sample Ave*\nfacts", shown: [withPhoto, insecure, none], provenance: [] });
    assert.deepEqual(reply.homes?.map((h) => [h.address, h.photoUrl]), [["1 Sample Ave", "https://media.example.com/1/first.jpg"], ["2 Sample Ave", undefined], ["3 Sample Ave", undefined]]);
  });
  test("IDX-WEB-008 D84: 'source: primer' on a message turns on primer-only answers for that message; any other value is ignored", async () => {
    const seen: Array<boolean | undefined> = [];
    const probe = createWebServer({ deps, turn: async (_user, _message, d) => { seen.push(d.primerOnly); return { reply: "ok", provenance: [] } as never; } });
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(probe.address() as AddressInfo).port}/api/chat`;
    try {
      for (const source of ["primer", "everything", undefined]) {
        await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ conversationId: CHAT_A, message: "what is escrow", ...(source ? { source } : {}) }) });
      }
      assert.deepEqual(seen, [true, undefined, undefined]);
    } finally {
      await new Promise<void>((resolve) => void probe.close(() => resolve()));
    }
  });
  test("IDX-WEB-009 gallery URLs are attached only to the opened photo and exclude unsafe URLs", () => {
    const reply = "#1 *Sample home, Irvine*\nPhoto (1 of 3, from the MLS feed; links can expire): https://photos.example/a.jpg";
    const listingPhotos = { title: "Sample home, Irvine", urls: ["https://photos.example/a.jpg", "javascript:alert(1)", "https://photos.example/b.jpg", "https://photos.example/a.jpg"] };
    assert.deepEqual(toWebReply({ reply, provenance: [], listingPhotos }).photo?.urls, ["https://photos.example/a.jpg", "https://photos.example/b.jpg"]);
    const mismatch = toWebReply({ reply, provenance: [], listingPhotos: { title: "Another home", urls: ["https://photos.example/other.jpg"] } });
    assert.equal(mismatch.photo?.urls, undefined);
    assert.equal(mismatch.photo?.title, undefined);
  });

  test("IDX-WEB-010 opening a home passes its own full photo set through the real web API", async () => {
    const first = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    const detail = await post({ conversationId: CHAT_A, message: "#3" }, { Cookie: first.cookie! });
    assert.deepEqual(detail.reply.photo?.urls, ["https://photos.example/home3/1.jpg", "https://photos.example/home3/2.jpg"]);
    assert.equal(detail.reply.photo?.title, "3 Sample Ave, Hemet");
    const other = await post({ conversationId: CHAT_A, message: "#1" }, { Cookie: first.cookie! });
    assert.equal(other.reply.photo, undefined, "a home without a photo never inherits the previous gallery");
  });

  test("IDX-WEB-018 D139: through the web API a page of homes and an opened home carry no typed hints, only buttons", async () => {
    // Type and budget given, so nothing is left to ask and the reply ends with the generic invitation.
    const first = await post({ conversationId: CHAT_B, message: "condos in Hemet under 600k" });
    const visible = (r: WebReply) => [r.text, r.after ?? ""].join("\n");
    assert.ok(first.reply.homes?.length, "homes came back as cards");
    assert.doesNotMatch(visible(first.reply), /Say "|Reply "more"/);
    assert.deepEqual(first.reply.actions?.map((a) => a.message), ["what sold here", "how's the market there"], "the invitations are buttons");
    const detail = await post({ conversationId: CHAT_B, message: "#1" }, { Cookie: first.cookie! });
    assert.doesNotMatch(visible(detail.reply), /Say "/);
    assert.ok(detail.reply.actions?.some((a) => a.message === "more like this"));
  });

  test("IDX-WEB-011 web details carry full remarks once and keep the footer after the expandable description", async () => {
    const first = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    const detail = await post({ conversationId: CHAT_A, message: "#2" }, { Cookie: first.cookie! });
    assert.ok(detail.reply.description!.preview.length <= 600);
    assert.ok(detail.reply.description!.full.endsWith("The final sentence remains available."));
    assert.ok(detail.reply.description!.full.length > detail.reply.description!.preview.length);
    assert.ok(!detail.reply.text.includes("A spacious home"), "the description isn't duplicated above the control");
    // D139: the "more like this" hint is buttons on the web, not text under the description.
    assert.doesNotMatch(detail.reply.after!, /Say "/);
    assert.deepEqual(detail.reply.actions?.map((a) => a.message), ["more like this", "can I offer less?", "how's the market there"]);
    assert.match(detail.reply.after!, /Source: active MLS listing/);
    const short = await post({ conversationId: CHAT_A, message: "#1" }, { Cookie: first.cookie! });
    assert.deepEqual(short.reply.description, { preview: "A quiet home.", full: "A quiet home." });
    assert.ok(!JSON.stringify(short.reply).includes("The final sentence remains available."), "the full text belongs to this home's reply only");
  });

  test("IDX-WEB-024 clash review: after Show more homes a typed #6 opens the sixth card shown; a card action writes no search filters; the web detail names its source; a vanished home is named plainly; the mixed reply keeps its type question", async () => {
    const pool: ActiveListing[] = [
      ...Array.from({ length: 9 }, (_, i) => ({ ...listing(i + 1, "Hemet"), price: 410_000 + i * 10_000 })),
      ...Array.from({ length: 3 }, (_, i) => ({ ...listing(201 + i, "Perris"), price: 420_000 + i * 10_000 })),
    ];
    const searches: Array<Record<string, unknown>> = [];
    let gone = "";
    const clashDeps = (): OrchestratorDeps => ({
      ...deps(),
      search: async (filters, opts) => {
        searches.push({ ...filters });
        const matches = pool.filter((h) => (!filters.city || h.city === filters.city) && (!filters.maxPrice || h.price <= filters.maxPrice));
        const page = opts.page ?? 1;
        const limit = opts.limit ?? 5;
        return { listings: matches.slice((page - 1) * limit, page * limit), page, limit };
      },
      byIds: async (ids) => pool.filter((h) => ids.includes(h.listingId) && h.listingId !== gone),
      // The mixed question's market half: stubbed so the test opens no database connection.
      market: {
        dataThrough: async () => "2026-08-14",
        stats: async (city) => ({
          city, group: null, soldCount: 120, avgClosePrice: 520_000, avgPricePerSqft: 330, avgDaysOnMarket: 30, listToClosePct: 99, overAskingPct: 30,
          firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12", monthsCovered: 5, activeListings: 9,
          quantiles: { min: 300_000, p25: 450_000, p50: 510_000, p75: 580_000, max: 700_000 },
          window: { start: "2025-08-14", end: "2026-08-14", months: 12 },
        }),
        monthly: async () => [],
        trend: async () => null,
        ranking: async () => [],
        comps: async () => [],
        qualifiedComps: async () => [],
        knownCities: async () => KNOWN_CITIES,
      },
      details: async (id) => {
        const found = pool.find((h) => h.listingId === id && h.listingId !== gone);
        return (found ? { ...found, remarks: `Details for ${found.address}.`, yearBuilt: 1998 } : null) as never;
      },
    });
    const clashServer = createWebServer({ deps: clashDeps });
    await new Promise<void>((resolve) => clashServer.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(clashServer.address() as AddressInfo).port}/api/chat`;
    const send = async (body: unknown, cookie?: string | null) => {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
      const set = res.headers.get("set-cookie");
      return { status: res.status, reply: (await res.json()) as WebReply & { error?: string }, cookie: set ? set.split(";")[0]! : (cookie ?? null) };
    };
    try {
      const first = await send({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
      const cookie = first.cookie!;
      assert.deepEqual(first.reply.homes?.map((h) => h.id), ["1", "2", "3", "4"]);
      const more = await send({ conversationId: CHAT_A, message: "Show more homes", resultAction: { page: first.reply.resultPage!.id, kind: "next" } }, cookie);
      assert.deepEqual(more.reply.homes?.map((h) => h.id), ["5", "6", "7", "8"]);
      assert.equal(more.reply.resultPage?.more, true, "a full page still offers more");
      // D: the sixth card on screen, not the second of the newest page.
      const sixth = await send({ conversationId: CHAT_A, message: "#6" }, cookie);
      assert.match(sixth.reply.view?.kind === "homeDetail" ? sixth.reply.view.address : sixth.reply.text, /6 Sample Ave/);
      // A: the web detail carries its source line with the feed date.
      assert.equal(sixth.reply.view?.kind, "homeDetail");
      assert.match(sixth.reply.view?.kind === "homeDetail" ? sixth.reply.view.source ?? "" : "", /^Active MLS listing \(asking price\), feed updated Apr 28, 2026\.$/);
      // C: opening an older card makes that home the subject (as typing "#2" does), but the card action itself
      // writes no filters: a typed refinement starts from the opened home's city with only what was just typed.
      await send({ conversationId: CHAT_A, message: "homes in Perris under 600k" }, cookie);
      await send({ conversationId: CHAT_A, message: "View details for 2 Sample Ave", resultAction: { page: first.reply.resultPage!.id, kind: "open", home: "2" } }, cookie);
      searches.length = 0;
      await send({ conversationId: CHAT_A, message: "under 430k" }, cookie);
      assert.deepEqual(searches.at(-1), { city: "Hemet", maxPrice: 430_000 }, "the opened home's city, the typed cap, nothing carried from the card action");
      // H: a home that left the feed is named plainly, never by its internal key.
      gone = "3";
      const vanished = await send({ conversationId: CHAT_A, message: "View details for 3 Sample Ave", resultAction: { page: first.reply.resultPage!.id, kind: "open", home: "3" } }, cookie);
      assert.match(vanished.reply.text, /^That home is no longer active\./);
      // F4: the mixed reply has no grid, so it keeps its prose type question on the web.
      const mixed = await send({ conversationId: CHAT_B, message: "homes in Hemet under 600k and how's the market there" }, cookie);
      assert.equal(mixed.reply.resultPage, undefined);
      assert.match(`${mixed.reply.text}\n${mixed.reply.after ?? ""}`, /Any preference on type/);
    } finally {
      await new Promise<void>((resolve) => clashServer.close(() => resolve()));
    }
  });

  test("IDX-WEB-023 D162: web searches emit resultPage, page twice inline, filter by type preserving city/budget/scope, reopen earlier cards after another search, run per-card More like this without hard sold caps, and keep WhatsApp typed follow-ups", async () => {
    const types = ["SingleFamilyResidence", "Condominium", "Townhouse"] as const;
    const pool: ActiveListing[] = Array.from({ length: 9 }, (_, i) => ({
      ...listing(i + 1, "Hemet"),
      type: types[i % 3]!,
      price: 410_000 + i * 10_000,
    }));
    const soldPool: SoldHome[] = Array.from({ length: 5 }, (_, i) => ({
      ...listing(101 + i, "Pasadena"),
      status: "sold" as const,
      listingId: `sold:${101 + i}`,
      listingKey: 101 + i,
      type: i % 2 === 0 ? "Condominium" : "SingleFamilyResidence",
      closePrice: 850_000 + i * 20_000,
      listPrice: 840_000 + i * 20_000,
      originalListPrice: 840_000 + i * 20_000,
      closeDate: "2026-08-10",
      listingContractDate: "2026-07-01",
      yearBuilt: 2005,
      lotSqft: null,
      levels: "One",
      garageSpaces: 2,
    }));
    const seenRecommend: Array<{ seedId?: string; filters: unknown }> = [];
    const inlineDeps = (): OrchestratorDeps => ({
      ...deps(),
      search: async (filters, opts) => {
        const matches = pool.filter(
          (h) =>
            (!filters.city || h.city === filters.city) &&
            (!filters.maxPrice || h.price <= filters.maxPrice) &&
            (!filters.type || h.type === filters.type),
        );
        const page = opts.page ?? 1;
        const limit = opts.limit ?? 5;
        return { listings: matches.slice((page - 1) * limit, page * limit), page, limit };
      },
      byIds: async (ids) => pool.filter((h) => ids.includes(h.listingId)),
      details: async (id) => {
        const found = pool.find((h) => h.listingId === id);
        return (found ? { ...found, remarks: `Details for ${found.address}.`, yearBuilt: 1998 } : null) as never;
      },
      sold: {
        search: async (filters, _window, opts) => {
          const matches = soldPool.filter(
            (h) =>
              (!filters.city || h.city === filters.city) &&
              (!filters.maxPrice || h.closePrice <= filters.maxPrice) &&
              (!filters.type || h.type === filters.type),
          );
          const page = opts.page ?? 1;
          const limit = opts.limit ?? 5;
          return { homes: matches.slice((page - 1) * limit, page * limit), page, limit };
        },
        byIds: async (ids) => soldPool.filter((h) => ids.includes(h.listingId)),
        details: async (id) => {
          const found = soldPool.find((h) => h.listingId === id);
          return (found
            ? {
                ...found,
                state: "CA",
                originalListPrice: found.listPrice,
                listingContractDate: "2026-07-01",
                purchaseContractDate: "2026-07-15",
                lotSqft: null,
                lotAcres: null,
                levels: "One",
                garageSpaces: 2,
                parkingTotal: 2,
                flags: { pool: false, view: false, attachedGarage: true, fireplace: false, newConstruction: false, basement: null, waterfront: null },
                latitude: 34.14,
                longitude: -118.15,
                subdivision: null,
                highSchoolDistrict: null,
                highSchool: null,
                middleSchool: null,
                listAgent: "Agent One",
                listOffice: "Office One",
                buyerAgent: null,
                buyerOffice: null,
              }
            : null) as SoldHomeDetails | null;
        },
        dataThrough: async () => "2026-08-14",
        dataFrom: async () => "2026-03-31",
      },
      recommendation: {
        engine: async (req) => {
          seenRecommend.push({ seedId: req.seedId, filters: req.filters });
          return {
            profile: "tuned",
            seedKind: req.seedId?.startsWith("sold:") ? "sold" : "listing",
            candidates: 9,
            dataThrough: "2026-08-14",
            items: [{ listingId: "2", score: 88, notes: ["similar size"], why: null, comps: { verdict: "in line", compCount: 5, compPrice: 420_000, deltaPct: 0, window: { start: "2026-02-14", end: "2026-08-14", months: 6, dataThrough: "2026-08-14" } } }],
          };
        },
      },
    });
    const inlineServer = createWebServer({ deps: inlineDeps });
    await new Promise<void>((resolve) => inlineServer.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(inlineServer.address() as AddressInfo).port}/api/chat`;
    const send = async (body: unknown, cookie?: string | null) => {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
      const set = res.headers.get("set-cookie");
      return { status: res.status, reply: (await res.json()) as WebReply & { error?: string }, cookie: set ? set.split(";")[0]! : (cookie ?? null) };
    };
    try {
      // Requested type starts selected.
      const preselected = await send({ conversationId: CHAT_B, message: "condos in Hemet under 600k" });
      assert.equal(preselected.reply.resultPage?.type, "Condominium");
      assert.equal(preselected.reply.resultPage?.more, false);
      assert.deepEqual(preselected.reply.homes?.map((h) => h.id), ["2", "5", "8"]);

      // Broad search: 4 per batch, page twice, filter to Condo, return to All types.
      const batch1 = await send({ conversationId: CHAT_A, message: "homes in Hemet under 600k" }, preselected.cookie);
      const cookie = batch1.cookie!;
      assert.equal(batch1.reply.resultPage?.type, null);
      assert.equal(batch1.reply.resultPage?.more, true);
      assert.deepEqual(batch1.reply.homes?.map((h) => h.id), ["1", "2", "3", "4"]);
      assert.doesNotMatch(`${batch1.reply.text}\n${batch1.reply.after ?? ""}`, /Reply "more"|Any preference on type/);

      const batch2 = await send({ conversationId: CHAT_A, message: "Show more homes", resultAction: { page: batch1.reply.resultPage!.id, kind: "next" } }, cookie);
      assert.equal(batch2.reply.resultPage?.more, true);
      assert.deepEqual(batch2.reply.homes?.map((h) => h.id), ["5", "6", "7", "8"]);

      const batch3 = await send({ conversationId: CHAT_A, message: "Show more homes", resultAction: { page: batch2.reply.resultPage!.id, kind: "next" } }, cookie);
      assert.equal(batch3.reply.resultPage?.more, false);
      assert.deepEqual(batch3.reply.homes?.map((h) => h.id), ["9"]);

      const condos = await send({ conversationId: CHAT_A, message: "Filter by property type", resultAction: { page: batch3.reply.resultPage!.id, kind: "filter", type: "Condominium" } }, cookie);
      assert.equal(condos.reply.resultPage?.type, "Condominium");
      assert.deepEqual(condos.reply.homes?.map((h) => h.id), ["2", "5", "8"]);
      assert.match(condos.reply.text, /condo in Hemet, up to \$600,000/);

      const allTypes = await send({ conversationId: CHAT_A, message: "Filter by property type", resultAction: { page: condos.reply.resultPage!.id, kind: "filter", type: null } }, cookie);
      assert.equal(allTypes.reply.resultPage?.type, null);
      assert.deepEqual(allTypes.reply.homes?.map((h) => h.id), ["1", "2", "3", "4"]);
      assert.match(allTypes.reply.text, /homes in Hemet, up to \$600,000/);

      // Run a second (sold) search in the same chat, filter it, then reopen a card from the first search.
      const sold1 = await send({ conversationId: CHAT_A, message: "sold homes in Pasadena under 1m" }, cookie);
      assert.equal(sold1.reply.resultPage?.type, null);
      assert.equal(sold1.reply.resultPage?.more, true);
      assert.deepEqual(sold1.reply.homes?.map((h) => h.id), ["sold:101", "sold:102", "sold:103", "sold:104"]);

      const soldCondos = await send({ conversationId: CHAT_A, message: "Filter by property type", resultAction: { page: sold1.reply.resultPage!.id, kind: "filter", type: "Condominium" } }, cookie);
      assert.equal(soldCondos.reply.resultPage?.type, "Condominium");
      assert.deepEqual(soldCondos.reply.homes?.map((h) => h.id), ["sold:101", "sold:103", "sold:105"]);
      assert.match(soldCondos.reply.text, /Homes that sold: condo in Pasadena, up to \$1,000,000/);

      const reopened = await send({ conversationId: CHAT_A, message: "View details for 3 Sample Ave", resultAction: { page: batch1.reply.resultPage!.id, kind: "open", home: "3" } }, cookie);
      assert.equal(reopened.reply.view?.kind, "homeDetail");
      assert.equal(reopened.reply.view?.kind === "homeDetail" ? reopened.reply.view.address : "", "3 Sample Ave");
      assert.doesNotMatch(reopened.reply.text, /^#1 /, "opening by card identity does not invent a #1 prefix");

      // "More like this" on a Pasadena sold card does not copy Pasadena or the sale-price cap as hard active filters.
      const similar = await send({ conversationId: CHAT_A, message: "More like 101 Sample Ave", resultAction: { page: sold1.reply.resultPage!.id, kind: "similar", home: "sold:101" } }, cookie);
      assert.equal(seenRecommend.at(-1)?.seedId, "sold:101");
      assert.deepEqual(seenRecommend.at(-1)?.filters, {});
      assert.equal(similar.reply.homes?.[0]?.id, "2");

      // Expired/unknown page id returns 409.
      const expired = await send({ conversationId: CHAT_A, message: "Show more homes", resultAction: { page: "99999999-9999-4999-8999-999999999999", kind: "next" } }, cookie);
      assert.equal(expired.status, 409);

      // WhatsApp keeps typed follow-ups.
      const whatsapp = await orchestrate("whatsapp:+15550009999", "homes in Hemet under 600k", inlineDeps());
      assert.equal(whatsapp.resultPage, undefined);
      assert.match(whatsapp.reply, /Any preference on type: condo, townhome, or single family\? \(or "no preference"\)/);
      assert.match(whatsapp.reply, /Reply "more" for the next page\./);
    } finally {
      await new Promise<void>((resolve) => inlineServer.close(() => resolve()));
    }
  });

});

