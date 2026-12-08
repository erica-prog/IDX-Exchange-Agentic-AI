// The web's one frame for answers from the reference material (Issues-2 D163-D166). The knowledge agent builds the
// text as before (WhatsApp sends it unchanged) and passes the same passages here. What the view says comes from those
// passages; the lesson header, stepper or table, notes and takeaway come from the Guides lesson the primer passage
// belongs to (src/presentation/primer-lessons.ts, checked against the chunk files by the guide tests).

import { lessonForChunk, LESSONS, nextLesson, pad, PRIMER_TITLE, type Lesson, type LessonSection } from "../../presentation/primer-lessons.js";
import type { LessonVisual, ReferenceAnswerView, ReferencePassage } from "../../presentation/reply-view.js";
import type { KnowledgeHit } from "./python-bridge.js";

const OWN = new Set(["method", "metric"]);

/** "*Full analysis*" -> "Full analysis": the web draws headings itself. */
const unstar = (t: string) => t.replace(/\*([^*\n]+)\*/g, "$1").trim();

/**
 * A passage's text as paragraphs and items. The primer keeps its bullets inline ("... are: • Inspection contingency —
 * buyer can cancel ..."), which the old page drew as one dense paragraph (issues-2, screenshot 4).
 */
export function splitPassage(text: string): { paragraphs: string[]; items?: Array<{ term?: string; text: string }> } {
  const parts = text.split(/\s*•\s+/);
  const first = parts.shift() ?? "";
  const paragraphs = first.split(/\n+/).map(unstar).filter(Boolean);
  if (!parts.length) return { paragraphs };
  const items = parts.map((p) => {
    const m = /^([^—–:]{2,60}?)\s+[—–]\s+([\s\S]+)$/.exec(p.trim());
    return m ? { term: m[1]!.trim(), text: unstar(m[2]!) } : { text: unstar(p) };
  });
  return { paragraphs, items };
}

export function passageOf(hit: KnowledgeHit, heading: string, source: string): ReferencePassage {
  return { heading: unstar(heading), ...splitPassage(hit.text), source };
}

/** The lesson the answer belongs to: the primer passage it shows, when a primer passage or this assistant's own rule leads. */
function lessonOf(hits: readonly KnowledgeHit[]): { lesson: Lesson; section: LessonSection } | null {
  const primary = hits[0];
  if (!primary || !(primary.source === "primer" || OWN.has(primary.source))) return null;
  const primer = hits.find((h) => h.source === "primer");
  return primer ? lessonForChunk(primer.chunkId) : null;
}

/** The lesson's stepper, table or list for this section: a Stage section marks its stage on the lesson's stepper. */
export function lessonVisual(lesson: Lesson, section: LessonSection): LessonVisual | undefined {
  const blocks = lesson.sections.flatMap((s) => s.blocks);
  const stage = /^Stage\s+(\d)/.exec(section.title);
  const flow = blocks.find((b) => b.kind === "flow");
  if (stage && flow?.kind === "flow") return { kind: "flow", steps: flow.steps, current: Number(stage[1]) - 1 };
  const visual = section.blocks.find((b) => b.kind === "flow" || b.kind === "table" || b.kind === "list") ?? blocks.find((b) => b.kind === "flow" || b.kind === "table" || b.kind === "list");
  if (!visual) return undefined;
  if (visual.kind === "flow") return { kind: "flow", steps: visual.steps };
  if (visual.kind === "table") return { kind: "table", columns: visual.columns, rows: visual.rows, ...(visual.caption ? { caption: visual.caption } : {}) };
  if (visual.kind === "list") return { kind: "list", items: visual.items };
  return undefined;
}

