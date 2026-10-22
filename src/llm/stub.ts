// A scripted provider for tests: returns canned JSON or text, records calls.

import type { JsonCompletionRequest, LlmProvider, LlmUsage, TextCompletionRequest } from "./provider.js";

export class StubLlm implements LlmProvider {
  readonly name = "stub";
  readonly calls: Array<{ kind: "json" | "text"; system: string; user: string }> = [];
  private readonly jsonReplies: unknown[];
  private readonly textReplies: string[];

  constructor(options: { json?: unknown[]; text?: string[] } = {}) {
    this.jsonReplies = [...(options.json ?? [])];
    this.textReplies = [...(options.text ?? [])];
  }

  private usage(): LlmUsage {
    return { inputTokens: 100, outputTokens: 20 };
  }

  async completeJson<T>(request: JsonCompletionRequest): Promise<{ value: T; usage: LlmUsage }> {
    this.calls.push({ kind: "json", system: request.system, user: request.user });
    const next = this.jsonReplies.shift();
    if (next === undefined) throw new Error("StubLlm: no JSON reply scripted");
    return { value: next as T, usage: this.usage() };
  }

  async completeText(request: TextCompletionRequest): Promise<{ text: string; usage: LlmUsage }> {
    this.calls.push({ kind: "text", system: request.system, user: request.user });
    const next = this.textReplies.shift();
    if (next === undefined) throw new Error("StubLlm: no text reply scripted");
    return { text: next, usage: this.usage() };
  }
}
