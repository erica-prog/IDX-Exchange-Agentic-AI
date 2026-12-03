// The knowledge agent (ADR-0008, "ragAgent" in the registry): answers a
// definitional question from the retrieved chunks of the indexed sources,
// names each source, says when the sources do not cover the question, and
// shows both definitions when the primer and this assistant disagree.

import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation, KnowledgeAsk } from "../../nlu/interpretation.js";
import { DEFAULT_SNAPSHOT_METRICS, METRICS, type MetricDef, type MetricId } from "../market-analytics/metrics.js";
import type { AgentReply } from "../property-search/agent.js";
import { followUp, type FollowUp } from "../../presentation/follow-up.js";
import type { MetricCompareView, ReplyView } from "../../presentation/reply-view.js";
import { LOW_VOLUME_SALES } from "../market-analytics/facts.js";
import { runKnowledgeSearch, type KnowledgeFn, type KnowledgeHit, type KnowledgeResult } from "./python-bridge.js";
import { fieldPassage, sectionOf, sectionPassages } from "./sections.js";

export interface KnowledgeDeps {
  knowledge?: KnowledgeFn;
}

export const NOT_COVERED =
  "I don't have that in my reference material, so I won't guess. I can explain real-estate terms (DOM, sale-to-list, escrow), the data fields and columns, how I compute the market numbers, or my saved market summaries.";

export const PRIMER_NOT_COVERED = "The primer doesn't cover that. Clear the primer source to ask about homes or the market.";

export const UNAVAILABLE = "My reference material isn't available right now, so I can't explain that. Please try again in a moment.";

export const SUMMARY_EXCERPT_WORDS = 120;

export const WHICH_TERM = `Which term do you mean? For example ${DEFAULT_SNAPSHOT_METRICS.map((id) => METRICS[id].label).join(", ")}, or a field like AssociationFee.`;

const OWN_SOURCES = new Set(["method", "metric"]);
const DOCUMENT_SOURCES = new Set(["primer", "trestle", "schema"]);

/** The citation line under a passage: document and section, or this assistant's own rule, or a dated summary. */
export function sourceLine(hit: KnowledgeHit): string {
  switch (hit.source) {
    case "primer":
      return `From the ${hit.title}, ${hit.section}.`;
    case "trestle":
      return `From the ${hit.title}.`;
    case "schema":
      return `From this assistant's database schema notes (${hit.section}).`;
    case "method":
      return `How this assistant computes it (its rule "${hit.section}").`;
    case "metric":
      return "This assistant's own metric definition.";
    case "summary":
      return `From this assistant's saved market summary: ${hit.section}.`;
    default:
      return `From ${hit.title}${hit.section ? `, ${hit.section}` : ""}.`;
  }
}

function heading(hit: KnowledgeHit): string {
  if (hit.source === "method") return `*How this assistant counts it: ${hit.section.toLowerCase()}*`;
  if (hit.source === "metric") return `*${hit.term} (this assistant's definition)*`;
  if (hit.source === "summary") return `*${hit.term} (${hit.section.replace(`${hit.term} `, "")})*`;
  return `*${hit.term}*`;
}

/** A second passage worth showing: one whose term the question also named, from the other family of sources
 * (a document when the top is this assistant's own rule, and the reverse) so a disagreement is visible; else any other source. */
export function companionOf(hits: KnowledgeHit[]): KnowledgeHit | undefined {
  const top = hits[0];
  if (!top) return undefined;
  const named = hits.slice(1).filter((h) => h.source !== top.source && h.source !== "summary" && h.lexical > 0);
  const otherFamily = named.find((h) => (OWN_SOURCES.has(top.source) && DOCUMENT_SOURCES.has(h.source)) || (DOCUMENT_SOURCES.has(top.source) && OWN_SOURCES.has(h.source)));
  return otherFamily ?? named[0];
}

