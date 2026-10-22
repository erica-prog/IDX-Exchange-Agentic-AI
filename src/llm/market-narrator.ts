// Turns a market facts record into a short narrative with the model, and only
// sends it when every number is grounded in the facts. Installed by the CLI
// when IDX_LLM=on; tests install it with a stub provider.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { factNumbers, type MarketFacts } from "../agents/market-analytics/facts.js";
import { checkGrounding } from "./grounding.js";
import { useNarrator, type Narrated, type NarrationContext } from "./narrative.js";
import type { LlmProvider } from "./provider.js";

const PROMPT_PATH = fileURLToPath(new URL("../../prompts/analysis-summary.md", import.meta.url));
let cachedPrompt: string | null = null;

export function analysisPrompt(): string {
  if (cachedPrompt) return cachedPrompt;
  try {
    cachedPrompt = readFileSync(PROMPT_PATH, "utf8");
  } catch {
    cachedPrompt = "Summarize FACTS for a WhatsApp reader in under 120 words, using only numbers that appear in FACTS.";
  }
  return cachedPrompt;
}

function isMarketFacts(value: unknown): value is MarketFacts {
  return typeof value === "object" && value != null && "kind" in value && "cities" in value && "window" in value;
}

/** Facts worth narrating: a snapshot or comparison with at least one real sample. */
export function shouldNarrate(facts: unknown): facts is MarketFacts {
  return isMarketFacts(facts) && (facts.kind === "snapshot" || facts.kind === "comparison") && facts.cities.some((c) => c.n >= 10);
}

export interface NarrationOutcome extends Narrated {
  /** "narrated", "template" (grounding failed or not applicable), or "error". */
  outcome: "narrated" | "template" | "error";
  ungrounded?: number[];
}

export async function narrateMarket(reply: string, facts: MarketFacts, llm: LlmProvider): Promise<NarrationOutcome> {
  const { text, usage } = await llm.completeText({
    system: analysisPrompt(),
    user: `FACTS:\n${JSON.stringify(facts, null, 1)}\n\nWrite the analysis.`,
    temperature: 0.2,
    maxTokens: 260,
  });
  const grounding = checkGrounding(text, factNumbers(facts));
  const usageRecord = { calls: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens };
  if (!grounding.ok || text.trim().length < 40) {
    console.error(`narrative: template sent instead (ungrounded numbers: ${grounding.ungrounded.join(", ") || "none"}; length ${text.trim().length})`);
    return { text: reply, usage: usageRecord, outcome: "template", ungrounded: grounding.ungrounded };
  }
  return { text: `${text.trim()}\n\n_Numbers: ${provenanceTail(facts)}_`, usage: usageRecord, outcome: "narrated" };
}

function provenanceTail(facts: MarketFacts): string {
  const c = facts.cities[0];
  return c ? `${c.n.toLocaleString("en-US")} closed sales, data through ${facts.window.dataThrough}. Say "why?" for the details.` : "closed sales in california_sold.";
}

/** The narrator the orchestrator calls after a market reply. */
export async function marketNarrator(reply: string, ctx: NarrationContext): Promise<Narrated> {
  if (!ctx.llm || !shouldNarrate(ctx.facts)) return { text: reply };
  const outcome = await narrateMarket(reply, ctx.facts, ctx.llm);
  return { text: outcome.text, usage: outcome.usage };
}

export function installMarketNarrator(): void {
  useNarrator(marketNarrator);
}
