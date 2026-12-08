import { isResultAction, isResultPage } from "../../src/presentation/result-page.js";
import { toView } from "./view-check.js";
import type { Conversation, ChatMessage, SourceCard, Home } from "./types.js";
// Preserve the existing key so saved conversations survive the UI rename.
export const STORAGE_KEY = "idx-exchange-demo-v1";
type StorageLike = Pick<Storage, "getItem" | "setItem">;
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;
const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
function source(v: unknown): v is SourceCard {
  return (
    object(v) &&
    [
      "id",
      "title",
      "geography",
      "period",
      "freshness",
      "priceType",
      "detail",
    ].every((k) => typeof v[k] === "string") &&
    ["listings", "sales", "reference"].includes(String(v.kind))
  );
}
function home(v: unknown): v is Home {
  return (
    object(v) &&
    ["id", "name", "city", "description"].every(
      (k) => typeof v[k] === "string",
    ) &&
    typeof v.askingPrice === "number" &&
    Number.isFinite(v.askingPrice) &&
    ["beds", "baths", "sqft"].every(
      (k) => v[k] === null || (typeof v[k] === "number" && Number.isFinite(v[k])),
    ) &&
    (v.pageId === undefined || typeof v.pageId === "string") &&
    (v.position === undefined || typeof v.position === "number") &&
    (v.priceLabel === undefined || typeof v.priceLabel === "string") &&
    (v.photoUrl === undefined || (typeof v.photoUrl === "string" && v.photoUrl.startsWith("https://")))
  );
}
const KINDS = new Set(["condo", "townhouse", "house", "other"]);
const HOA_STATES = new Set(["fee", "none", "unreported"]);
const finite = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** A restored home keeps an optional fact only when it has the shape a live reply would give it (client.ts toHome). */
export function cleanHome(h: Home): Home {
  const { zip, kind, hoa, hoaStatus, yearBuilt, daysOnMarket, closeDate, lat, lng, note, ...core } = h;
  return {
    ...core,
    ...(typeof zip === "string" && /^\d{5}(?:-\d{4})?$/.test(zip) ? { zip } : {}),
    ...(typeof kind === "string" && KINDS.has(kind) ? { kind } : {}),
    ...(finite(hoa, 0, 100_000) ? { hoa } : {}),
    ...(typeof hoaStatus === "string" && HOA_STATES.has(hoaStatus) ? { hoaStatus } : {}),
    ...(finite(yearBuilt, 1700, 2100) ? { yearBuilt } : {}),
    ...(finite(daysOnMarket, 0, 10_000) ? { daysOnMarket } : {}),
    ...(typeof closeDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(closeDate) ? { closeDate } : {}),
    ...(finite(lat, -90, 90) && finite(lng, -180, 180) ? { lat, lng } : {}),
    ...(typeof note === "string" && note.length > 0 && note.length <= 120 ? { note } : {}),
  };
}