export interface FormattedKnowledge {
  text: string;
  shown: KnowledgeHit[];
  /** The closing invitation, kept out of `text` (D139). */
  followUp?: FollowUp;
  /** The same answer as components (D138). */
  view?: ReplyView;
}

/** After a full passage: "why?" names the sources; the web shows them in its source disclosure instead. */
export const WHY_FOLLOW_UP = followUp('Say "why?" for where it came from.');

/** After a "tell me more" with still more to show. */
export const MORE_AGAIN_FOLLOW_UP = followUp('Say "tell me more" to keep going, or "why?" for where it came from.', [{ label: "Tell me more", message: "tell me more" }]);

/** After a short definition: more of the passage, or its sources. */
export const MORE_FOLLOW_UP = followUp('Say "tell me more" for the full passage, or "why?" for where it came from.', [{ label: "Tell me more", message: "tell me more" }]);

/** The first sentences of a long passage, cut at a sentence or line boundary once `words` is reached. */
export function excerpt(text: string, words: number = SUMMARY_EXCERPT_WORDS): { text: string; truncated: boolean } {
  const pieces = text.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  const kept: string[] = [];
  let count = 0;
  for (const piece of pieces) {
    if (count >= words) break;
    kept.push(piece);
    count += piece.split(/\s+/).length;
  }
  const truncated = kept.length < pieces.length;
  return { text: kept.join(" ").replace(/\s+\*/g, "\n*").trim(), truncated };
}

export function formatKnowledgeReply(result: KnowledgeResult): FormattedKnowledge {
  // "Unavailable" is not "no": the sources may well cover it, the retriever just could not run.
  if (result.error) return { text: UNAVAILABLE, shown: [] };
  if (result.abstain || !result.hits.length) return { text: NOT_COVERED, shown: [] };
  const top = result.hits[0]!;
  const companion = companionOf(result.hits);
  const topText = top.source === "summary" ? excerpt(top.text).text : top.text;
  const blocks: string[] = [`${heading(top)}\n${topText}\n${sourceLine(top)}`];
  if (companion) {
    blocks.push(`${heading(companion)}\n${companion.text}\n${sourceLine(companion)}`);
    const differs = (DOCUMENT_SOURCES.has(top.source) && OWN_SOURCES.has(companion.source)) || (OWN_SOURCES.has(top.source) && DOCUMENT_SOURCES.has(companion.source));
    if (differs) blocks.push("Where the two definitions differ, the numbers I quote follow my own rule.");
  }
  if (top.source === "summary") {
    const city = top.term.replace(/\s+summary$/i, "");
    blocks.push(`That is a saved document, not a live read. Ask "how's the market in ${city}?" for the current numbers. Ask "the full analysis for ${city}" for the whole picture.`);
  }
  // D143: a stale index is named in the provenance ("why?" and the web's source disclosure), not in the answer.
  return { text: blocks.join("\n\n"), shown: companion ? [top, companion] : [top], ...(top.source === "summary" ? {} : { followUp: WHY_FOLLOW_UP }) };
}

/** Where a passage comes from, as a reader would name it (D82). */
export function sourceLabel(hit: KnowledgeHit): string {
  switch (hit.source) {
    case "primer":
      return `${hit.title}, ${hit.section}`;
    case "trestle":
      return hit.title;
    case "schema":
      return `this assistant's database schema notes (${hit.section})`;
    case "method":
      return `this assistant's rule "${hit.section}"`;
    case "metric":
      return "this assistant's metric definition";
    case "summary":
      return `this assistant's saved market summary (${hit.section})`;
    default:
      return hit.section ? `${hit.title}, ${hit.section}` : hit.title;
  }
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Detail for "tell me more", not the first answer: sample-size rules and field types (D81). */
const TECHNICAL = /\b(?:cautions?\s+when|own\s+minimum|minimum\s+is|measured\s+in\s+\w+\)|size\s+\d|Decimal\b)/i;

