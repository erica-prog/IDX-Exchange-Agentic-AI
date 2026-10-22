// The one interface the agent uses for language-model calls. Deterministic code
// never depends on it; it is a gated fallback (IDX_LLM=off|fallback|on).

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface JsonCompletionRequest {
  system: string;
  user: string;
  /** JSON Schema the reply must satisfy. */
  schema: Record<string, unknown>;
  schemaName: string;
  maxTokens?: number;
  temperature?: number;
}

export interface TextCompletionRequest {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmProvider {
  readonly name: string;
  completeJson<T>(request: JsonCompletionRequest): Promise<{ value: T; usage: LlmUsage }>;
  completeText(request: TextCompletionRequest): Promise<{ text: string; usage: LlmUsage }>;
}

export type LlmMode = "off" | "fallback" | "on";

export function llmMode(): LlmMode {
  const raw = (process.env.IDX_LLM ?? "off").toLowerCase();
  return raw === "on" || raw === "fallback" ? raw : "off";
}
