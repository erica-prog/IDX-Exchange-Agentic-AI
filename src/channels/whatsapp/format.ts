// WhatsApp bubbles get unwieldy quickly, so channel replies show at most 5 cards.
export const WHATSAPP_MAX_CARDS = 5;

/** WhatsApp bold. */
export function bold(text: string): string {
  return `*${text}*`;
}

/** Joins non-empty paragraphs with a blank line, the shape OpenClaw streams paragraph by paragraph. */
export function paragraphs(...parts: Array<string | null | undefined | false>): string {
  return parts.filter((p): p is string => typeof p === "string" && p.trim() !== "").join("\n\n");
}