/** The first sentences of a passage, without an opening "DOM: Days on Market." label or technical asides. */
export function plainSentences(text: string, max = 2, words = 60): string {
  let pieces = text.replace(/^[^:\n]{1,60}\([^)]*\):\s*/, "").split(/(?<=[.!?])\s+|\n+/).map((p) => p.trim()).filter(Boolean);
  if (pieces.length > 1 && pieces[0]!.includes(":") && pieces[0]!.split(/\s+/).length <= 6) pieces = pieces.slice(1);
  const kept: string[] = [];
  let count = 0;
  for (const piece of pieces.filter((p) => !TECHNICAL.test(p))) {
    if (kept.length >= max || count >= words) break;
    kept.push(/[.!?]$/.test(piece) ? piece : `${piece}.`);
    count += piece.split(/\s+/).length;
  }
  return kept.join(" ");
}

function metricFor(ask: KnowledgeAsk | undefined): MetricDef | undefined {
  return ask?.metric && ask.metric in METRICS ? METRICS[ask.metric as MetricId] : undefined;
}

/**
 * D81: the short answer. A plain sentence or two first (this assistant's own definition when it computes the number),
 * then the source in one line, naming the document's own definition when it differs. Detail waits for "tell me more".
 */
export function formatShortKnowledge(result: KnowledgeResult, ask?: KnowledgeAsk): FormattedKnowledge {
  if (result.error) return { text: UNAVAILABLE, shown: [] };
  if (result.abstain || !result.hits.length) return { text: NOT_COVERED, shown: [] };
  const top = result.hits[0]!;
  // A saved summary is a document with a date: shown as before.
  if (top.source === "summary") return formatKnowledgeReply(result);
  const companion = companionOf(result.hits);
  const pair = [top, companion].filter((h): h is KnowledgeHit => Boolean(h));
  // "How do you compute the trend?" asks for the method itself, so this assistant's rule leads, not the metric's one-liner.
  const methodHit = result.hits.find((h) => h.source === "method");
  const asksMethod = /^\s*how\s+(?:do|does|did|would|is|are)\b/i.test(ask?.query ?? "") && Boolean(methodHit ?? pair.find((h) => OWN_SOURCES.has(h.source)));
  const own = (asksMethod ? methodHit : undefined) ?? pair.find((h) => OWN_SOURCES.has(h.source));
  const doc = pair.find((h) => DOCUMENT_SOURCES.has(h.source));
  // D84-D85: with the primer as the source, its explanation leads and this assistant's rule follows it.
  const primerFirst = Boolean(ask?.strict || ask?.preferPrimer) && doc?.source === "primer";
  const metric = asksMethod || primerFirst ? undefined : metricFor(ask);
  const primary = primerFirst ? doc! : asksMethod || metric || (own && !doc) ? (own ?? top) : (doc ?? top);
  const title = metric ? capitalize(metric.label) : asksMethod ? capitalize(own!.section) : (doc ?? top).term.split(":")[0]!.trim();
  const lead = metric
    ? `${metric.plain} A higher value means ${metric.higherMeans}.`
    : plainSentences(primary.text, asksMethod ? 3 : 2, asksMethod ? 90 : 60) || primary.text;
  const lines = [`*${title}*`, lead];
  // Asked by another name ("list-to-close ratio"): this assistant's rule says which figure that is.
  const otherName = metric && own && !(ask?.query ?? "").toLowerCase().includes(metric.label.split(/\s+/)[0]!);
  if (otherName) lines.push(`In this assistant's numbers: ${plainSentences(own!.text, 2, 70)}`);
  if (!metric && own && doc && primary === doc) lines.push(`In this assistant's numbers: ${plainSentences(own.text, 1)}`);
  let source = `Source: ${sourceLabel(primary)}.`;
  const other = primary === own ? doc : own ?? pair.find((h) => h !== primary);
  if (other && primary === own) {
    const theirs = plainSentences(other.text, 1, 30);
    source += ` The ${sourceLabel(other)}${theirs ? `, defines it as: "${theirs.replace(/\.$/, "")}."` : " also explains it."} The numbers I quote follow this assistant's rule.`;
  }
  // A second document (a field's standard description beside this project's column note) gets its own short line.
  if (other && primary !== own && DOCUMENT_SOURCES.has(other.source)) {
    const theirs = plainSentences(other.text, 1, 40);
    if (theirs) lines.push(`${capitalize(sourceLabel(other))}: ${theirs}`);
  }
  lines.push(source);
  // D138: a metric this assistant computes, with a document's own definition beside it, as two cards.
  const view: MetricCompareView | undefined = metric && own && doc
    ? {
        kind: "metricCompare",
        title: capitalize(metric.label),
        lead: metric.plain,
        assistant: { title: "Assistant calculation", badge: "Used for assistant statistics", text: metric.definition, minSales: metric.minSales, cautionBelow: LOW_VOLUME_SALES },
        document: { title: `${doc.source === "primer" ? "Primer" : "Reference"} definition`, badge: capitalize(sourceLabel(doc)), text: plainSentences(doc.text, 2, 40) || doc.text },
        note: "Where the definitions differ, the figures this assistant reports follow its own calculation.",
      }
    : undefined;
  return { text: lines.join("\n"), shown: other ? [primary, other] : [primary], followUp: MORE_FOLLOW_UP, ...(view ? { view } : {}) };
}

