// The web chat's server (D47 to D53): one small HTTP server on this machine
// that hands each browser message to the same `orchestrate` the WhatsApp
// skill calls, and serves the built page from web/dist. On this machine it
// binds to localhost only. The team deployment (deploy/, D120-D133) puts it
// behind a proxy that signs each person in; the app itself has no sign-in.
//
// A visitor is a random id in an HTTP-only cookie the server sets (D48), and
// each chat in the sidebar is its own agent conversation (D53), so the
// sender id is `web:<visitor>:<chat>`. Nothing the browser sends is trusted
// as an identity.

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";

import type { ActiveListing } from "../../data/listings.js";
import { isSoldHome } from "../../data/sold-homes.js";
import { clearSession } from "../../memory/session.js";
import { isResultAction, type HomeAskAction, type PageAction, type ResultPage } from "../../presentation/result-page.js";
import { orchestrate, ResultPageExpired, type OrchestratorDeps, type TurnResult } from "../../orchestrator/orchestrate.js";
import { homeKindOf } from "../../presentation/home-kind.js";
import type { ReplyView } from "../../presentation/reply-view.js";

export const VISITOR_COOKIE = "idx_visitor";
export const MAX_BODY_BYTES = 4096;
export const MAX_MESSAGE_CHARS = 1000;
export const TURNS_PER_MINUTE = 30;
const CHAT_ID = /^[A-Za-z0-9-]{8,64}$/;
const VISITOR_ID = /^[a-f0-9]{32}$/;
const FALLBACK_REPLY = "Sorry, I hit an issue with that one. Please try again in a moment.";

export interface WebHome {
  id: string;
  /** Its number in the list, so a click can ask for "#2". */
  position: number;
  address: string;
  city: string;
  price: number;
  /** An asking price is for a home listed for sale; a sale price is for a home that sold. */
  priceKind: "asking" | "sale";
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  /** The home's first MLS photo (https only). The page shows "Photo unavailable" when the link has expired. */
  photoUrl?: string;
  /** D155: the card's facts. Each is absent when the record does not have it, never a zero. */
  zip?: string;
  /** "condo", "townhouse", "house" or "other": which illustration a home without a photo gets (D150). */
  kind?: "condo" | "townhouse" | "house" | "other";
  /** Monthly HOA fee; with `hoa` absent, "none" is a recorded no-HOA and "unreported" a fee the listing leaves out. */
  hoa?: number;
  hoaStatus?: "fee" | "none" | "unreported";
  yearBuilt?: number;
  daysOnMarket?: number;
  /** Sold homes: the close date (YYYY-MM-DD). */
  closeDate?: string;
  /** D154: the map pin, when the record has coordinates. */
  lat?: number;
  lng?: number;
  /** D173: a matched sale's difference from the home it was matched to ("one more bed, 0.4 mi"). */
  note?: string;
}

/** A follow-up button. On a result page it may be bound to one card's listing (D173), so it never names "#N". */
export interface WebAction {
  label: string;
  message: string;
  resultAction?: PageAction | HomeAskAction;
  /** Valid only as the reply to its own message (see ReplyAction.once). */
  once?: true;
}

/** D150: the illustration family for a property type code from either table. */
export const homeKind = homeKindOf;

export interface WebReply {
  resultPage?: ResultPage;
  text: string;
  homes?: WebHome[];
  /** What the agent wrote below the list (paging hint, source line): drawn under the cards. */
  after?: string;
  /** The agent's own source lines for this reply. */
  sourceLines?: string[];
  /** The opened home's first MLS photo. The link can expire, so the page shows "Photo unavailable" when it fails. */
  description?: { preview: string; full: string };
  photo?: { url: string; alt: string; count: number; urls?: string[]; title?: string };
  /** Buttons that send their message as the next turn (D139); the typed hint they replace is not in `text`. */
  actions?: WebAction[];
  /** The answer as components (D138); the page draws it in place of `text`, which stays for Copy. */
  view?: ReplyView;
}

