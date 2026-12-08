// UI formatting F4 (Intent D, D181): a table's columns as chips grouped by the schema notes' own domains, for the web.
// Built only from the notes' "columns of <table>" passage, the same one the text quotes, so the two never disagree;
// when the passage does not parse into groups that add up to its stated total, no brief is made and the reference
// card is drawn as before.

import type { BriefChipGroup, BriefView } from "../../presentation/reply-view.js";

/** D181's order: sale and listing, home, representation, location. */
const ORDER = ["sale and listing", "home", "representation", "location"];
/** The web validator's limit per group (web/src/view-check.ts). */
const MAX_PER_GROUP = 80;

// What each table holds, from the notes' "columns of <table>" intro passages, for a list passage that arrives without
// its intro (the active-listings list is a chunk of its own; review F4).
const HOLDS: Record<string, string> = { rets_property: "active listings (homes for sale)", california_sold: "closed sales (sold homes)" };
const COUNT = ["no", "one", "two", "three", "four", "five", "six"];
const COLUMN = /^([A-Za-z_][A-Za-z0-9_]*) \(([a-z]+)\)$/;

export interface ColumnsPassage {
  chunkId: string;
  section: string;
  text: string;
}

export function parseColumns(text: string): { table: string; intro: string; total: number; groups: BriefChipGroup[] } | null {
  const m = /^(?:(.*?)\s+)?(\w+) has (\d+) columns: (.+?)\.?$/s.exec(text.trim());
  if (!m) return null;
  const [, intro = "", table, totalText, body] = m;
  const groups: BriefChipGroup[] = [];
  for (const part of body!.split(/;\s+/)) {
    const g = /^([a-z][a-z ]*?(?: \([^)]*\))?): (.+)$/.exec(part.trim());
    if (!g) return null;
    const items = g[2]!.split(/,\s+/).map((c) => COLUMN.exec(c.trim()));
    if (items.some((i) => !i)) return null;
    groups.push({ title: g[1]!.charAt(0).toUpperCase() + g[1]!.slice(1), items: items.map((i) => ({ name: i![1]!, type: i![2]! })) });
  }
  const key = (title: string) => ORDER.findIndex((o) => title.toLowerCase().startsWith(o));
  groups.sort((a, b) => key(a.title) - key(b.title));
  return { table: table!, intro: intro.trim(), total: Number(totalText), groups };
}

export function columnsBrief(hit: ColumnsPassage): BriefView | null {
  if (!hit.chunkId.startsWith("schema:columns:")) return null;
  const parsed = parseColumns(hit.text);
  if (!parsed) return null;
  const counted = parsed.groups.reduce((n, g) => n + g.items.length, 0);
  if (counted !== parsed.total || parsed.groups.length > 6 || parsed.groups.some((g) => g.items.length > MAX_PER_GROUP)) return null;
  const holds = /holds (.+?)\.?$/.exec(parsed.intro)?.[1] ?? HOLDS[parsed.table];
  return {
    kind: "brief",
    title: `${parsed.table} columns`,
    lead: `${holds ? `The ${parsed.table} table holds ${holds}: ` : `The ${parsed.table} table has `}${parsed.total} columns in ${COUNT[parsed.groups.length] ?? parsed.groups.length} groups.`,
    kpis: [],
    cards: [],
    chips: parsed.groups,
    chipTable: parsed.table,
    source: `Source: this assistant's database schema notes (${hit.section}).`,
  };
}