/** "Why?" after a definition (D82): each source by name and what it contributed. Retrieval scores stay in the turn log. */
export function knowledgeProvenance(query: string, result: KnowledgeResult, shown: KnowledgeHit[]): string[] {
  void query;
  if (result.error) return ["My reference material could not be searched just now, so nothing was looked up."];
  if (result.abstain || !shown.length) return ["Nothing in my reference material covers that question closely enough, so I didn't answer from it."];
  const lines = shown.map((h, i) => {
    const role = OWN_SOURCES.has(h.source)
      ? "how this assistant measures it; the numbers I quote follow this rule"
      : h.source === "summary"
        ? "a saved document with its own date, not a live read"
        : i === 0
          ? "the explanation shown"
          : "its own definition, given for comparison";
    return `${capitalize(sourceLabel(h))}: ${role}.`;
  });
  if (result.stale.length) lines.push("My reference index is older than its sources, so this may be out of date.");
  return lines;
}

/** What a whole-section or "tell me more" answer shows, and the passages it adds to the seen list. */
export interface IncrementalKnowledge extends FormattedKnowledge {
  seen: string[];
}

/** The section's own name: "Property Types" from "section 9 Property Types". */
function sectionTitle(passages: KnowledgeHit[]): string {
  const first = passages[0];
  return first ? first.section.replace(/^section\s+\d+\s+/i, "").split(",")[0]!.trim() : "";
}

/** A table row's text without its leading label: "Condo: Unit within ..." becomes "Unit within ...". */
function rowText(hit: KnowledgeHit): string {
  return hit.text.replace(new RegExp(`^${hit.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*`, "i"), "");
}

/** The MLS PropertyType values the Trestle field list names as examples ("Residential, Lease, ..."). */
export function propertyTypeExamples(): string | null {
  const row = fieldPassage("PropertyType");
  const m = row ? /such as\s+(.+?)(?:,?\s*etc\.*)?\s*$/i.exec(row.text) : null;
  return m ? m[1]!.replace(/\.+$/, "").trim() : null;
}

/** "Compare condo and townhouse" and "search one type": what a property-types answer invites. */
const TYPES_FOLLOW_UP = followUp('Say "what\'s the difference between a condo and a townhouse?" to compare two, or "condos in Pasadena" to search one type.', [
  { label: "Compare condo and townhouse", message: "What's the difference between a condo and a townhouse?" },
]);