/** The reply without its closing hint paragraph, which the orchestrator appended for text channels (D139). */
export function withoutFollowUp(reply: string, followUp: TurnResult["followUp"]): string {
  if (!followUp?.text) return reply;
  if (reply === followUp.text) return "";
  const at = reply.lastIndexOf(`\n\n${followUp.text}`);
  if (at >= 0) return reply.slice(0, at) + reply.slice(at + 2 + followUp.text.length);
  // A closing line that is the last line of a list block ("• …\nScoring: …"), not a paragraph of its own (F2).
  return followUp.inReply && reply.endsWith(`\n${followUp.text}`) ? reply.slice(0, -(followUp.text.length + 1)) : reply;
}

/**
 * UI formatting F5 (D179): the reply as the web shows it. A hint the agent placed inside the reply (`inReply`) is
 * replaced where it stands: its own line, or its sentence within a paragraph, gives way to the plain `web` sentence (or
 * to nothing). Any other closing hint leaves as before, its plain sentence after the text (review F10).
 */
export function webReplyText(written: string, followUp: TurnResult["followUp"]): string {
  let reply = written;
  for (const hint of followUp?.replace ?? []) reply = replaceHint(reply, hint.text, hint.web);
  if (followUp?.inReply && followUp.text && reply !== followUp.text && !reply.includes(`\n\n${followUp.text}`)) {
    const at = reply.lastIndexOf(followUp.text);
    if (at > 0) {
      const sep = reply[at - 1] === "\n" ? "\n" : reply[at - 1] === " " ? " " : "";
      if (sep) return `${reply.slice(0, at - 1)}${followUp.web ? `${sep}${followUp.web}` : ""}${reply.slice(at + followUp.text.length)}`;
    }
  }
  if (followUp?.inReply && reply === followUp.text) return followUp.web ?? "";
  const stripped = withoutFollowUp(reply, followUp);
  return followUp?.web && stripped !== reply ? (stripped ? `${stripped}\n\n${followUp.web}` : followUp.web) : stripped;
}

/** One hint's words out of the reply where they stand: a whole reply, a paragraph, a line, or a sentence. */
function replaceHint(reply: string, text: string, web: string | undefined): string {
  if (!text) return reply;
  if (reply === text) return web ?? "";
  const at = reply.lastIndexOf(text);
  if (at < 0) return reply;
  const before = reply.slice(0, at);
  // A hint that opens with punctuation ("; say "#2" instead") is cut from that mark; its `web` carries its own.
  const sep = /^[\s;,.]/.test(text) ? "" : before.endsWith("\n\n") ? "\n\n" : before.endsWith("\n") ? "\n" : before.endsWith(" ") ? " " : at === 0 ? "" : null;
  if (sep === null) return reply;
  const rest = reply.slice(at + text.length);
  if (web) return `${before}${web}${rest}`;
  // Nothing in its place: the separator before it goes too, or the one after it when the hint opens the reply.
  return at === 0 ? rest.replace(/^\s+/, "") : `${before.slice(0, before.length - sep.length)}${rest}`;
}

export interface WebServerOptions {
  /** Injected data tools and clock, for tests; production passes the model provider only. */
  deps?: () => OrchestratorDeps;
  /** The built page (web/dist). Absent in tests and when the page is served by the Vite dev server. */
  staticDir?: string;
  turn?: (userId: string, message: string, deps: OrchestratorDeps) => Promise<TurnResult>;
  /** D126: the site is served over HTTPS, so the visitor cookie is marked Secure. */
  secureCookie?: boolean;
  /** D127: the sign-in proxy names each person in PERSON_HEADER; limits count per person, and no name means no chat. */
  trustPersonHeader?: boolean;
  /** D127: messages per person per day (per visitor without the proxy); no limit when absent. */
  dailyLimit?: number | null;
  /** The clock, for tests. */
  now?: () => number;
  /** D152: the browser Maps key and Map ID for the page, or none (the page then offers Google Maps links only). */
  maps?: { key: string; mapId: string } | null;
}

/** Set by the Caddy proxy after sign-in (deploy/Caddyfile), replacing anything the browser sent. */
export const PERSON_HEADER = "x-idx-user";
const PERSON_NAME = /^[a-z0-9._-]{1,32}$/i;

