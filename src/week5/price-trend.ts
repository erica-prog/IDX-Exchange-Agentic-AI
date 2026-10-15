import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { PriceTrend, TrendMonth } from "./summary.js";

const execFileAsync = promisify(execFile);

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../python/week5/price_trend.py", import.meta.url));
const TREND_TIMEOUT_MS = 8_000;

export function pythonBin(): string {
  if (process.env.IDX_PYTHON) return process.env.IDX_PYTHON;
  const venv = fileURLToPath(new URL("../../venv/bin/python", import.meta.url));
  return existsSync(venv) ? venv : "python3";
}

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
    [SCRIPT, "--city", city, "--months", String(months)],
    { cwd: REPO_ROOT, timeout: TREND_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
  );
  return parseTrendJson(stdout);
}