/**
 * D141: a broad question about a primer section gets the whole section, in the primer's order: its introduction,
 * every row (one line each), and its analyst note. The count is the primer's own ("5 property types in this primer"),
 * never a claim about every MLS category (AC-C3); the Trestle field list's own examples are named beside it.
 */
export function formatSectionAnswer(section: string, options: { strict?: boolean } = {}): IncrementalKnowledge | null {
  const passages = sectionPassages(section);
  if (!passages.length) return null;
  const title = sectionTitle(passages);
  const rows = passages.filter((p) => p.chunkId.includes(":row-"));
  const intro = passages.find((p) => !p.chunkId.includes(":row-") && !/analyst note/i.test(p.term));
  const notes = passages.filter((p) => /analyst note/i.test(p.term));
  const lines = [`*${title}*`];
  if (intro) lines.push(plainSentences(intro.text, 2, 60) || intro.text);
  if (rows.length) {
    lines.push("", `The primer explains ${rows.length} ${title.toLowerCase()}:`);
    // Whole rows (review F1): a shortened row would make "there is nothing more in it" untrue.
    for (const row of rows) lines.push(`• *${row.term}*: ${rowText(row)}`);
  }
  for (const note of notes) lines.push("", `Analyst note: ${note.text}`);
  const doc = passages[0]!;
  let source = `Source: ${doc.title}, ${doc.section.split(",")[0]}. These are the ${rows.length} ${title.toLowerCase()} this primer explains, not every MLS category.`;
  const examples = section === "primer:9" && !options.strict ? propertyTypeExamples() : null;
  if (examples) source += ` The MLS PropertyType field also uses values such as ${examples} (Trestle field list).`;
  lines.push("", source);
  return {
    text: lines.join("\n"),
    shown: passages,
    seen: passages.map((p) => p.chunkId),
    ...(section === "primer:9" ? { followUp: TYPES_FOLLOW_UP } : {}),
    view: {
      kind: "sectionCards",
      title,
      intro: intro ? plainSentences(intro.text, 2, 60) || intro.text : "",
      count: rows.length,
      cards: rows.map((row) => ({
        name: row.term,
        definition: rowText(row),
        ...(section === "primer:9" && TYPE_SEARCH[row.term] && row.term !== "Manufactured" ? { search: TYPE_SEARCH[row.term] } : {}),
      })),
      ...(notes.length ? { note: notes.map((n) => n.text).join(" ") } : {}),
      source: `${doc.title}, ${doc.section.split(",")[0]}`,
      ...(examples ? { alsoKnown: `The MLS PropertyType field also uses values such as ${examples} (Trestle field list).` } : {}),
    },
  };
}

/** How to search each primer type, in words the search parser reads as a type filter (src/nlu/property-filters.ts). */
export const TYPE_SEARCH: Readonly<Record<string, string>> = {
  "Single Family": "single-family homes",
  Condo: "condos",
  Townhouse: "townhouses",
  "Multi-Family": "multi-family homes",
  Manufactured: "manufactured homes",
};

/** "What's the difference between a condo and a townhouse?" */
const DIFFERENCE = /difference\s+between\s+(?:an?\s+|the\s+)?(.+?)\s+and\s+(?:an?\s+|the\s+)?(.+?)\s*[?.!]*$/i;

function sameTerm(asked: string, term: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, " ").trim().replace(/(?:es|s)$/, "");
  const a = norm(asked);
  const t = norm(term);
  return a === t || a.startsWith(`${t} `) || t.startsWith(`${a} `) || (t === "condo" && /^condominium/.test(a)) || (t === "single family" && /^(?:single family home|house|sfr)$/.test(a));
}

/**
 * D141: the comparison a property-types answer offers. When both sides are rows of the same primer section, both rows
 * are shown in full, side by side in the primer's order; otherwise the ranked answer stands.
 */
