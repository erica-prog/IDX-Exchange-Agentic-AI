// Issues-3 D194: writes the labels the table definitions give the vendor-named columns ("LA1_UserLastName" is
// 'LA1Agent Last Name', "L_Keyword2" is '# Beds') from the SQL dumps in db/ to knowledge/column-labels.json,
// so the knowledge agent can explain a column the Trestle field list does not define. The dumps are not in the
// deployed image, and knowledge/text is ignored by git and Docker; knowledge/ itself is in both. A comment that only
// repeats the column's name is not a label and is left out.
// Usage: npx tsx scripts/knowledge/column-labels.ts

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const TABLES = ["rets_property", "california_sold"];
const COLUMN = /^\s*`([^`]+)`\s+[a-z]+(?:\([^)]*\))?[^,]*?\bCOMMENT\s+'((?:[^'\\]|\\.|'')*)'/i;

const labels: Record<string, Record<string, string>> = {};
for (const table of TABLES) {
  const sql = readFileSync(`${root}db/${table}.sql`, "utf8");
  const start = sql.indexOf(`CREATE TABLE \`${table}\``);
  if (start < 0) throw new Error(`no CREATE TABLE ${table} in db/${table}.sql`);
  const body = sql.slice(start, sql.indexOf(";", start));
  const found: Record<string, string> = {};
  for (const line of body.split("\n")) {
    const m = COLUMN.exec(line);
    if (!m) continue;
    const label = m[2]!.replace(/''/g, "'").replace(/\\'/g, "'").trim();
    if (label && label.toLowerCase() !== m[1]!.toLowerCase()) found[m[1]!] = label;
  }
  labels[table] = found;
}
writeFileSync(`${root}knowledge/column-labels.json`, JSON.stringify(labels, null, 1) + "\n");
console.log(TABLES.map((t) => `${t}: ${Object.keys(labels[t]!).length} labels`).join("; "), "-> knowledge/column-labels.json");
