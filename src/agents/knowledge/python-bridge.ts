// Runs the knowledge retriever (`python -m idx.cli.knowledge_search`) and
// parses its JSON: the hits with their scores, whether to abstain and why,
// and any freshness problems with the index.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { pythonBin, pythonEnv, REPO_ROOT } from "../../config/python.js";

const execFileAsync = promisify(execFile);
// A cold Python start, the cache load, and one embedding call with retries.
const TIMEOUT_MS = 20_000;

export interface KnowledgeHit {
  chunkId: string;
  source: string;
  title: string;
  section: string;
  term: string;
  text: string;
  aliases: string[];
  meta: Record<string, unknown>;
  /** Cosine similarity to the question. */
  score: number;
  /** Words of the term or an alias found in the question (0 when none). */
  lexical: number;
}

export interface KnowledgeResult {
  hits: KnowledgeHit[];
  abstain: boolean;
  reason: string;
  bestCosine: number;
  sources: string[];
  floors: Record<string, number>;
  /** Why the index may be stale; empty when current. */
  stale: string[];
  error?: string;
}

export interface KnowledgeOptions {
  topK?: number;
  sources?: readonly string[];
}

export type KnowledgeFn = (query: string, options?: KnowledgeOptions) => Promise<KnowledgeResult>;

export function parseKnowledgeJson(raw: string): KnowledgeResult {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const results = Array.isArray(data.results) ? (data.results as Array<Record<string, unknown>>) : [];
  return {
    hits: results
      .filter((r) => typeof r.chunk_id === "string" && typeof r.text === "string")
      .map((r) => ({
        chunkId: r.chunk_id as string,
        source: String(r.source ?? ""),
        title: String(r.title ?? ""),
        section: String(r.section ?? ""),
        term: String(r.term ?? ""),
        text: r.text as string,
        aliases: Array.isArray(r.aliases) ? (r.aliases as unknown[]).filter((a): a is string => typeof a === "string") : [],
        meta: r.meta && typeof r.meta === "object" ? (r.meta as Record<string, unknown>) : {},
        score: Number(r.score ?? 0),
        lexical: Number(r.lexical ?? 0),
      })),
    abstain: Boolean(data.abstain),
    reason: String(data.reason ?? ""),
    bestCosine: Number(data.best_cosine ?? 0),
    sources: Array.isArray(data.sources) ? (data.sources as string[]) : [],
    floors: data.floors && typeof data.floors === "object" ? (data.floors as Record<string, number>) : {},
    stale: Array.isArray(data.stale) ? (data.stale as string[]) : [],
    ...(typeof data.error === "string" ? { error: data.error } : {}),
  };
}

/** The result when the retriever cannot run: abstain with an error code, never the question. */
export function unavailable(reason: string): KnowledgeResult {
  return { hits: [], abstain: true, reason: `retriever unavailable (${reason})`, bestCosine: 0, sources: [], floors: {}, stale: [], error: reason };
}

export async function runKnowledgeSearch(query: string, options: KnowledgeOptions = {}): Promise<KnowledgeResult> {
  const args = ["-m", "idx.cli.knowledge_search", `--query=${query}`, "--top-k", String(options.topK ?? 3)];
  if (options.sources?.length) args.push("--sources", options.sources.join(","));
  try {
    const { stdout } = await execFileAsync(pythonBin(), args, { cwd: REPO_ROOT, env: pythonEnv(), timeout: TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 });
    return parseKnowledgeJson(stdout);
  } catch (error) {
    // execFile's error message repeats the command line, question included, so it is never rethrown or logged.
    const err = error as { code?: number | string; killed?: boolean; signal?: string | null; stdout?: string };
    const stdout = typeof err.stdout === "string" ? err.stdout.trim() : "";
    if (stdout.startsWith("{")) {
      try {
        const parsed = parseKnowledgeJson(stdout);
        if (parsed.error) return { ...unavailable(parsed.error), reason: parsed.error };
      } catch {
        // not the retriever's JSON; fall through
      }
    }
    const reason = err.killed || err.signal ? "timeout" : `exit ${err.code ?? "unknown"}`;
    console.error(`knowledge: retriever unavailable (${reason})`);
    return unavailable(reason);
  }
}
