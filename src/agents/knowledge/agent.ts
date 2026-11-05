// The knowledge agent (ADR-0008, "ragAgent" in the registry): answers a
// definitional question from the retrieved chunks of the indexed sources,
// names each source, says when the sources do not cover the question, and
// shows both definitions when the primer and this assistant disagree.

import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation } from "../../nlu/interpretation.js";
import { DEFAULT_SNAPSHOT_METRICS, METRICS } from "../market-analytics/metrics.js";
import type { AgentReply } from "../property-search/agent.js";
import { runKnowledgeSearch, type KnowledgeFn, type KnowledgeHit, type KnowledgeResult } from "./python-bridge.js";

export interface KnowledgeDeps {
  knowledge?: KnowledgeFn;
}

export const NOT_COVERED =
  "I don't have that in my reference material, so I won't guess. I can explain real-estate terms (DOM, sale-to-list, escrow), the data fields and columns, how I compute the market numbers, or my saved market summaries.";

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
}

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
  } else {
    blocks.push('Say "why?" to see which reference passages I used.');
  }
  if (result.stale.length) blocks.push("(My reference index is older than its sources, so this may be out of date.)");
  return { text: blocks.join("\n\n"), shown: companion ? [top, companion] : [top] };
}

export function knowledgeProvenance(query: string, result: KnowledgeResult, shown: KnowledgeHit[]): string[] {
  const floors = Object.entries(result.floors)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  const lines = [
    `Knowledge index: ${result.abstain ? "no passage cleared the relevance floors" : `${result.hits.length} passages retrieved`} (${result.reason}; floors ${floors || "n/a"}; sources searched: ${result.sources.join(", ") || "all"}).`,
    ...result.hits.map((h) => `${h.chunkId} (cosine ${h.score.toFixed(2)}${h.lexical ? ", term matched" : ""})${shown.includes(h) ? ", shown" : ""}: ${sourceLine(h)}`),
  ];
  if (result.stale.length) lines.push(`Index freshness: ${result.stale.join("; ")}`);
  void query;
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
  let result = await retrieve(ask.query, { topK: 3 });
  // A metric this assistant computes always shows its own rule beside a document's definition (AC-K9), even when the retriever ranked only documents.
  if (ask.metric && !result.error && !result.abstain && !result.hits.some((h) => OWN_SOURCES.has(h.source))) {
    const own = await retrieve(ask.query, { topK: 1, sources: ["method", "metric"] });
    const rule = own.hits[0];
    if (rule && !own.error) result = { ...result, hits: [...result.hits, { ...rule, lexical: Math.max(rule.lexical, 1) }] };
  }
  const { text, shown } = formatKnowledgeReply(result);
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
    // For the grounded rewrite (IDX_LLM=on): the passages, never more than the retriever returned.
    facts: { kind: "knowledge", query: ask.query, hits: result.hits, shown: shown.map((h) => h.chunkId), abstain: result.abstain || Boolean(result.error), stale: result.stale },
  };
}
