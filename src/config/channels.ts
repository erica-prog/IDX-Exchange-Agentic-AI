// Where a conversation came from, and the links an email uses to carry it on.

export const WHATSAPP_NUMBER = "12029148570";

/** The WhatsApp business chat, with no message typed. web/src/site.tsx has the same number. */
export const WHATSAPP_CHAT_URL = `https://wa.me/${WHATSAPP_NUMBER}`;

export const DEFAULT_WEB_URL = "https://chat.idxagentteamchat.com";

/** WhatsApp shows at most this much prefilled text. */
const WHATSAPP_TEXT_LIMIT = 140;

export type Channel = "whatsapp" | "web";

/** Web chat user IDs are "web:<visitor>:<conversation>" (src/channels/web/server.ts); every other ID is a WhatsApp sender. */
export function channelOf(userId: string): Channel {
  return userId.startsWith("web:") ? "web" : "whatsapp";
}

/**
 * The web chat's address for links in emails. PUBLIC_WEB_URL lets a local run point at localhost; anything that is
 * not a plain http(s) origin falls back to the deployed site rather than putting a strange link in someone's inbox.
 */
export function publicWebUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.PUBLIC_WEB_URL?.trim();
  if (!raw) return DEFAULT_WEB_URL;
  try {
    const url = new URL(raw);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.search || url.hash) return DEFAULT_WEB_URL;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return DEFAULT_WEB_URL;
  }
}

/** Opens the WhatsApp chat with `text` typed in the box. The person still presses send. */
export function whatsappLink(text: string): string {
  let message = text.replace(/\s+/g, " ").trim();
  if (message.length > WHATSAPP_TEXT_LIMIT) {
    const cut = message.slice(0, WHATSAPP_TEXT_LIMIT);
    message = cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : WHATSAPP_TEXT_LIMIT).trim();
  }
  return message ? `${WHATSAPP_CHAT_URL}?text=${encodeURIComponent(message)}` : WHATSAPP_CHAT_URL;
}

/** What a listing email asks on WhatsApp. The MLS number lets the assistant find the home in a new chat. */
export function listingAsk(home: { address: string | null; city: string; displayId: string }): string {
  const place = home.address ? `${home.address}, ${home.city}` : home.city;
  return `Tell me about ${place} (MLS# ${home.displayId})`;
}

export function marketAsk(city: string): string {
  return `Give me the full analysis for ${city}`;
}

/** Opens a new web chat on that listing's details. */
export function webHomeLink(listingId: string, base = publicWebUrl()): string {
  return `${base}/chat?${new URLSearchParams({ home: listingId })}`;
}

/** Opens a new web chat on that city's full market analysis, chart included. */
export function webMarketLink(city: string, base = publicWebUrl()): string {
  return `${base}/chat?${new URLSearchParams({ market: city })}`;
}