export function formatRowComparison(query: string, hits: readonly KnowledgeHit[], city?: string): IncrementalKnowledge | null {
  const m = DIFFERENCE.exec(query);
  if (!m) return null;
  // Property types only (review F6): elsewhere ("DOM and CDOM") the ranked answer keeps this assistant's own rule.
  const section = hits.map((h) => sectionOf(h.chunkId)).find((s) => s === "primer:9");
  if (!section) return null;
  const rows = sectionPassages(section).filter((p) => p.chunkId.includes(":row-"));
  const left = rows.find((r) => sameTerm(m[1]!, r.term));
  const right = rows.find((r) => sameTerm(m[2]!, r.term));
  if (!left || !right || left === right) return null;
  const pair = rows.filter((r) => r === left || r === right);
  const doc = pair[0]!;
  return {
    text: [
      `*${left.term} vs. ${right.term}*`,
      ...pair.map((r) => `• *${r.term}*: ${rowText(r)}`),
      "",
      `Source: ${doc.title}, ${doc.section.split(",")[0]}.`,
    ].join("\n"),
    shown: pair,
    seen: pair.map((r) => r.chunkId),
    followUp: (() => {
      const words = [left, right].map((r) => TYPE_SEARCH[r.term] ?? r.term.toLowerCase());
      const asked = (w: string) => (city ? `${w} in ${city}` : w);
      return followUp(
        city ? `Say "${asked(words[0]!)}" or "${asked(words[1]!)}" to search one type.` : `Say "${words[0]}" or "${words[1]}" with a city to search one type.`,
        [left, right].filter((r) => r.term !== "Manufactured").map((r, i) => ({ label: `Search ${words[i]}`, message: asked(words[i]!) })),
      );
    })(),
  };
}

/** True when every sentence of the passage (four words or more) appears in the reply text. */
function wholeIn(reply: string, hit: KnowledgeHit): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9$%]+/g, " ").trim();
  const said = norm(reply);
  const sentences = rowText(hit).split(/(?<=[.!?])\s+|\n+/).map(norm).filter((s) => s.split(" ").length >= 4);
  return sentences.length > 0 && sentences.every((s) => said.includes(s));
}

/** Passages per "tell me more". */
const MORE_PER_TURN = 2;

/**
 * D142: "tell me more" never repeats. It shows, in order, this assistant's full rule (the first answer gave only its
 * summary), then the retrieved documents not yet shown, then the rest of the primer section the definition came from,
 * at most two passages a turn. When nothing new is left it says so and offers a next step instead of the same text.
 */
export function formatMoreKnowledge(result: KnowledgeResult, seen: readonly string[], subject: string, isMetric = false): IncrementalKnowledge {
  if (result.error) return { text: UNAVAILABLE, shown: [], seen: [] };
  if (result.abstain || !result.hits.length) return { text: NOT_COVERED, shown: [], seen: [] };
  const done = new Set(seen);
  const candidates: Array<{ hit: KnowledgeHit; key: string }> = [];
  const add = (hit: KnowledgeHit, key = hit.chunkId) => {
    if (!done.has(key) && !candidates.some((c) => c.key === key)) candidates.push({ hit, key });
  };
  const top = result.hits.slice(0, 3);
  for (const h of top.filter((h) => OWN_SOURCES.has(h.source))) add(h, `${h.chunkId}#full`);
  for (const h of top.filter((h) => !OWN_SOURCES.has(h.source) && h.source !== "summary")) add(h);
  const section = top.map((h) => sectionOf(h.chunkId)).find((s): s is string => Boolean(s));
  if (section) for (const h of sectionPassages(section)) add(h);
  if (!candidates.length) {
    return {
      text: `That's everything my reference material has on ${subject} (${result.hits.slice(0, 2).map(sourceLabel).join("; ")}).${isMetric ? ` Ask how it looks in a city, for example "${subject} in Pasadena".` : " Ask about a related term."}`,
      shown: [],
      seen: [],
      followUp: WHY_FOLLOW_UP,
    };
  }
  const now = candidates.slice(0, MORE_PER_TURN);
  const blocks = now.map(({ hit }) => `${heading(hit)}\n${hit.text}\n${sourceLine(hit)}`);
  const families = new Set(now.map(({ hit }) => (OWN_SOURCES.has(hit.source) ? "own" : "doc")));
  if (families.size > 1) blocks.push("Where the two definitions differ, the numbers I quote follow my own rule.");
  const more = candidates.length > now.length;
  return {
    text: blocks.join("\n\n"),
    shown: now.map((c) => c.hit),
    seen: now.map((c) => c.key),
    followUp: more ? MORE_AGAIN_FOLLOW_UP : WHY_FOLLOW_UP,
  };
}

