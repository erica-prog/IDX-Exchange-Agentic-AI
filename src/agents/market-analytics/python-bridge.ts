// Runs the pandas price-trend module (`python -m idx.cli.price_trend`) as a subprocess.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { pythonBin, pythonEnv, REPO_ROOT } from "../../config/python.js";
import type { PriceTrend, TrendMonth } from "./trend.js";

const execFileAsync = promisify(execFile);

const TREND_TIMEOUT_MS = 8_000;

function toNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseTrendJson(raw: string): PriceTrend {
  const data = JSON.parse(raw) as { data_through?: unknown; months?: unknown };
  const months = Array.isArray(data.months) ? data.months : [];
  return {
    dataThrough: typeof data.data_through === "string" ? data.data_through : null,
    months: months.map(
      (row: Record<string, unknown>): TrendMonth => ({
        month: String(row.month),
        soldCount: Number(row.sold_count ?? 0),
        avgPrice: toNumberOrNull(row.avg_price),
        avgPricePerSqft: toNumberOrNull(row.avg_price_per_sqft),
        avgDom: toNumberOrNull(row.avg_dom),
        priceChangePct: toNumberOrNull(row.price_change_pct),
      }),
    ),
  };
}

export async function getPriceTrend(city: string, months = 24): Promise<PriceTrend> {
  const { stdout } = await execFileAsync(
    pythonBin(),
    ["-m", "idx.cli.price_trend", "--city", city, "--months", String(months)],
    { cwd: REPO_ROOT, env: pythonEnv(), timeout: TREND_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
  );
  return parseTrendJson(stdout);
}