const CARD_BLOCK = /^#(\d+)\s+\*/;
// One recent sale on one line (presentation/property-cards.ts formatSoldComp, numbered by the list).
const LIST_LINE = /^#(\d+) \d{4}-\d{2}-\d{2}: .+ sold for \$/;
// The details card's photo line (presentation/property-cards.ts). Only an https link from the feed is passed on.
const PHOTO_LINE = /^Photo \(1 of (\d+)[^)]*\): (https:\/\/[^\s"'<>]+)$/m;
const DETAIL_HEADING = /^(?:#\d+\s+)?\*([^*\n]+)\*/;
const DETAIL_NUMBER = /^#\d+\s+(?=\*)/gm;

// The recommendation list's "say "same city only" to stay in <city>" clause (agents/recommendation/agent.ts topOther).
// It ends its paragraph, so a city with a period in its name ("St. Helena") is kept whole.
const SAME_CITY_ASK = /; say "same city only" to stay in [^\n]+?\.(?=\n|$)/;

// The typed asks a text channel puts on its buttons with a number, and the card action each one is on the web (D173).
const NUMBERED_ASKS: Array<[RegExp, "why" | "negotiate", (address: string) => string]> = [
  [/^why #(\d+)\??$/i, "why", (a) => `Why ${a}?`],
  [/^can i offer less on #(\d+)\??$/i, "negotiate", (a) => `Can I offer less on ${a}?`],
];

/**
 * The follow-up buttons for the web. Without a result page they are the agent's own. With one, paging is the page's
 * own control, a numbered ask is bound to that card's listing (by ID) and named by its address, and any other button
 * that names "#N" is left out: the cards already open, compare and hide a home (D162, D173).
 */
export function webActions(actions: ReadonlyArray<{ label: string; message: string; once?: true; resultAction?: PageAction | HomeAskAction }>, page: ResultPage | undefined, homes: WebHome[] | undefined): WebAction[] {
  const usable = actions.filter((a) => a.label.trim() && a.message.trim());
  if (!page) return usable;
  return usable.flatMap((a): WebAction[] => {
    if (a.message === "more") return [];
    for (const [pattern, kind, label] of NUMBERED_ASKS) {
      const match = pattern.exec(a.message.trim());
      if (!match) continue;
      const home = homes?.find((h) => h.position === Number(match[1]));
      return home ? [{ label: label(home.address), message: label(home.address), resultAction: { page: page.id, kind, home: home.id } }] : [];
    }
    return /#\d/.test(`${a.label} ${a.message}`) ? [] : [a];
  });
}

/**
 * What the page draws for one turn. When the reply is a numbered list of homes and the agent returned exactly
 * those homes, the cards carry them and the list leaves the text; otherwise the text is shown as written.
 */
export function toWebReply(turn: Pick<TurnResult, "reply" | "welcome" | "shown" | "provenance" | "listingPhotos" | "listingDescription" | "followUp" | "view" | "trailing" | "resultPage">): WebReply {
  // Typed hints become buttons on the web (D139): the hint paragraph leaves the text; what no button can carry is
  // said as a plain sentence in its place (review F10).
  const reply = webReplyText(turn.reply, turn.followUp);
  // A photo link becomes a picture on the page, tied to the home whose card it sits in; the long link leaves the text.
  const photoLine = PHOTO_LINE.exec(reply);
  const heading = photoLine ? DETAIL_HEADING.exec(reply) : null;
  const urls = [...new Set((turn.listingPhotos?.urls ?? []).filter((url) => /^https:\/\/[^\s"'<>]+$/i.test(url)))];
  // Associate the gallery with the displayed photo, including historical listing details.
  const matchingGallery = photoLine && urls[0] === photoLine[2];
  const photo = photoLine && heading ? {
    url: photoLine[2]!, alt: `Listing photo of ${heading[1]}`, count: Number(photoLine[1]),
    ...(matchingGallery ? { urls, title: turn.listingPhotos!.title } : {}),
  } : undefined;
  // No count here (D112): the MLS deletes most photos of a changed listing, and only the page can tell which still load.
  const written = photo ? reply.replace(PHOTO_LINE, "The listing’s first MLS photo is shown above.") : reply;
  const shown = turn.shown ?? [];
  // Issues-2 D172: a list of recent sales is one numbered line per sale ("#2 2026-08-12: ... sold for ..."). With a
  // result page and exactly those sales returned, each line is set apart as its own block so it becomes a card.
  const listed = turn.resultPage && shown.length ? written.split("\n").filter((l) => LIST_LINE.test(l)).length : 0;
  const separated = listed > 0 && listed === shown.length ? written.replace(/\n(?=#\d+ \d{4}-\d{2}-\d{2}: )/g, "\n\n") : written;
  const blocks = separated.split(/\n\s*\n/);
  const isCard = (b: string) => CARD_BLOCK.test(b) || (separated !== written && LIST_LINE.test(b));
  const cards = blocks.filter(isCard);
  let text = written;
  let after = "";
  let homes: WebHome[] | undefined;
  if (cards.length > 0 && cards.length === shown.length) {
    const positions = cards.map((b) => Number((CARD_BLOCK.exec(b) ?? LIST_LINE.exec(b))![1]));
    // On a list matched to one home, each sale's line ends with its difference in parentheses; the card shows it.
    const matched = turn.resultPage?.mode === "matched";
    const notes = cards.map((b) => (matched && LIST_LINE.test(b) ? /\(([^()]{1,120})\)$/.exec(b.trim())?.[1] : undefined));
    homes = shown.map((home: ActiveListing, i) => {
      const sold = isSoldHome(home);
      return {
        id: home.listingId,
        position: positions[i]!,
        address: home.address || `MLS# ${home.displayId}`,
        city: home.city,
        price: sold ? home.closePrice : home.price,
        priceKind: sold ? "sale" : "asking",
        beds: home.beds,
        baths: home.baths,
        sqft: home.sqft,
        ...(home.photoUrl && /^https:\/\/[^\s"'<>]+$/.test(home.photoUrl) ? { photoUrl: home.photoUrl } : {}),
        ...(home.zip ? { zip: home.zip } : {}),
        kind: homeKind(home.type),
        ...(home.hoa != null && home.hoa > 0 ? { hoa: home.hoa, hoaStatus: "fee" as const } : home.hasHoa === false ? { hoaStatus: "none" as const } : home.hasHoa === true ? { hoaStatus: "unreported" as const } : {}),
        ...(sold && home.yearBuilt ? { yearBuilt: home.yearBuilt } : {}),
        ...(home.daysOnMarket != null && home.daysOnMarket >= 0 ? { daysOnMarket: home.daysOnMarket } : {}),
        ...(sold ? { closeDate: home.closeDate } : {}),
        ...(home.latitude != null && home.longitude != null ? { lat: Number(home.latitude.toFixed(6)), lng: Number(home.longitude.toFixed(6)) } : {}),
        ...(notes[i] ? { note: notes[i] } : {}),
      };
    });
    const first = blocks.findIndex(isCard);
    text = blocks.slice(0, first).join("\n\n");
    after = blocks.slice(first).filter((b) => !isCard(b)).join("\n\n");
  }
  const actions = webActions(turn.followUp?.actions ?? [], turn.resultPage, homes);
  let description: WebReply["description"];
  if (!homes && turn.listingDescription) {
    const boundary = `\n\n${turn.listingDescription.preview}\n\n`;
    const position = written.indexOf(boundary);
    if (position >= 0) {
      text = written.slice(0, position);
      after = written.slice(position + boundary.length);
      description = turn.listingDescription;
    }
  }
  // UI formatting F5 (AC-U2): a details card written as text (the buying steps carry no view) keeps its heading but not
  // its "#N"; the result cards above already number the homes.
  if (!homes) {
    text = text.replace(DETAIL_NUMBER, "");
    after = after.replace(DETAIL_NUMBER, "");
  }
  // UI formatting F3: the list's same-city note ends with a typed ask; the "Same city only" button carries it here.
  if (actions.some((a) => a.message === "same city only")) {
    text = text.replace(SAME_CITY_ASK, ".");
    after = after.replace(SAME_CITY_ASK, ".");
  }
  // F5 review: the welcome and the note drawn under a view carry typed asks of their own (the returning visitor's line,
  // an email set aside); the same hints are replaced there.
  const closing = turn.view && turn.followUp?.web && !turn.followUp.inReply ? turn.followUp.web : undefined;
  const hinted = (s: string | undefined) => (s ? (turn.followUp?.replace ?? []).reduce((r, h) => replaceHint(r, h.text, h.web), s) : s);
  const viewAfter = [hinted(turn.trailing), closing].filter(Boolean).join("\n\n");
  return {
    text: [hinted(turn.welcome), text].filter(Boolean).join("\n\n"),
    ...(homes ? { homes } : {}),
    ...(turn.resultPage ? { resultPage: turn.resultPage } : {}),
    ...(after ? { after } : {}),
    ...(turn.provenance.length ? { sourceLines: turn.provenance } : {}),
    ...(photo ? { photo } : {}),
    ...(description ? { description } : {}),
    ...(actions.length ? { actions } : {}),
    ...(turn.view ? { view: turn.view } : {}),
    // The view replaces the text on the page, so what the text says after the answer is drawn under the view: the
    // trailing note, and (F6) the follow-up's plain sentence when no button carries it ("Name a third city …").
    ...(turn.view && !after && viewAfter ? { after: viewAfter } : {}),
  };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json; charset=utf-8", ".woff2": "font/woff2", ".map": "application/json; charset=utf-8",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
};

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SECURITY_HEADERS, ...headers });
  res.end(JSON.stringify(body));
}

function cookieValue(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** A request that changes state must come from the page this server serves, not from another site in the same browser. */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] === undefined || req.headers["sec-fetch-site"] === "same-origin" || req.headers["sec-fetch-site"] === "none";
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function createWebServer(options: WebServerOptions = {}): Server {
  const turn = options.turn ?? orchestrate;
  // One turn at a time per conversation: a session is read, changed, and written back.
  const queues = new Map<string, Promise<unknown>>();
  const recent = new Map<string, number[]>();
  // D127: today's count per person (or per visitor without the proxy). Kept in memory only, so a person's name never
  // reaches a file or the turn log; a restart starts the day's counts again, which suits a small team.
  const daily = new Map<string, { day: string; count: number }>();
  const clock = options.now ?? Date.now;

  function allowed(key: string, now: number): boolean {
    const times = (recent.get(key) ?? []).filter((t) => t > now - 60_000);
    if (times.length >= TURNS_PER_MINUTE) {
      recent.set(key, times);
      return false;
    }
    times.push(now);
    recent.set(key, times);
    if (recent.size > 5_000) for (const [k, list] of recent) if (!list.some((t) => t > now - 60_000)) recent.delete(k);
    return true;
  }

  /** Counts one message against today's limit; false once the limit is reached. Days follow the server's time zone. */
  function withinDailyLimit(key: string, now: number): boolean {
    if (!options.dailyLimit) return true;
    const day = new Date(now).toLocaleDateString("en-CA");
    const entry = daily.get(key);
    const count = entry?.day === day ? entry.count : 0;
    if (count >= options.dailyLimit) return false;
    daily.set(key, { day, count: count + 1 });
    if (daily.size > 5_000) for (const [k, e] of daily) if (e.day !== day) daily.delete(k);
    return true;
  }

  /** The signed-in person named by the proxy; only read when the deployment says the proxy sets it. */
  function personOf(req: IncomingMessage): string | null {
    const value = req.headers[PERSON_HEADER];
    return typeof value === "string" && PERSON_NAME.test(value) ? value.toLowerCase() : null;
  }

  function visitorOf(req: IncomingMessage): { visitor: string; setCookie?: string } {
    const existing = cookieValue(req, VISITOR_COOKIE);
    if (existing && VISITOR_ID.test(existing)) return { visitor: existing };
    const visitor = randomBytes(16).toString("hex");
    return { visitor, setCookie: `${VISITOR_COOKIE}=${visitor}; Path=/; HttpOnly; SameSite=Strict${options.secureCookie ? "; Secure" : ""}; Max-Age=31536000` };
  }

  function serveStatic(req: IncomingMessage, res: ServerResponse, path: string): void {
    const root = options.staticDir;
    if (!root || !existsSync(join(root, "index.html"))) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...SECURITY_HEADERS });
      res.end("The web page has not been built. Run: npm run web");
      return;
    }
    const requested = normalize(join(root, decodeURIComponent(path)));
    const inside = requested === root || requested.startsWith(root + sep);
    const file = inside && existsSync(requested) && statSync(requested).isFile() ? requested : join(root, "index.html");
    const hashed = file.includes(`${sep}assets${sep}`);
    // D152: the page sends its origin (never a path) with cross-origin requests, so a key restricted to this site's
    // address works; API responses keep "no-referrer".
    // Re-review F1: only the page itself (index.html) sends its origin, so the Maps script it adds after "Show map"
    // works with a referrer-restricted key; stylesheets and scripts keep "no-referrer", so the font request carries none.
    const page = file.endsWith(`${sep}index.html`);
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache", ...SECURITY_HEADERS, ...(page ? { "Referrer-Policy": "strict-origin-when-cross-origin" } : {}) });
    if (req.method === "HEAD") res.end();
    else res.end(readFileSync(file));
  }

  return createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      if (path === "/api/health") return json(res, 200, { ok: true });
      // D152: what the page needs to draw a map. The key is a referrer-restricted browser key, public by design.
      if (path === "/api/config" && req.method === "GET") return json(res, 200, { maps: options.maps ?? null }, { "Cache-Control": "no-store" });

      if (path === "/api/chat" && req.method === "POST") {
        if (!sameOrigin(req)) return json(res, 403, { error: "This request did not come from the chat page." });
        if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "Send JSON." });
        const body = await readBody(req);
        if (body === null) return json(res, 413, { error: "That message is too long." });
        let parsed: { conversationId?: unknown; message?: unknown; source?: unknown; resultAction?: unknown };
        try {
          parsed = JSON.parse(body) as typeof parsed;
        } catch {
          return json(res, 400, { error: "The request was not valid JSON." });
        }
        const action = parsed?.resultAction;
        if (!parsed || (action !== undefined && !isResultAction(action))) return json(res, 400, { error: "Invalid result action." });
        const conversationId = typeof parsed.conversationId === "string" ? parsed.conversationId : "";
        const message = typeof parsed.message === "string" ? parsed.message.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE_CHARS) : "";
        if (!CHAT_ID.test(conversationId) || !message) return json(res, 400, { error: "A conversation id and a message are required." });
        // Behind the proxy, no signed-in person means the request did not come through it.
        const person = options.trustPersonHeader ? personOf(req) : null;
        if (options.trustPersonHeader && !person) return json(res, 401, { error: "Please sign in to use the chat." });
        const { visitor, setCookie } = visitorOf(req);
        const headers: Record<string, string> = setCookie ? { "Set-Cookie": setCookie } : {};
        const limitKey = person ? `person:${person}` : visitor;
        const now = clock();
        if (!allowed(limitKey, now)) return json(res, 429, { error: "Too many messages in a minute. Please wait a moment." }, headers);
        if (!withinDailyLimit(limitKey, now)) {
          return json(res, 429, { error: `You've reached today's limit of ${options.dailyLimit} messages. It resets at midnight.` }, headers);
        }
        const userId = `web:${visitor}:${conversationId}`;
        // D84: "Ask the primer" selected in the composer. Only the one known value is accepted; anything else is ignored.
        const primerOnly = parsed.source === "primer";
        const run = (queues.get(userId) ?? Promise.resolve()).catch(() => undefined).then(() => turn(userId, message, { ...(options.deps?.() ?? {}), webGrid: true, ...(action ? { resultAction: action } : {}), ...(primerOnly ? { primerOnly: true } : {}) }));
        queues.set(userId, run);
        try {
          const result = await run;
          return json(res, 200, toWebReply(result), headers);
        } catch (error) {
          if (error instanceof ResultPageExpired) return json(res, 409, { error: "This set of results has expired. Run the search again to refresh it." }, headers);
          console.error("web chat:", (error as Error).name);
          return json(res, 200, { text: FALLBACK_REPLY } satisfies WebReply, headers);
        } finally {
          if (queues.get(userId) === run) queues.delete(userId);
        }
      }

      const chat = /^\/api\/chat\/([A-Za-z0-9-]{8,64})$/.exec(path);
      if (chat && req.method === "DELETE") {
        if (!sameOrigin(req)) return json(res, 403, { error: "This request did not come from the chat page." });
        const existing = cookieValue(req, VISITOR_COOKIE);
        // Only the visitor's own chat can be forgotten; without the cookie there is nothing of theirs to forget.
        if (existing && VISITOR_ID.test(existing)) clearSession(`web:${existing}:${chat[1]}`);
        return json(res, 200, { ok: true });
      }

      if (path.startsWith("/api/")) return json(res, 404, { error: "Not found." });
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, SECURITY_HEADERS);
        res.end();
        return;
      }
      serveStatic(req, res, path);
    })().catch((error) => {
      console.error("web server:", (error as Error).name);
      if (!res.headersSent) json(res, 500, { error: "Something went wrong." });
      else res.end();
    });
  });
}
