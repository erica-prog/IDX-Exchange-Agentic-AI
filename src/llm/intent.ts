// LLM fallback for the router: runs only for low-confidence turns, returns the
// same Interpretation shape, and never overrides a parsed filter with a guess.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { UserSession } from "../memory/session.js";
import type { Intent, Interpretation } from "../nlu/interpretation.js";
import type { LlmProvider } from "./provider.js";

const INTENTS: Intent[] = [
  "search", "sold_search", "describe", "hybrid", "market", "comps", "price_check", "continue", "reference", "refine",
  "explain", "knowledge", "undo", "reset", "help", "smalltalk", "mixed", "unknown",
];

const PROMPT_PATH = fileURLToPath(new URL("../../prompts/intent-and-slots.md", import.meta.url));
let cachedPrompt: string | null = null;

export function intentPrompt(): string {
  if (cachedPrompt) return cachedPrompt;
  try {
    cachedPrompt = readFileSync(PROMPT_PATH, "utf8");
  } catch {
    cachedPrompt = "Classify one message in a real-estate chat. Reply with JSON {intent, confidence, description, reasoning}.";
  }
  return cachedPrompt;
}

export const INTENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["intent", "confidence", "reasoning"],
  properties: {
    intent: { type: "string", enum: INTENTS },
    secondary: { type: ["string", "null"], enum: [...INTENTS, null] },
    confidence: { type: "number" },
    description: { type: ["string", "null"] },
    unsupported: { type: "array", items: { type: "string" } },
    reasoning: { type: "string" },
  },
};

interface LlmIntent {
  intent: Intent;
  secondary?: Intent | null;
  confidence: number;
  description?: string | null;
  unsupported?: string[];
  reasoning: string;
}

/** The context the model sees: summaries and focus, never raw replies or phone numbers. */
export function discourseSummary(session: UserSession): string {
  const focus = session.discourse.focus;
  const lines = [
    `Pending question: ${session.discourse.pendingQuestion?.slot ?? "none"}`,
    focus
      ? `Focus: ${focus.kind}${focus.mode ? ` (${focus.mode})` : ""}; city ${focus.city ?? "none"}; ${focus.itemIds.length} items shown; page ${focus.page}`
      : "Focus: none",
    `Remembered filters: ${JSON.stringify(Object.fromEntries(Object.entries(session).filter(([k, v]) => ["city", "minPrice", "maxPrice", "beds", "baths", "sqft", "type", "pool", "view", "maxHoa"].includes(k) && v != null)))}`,
    "Recent turns:",
    ...session.discourse.turns.map((t) => `- user: ${t.user} | assistant: ${t.summary}`),
  ];
  return lines.join("\n");
}

export async function classifyWithLlm(
  message: string,
  byRules: Interpretation,
  ctx: { session: UserSession; llm?: LlmProvider },
): Promise<Interpretation> {
  if (!ctx.llm) return byRules;
  const { value } = await ctx.llm.completeJson<LlmIntent>({
    system: intentPrompt(),
    user: `${discourseSummary(ctx.session)}\n\nRule-based guess: ${byRules.intent} (${byRules.confidence}) because ${byRules.reasoning}\n\nMessage: ${message}`,
    schema: INTENT_SCHEMA,
    schemaName: "intent_and_slots",
    temperature: 0,
    maxTokens: 200,
  });
  if (!INTENTS.includes(value.intent)) return byRules;
  const interp: Interpretation = {
    ...byRules,
    intent: value.intent,
    confidence: Math.max(0, Math.min(1, value.confidence)),
    source: "llm",
    reasoning: value.reasoning || "model classification",
  };
  if (value.secondary && INTENTS.includes(value.secondary)) interp.secondary = value.secondary;
  // The model only names the intent; the retriever still needs the question, and a mixed reading needs a city to pair it with.
  if ((interp.intent === "knowledge" || interp.secondary === "knowledge") && !interp.knowledge) interp.knowledge = { query: message.trim() };
  if (interp.intent === "mixed" && interp.secondary === "knowledge" && !interp.market?.scope.cities.length) {
    interp.intent = "knowledge";
    interp.secondary = undefined;
  }
  if (value.description && (value.intent === "describe" || value.intent === "hybrid")) interp.description = value.description;
  if (value.unsupported?.length) {
    interp.refinement = { ...(interp.refinement ?? { remove: [], unsupported: [] }), unsupported: value.unsupported };
  }
  return interp;
}
