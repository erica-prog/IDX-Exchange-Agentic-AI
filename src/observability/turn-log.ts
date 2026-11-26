// One JSON line per turn: what was decided and how long it took. Never the
// message text, never a phone number.

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export interface TurnRecord {
  ts: string;
  user: string;
  intent: string;
  confidence: number;
  source: "rules" | "llm";
  agent: string;
  ms: number;
  ok: boolean;
  llm?: { calls: number; inputTokens: number; outputTokens: number };
  /** Resolved state around the turn: cities, structured filters, and open questions. Never free text. */
  context?: TurnContext;
  /** Every data tool the turn called, with its arguments (cities, windows, filters, ids). */
  tools?: ToolCall[];
  /** Where the email workflow stands: the step and the stage, never the address or the body. */
  email?: { action: string | null; kind: string | null; stage: string | null; setAside?: boolean };
  /** Whether a voice note was produced: flags and a length, never the spoken text. */
  audio?: { spoken: boolean; chars: number; voiceIn: boolean; pref: "on" | "off" | "unset" };
}

export interface TurnContext {
  cityBefore: string | null;
  cityAfter: string | null;
  filtersBefore: Record<string, unknown>;
  filtersAfter: Record<string, unknown>;
  pendingBefore: string | null;
  pendingAfter: string | null;
  focusAfter: string | null;
}

export interface ToolCall {
  name: string;
  args: Record<string, unknown>;
  ms: number;
  ok: boolean;
  /** Sanitized facts about the result (ids and scores), when the tool picks any. */
  result?: Record<string, unknown>;
}

/** Wraps a data function so each call is appended to `calls` with sanitized arguments. */
export function traced<A extends unknown[], R>(
  name: string,
  fn: (...args: A) => Promise<R>,
  pick: (...args: A) => Record<string, unknown>,
  calls: ToolCall[],
  pickResult?: (result: R) => Record<string, unknown>,
): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const started = Date.now();
    try {
      const result = await fn(...args);
      calls.push({ name, args: pick(...args), ms: Date.now() - started, ok: true, ...(pickResult ? { result: pickResult(result) } : {}) });
      return result;
    } catch (error) {
      calls.push({ name, args: pick(...args), ms: Date.now() - started, ok: false });
      throw error;
    }
  };
}

/** Drops null/undefined values so the record stays short. */
export function compact(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== null && v !== undefined));
}

const DEFAULT_PATH = fileURLToPath(new URL("../../data/logs/turns.jsonl", import.meta.url));

export function turnLogPath(): string | null {
  const configured = process.env.IDX_TURN_LOG;
  if (configured === "off") return null;
  return configured || DEFAULT_PATH;
}

export function hashUser(userId: string): string {
  return createHash("sha256").update(userId).digest("hex").slice(0, 12);
}

export function logTurn(record: TurnRecord): void {
  const path = turnLogPath();
  if (!path) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(record)}\n`);
  } catch (error) {
    console.error("turn-log: could not write:", error);
  }
}
