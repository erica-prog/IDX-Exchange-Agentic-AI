// Rewrites a knowledge reply with the model from the retrieved passages only
// (ADR-0008, D19-A), and sends it only when every sentence cites a passage and
// every number appears in one. Otherwise the template reply is sent. This is
// the production counterpart of the prescribed `rag_answer`.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sourceLine } from "../agents/knowledge/agent.js";
import type { KnowledgeHit } from "../agents/knowledge/python-bridge.js";
import { checkGrounding, extractNumbers } from "./grounding.js";
import type { Narrated, NarrationContext } from "./narrative.js";
import type { LlmProvider } from "./provider.js";

const PROMPT_PATH = fileURLToPath(new URL("../../prompts/knowledge-answer.md", import.meta.url));
let cachedPrompt: string | null = null;

export const MAX_ANSWER_WORDS = 100;
export const NOT_IN_PASSAGES = "NOT IN THE PASSAGES";

export function knowledgePrompt(): string {
  if (cachedPrompt) return cachedPrompt;
  try {
    cachedPrompt = readFileSync(PROMPT_PATH, "utf8");
  } catch {
    cachedPrompt = "Answer using only the context below. End every sentence with the passage number in square brackets. At most 100 words.";
  }
  return cachedPrompt;
}

/** What the knowledge agent attaches to its reply for the narrator. */
export interface KnowledgeFacts {
  kind: "knowledge";
  query: string;
  hits: KnowledgeHit[];
  /** Chunk ids the template reply showed. */
  shown: string[];
  abstain: boolean;
  /** Why the index may be stale; empty when current. */
  stale?: string[];
}

export function isKnowledgeFacts(value: unknown): value is KnowledgeFacts {
  return typeof value === "object" && value != null && (value as { kind?: unknown }).kind === "knowledge" && Array.isArray((value as { hits?: unknown }).hits);
}

export interface CitationCheck {
  ok: boolean;
  /** Sentences with no passage number, or one outside the context. */
  uncited: string[];
  /** 1-based positions of the uncited sentences, for logs that must not carry the text. */
  uncitedAt: number[];
  sentences: number;
  /** Passage numbers the answer cites, in order of first use. */
  cited: number[];
}

const SENTENCE_SPLIT = /(?<=[.!?](?:\s*\[\d+\])*)\s+(?=[A-Z"'(*])/;
const CITATION = /\[(\d+)\]/g;

/** Every sentence must end with at least one citation of an existing passage. */
export function checkCitations(answer: string, passages: number): CitationCheck {
  const sentences = answer
    .replace(/\s+/g, " ")
    .trim()
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter(Boolean);
  const cited: number[] = [];
  const uncited: string[] = [];
  const uncitedAt: number[] = [];
  sentences.forEach((sentence, i) => {
    const refs = [...sentence.matchAll(CITATION)].map((m) => Number(m[1]));
    const endsWithCitation = /\](?:\s*[.!?])?\s*$/.test(sentence) || /[.!?]\s*(?:\[\d+\]\s*)+$/.test(sentence);
    if (!refs.length || !endsWithCitation || refs.some((r) => r < 1 || r > passages)) {
      uncited.push(sentence);
      uncitedAt.push(i + 1);
    }
    for (const r of refs) if (r >= 1 && r <= passages && !cited.includes(r)) cited.push(r);
  });
  return { ok: sentences.length > 0 && uncited.length === 0, uncited, uncitedAt, sentences: sentences.length, cited };
}

export function wordCount(text: string): number {
  return text
    .replace(CITATION, "")
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

function context(hits: KnowledgeHit[]): string {
  return hits.map((h, i) => `[${i + 1}] ${h.title}${h.section ? `, ${h.section}` : ""}: ${h.text}`).join("\n\n");
}

export interface KnowledgeNarration extends Narrated {
  outcome: "narrated" | "template";
  reason?: string;
}

export async function narrateKnowledge(reply: string, facts: KnowledgeFacts, llm: LlmProvider): Promise<KnowledgeNarration> {
  const hits = facts.hits.slice(0, 3);
  const { text, usage } = await llm.completeText({
    system: knowledgePrompt(),
    user: `CONTEXT:\n${context(hits)}\n\nQUESTION: ${facts.query}`,
    temperature: 0.1,
    maxTokens: 220,
  });
  const usageRecord = { calls: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  const answer = text.trim();
  // The reason is a code, never the model's sentence or its numbers: it goes to stderr and could echo the question.
  const template = (reason: string): KnowledgeNarration => {
    console.error(`knowledge narrative: template sent instead (${reason})`);
    return { text: reply, usage: usageRecord, outcome: "template", reason };
  };
  if (!answer || answer.toUpperCase().startsWith(NOT_IN_PASSAGES)) return template("the model found no answer in the passages");
  const citations = checkCitations(answer, hits.length);
  if (!citations.ok) return template(`uncited sentence ${citations.uncitedAt[0] ?? 0} of ${citations.sentences}`);
  const allowed = hits.flatMap((h) => extractNumbers(h.text));
  const grounding = checkGrounding(answer.replace(CITATION, ""), allowed);
  if (!grounding.ok) return template(`ungrounded numbers (${grounding.ungrounded.length})`);
  const words = wordCount(answer);
  if (words > MAX_ANSWER_WORDS + 10) return template(`${words} words, over the limit`);
  const sources = citations.cited.map((n) => `[${n}] ${sourceLine(hits[n - 1]!)}`);
  const notes: string[] = [];
  const summary = citations.cited.map((n) => hits[n - 1]!).find((h) => h.source === "summary");
  if (summary) {
    const city = summary.term.replace(/\s+summary$/i, "");
    notes.push(`That is a saved document, not a live read. Ask "how's the market in ${city}?" for the current numbers.`);
  }
  if (facts.stale?.length) notes.push("(My reference index is older than its sources, so this may be out of date.)");
  return { text: [answer, sources.join("\n"), ...notes, 'Say "why?" to see which reference passages I used.'].join("\n\n"), usage: usageRecord, outcome: "narrated" };
}

/** The narrator the orchestrator calls after a knowledge reply. */
export async function knowledgeNarrator(reply: string, ctx: NarrationContext): Promise<Narrated> {
  if (!ctx.llm || ctx.agent !== "ragAgent" || !isKnowledgeFacts(ctx.facts) || ctx.facts.abstain || !ctx.facts.hits.length) return { text: reply };
  const outcome = await narrateKnowledge(reply, ctx.facts, ctx.llm);
  return { text: outcome.text, usage: outcome.usage };
}
