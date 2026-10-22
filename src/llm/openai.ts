// OpenAI chat completions over fetch (Node 20+), with JSON-schema structured output.

import "../config/env.js";

import type { JsonCompletionRequest, LlmProvider, LlmUsage, TextCompletionRequest } from "./provider.js";
import { llmMode } from "./provider.js";

export const DEFAULT_CHAT_MODEL = "gpt-4o-mini";
const ENDPOINT = "https://api.openai.com/v1/chat/completions";
const TIMEOUT_MS = 12_000;

interface ChatResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAiProvider implements LlmProvider {
  readonly name: string;

  constructor(
    private readonly apiKey: string,
    private readonly model = process.env.IDX_CHAT_MODEL ?? DEFAULT_CHAT_MODEL,
  ) {
    this.name = `openai:${this.model}`;
  }

  private async chat(body: Record<string, unknown>): Promise<{ content: string; usage: LlmUsage }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ model: this.model, ...body }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`OpenAI ${response.status}: ${(await response.text()).slice(0, 300)}`);
      }
      const data = (await response.json()) as ChatResponse;
      return {
        content: data.choices?.[0]?.message?.content ?? "",
        usage: { inputTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async completeJson<T>(request: JsonCompletionRequest): Promise<{ value: T; usage: LlmUsage }> {
    const { content, usage } = await this.chat({
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      temperature: request.temperature ?? 0,
      max_tokens: request.maxTokens ?? 300,
      response_format: {
        type: "json_schema",
        json_schema: { name: request.schemaName, schema: request.schema, strict: false },
      },
    });
    return { value: JSON.parse(content) as T, usage };
  }

  async completeText(request: TextCompletionRequest): Promise<{ text: string; usage: LlmUsage }> {
    const { content, usage } = await this.chat({
      messages: [
        { role: "system", content: request.system },
        { role: "user", content: request.user },
      ],
      temperature: request.temperature ?? 0.2,
      max_tokens: request.maxTokens ?? 300,
    });
    return { text: content.trim(), usage };
  }
}

/** A provider when IDX_LLM is "fallback" or "on" and a key exists; otherwise undefined. */
export function createLlmFromEnv(): LlmProvider | undefined {
  if (llmMode() === "off") return undefined;
  const key = process.env.OPENAI_API_KEY;
  if (!key) {
    console.error("IDX_LLM is set but OPENAI_API_KEY is missing; running without the model.");
    return undefined;
  }
  return new OpenAiProvider(key);
}
