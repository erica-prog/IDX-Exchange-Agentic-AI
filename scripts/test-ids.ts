// Lists stable test-case IDs (IDX-<AREA>-<NNN>) across the TypeScript and Python
// suites, fails on duplicates, and prints a per-area count. IDs are never reused:
// a retired case keeps its ID in docs/test-cases.md.
//
//   npm run test:ids

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SUITES = [
  join(ROOT, "test"),
  join(ROOT, "python", "tests"),
  join(ROOT, "web", "test"),
];
const ID_PATTERN = /\bIDX-([A-Z]+)-([0-9A-Z]{3})\b/g;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(test\.ts|py)$/.test(name) && !name.startsWith("__")) out.push(path);
  }
  return out;
}

const seen = new Map<string, string[]>();
for (const dir of SUITES) {
  for (const file of walk(dir)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(ID_PATTERN)) {
      const id = match[0];
      const where = seen.get(id) ?? [];
      where.push(file.replace(ROOT, ""));
      seen.set(id, where);
    }
  }
}

const perArea = new Map<string, number>();
const duplicates: string[] = [];
for (const [id, files] of seen) {
  const area = id.split("-")[1]!;
  perArea.set(area, (perArea.get(area) ?? 0) + 1);
  const distinct = new Set(files);
  // The same ID may be referenced twice in one file (a name and a comment), never in two files.
  if (distinct.size > 1) duplicates.push(`${id}: ${[...distinct].join(", ")}`);
}

for (const [area, count] of [...perArea].sort()) console.log(`${area.padEnd(6)} ${count}`);
console.log(`total  ${seen.size}`);
if (duplicates.length) {
  console.error(`\nDuplicate test IDs:\n${duplicates.join("\n")}`);
  process.exit(1);
}
