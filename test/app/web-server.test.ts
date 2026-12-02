// The web chat server (D47 to D53): the browser reaches the same orchestrator as WhatsApp, a visitor is a
// server-set cookie, each chat is its own conversation, and requests from other sites are refused.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import { createWebServer, MAX_BODY_BYTES, toWebReply, TURNS_PER_MINUTE, VISITOR_COOKIE, withoutFollowUp, type WebReply } from "../../src/channels/web/server.js";
import type { ActiveListing } from "../../src/data/listings.js";
import { getSession, MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import type { OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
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

  test("IDX-WEB-011 web details carry full remarks once and keep the footer after the expandable description", async () => {
    const first = await post({ conversationId: CHAT_A, message: "homes in Hemet under 600k" });
    const detail = await post({ conversationId: CHAT_A, message: "#2" }, { Cookie: first.cookie! });
    assert.ok(detail.reply.description!.preview.length <= 600);
    assert.ok(detail.reply.description!.full.endsWith("The final sentence remains available."));
    assert.ok(detail.reply.description!.full.length > detail.reply.description!.preview.length);
    assert.ok(!detail.reply.text.includes("A spacious home"), "the description isn't duplicated above the control");
    assert.match(detail.reply.after!, /Say "more like this"/);
    assert.match(detail.reply.after!, /Source: active MLS listing/);
    const short = await post({ conversationId: CHAT_A, message: "#1" }, { Cookie: first.cookie! });
    assert.deepEqual(short.reply.description, { preview: "A quiet home.", full: "A quiet home." });
    assert.ok(!JSON.stringify(short.reply).includes("The final sentence remains available."), "the full text belongs to this home's reply only");
  });

});

