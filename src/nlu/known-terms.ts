// Terms the reference material explains (D80): the primer's section titles, this assistant's rules and metric
// names, with their aliases. A question whose subject is one of these is a definition question even when its words
// look like data ("days on market") or it starts with "the" ("the transaction lifecycle"). Read once from the chunk
// files the knowledge index is built from; with no chunk files the list is empty and the sentence-shape rules apply.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CHUNK_FILES = ["primer.jsonl", "method.jsonl"].map((f) => fileURLToPath(new URL(`../../knowledge/chunks/${f}`, import.meta.url)));

/** Generic headings inside primer sections: not terms anyone asks about by name. */
const GENERIC = /^(?:analyst note|example calculation|why this matters for analysis|how it is calculated|when deals fall through|key data fields you will encounter|stage \d.*)$/;

/** "The The Transaction Lifecycle?" -> "the transaction lifecycle"; "List Price vs. Close Price" -> "list price vs close price". */
export function normalizeTerm(text: string): string {
  return collapseRepeatedWords(text)
    .toLowerCase()
    .replace(/\bvs\.?(?=\s)/g, "vs")
    .replace(/[?!.,;:"]+/g, " ")
    .replace(/^\s*(?:(?:the|a|an)\s+)+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** "the The Transaction" -> "the Transaction": a word typed twice is read once. */
export function collapseRepeatedWords(text: string): string {
  return text.replace(/\b(\w+)(\s+\1\b)+/gi, "$1");
}

function variants(term: string): string[] {
  const t = normalizeTerm(term);
  if (!t) return [];
  const out = new Set([t]);
  // "list price vs close price: why the difference matters" -> "list price vs close price"
  const head = normalizeTerm(term.split(":")[0]!);
  if (head) out.add(head);
  // "days on market (dom)" -> "days on market" and "dom"; "supply (active listings)" -> "supply" only, since a
  // bracketed phrase that is not an acronym is a gloss, often a data phrase ("active listings").
  const paren = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(head);
  if (paren) {
    out.add(paren[1]!.trim());
    if (/^[a-z]{2,5}$/.test(paren[2]!.trim()) && /\(([A-Z]{2,5})\)/.test(term)) out.add(paren[2]!.trim());
  }
  // "property types" <-> "property type"
  for (const v of [...out]) out.add(v.endsWith("s") ? v.slice(0, -1) : `${v}s`);
  // ", as this assistant counts it" and similar qualifiers
  for (const v of [...out]) {
    const cut = v.split(/,\s*/)[0]!;
    if (cut) out.add(cut);
  }
  // Issues-2 R1: a heading's generic qualifier is optional when asking ("home financing basics" -> "home financing"),
  // and so is the document's own subject before a heading ("mls status codes" -> "status codes").
  for (const v of [...out]) {
    const bare = v.replace(/\s+(?:basics?|fundamentals?)$/, "").replace(/^mls\s+(?=\S+\s+\S)/, "");
    if (bare !== v && bare.length >= 2) out.add(bare);
  }
  return [...out].filter((v) => v.length >= 2);
}

/** "CDOM: Cumulative Days on Market. ..." -> "Cumulative Days on Market", when the words' initials spell the acronym. */
export function acronymExpansion(term: string, text: string): string | null {
  if (!/^[A-Z]{2,5}$/.test(term)) return null;
  const m = new RegExp(`^${term}:\\s*([A-Za-z][A-Za-z\\s-]+?)\\.`).exec(text);
  if (!m) return null;
  const initials = m[1]!.split(/[\s-]+/).filter(Boolean).map((w) => w[0]!.toUpperCase()).join("");
  return initials === term ? m[1]!.trim() : null;
}

/** "Sale-to-list and list-to-close" (a rule that covers two named ratios) -> each name; method headings only. */
function headingParts(term: string): string[] {
  const parts = term.split(/\s+and\s+/i).map((p) => p.trim());
  return parts.length > 1 ? parts.filter((p) => p.length >= 2) : [];
}

/** A generic head noun a reader adds to a named rule: "the sale-to-list ratio" names the rule "sale-to-list". */
const HEAD_NOUN = /\s+ratio$/;

let cache: Set<string> | null = null;
let titledCache: Set<string> | null = null;

/** Terms that may follow "the" ("what is the transaction lifecycle"): primer sections and this assistant's rules, not
 * metric names, because "what is the price range" or "what is the median price" asks for a figure. */
export function titledTerms(): Set<string> {
  if (!titledCache) knownTerms();
  return titledCache ?? new Set();
}

export function knownTerms(): Set<string> {
  if (cache) return cache;
  const terms = new Set<string>();
  const titled = new Set<string>();
  for (const file of CHUNK_FILES) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const chunk = JSON.parse(line) as { term?: unknown; source?: unknown; text?: unknown };
        // Term names only: aliases include everyday data phrases ("active listings", "asking price") that would turn a
        // request for homes or figures into a definition. An acronym's own expansion, spelled out in its row, is a name.
        const term = typeof chunk.term === "string" ? chunk.term : null;
        const expansion = term && typeof chunk.text === "string" ? acronymExpansion(term, chunk.text) : null;
        const parts = term && chunk.source === "method" ? headingParts(term) : [];
        const names = [term, expansion, ...parts].filter((n): n is string => typeof n === "string");
        for (const name of names)
          for (const v of variants(name)) {
            if (GENERIC.test(v)) continue;
            terms.add(v);
            if (chunk.source !== "metric") titled.add(v);
          }
      } catch {
        // A malformed line is skipped; the sentence-shape rules still apply.
      }
    }
  }
  cache = terms;
  titledCache = titled;
  return terms;
}

/** True when the subject names something the reference material explains (`titled`: after "the"). */
export function isKnownTerm(subject: string, titled = false): boolean {
  const s = normalizeTerm(subject);
  const terms = titled ? titledTerms() : knownTerms();
  return s.length >= 2 && (terms.has(s) || (HEAD_NOUN.test(s) && terms.has(s.replace(HEAD_NOUN, ""))));
}

/** For tests: forget the cached list. */
export function resetKnownTerms(): void {
  cache = null;
  titledCache = null;
}
