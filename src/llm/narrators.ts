// One narrator for the orchestrator's hook: market replies go to the market
// narrator, knowledge replies to the knowledge narrator. Installed by the CLI
// when IDX_LLM=on.

import { knowledgeNarrator } from "./knowledge-narrator.js";
import { marketNarrator } from "./market-narrator.js";
import { useNarrator, type Narrated, type NarrationContext } from "./narrative.js";

export async function narrator(reply: string, ctx: NarrationContext): Promise<Narrated> {
  if (ctx.agent === "ragAgent") return knowledgeNarrator(reply, ctx);
  // A definition plus a figure keeps both halves; a market narrative would replace the definition and its sources.
  if (ctx.agent === "mixed" && ctx.interpretation.secondary === "knowledge") return { text: reply };
  return marketNarrator(reply, ctx);
}

export function installNarrators(): void {
  useNarrator(narrator);
}
