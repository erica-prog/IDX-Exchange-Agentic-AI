import { parseArgs } from "node:util";

import { closePool } from "../week3/db.js";
import { formatSemanticReply, semanticSearch } from "./semantic-search.js";

const FALLBACK_REPLY = "Sorry, I couldn't run that search right now. Please try again in a moment.";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const { values } = parseArgs({
  options: {
    message: { type: "string" },
    debug: { type: "boolean", default: false },
  },
});

const query = (values.message ?? (await readStdin())).replace(/\s+/g, " ").trim().slice(0, 1000);

if (!query) {
  console.error('Usage: idx-semantic-search [--message "<description>"] [--debug] (or pipe the description on stdin)');
  process.exit(2);
}

try {
  const { matches, listings } = await semanticSearch(query);
  if (values.debug) {
    for (const m of matches) console.error(`${m.listingId}\t${m.score.toFixed(4)}`);
  }
  console.log(formatSemanticReply(query, listings));
} catch (error) {
  console.error("idx-semantic-search error:", error);
  console.log(FALLBACK_REPLY);
  process.exitCode = 1;
} finally {
  await closePool();
}
