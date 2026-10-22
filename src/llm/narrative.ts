// Optional LLM narration of a market reply, grounded in the facts the agent
// computed. Filled in by the market-analytics agent (see narrateMarket); this
// hook keeps the orchestrator free of provider details.

import type { UserSession } from "../memory/session.js";
import type { Interpretation } from "../nlu/interpretation.js";
import type { LlmProvider, LlmUsage } from "./provider.js";

export interface NarrationContext {
  agent: string;
  interpretation: Interpretation;
  session: UserSession;
  llm?: LlmProvider;
  /** The agent's computed facts, when it produced any. */
  facts?: unknown;
}

export interface Narrated {
  text: string;
  usage?: { calls: number; inputTokens: number; outputTokens: number };
}

export type Narrator = (reply: string, ctx: NarrationContext) => Promise<Narrated>;

let narrator: Narrator | null = null;

/** Installed by the market agent's narrative module when IDX_LLM=on. */
export function useNarrator(next: Narrator | null): void {
  narrator = next;
}

export async function narrateIfEnabled(reply: string, ctx: NarrationContext): Promise<Narrated> {
  if (!narrator || !ctx.llm) return { text: reply };
  try {
    return await narrator(reply, ctx);
  } catch (error) {
    console.error("narrative: falling back to the template reply:", error);
    return { text: reply };
  }
}

export function addUsage(total: LlmUsage, next: LlmUsage): LlmUsage {
  return { inputTokens: total.inputTokens + next.inputTokens, outputTokens: total.outputTokens + next.outputTokens };
}