function header(primary: KnowledgeHit | undefined): Pick<ReferenceAnswerView, "origin" | "header" | "badge"> {
  switch (primary?.source) {
    case "trestle":
      return { origin: "trestle", header: `${primary.title} · ${primary.term}`, badge: "Field definition" };
    case "schema":
      return { origin: "schema", header: `This assistant's database notes · ${primary.section || primary.term}`, badge: "Data notes" };
    case "tabledef":
      return { origin: "schema", header: `Table definition · ${primary.term}`, badge: "Column definition" };
    case "summary":
      return { origin: "summary", header: `Saved market summary · ${primary.section} · not a live read`, badge: "Saved summary" };
    case "method":
    case "metric":
      return { origin: "method", header: "How this assistant computes it", badge: "Assistant method" };
    case "primer":
      return { origin: "primer", header: PRIMER_TITLE, badge: "Reference guide" };
    default:
      return { origin: "notice", header: "Reference material", badge: "Reference guide" };
  }
}

export interface ReferenceInput {
  title: string;
  lead?: string;
  /** The passages shown, primary first: they decide the origin and the lesson. */
  hits: readonly KnowledgeHit[];
  passages?: ReferencePassage[];
  compare?: ReferenceAnswerView["compare"];
  cards?: ReferenceAnswerView["cards"];
  alsoKnown?: string;
  callouts?: ReferenceAnswerView["callouts"];
  continued?: boolean;
  source: string;
}

export function referenceView(input: ReferenceInput): ReferenceAnswerView {
  const found = lessonOf(input.hits);
  const base = found ? { origin: "primer" as const, header: `Lesson ${pad(found.lesson.number)} of ${LESSONS.length} · ${PRIMER_TITLE}`, badge: "Reference guide" } : header(input.hits[0]);
  const callouts = [...(input.callouts ?? [])];
  let visual: LessonVisual | undefined;
  if (found) {
    const { lesson, section } = found;
    // The whole section's cards already show the lesson's table.
    if (!input.cards) visual = lessonVisual(lesson, section);
    const ownShown = Boolean(input.compare) || callouts.some((c) => c.tone === "assistant");
    const assistantBlock = section.blocks.find((b) => b.kind === "assistant");
    if (!ownShown && assistantBlock?.kind === "assistant") callouts.push({ label: "In this assistant's numbers", text: assistantBlock.text, tone: "assistant" });
    const note = section.blocks.find((b) => b.kind === "note");
    // The passages' own note (the primer's "Analyst note" row) is shown instead of the lesson's wording of it.
    if (note?.kind === "note" && !callouts.some((c) => c.tone === "note")) callouts.push({ label: note.label, text: note.text, tone: "note" });
  }
  const next = found ? nextLesson(found.lesson) : undefined;
  return {
    kind: "referenceAnswer",
    ...base,
    title: unstar(input.title),
    ...(found
      ? { lesson: { number: found.lesson.number, total: LESSONS.length, slug: found.lesson.slug, title: found.lesson.title, ...(next ? { next: { title: next.title, ask: next.ask } } : {}) } }
      : {}),
    ...(input.continued ? { continued: true } : {}),
    ...(input.lead ? { lead: unstar(input.lead) } : {}),
    passages: input.passages ?? [],
    ...(input.compare ? { compare: input.compare } : {}),
    ...(input.cards ? { cards: input.cards } : {}),
    ...(input.alsoKnown ? { alsoKnown: input.alsoKnown } : {}),
    ...(visual ? { visual } : {}),
    callouts,
    ...(found ? { takeaway: found.lesson.takeaway } : {}),
    source: input.source,
  };
}

/** "Not covered", "unavailable", "the primer doesn't cover that": a short notice in the same frame (D166, AC-R7). */
export function noticeView(kind: "not-covered" | "unavailable" | "primer-not-covered" | "nothing-more", text: string, hits: readonly KnowledgeHit[] = []): ReferenceAnswerView {
  const titles = { "not-covered": "Not in my reference material", unavailable: "Reference material unavailable", "primer-not-covered": "Not in the primer", "nothing-more": "That's everything on this" } as const;
  if (kind === "nothing-more") {
    // Still the lesson's frame (its header and "Next" pill), without repeating its stepper, notes or takeaway.
    const { visual: _visual, takeaway: _takeaway, ...view } = referenceView({ title: titles[kind], lead: text, hits, continued: true, source: "" });
    return { ...view, callouts: [] };
  }
  return { kind: "referenceAnswer", origin: "notice", title: titles[kind], header: "Reference material", badge: "Reference guide", lead: text, passages: [], callouts: [], source: "" };
}
