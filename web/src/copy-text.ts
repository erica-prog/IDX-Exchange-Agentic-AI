// What "Copy answer" puts on the clipboard: what the page shows. A brief replaces the answer's text on the page, and
// that text is the WhatsApp version (with its typed asks), so a brief is copied as plain text from the brief itself:
// the title and status, the lead, the figures, each card's labelled rows with their notes, the cautions, and the
// source. Other answers copy their text as before.

import type { BriefView, ChatMessage, ExamplesView } from "./types";

function rowLines(label: string, value: string, items: string[] | undefined, notes: string[] | undefined): string[] {
  const head = value ? `${label}: ${value}` : `${label}:`;
  return [head, ...(items ?? []).map((i) => `  - ${i}`), ...(notes ?? []).map((n) => `  ${n}`)];
}

export function briefText(view: BriefView): string {
  const blocks: string[] = [];
  blocks.push(view.status ? `${view.title} (${view.status.label})` : view.title);
  blocks.push(view.lead);
  if (view.kpis.length) blocks.push(view.kpis.flatMap((k) => rowLines(k.label, k.value, undefined, k.detail ? [k.detail] : undefined)).join("\n"));
  for (const card of view.cards) blocks.push([card.title, ...card.rows.flatMap((r) => rowLines(r.label, r.value, r.items, r.notes))].join("\n"));
  for (const group of view.chips ?? []) {
    blocks.push([`${group.title} (${group.items.length})`, ...group.items.map((i) => (i.type ? `${i.name} (${i.type})` : i.name))].join("\n"));
  }
  if (view.notes?.length) blocks.push(view.notes.join("\n"));
  blocks.push(view.source);
  return blocks.filter(Boolean).join("\n\n");
}

/** F5's Help: what the page shows, each group's examples one per line. */
export function examplesText(view: ExamplesView): string {
  return [view.title, view.lead, ...view.groups.map((g) => [g.title, ...g.examples.map((e) => `  - ${e.label}`)].join("\n")), view.note].filter(Boolean).join("\n\n");
}

export function copyText(message: Pick<ChatMessage, "text" | "view" | "after">): string {
  if (message.view?.kind === "examples") return [examplesText(message.view), message.after].filter(Boolean).join("\n\n");
  if (message.view?.kind !== "brief") return message.text;
  return [briefText(message.view), message.after].filter(Boolean).join("\n\n");
}