/** The home a user message acted on (D173), in the shape send() gives it. */
function messageHome(v: unknown): boolean {
  return (
    object(v) && typeof v.id === "string" && typeof v.name === "string" && typeof v.city === "string" && typeof v.action === "string" &&
    (v.photoUrl === undefined || (typeof v.photoUrl === "string" && /^https:\/\/[^\s"'<>]+$/.test(v.photoUrl))) &&
    (v.kind === undefined || (typeof v.kind === "string" && KINDS.has(v.kind)))
  );
}

function message(v: unknown): v is ChatMessage {
  return (
    object(v) &&
    typeof v.id === "string" &&
    ["user", "assistant"].includes(String(v.role)) &&
    typeof v.text === "string" &&
    (v.home === undefined || messageHome(v.home)) &&
    (v.sources === undefined ||
      (Array.isArray(v.sources) && v.sources.every(source))) &&
    (v.resultPage === undefined || isResultPage(v.resultPage)) &&
    (v.homes === undefined ||
      (Array.isArray(v.homes) && v.homes.every(home))) &&
    (v.suggestions === undefined || strings(v.suggestions)) &&
    (v.activity === undefined || strings(v.activity)) &&
    (v.sourceLines === undefined || strings(v.sourceLines)) &&
    (v.live === undefined || typeof v.live === "boolean") &&
    (v.actions === undefined ||
      (Array.isArray(v.actions) && v.actions.every((a) => object(a) && typeof a.label === "string" && typeof a.message === "string"))) &&
    (v.after === undefined || typeof v.after === "string") &&
    (v.hiddenHomes === undefined || (strings(v.hiddenHomes) && v.hiddenHomes.length <= 200)) &&
    (v.mapRemoved === undefined || typeof v.mapRemoved === "boolean") &&
    (v.description === undefined || (object(v.description) && typeof v.description.preview === "string" && typeof v.description.full === "string")) &&
    (v.photo === undefined ||
      (object(v.photo) &&
        typeof v.photo.url === "string" &&
        v.photo.url.startsWith("https://") &&
        typeof v.photo.alt === "string" &&
        typeof v.photo.count === "number" &&
        (v.photo.title === undefined || typeof v.photo.title === "string") &&
        (v.photo.urls === undefined || (strings(v.photo.urls) && v.photo.urls.every((url) => /^https:\/\/[^\s"'<>]+$/i.test(url))))))
  );
}
export function loadChats(storage: StorageLike): {
  chats: Conversation[];
  warning?: string;
} {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { chats: [] };
    const value: unknown = JSON.parse(raw);
    if (
      !Array.isArray(value) ||
      !value.every(
        (c) =>
          object(c) &&
          typeof c.id === "string" &&
          typeof c.title === "string" &&
          typeof c.updatedAt === "number" &&
          Number.isFinite(c.updatedAt) &&
          Array.isArray(c.messages) &&
          c.messages.every(message),
      )
    )
      throw new Error("Invalid history");
    // A view saved by an older page that no longer matches is dropped; the answer's text still shows (D138).
    const chats = (value as Conversation[]).map((c) => ({
      ...c,
      messages: c.messages.map((original) => {
        // Re-review F2: saved homes get the same field checks as live ones, so a malformed pin or fact is dropped.
        const withHomes = original.homes ? { ...original, homes: original.homes.map(cleanHome) } : original;
        // D173: a saved button keeps its listing binding only in the shape the server accepts.
        const m = withHomes.actions
          ? { ...withHomes, actions: withHomes.actions.map(({ resultAction, once, ...a }) => ({ ...a, ...(isResultAction(resultAction) ? { resultAction } : {}), ...(once === true ? { once: true as const } : {}) })) }
          : withHomes;
        if (m.view === undefined) return m;
        const view = toView(m.view);
        if (view) return { ...m, view };
        const { view: _dropped, ...rest } = m;
        void _dropped;
        return rest;
      }),
    }));
    return { chats };
  } catch {
    return {
      chats: [],
      warning:
        "Saved chats could not be loaded. You can start a new conversation.",
    };
  }
}
export function saveChats(
  storage: StorageLike,
  chats: Conversation[],
): string | undefined {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(chats));
  } catch {
    return "Browser storage is unavailable or full. Your chats will last only for this visit.";
  }
}
/** F7: a change the visitor made to one message (hidden cards, a removed map), saved with the chat. */
export function patchMessage(chats: Conversation[], chatId: string, messageId: string, patch: Pick<ChatMessage, "hiddenHomes" | "mapRemoved">): Conversation[] {
  return chats.map((c) => (c.id === chatId ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m)) } : c));
}

export function appendReply(
  chats: Conversation[],
  chatId: string,
  reply: ChatMessage,
): Conversation[] {
  return chats.map((c) =>
    c.id === chatId
      ? { ...c, updatedAt: Date.now(), messages: [...c.messages, reply] }
      : c,
  );
}
