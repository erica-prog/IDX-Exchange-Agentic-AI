// Issues-3 D194: the two tables' column names, read from the schema notes' "columns of <table>" passages in
// knowledge/chunks/schema.jsonl (tracked and in the deployed image; knowledge/text is neither). A question naming a
// column ("tell me more about LA1_UserLastName", a bare "BuyerAgentLastName") is recognised by its exact name and
// answered from that column's own sources, never from the nearest field.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export type ColumnTable = "rets_property" | "california_sold";
export const COLUMN_TABLES: readonly ColumnTable[] = ["rets_property", "california_sold"];

export interface ColumnName {
  table: ColumnTable;
  /** The name as the table spells it. */
  name: string;
  /** The SQL type family from the column list ("varchar", "int"). */
  type: string;
}

const SCHEMA_FILE = fileURLToPath(new URL("../../knowledge/chunks/schema.jsonl", import.meta.url));
const LIST_CHUNK = /^schema:columns:([a-z_]+?)(?:-\d+)?$/;
const LISTED = /([A-Za-z_][A-Za-z0-9_]*) \(([a-z]+)\)/g;

let byName: Map<string, ColumnName[]> | null = null;
/** "<table>.<column>" for each column a schema note explains ("… in rets_property: meaning: …"). */
const explained = new Set<string>();

function load(): Map<string, ColumnName[]> {
  if (byName) return byName;
  const map = new Map<string, ColumnName[]>();
  try {
    if (existsSync(SCHEMA_FILE)) {
      // A table's list may be split over several passages ("schema:columns:rets_property", "…-2"): joined in file order.
      const lists = new Map<string, string[]>();
      for (const line of readFileSync(SCHEMA_FILE, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const chunk = JSON.parse(line) as { chunk_id?: unknown; text?: unknown };
        const table = typeof chunk.chunk_id === "string" ? LIST_CHUNK.exec(chunk.chunk_id)?.[1] : undefined;
        if (table && typeof chunk.text === "string") lists.set(table, [...(lists.get(table) ?? []), chunk.text]);
        const meaning = typeof chunk.text === "string" ? /^([A-Za-z0-9_, ]+?) in ([a-z_]+): meaning:/.exec(chunk.text) : null;
        if (meaning) for (const name of meaning[1]!.split(/,\s*/)) explained.add(`${meaning[2]}.${name.trim()}`);
      }
      for (const table of COLUMN_TABLES) {
        const listed = /has \d+ columns: (.+)$/s.exec((lists.get(table) ?? []).join(" "))?.[1] ?? "";
        for (const [, name, type] of listed.matchAll(LISTED)) {
          const entry: ColumnName = { table, name: name!, type: type! };
          const key = entry.name.toLowerCase();
          if (!map.get(key)?.some((c) => c.table === table)) map.set(key, [...(map.get(key) ?? []), entry]);
        }
      }
    }
  } catch {
    // An unreadable list means no column is recognised; questions take the term path as before.
  }
  byName = map;
  return map;
}

/** Every table's column with this name, case ignored; rets_property first. */
export function columnsNamed(word: string): ColumnName[] {
  return load().get(word.toLowerCase()) ?? [];
}

/** "LotSizeAcres", "LA1_UserLastName", "ViewYN": a name nobody types as an ordinary word ("City", "View", "Roof" are). */
export function identifierShaped(name: string): boolean {
  return /_/.test(name) || /[a-z][A-Z]|[A-Z]{2}[a-z]/.test(name);
}

/**
 * The forms that ask about one column: "tell me more about X", "what is X", "what does X mean?", "explain X", "define
 * X", a bare "X" or "X?", with an optional table ("Explain X (rets_property)", "X in table california_sold").
 */
const COLUMN_QUESTION =
  /^\s*(?:(?:can\s+you\s+|please\s+)?(?<cue>tell\s+me\s+(?:a\s+(?:bit|little)\s+)?(?:more\s+)?about|what(?:'s|\s+is|\s+are|\s+does)|explain|define|describe|(?:the\s+)?meaning\s+of)\s+)?(?:the\s+)?(?:(?:field|column)\s+)?`?(?<name>[A-Za-z_][A-Za-z0-9_]*)`?(?:\s+(?:field|column))?(?:\s*\(\s*(?<t1>rets_property|california_sold)\s*\)|\s+(?:in|from|of)\s+(?:the\s+)?(?:table\s+)?(?<t2>rets_property|california_sold)(?:\s+table)?)?(?:\s+(?:mean|means|stand\s+for))?\s*[?.!]*$/i;

export interface ColumnQuestion {
  name: string;
  table: ColumnTable;
}

/**
 * A question about one column, or null. `context` is the table whose column list (or one of whose columns) the last
 * answer showed. A name counts as a column when it is identifier-shaped, when its table is named or in context, or when
 * a question word comes with the column's exact spelling ("what is latlonfill"); a bare ordinary word does not.
 */
export function parseColumnQuestion(text: string, context?: string): ColumnQuestion | null {
  const m = COLUMN_QUESTION.exec(text);
  if (!m?.groups?.name) return null;
  const typed = m.groups.name;
  const found = columnsNamed(typed);
  if (!found.length) return null;
  const named = (m.groups.t1 ?? m.groups.t2)?.toLowerCase();
  const pick = named ? found.find((c) => c.table === named) : found.find((c) => c.table === context) ?? preferred(found);
  if (!pick) return null;
  const accepted = identifierShaped(pick.name) || Boolean(named) || pick.table === context || (Boolean(m.groups.cue) && typed === pick.name);
  return accepted ? { name: pick.name, table: pick.table } : null;
}

/**
 * A column in both tables, with no table named or shown (review F1, F4): the table whose schema note explains it
 * ("meaning"), and the sales table when both or neither do, since the market numbers come from it.
 */
function preferred(found: ColumnName[]): ColumnName | undefined {
  if (found.length < 2) return found[0];
  const noted = found.filter((c) => explained.has(`${c.table}.${c.name}`));
  return noted.length === 1 ? noted[0] : found.find((c) => c.table === "california_sold") ?? found[0];
}

/** For tests: read the list again. */
export function resetColumns(): void {
  byName = null;
  explained.clear();
}
