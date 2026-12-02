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
    (v.position === undefined || typeof v.position === "number") &&
    (v.priceLabel === undefined || typeof v.priceLabel === "string") &&
    (v.photoUrl === undefined || (typeof v.photoUrl === "string" && v.photoUrl.startsWith("https://")))
  );
}
function message(v: unknown): v is ChatMessage {
  return (
    object(v) &&
    typeof v.id === "string" &&
    ["user", "assistant"].includes(String(v.role)) &&
    typeof v.text === "string" &&
    (v.sources === undefined ||
      (Array.isArray(v.sources) && v.sources.every(source))) &&
    (v.homes === undefined ||
      (Array.isArray(v.homes) && v.homes.every(home))) &&
    (v.suggestions === undefined || strings(v.suggestions)) &&
    (v.activity === undefined || strings(v.activity)) &&
    (v.sourceLines === undefined || strings(v.sourceLines)) &&
    (v.live === undefined || typeof v.live === "boolean") &&
    (v.actions === undefined ||
      (Array.isArray(v.actions) && v.actions.every((a) => object(a) && typeof a.label === "string" && typeof a.message === "string"))) &&
    (v.after === undefined || typeof v.after === "string") &&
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
    return { chats: value as Conversation[] };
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
