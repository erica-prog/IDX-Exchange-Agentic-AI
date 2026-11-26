// Where a conversation came from, for the one place that needs it: the email's "Open chat" button (D69).

/** The WhatsApp business chat. Mirrors WHATSAPP_URL in web/src/landing.tsx, without the prefilled greeting. */
export const WHATSAPP_CHAT_URL = "https://wa.me/12029148570";

export type Channel = "whatsapp" | "web";

/** Web chat user IDs are "web:<visitor>:<conversation>" (src/channels/web/server.ts); every other ID is a WhatsApp sender. */
export function channelOf(userId: string): Channel {
  return userId.startsWith("web:") ? "web" : "whatsapp";
}
