// Issues-3 D194: a column is explained from its own sources, found by its exact name, never by ranking. The sources, in
// the order the answer uses them:
//   - this assistant's schema note on the column ("L_Keyword2 in rets_property: meaning: bedrooms …"), with the label
//     the table definition gives it, if any;
//   - the Trestle (RESO) field row of the same name;
//   - for a vendor-named column with no note, the table definition's label (knowledge/column-labels.json, written
//     from the db/ dumps by scripts/knowledge/column-labels.ts), with how this assistant reads it;
//   - otherwise a notice that no definition is available, with the column's type.
// A note that covers several columns ("L_Address, L_City, L_Zip in rets_property: …") answers for each of them, under the
// name asked. No other field's passage can answer, because no retriever is asked.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { columnsNamed } from "../../nlu/columns.js";
import type { KnowledgeHit } from "./python-bridge.js";
import { fieldPassage, generalNotes, methodPassages, tableNotes } from "./sections.js";

const LABELS_FILE = fileURLToPath(new URL("../../../knowledge/column-labels.json", import.meta.url));

/** How this assistant reads the vendor columns that have no schema note (src/data/listings.ts). */
const USES: Readonly<Record<string, string>> = {
  "rets_property.LA1_UserFirstName": "This assistant joins it with LA1_UserLastName for the listing agent's name when ListAgentFullName is empty (home details and the listing agent's contact).",
  "rets_property.LA1_UserLastName": "This assistant joins it with LA1_UserFirstName for the listing agent's name when ListAgentFullName is empty (home details and the listing agent's contact).",
  "rets_property.LO1_OrganizationName": "This assistant shows it as the listing office (home details and the listing agent's contact).",
  "rets_property.LMD_MP_Latitude": "This assistant reads it, with LMD_MP_Longitude, for the home's place on the map.",
  "rets_property.LMD_MP_Longitude": "This assistant reads it, with LMD_MP_Latitude, for the home's place on the map.",
};

let labels: Record<string, Record<string, string>> | null = null;

function labelOf(table: string, name: string): string | undefined {
  if (!labels) {
    try {
      labels = existsSync(LABELS_FILE) ? (JSON.parse(readFileSync(LABELS_FILE, "utf8")) as Record<string, Record<string, string>>) : {};
    } catch {
      labels = {};
    }
  }
  return labels[table]?.[name];
}

/** Column-like names in a passage ("DaysOnMarket", "california_sold"): how many it is about. */
const COLUMN_WORD = /\b(?:[A-Z][a-z]+(?:[A-Z][a-z]*)+|[A-Za-z]+_[A-Za-z0-9_]+)\b/g;
const word = (name: string) => new RegExp(String.raw`(?<![\w])${name}(?![\w])`);

/**
 * Review F1: this assistant's rule for a sales column its market numbers come from ("DaysOnMarket" -> "Days on market,
 * as this assistant counts it"): the method passage that names the column and the fewest other column names.
 */
function methodFor(name: string): KnowledgeHit | undefined {
  const naming = methodPassages().filter((m) => word(name).test(m.text));
  return naming.sort((a, b) => new Set(a.text.match(COLUMN_WORD)).size - new Set(b.text.match(COLUMN_WORD)).size)[0];
}

/** The columns a note is about: the list before " in <table>:". */
function noteColumns(note: KnowledgeHit, table: string): string[] {
  const at = note.text.indexOf(` in ${table}:`);
  return at < 0 ? [note.term] : note.text.slice(0, at).split(/,\s*/).map((c) => c.trim());
}

/**
 * The passages that explain one column, primary first, each under the column's own name. Empty when the column is not
 * in that table.
 */
export function columnPassages(name: string, table: string): KnowledgeHit[] {
  const column = columnsNamed(name).find((c) => c.table === table);
  if (!column) return [];
  const own = (hit: KnowledgeHit, lexical: number, extra: Partial<KnowledgeHit> = {}): KnowledgeHit => ({ ...hit, term: column.name, score: 1, lexical, ...extra });
  const notes = tableNotes(table).filter((n) => noteColumns(n, table).includes(column.name));
  const meaning = notes.find((n) => /\bin [a-z_]+: meaning:/.test(n.text));
  const coverage = notes.find((n) => /\bin [a-z_]+: coverage:/.test(n.text));
  const trestle = fieldPassage(column.name);
  const label = labelOf(table, column.name);
  const labelled = label ? ` The table definition labels it '${label}'.` : "";
  const hits: KnowledgeHit[] = [];
  if (meaning) {
    const text = labelled ? `${meaning.text.replace(/\.?\s*$/, ".")}${labelled}` : meaning.text;
    hits.push(own(meaning, 1, labelled ? { text, section: `${meaning.section}, with the table definition's label` } : {}));
  }
  if (trestle) hits.push(own(trestle, 1));
  // The market numbers come from the sales table, so its columns carry this assistant's own rule beside the documents (AC-K9).
  const rule = table === "california_sold" ? methodFor(column.name) : undefined;
  if (rule) hits.push({ ...rule, score: 1, lexical: 1 });
  if (!meaning && label) {
    const use = USES[`${table}.${column.name}`];
    hits.push({
      chunkId: `columns:${table}:${column.name}`,
      source: "tabledef",
      title: `the ${table} table definition (column comment)${use ? ", and how this assistant reads the column" : ""}`,
      section: "",
      term: column.name,
      text: `The table definition labels it '${label}'.${use ? ` ${use}` : ""}`,
      aliases: [],
      meta: { type: column.type },
      score: 1,
      lexical: 1,
    });
  }
  // Coverage figures are detail for "tell me more", unless they are this assistant's only note on the column.
  if (coverage) hits.push(own(coverage, meaning ? 0 : 1));
  // Review F2: a column only a note about the whole data names ("up_date", the listings' snapshot date) is explained by it.
  const general = hits.length ? undefined : generalNotes().find((n) => word(column.name).test(n.text));
  if (general) hits.push(own(general, 1));
  if (!hits.length) {
    hits.push({
      chunkId: `columns:${table}:${column.name}`,
      source: "tabledef",
      title: `the ${table} column list`,
      section: "",
      term: column.name,
      text: `A definition of ${column.name} is unavailable: it is not in the Trestle (RESO) field list, this assistant's schema notes do not cover it, and the ${table} table definition gives it no label. Its type is ${column.type || "not recorded"}.`,
      aliases: [],
      meta: { type: column.type },
      score: 1,
      lexical: 1,
    });
  }
  return hits;
}
