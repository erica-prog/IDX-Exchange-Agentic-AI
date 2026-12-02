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
import { orchestrate, type OrchestratorDeps, type TurnResult } from "../../orchestrator/orchestrate.js";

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
}

export interface WebReply {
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
  actions?: Array<{ label: string; message: string }>;
}

/** The reply without its closing hint paragraph, which the orchestrator appended for text channels (D139). */
export function withoutFollowUp(reply: string, followUp: TurnResult["followUp"]): string {
  if (!followUp?.text) return reply;
  if (reply === followUp.text) return "";
  const at = reply.lastIndexOf(`\n\n${followUp.text}`);
  return at < 0 ? reply : reply.slice(0, at) + reply.slice(at + 2 + followUp.text.length);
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
}

/** Set by the Caddy proxy after sign-in (deploy/Caddyfile), replacing anything the browser sent. */
export const PERSON_HEADER = "x-idx-user";
const PERSON_NAME = /^[a-z0-9._-]{1,32}$/i;

const CARD_BLOCK = /^#(\d+)\s+\*/;
// The details card's photo line (presentation/property-cards.ts). Only an https link from the feed is passed on.
const PHOTO_LINE = /^Photo \(1 of (\d+)[^)]*\): (https:\/\/[^\s"'<>]+)$/m;
const DETAIL_HEADING = /^(?:#\d+\s+)?\*([^*\n]+)\*/;

/**
 * What the page draws for one turn. When the reply is a numbered list of homes and the agent returned exactly
 * those homes, the cards carry them and the list leaves the text; otherwise the text is shown as written.
 */
export function toWebReply(turn: Pick<TurnResult, "reply" | "welcome" | "shown" | "provenance" | "listingPhotos" | "listingDescription" | "followUp">): WebReply {
  // Typed hints become buttons on the web (D139): the hint paragraph leaves the text.
  const reply = withoutFollowUp(turn.reply, turn.followUp);
  const actions = (turn.followUp?.actions ?? []).filter((a) => a.label.trim() && a.message.trim());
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
  const blocks = written.split(/\n\s*\n/);
  const cards = blocks.filter((b) => CARD_BLOCK.test(b));
  const shown = turn.shown ?? [];
  let text = written;
  let after = "";
  let homes: WebHome[] | undefined;
  if (cards.length > 0 && cards.length === shown.length) {
    const positions = cards.map((b) => Number(CARD_BLOCK.exec(b)![1]));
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
      };
    });
    const first = blocks.findIndex((b) => CARD_BLOCK.test(b));
    text = blocks.slice(0, first).join("\n\n");
    after = blocks.slice(first).filter((b) => !CARD_BLOCK.test(b)).join("\n\n");
  }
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
  return {
    text: [turn.welcome, text].filter(Boolean).join("\n\n"),
    ...(homes ? { homes } : {}),
    ...(after ? { after } : {}),
    ...(turn.provenance.length ? { sourceLines: turn.provenance } : {}),
    ...(photo ? { photo } : {}),
    ...(description ? { description } : {}),
    ...(actions.length ? { actions } : {}),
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
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": hashed ? "public, max-age=31536000, immutable" : "no-cache", ...SECURITY_HEADERS });
    if (req.method === "HEAD") res.end();
    else res.end(readFileSync(file));
  }

  return createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;
      if (path === "/api/health") return json(res, 200, { ok: true });

      if (path === "/api/chat" && req.method === "POST") {
        if (!sameOrigin(req)) return json(res, 403, { error: "This request did not come from the chat page." });
        if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return json(res, 415, { error: "Send JSON." });
        const body = await readBody(req);
        if (body === null) return json(res, 413, { error: "That message is too long." });
        let parsed: { conversationId?: unknown; message?: unknown; source?: unknown };
        try {
          parsed = JSON.parse(body) as typeof parsed;
        } catch {
          return json(res, 400, { error: "The request was not valid JSON." });
        }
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
        const run = (queues.get(userId) ?? Promise.resolve()).catch(() => undefined).then(() => turn(userId, message, { ...(options.deps?.() ?? {}), ...(primerOnly ? { primerOnly: true } : {}) }));
        queues.set(userId, run);
        try {
          const result = await run;
          return json(res, 200, toWebReply(result), headers);
        } catch (error) {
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
