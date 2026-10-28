// Runs the Python recommendation engine (`python -m idx.cli.recommend`).

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { pythonBin, pythonEnv, REPO_ROOT } from "../../config/python.js";

const execFileAsync = promisify(execFile);
const TIMEOUT_MS = 25_000;

export interface RecommendRequest {
  seedId?: string;
  criteria?: Record<string, unknown>;
  filters?: Record<string, unknown>;
  exclude?: readonly string[];
  like?: readonly string[];
  dislike?: readonly string[];
  topK?: number;
  profile?: string;
}

export interface RecommendItem {
  listingId: string;
  score: number;
  notes: string[];
  why: string | null;
  comps: { verdict: string; compCount: number; compPrice: number | null; deltaPct: number | null; window?: { start: string; end: string; months: number; dataThrough: string } };
}

export interface RecommendResult {
  /** "sold": a closed sale seeded the list, scored on structured facts only (ADR-0007). */
  seedKind: "listing" | "criteria" | "sold";
  seedId?: string;
  profile: string;
  candidates: number;
  dataThrough: string | null;
  items: RecommendItem[];
  error?: string;
}

export type RecommendFn = (request: RecommendRequest) => Promise<RecommendResult>;

export function parseRecommendJson(raw: string): RecommendResult {
  const data = JSON.parse(raw) as Record<string, unknown>;
  const results = Array.isArray(data.results) ? (data.results as Array<Record<string, unknown>>) : [];
  const seed = (data.seed ?? {}) as Record<string, unknown>;
  return {
    seedKind: seed.kind === "criteria" ? "criteria" : seed.kind === "sold" ? "sold" : "listing",
    ...(typeof seed.id === "string" ? { seedId: seed.id } : {}),
    profile: typeof data.profile === "string" ? data.profile : "baseline",
    candidates: Number(data.candidates ?? 0),
    dataThrough: typeof data.data_through === "string" ? data.data_through : null,
    ...(typeof data.error === "string" ? { error: data.error } : {}),
    items: results
      .filter((r) => typeof r.listing_id === "string")
      .map((r) => {
        const breakdown = (r.breakdown ?? {}) as Record<string, unknown>;
        const comps = (r.comps ?? {}) as Record<string, unknown>;
        return {
          listingId: r.listing_id as string,
          score: Number(r.score ?? 0),
          notes: Array.isArray(breakdown.notes) ? (breakdown.notes as string[]) : [],
          why: typeof r.why === "string" ? r.why : null,
          comps: {
            verdict: typeof comps.verdict === "string" ? comps.verdict : "not enough comparable sales",
            compCount: Number(comps.comp_count ?? 0),
            compPrice: typeof comps.comp_price === "number" ? comps.comp_price : null,
            deltaPct: typeof comps.delta_pct === "number" ? comps.delta_pct : null,
            ...(comps.window && typeof comps.window === "object" ? { window: comps.window as RecommendItem["comps"]["window"] } : {}),
          },
        };
      }),
  };
}

export async function runRecommend(request: RecommendRequest): Promise<RecommendResult> {
  const args = ["-m", "idx.cli.recommend", "--top-k", String(request.topK ?? 5), "--profile", request.profile ?? process.env.IDX_RECOMMEND_PROFILE ?? "baseline"];
  if (request.seedId) args.push("--seed", request.seedId);
  else args.push("--criteria", JSON.stringify(request.criteria ?? {}));
  if (request.filters && Object.keys(request.filters).length) args.push("--filters", JSON.stringify(request.filters));
  if (request.exclude?.length) args.push("--exclude", request.exclude.join(","));
  if (request.like?.length) args.push("--like", request.like.join(","));
  if (request.dislike?.length) args.push("--dislike", request.dislike.join(","));
  const { stdout } = await execFileAsync(pythonBin(), args, { cwd: REPO_ROOT, env: pythonEnv(), timeout: TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 });
  return parseRecommendJson(stdout);
}
