import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { getActiveListingsByIds, type ActiveListing } from "../week3/listings.js";
import { formatListingsForWhatsApp, WHATSAPP_MAX_CARDS } from "../week3/property-cards.js";
import { pythonBin } from "../week5/price-trend.js";

const execFileAsync = promisify(execFile);

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SCRIPT = fileURLToPath(new URL("../../python/week6/search.py", import.meta.url));
// Covers a cold Python start plus one embedding call with the SDK's retries.
const SEARCH_TIMEOUT_MS = 20_000;
// Below this, text-embedding-3-small matches are usually unrelated listings.
export const MIN_RELEVANCE_SCORE = 0.3;

export interface SemanticMatch {
  listingId: string;
  score: number;
}

export interface SemanticSearchResult {
  matches: SemanticMatch[];
  listings: ActiveListing[];
}

export function parseSearchJson(raw: string): SemanticMatch[] {
  const data = JSON.parse(raw) as { results?: Array<{ listing_id?: unknown; score?: unknown }> };
  return (data.results ?? [])
    .filter((r) => typeof r.listing_id === "string" && typeof r.score === "number")
    .map((r) => ({ listingId: r.listing_id as string, score: r.score as number }));
}

export async function findSimilarListingIds(query: string, topK = WHATSAPP_MAX_CARDS): Promise<SemanticMatch[]> {
  const { stdout } = await execFileAsync(pythonBin(), [SCRIPT, "--query", query, "--top-k", String(topK)], {
    cwd: REPO_ROOT,
    timeout: SEARCH_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
  });
  return parseSearchJson(stdout);
}

export async function semanticSearch(query: string): Promise<SemanticSearchResult> {
  // Ask for extra matches so listings that went off-market since indexing can be dropped.
  const matches = (await findSimilarListingIds(query, WHATSAPP_MAX_CARDS * 2)).filter(
    (m) => m.score >= MIN_RELEVANCE_SCORE,
  );
  const listings = (await getActiveListingsByIds(matches.map((m) => m.listingId))).slice(0, WHATSAPP_MAX_CARDS);
  return { matches, listings };
}

export function formatSemanticReply(query: string, listings: ActiveListing[]): string {
  if (listings.length === 0) {
    return "I couldn't find active listings that match that description. Try describing it differently, or search by city and budget.";
  }
  const subject = query.length > 80 ? `${query.slice(0, 77)}...` : query;
  return [
    `Closest matches for "${subject}":`,
    "",
    formatListingsForWhatsApp(listings),
    "",
    "These are ranked by how closely the listing description matches, so check the details. Tell me a city or budget to narrow it down.",
  ].join("\n");
}