/** Provenance for a whole-section answer: the document and section, read in full rather than ranked. */
function sectionProvenance(shown: KnowledgeHit[], examples: boolean): string[] {
  const doc = shown[0];
  if (!doc) return [];
  const lines = [`${doc.title}, ${doc.section.split(",")[0]}: the whole section (${shown.length} passages), in the primer's order.`];
  if (examples) lines.push("Trestle Property field list (RESO standard), PropertyType: the example values named under the list.");
  return lines;
}

export async function ragAgent(session: UserSession, interp: Interpretation, deps: KnowledgeDeps = {}): Promise<AgentReply> {
  const ask = interp.knowledge;
  if (!ask?.query) {
    const focus = session.discourse.focus;
    const inSnapshot = focus?.kind === "market" ? ` In that snapshot: ${DEFAULT_SNAPSHOT_METRICS.map((id) => METRICS[id].label).join(", ")}.` : "";
    return { reply: `${WHICH_TERM}${inSnapshot}`, summary: "asked which term to define", provenance: [], pendingQuestion: null };
  }
  const remember = (seen: string[]) => ({
    discourse: {
      ...session.discourse,
      lastKnowledge: {
        query: ask.query,
        ...(ask.metric ? { metric: ask.metric } : {}),
        ...(ask.sources ? { sources: ask.sources } : {}),
        ...(ask.section ? { section: ask.section } : {}),
        seen: [...new Set([...(ask.full ? ask.seen ?? [] : []), ...seen])],
      },
    },
  });
  // D141: a whole section, read from the chunk files; "tell me more" after it has nothing new to add.
  if (ask.section) {
    const whole = formatSectionAnswer(ask.section, { strict: ask.strict });
    if (whole) {
      const done = new Set(ask.full ? ask.seen ?? [] : []);
      if (ask.full && whole.seen.every((id) => done.has(id))) {
        const subject = sectionTitle(whole.shown).toLowerCase();
        return {
          reply: `That's the whole primer section on ${subject}; there is nothing more in it. I can compare two types, or search homes of one type.`,
          summary: `nothing more on ${subject}`,
          provenance: sectionProvenance(whole.shown, false),
          pendingQuestion: null,
          followUp: TYPES_FOLLOW_UP,
          sessionChanges: remember([]),
        };
      }
      return {
        reply: whole.text,
        summary: `listed the primer's ${sectionTitle(whole.shown).toLowerCase()}`,
        provenance: sectionProvenance(whole.shown, ask.section === "primer:9" && !ask.strict && Boolean(propertyTypeExamples())),
        pendingQuestion: null,
        ...(whole.followUp ? { followUp: whole.followUp } : {}),
        ...(whole.view ? { view: whole.view } : {}),
        sessionChanges: remember(whole.seen),
        // No knowledge facts: a 100-word rewrite would drop types from the list.
      };
    }
  }
  const retrieve = deps.knowledge ?? runKnowledgeSearch;
  // D85: the primer first; every source when the primer has nothing on it.
  const sources = ask.sources ?? (ask.preferPrimer ? ["primer"] : undefined);
  let result = await retrieve(ask.query, { topK: 3, ...(sources ? { sources } : {}) });
  if (ask.preferPrimer && !ask.sources && !result.error && result.abstain) result = await retrieve(ask.query, { topK: 3 });
  // D84: the primer only, and say so plainly when it does not cover the question.
  if (ask.strict && !result.error && (result.abstain || !result.hits.length)) {
    return { reply: PRIMER_NOT_COVERED, summary: "the primer does not cover that", provenance: ["The Real Estate Data Analyst Primer was searched and has no passage on that question."], pendingQuestion: null };
  }
  // A metric this assistant computes always shows its own rule beside a document's definition (AC-K9), even when the retriever ranked only documents.
  if (ask.metric && !result.error && !result.abstain && !result.hits.some((h) => OWN_SOURCES.has(h.source))) {
    const own = await retrieve(ask.query, { topK: 1, sources: ["method", "metric"] });
    const rule = own.hits[0];
    if (rule && !own.error) result = { ...result, hits: [...result.hits, { ...rule, lexical: Math.max(rule.lexical, 1) }] };
  }
  const top = result.hits[0];
  const subject = ask.metric && ask.metric in METRICS ? METRICS[ask.metric as MetricId].label : top?.term.split(":")[0]!.trim() ?? "that";
  // D142: "tell me more" adds only what was not shown; a saved summary keeps its own full reply.
  const incremental = ask.full && top?.source !== "summary"
    ? formatMoreKnowledge(result, ask.seen ?? [], subject, Boolean(ask.metric && ask.metric in METRICS))
    : !ask.full && !result.error && !result.abstain ? formatRowComparison(ask.query, result.hits, session.discourse.focus?.city ?? session.discourse.lastReferencedCity) : null;
  const formatted = incremental ?? (ask.full ? formatKnowledgeReply(result) : formatShortKnowledge(result, ask));
  const { text, shown, followUp: next, view } = formatted;
  // Review F3: a document passage counts as seen only when every sentence of it was shown; a summary leaves the
  // rest for "tell me more". This assistant's own rule is keyed "#full" in formatMoreKnowledge, so its summary never hides it.
  const seenNow = incremental ? incremental.seen : shown.map((h) => (OWN_SOURCES.has(h.source) || wholeIn(text, h) ? h.chunkId : `${h.chunkId}#summary`));
  const defined = shown[0]?.term;
  // A saved summary makes its city the subject, so "and now?", "why?", and "more" follow it.
  const summaryCity = shown[0]?.source === "summary" ? shown[0].term.replace(/\s+summary$/i, "") : undefined;
  const focus: Focus | undefined = summaryCity ? { kind: "market", query: ask.query, city: summaryCity, itemIds: [], page: 1, market: { metrics: [], scope: { cities: [summaryCity] }, depth: "quick" } } : undefined;
  return {
    reply: text,
    summary: result.error ? "reference material unavailable" : defined ? `defined ${defined}` : incremental ? `nothing more on ${subject}` : `no reference material for that question`,
    // Review F4: "nothing left" still names the sources the answers came from, not "nothing covers that".
    provenance: knowledgeProvenance(ask.query, result, shown.length || !incremental ? shown : result.hits.slice(0, 2)),
    pendingQuestion: null,
    ...(focus ? { focus } : {}),
    ...(next ? { followUp: next } : {}),
    ...(view ? { view } : {}),
    sessionChanges: remember(seenNow),
    // For the grounded rewrite (IDX_LLM=on): the passages, never more than the retriever returned. Review F5: only the
    // first answer is rewritten; a rewrite of "tell me more" or a comparison would answer the original question again.
    ...(incremental ? {} : { facts: { kind: "knowledge", query: ask.query, hits: result.hits, shown: shown.map((h) => h.chunkId), abstain: result.abstain || Boolean(result.error), stale: result.stale } }),
  };
}
