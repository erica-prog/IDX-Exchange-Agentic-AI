// The knowledge agent (ADR-0008, "ragAgent" in the registry): answers a
// definitional question from the retrieved chunks of the indexed sources,
// names each source, says when the sources do not cover the question, and
// shows both definitions when the primer and this assistant disagree.

import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation, KnowledgeAsk } from "../../nlu/interpretation.js";
import { DEFAULT_SNAPSHOT_METRICS, METRICS, type MetricDef, type MetricId } from "../market-analytics/metrics.js";
import type { AgentReply } from "../property-search/agent.js";
import { followUp, type FollowUp } from "../../presentation/follow-up.js";
import { runKnowledgeSearch, type KnowledgeFn, type KnowledgeHit, type KnowledgeResult } from "./python-bridge.js";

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
}

/** After a full passage: "why?" names the sources; the web shows them in its source disclosure instead. */
export const WHY_FOLLOW_UP = followUp('Say "why?" for where it came from.');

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
  return { text: lines.join("\n"), shown: other ? [primary, other] : [primary], followUp: MORE_FOLLOW_UP };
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

export async function ragAgent(session: UserSession, interp: Interpretation, deps: KnowledgeDeps = {}): Promise<AgentReply> {
  const ask = interp.knowledge;
  if (!ask?.query) {
    const focus = session.discourse.focus;
    const inSnapshot = focus?.kind === "market" ? ` In that snapshot: ${DEFAULT_SNAPSHOT_METRICS.map((id) => METRICS[id].label).join(", ")}.` : "";
    return { reply: `${WHICH_TERM}${inSnapshot}`, summary: "asked which term to define", provenance: [], pendingQuestion: null };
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
  const { text, shown, followUp: next } = ask.full ? formatKnowledgeReply(result) : formatShortKnowledge(result, ask);
  const defined = shown[0]?.term;
  // A saved summary makes its city the subject, so "and now?", "why?", and "more" follow it.
  const summaryCity = shown[0]?.source === "summary" ? shown[0].term.replace(/\s+summary$/i, "") : undefined;
  const focus: Focus | undefined = summaryCity ? { kind: "market", query: ask.query, city: summaryCity, itemIds: [], page: 1, market: { metrics: [], scope: { cities: [summaryCity] }, depth: "quick" } } : undefined;
  return {
    reply: text,
    summary: result.error ? "reference material unavailable" : defined ? `defined ${defined}` : `no reference material for that question`,
    provenance: knowledgeProvenance(ask.query, result, shown),
    pendingQuestion: null,
    ...(focus ? { focus } : {}),
    ...(next ? { followUp: next } : {}),
    sessionChanges: { discourse: { ...session.discourse, lastKnowledge: { query: ask.query, ...(ask.metric ? { metric: ask.metric } : {}), ...(ask.sources ? { sources: ask.sources } : {}) } } },
    // For the grounded rewrite (IDX_LLM=on): the passages, never more than the retriever returned.
    facts: { kind: "knowledge", query: ask.query, hits: result.hits, shown: shown.map((h) => h.chunkId), abstain: result.abstain || Boolean(result.error), stale: result.stale },
  };
}
