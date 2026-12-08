// The owner, 2026-12-07: every answer draws the same card on the web, "why?" included. WhatsApp keeps the bullets.
// The card sorts the provenance lines without rewording them: a short "Label: text" line is a labelled row (a
// definition, the window), any other short line is a data item, and a line that does not fit (too long, or past the
// caps) stays in the "Where this came from" drawer, which holds every line as before (UI formatting D177).

import type { BriefCard, BriefRow, BriefView } from "./reply-view.js";

const ROW_LABEL = /^([A-Za-z][^:]{1,38}):\s+(.+)$/s;
const MAX_VALUE = 300;
const MAX_ITEM = 200;
const MAX_ITEMS = 8;
// One card holds every row (twelve at most), so the data row leaves eleven for the rules: two cards side by side left a
// short data card beside a tall, narrow column of rules on the web.
const MAX_ROWS = 11;

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The "why?" card, or null when no line fits a row (the text then stands, as before). */
export function provenanceBrief(lines: readonly string[]): BriefView | null {
  const data: string[] = [];
  const labelled: BriefRow[] = [];
  let left = 0;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = ROW_LABEL.exec(line);
    // A date or a number in the label part ("Closed residential sales for Irvine, 2026-03-31 …") is data, not a label.
    if (m && !/\d/.test(m[1]!)) {
      // A "Label: value" line is a row or stays in the drawer; it never becomes a bare data item (review F4).
      if (m[2]!.length <= MAX_VALUE && labelled.length < MAX_ROWS) labelled.push({ label: capitalize(m[1]!.trim()), value: m[2]!.trim() });
      else left += 1;
    } else if (line.length <= MAX_ITEM && data.length < MAX_ITEMS) data.push(line);
    else left += 1;
  }
  const rows: BriefRow[] = [...(data.length ? [{ label: "Data", value: "", items: data }] : []), ...labelled];
  if (!rows.length) return null;
  const cards: BriefCard[] = [{ title: "What it is based on", rows }];
  return {
    kind: "brief",
    title: "Where that came from",
    lead: "The data and the rules behind the last answer.",
    kpis: [],
    cards,
    ...(left ? { notes: [`${left === 1 ? "One more line is" : `${left} more lines are`} under "Where this came from" below, word for word.`] } : {}),
    source: "Source: the data and rules recorded with the last answer.",
  };
}
