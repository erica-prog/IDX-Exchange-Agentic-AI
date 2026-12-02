// The chat's connection to the real assistant: the server in
// src/channels/web/server.ts, reached at /api on the page's own address.
// The server knows the visitor by its own cookie; this file sends only the
// chat's id and the message. Building with VITE_IDX_CLIENT=demo swaps in the
// scripted demo, which needs no server (the browser tests use it).

import { demoClient } from "./demo.js";
import type { ChatClient, ChatMessage, Home, ReplyAction } from "./types.js";

interface ServerHome {
  id: string;
  position: number;
  address: string;
  city: string;
  price: number;
  priceKind: "asking" | "sale";
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  photoUrl?: string;
}

interface ServerReply {
  text?: unknown;
  homes?: ServerHome[];
  after?: unknown;
  photo?: { url?: unknown; alt?: unknown; count?: unknown; urls?: unknown; title?: unknown };
  description?: { preview?: unknown; full?: unknown };
  sourceLines?: unknown;
  actions?: unknown;
  error?: unknown;
}

const MAX_ACTIONS = 4;

/** Only well-formed buttons with short text; anything else from the server is ignored. */
function toActions(value: unknown): ReplyAction[] {
  if (!Array.isArray(value)) return [];
  return (value as Array<{ label?: unknown; message?: unknown } | null>)
    .filter((a): a is ReplyAction => a !== null && typeof a === "object" && typeof a.label === "string" && typeof a.message === "string")
    .map((a) => ({ label: a.label.trim().slice(0, 60), message: a.message.trim().slice(0, 200) }))
    .filter((a) => a.label && a.message)
    .slice(0, MAX_ACTIONS);
}

const UNREACHABLE =
  "I couldn't reach the IDX Exchange assistant. Check that it is running (npm run web), then try again.";

function toHome(h: ServerHome): Home {
  return {
    id: h.id,
    name: h.address,
    city: h.city,
    askingPrice: h.price,
    beds: h.beds,
    baths: h.baths,
    sqft: h.sqft,
    description: "",
    position: h.position,
    priceLabel: h.priceKind === "sale" ? "sale price" : "asking price",
    ...(typeof h.photoUrl === "string" && h.photoUrl.startsWith("https://") ? { photoUrl: h.photoUrl } : {}),
  };
}

export function createLiveClient(fetcher: typeof fetch = fetch): ChatClient {
  return {
    live: true,
    async reply(message, _history, conversationId, options): Promise<Omit<ChatMessage, "id" | "role">> {
      let response: Response;
      try {
        response = await fetcher("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ conversationId, message, ...(options?.source === "primer" ? { source: "primer" } : {}) }),
        });
      } catch {
        return { text: UNREACHABLE, live: true };
      }
      let body: ServerReply = {};
      try {
        body = (await response.json()) as ServerReply;
      } catch {
        return { text: UNREACHABLE, live: true };
      }
      if (!response.ok || typeof body.text !== "string") {
        return { text: typeof body.error === "string" ? body.error : UNREACHABLE, live: true };
      }
      const actions = toActions(body.actions);
      const sourceLines = Array.isArray(body.sourceLines) ? body.sourceLines.filter((l): l is string => typeof l === "string") : [];
      return {
        text: body.text,
        live: true,
        ...(body.description && typeof body.description.preview === "string" && typeof body.description.full === "string"
          ? { description: { preview: body.description.preview, full: body.description.full } } : {}),
        ...(Array.isArray(body.homes) && body.homes.length ? { homes: body.homes.map(toHome) } : {}),
        ...(typeof body.after === "string" && body.after ? { after: body.after } : {}),
        ...(body.photo && typeof body.photo.url === "string" && body.photo.url.startsWith("https://") && typeof body.photo.alt === "string"
          ? { photo: { url: body.photo.url, alt: body.photo.alt, count: typeof body.photo.count === "number" ? body.photo.count : 1,
              ...(Array.isArray(body.photo.urls) ? { urls: body.photo.urls.filter((url): url is string => typeof url === "string" && /^https:\/\/[^\s"'<>]+$/i.test(url)) } : {}),
              ...(typeof body.photo.title === "string" ? { title: body.photo.title } : {}) } }
          : {}),
        ...(sourceLines.length ? { sourceLines } : {}),
        ...(actions.length ? { actions } : {}),
      };
    },
    async forget(conversationId) {
      try {
        await fetcher(`/api/chat/${encodeURIComponent(conversationId)}`, { method: "DELETE", credentials: "same-origin" });
      } catch {
        // The chat is already gone from this browser; the server forgets it on its own after two hours.
      }
    },
  };
}

export const chatClient: ChatClient = import.meta.env?.VITE_IDX_CLIENT === "demo" ? demoClient : createLiveClient();
