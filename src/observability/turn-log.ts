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
