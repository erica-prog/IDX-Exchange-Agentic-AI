// Writes the metric definitions (src/agents/market-analytics/metrics.ts) to
// knowledge/text/metrics.json so the Python chunker can index one glossary
// chunk per metric and the glossary cannot drift from the market agent.
// Usage: npx tsx scripts/knowledge/export-metrics.ts

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { METRICS } from "../../src/agents/market-analytics/metrics.js";

const dir = fileURLToPath(new URL("../../knowledge/text/", import.meta.url));
mkdirSync(dir, { recursive: true });
const rows = Object.values(METRICS).map((m) => ({ id: m.id, label: m.label, unit: m.unit, minSales: m.minSales, definition: m.definition, higherMeans: m.higherMeans }));
writeFileSync(`${dir}metrics.json`, JSON.stringify(rows, null, 1) + "\n");
console.log(`wrote ${rows.length} metric definitions to knowledge/text/metrics.json`);
