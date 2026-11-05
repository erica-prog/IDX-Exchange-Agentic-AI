// Generates the dated market summaries the knowledge index cites (D22-A).
// Usage: npx tsx scripts/knowledge/summaries.ts [--cities "Pasadena,Glendale"] [--check]
//   --check  only report which saved summaries are stale against the sales data
// Writes knowledge/summaries/<city>-<YYYY-MM-DD>.md and removes that city's
// older files, so one dated document per city is indexed.

import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { computeMarketFacts } from "../../src/agents/market-analytics/agent.js";
import { closePool } from "../../src/data/db.js";
import { getSoldDataThrough } from "../../src/data/sold.js";
import { citySlug, DEFAULT_SUMMARY_CITIES, isStaleSummary, parseSummaryHeader, renderSummaryDocument, summaryFileName } from "../../src/knowledge/summaries.js";
import type { MarketQuestion } from "../../src/nlu/interpretation.js";
import { provenanceFromFacts, renderMarketFacts } from "../../src/presentation/market-facts.js";

const OUT_DIR = fileURLToPath(new URL("../../knowledge/summaries/", import.meta.url));

const { values } = parseArgs({ options: { cities: { type: "string" }, check: { type: "boolean", default: false } } });
const cities = (values.cities ? values.cities.split(",") : DEFAULT_SUMMARY_CITIES).map((c) => c.trim()).filter(Boolean);

function question(city: string, depth: MarketQuestion["depth"]): MarketQuestion {
  return { metrics: [], scope: { cities: [city] }, depth };
}

async function main(): Promise<void> {
  const dataThrough = await getSoldDataThrough();
  mkdirSync(OUT_DIR, { recursive: true });
  const existing = existsSync(OUT_DIR) ? readdirSync(OUT_DIR).filter((f) => f.endsWith(".md")) : [];

  if (values.check) {
    let stale = 0;
    for (const file of existing) {
      const header = parseSummaryHeader(readFileSync(join(OUT_DIR, file), "utf8"));
      const state = !header ? "no header" : isStaleSummary(header, dataThrough) ? `stale (data through ${header.data_through}, sales now through ${dataThrough})` : "current";
      if (state !== "current") stale++;
      console.log(`${file}: ${state}`);
    }
    console.log(stale ? `${stale} summary file(s) need regenerating: npm run knowledge:summaries` : `all ${existing.length} summaries current (data through ${dataThrough})`);
    process.exitCode = stale ? 1 : 0;
    return;
  }

  const now = new Date();
  const generated = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  for (const city of cities) {
    const analysis = await computeMarketFacts(question(city, "analysis"), city);
    if (!analysis) {
      console.error(`${city}: no facts`);
      continue;
    }
    const doc = renderSummaryDocument(
      { city, generated, data_through: dataThrough, window: `${analysis.window.label} (${analysis.window.start} to ${analysis.window.end})`, source: "california_sold closed residential sales" },
      [
        { title: "Full analysis", body: renderMarketFacts(analysis) },
        { title: "Provenance", body: provenanceFromFacts(analysis).join("\n") },
      ],
    );
    for (const old of existing.filter((f) => f.startsWith(`${citySlug(city)}-`) && f !== summaryFileName(city, generated))) unlinkSync(join(OUT_DIR, old));
    const file = summaryFileName(city, generated);
    writeFileSync(join(OUT_DIR, file), doc);
    console.log(`${file}: ${analysis.cities[0]?.n ?? 0} sales, data through ${dataThrough}`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closePool());
