// Listings ranked by how closely their description matches the user's words.

import { followUp, type FollowUp } from "../../presentation/follow-up.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import { pythonBin, pythonEnv, REPO_ROOT } from "../../config/python.js";
import { getActiveListingsByIds, getListingsAsOf, type ActiveListing } from "../../data/listings.js";
import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation } from "../../nlu/interpretation.js";
import type { PropertyFilters } from "../../nlu/property-filters.js";
import { requestedFeatures } from "../../nlu/description.js";
import { statedPriceNote } from "../property-search/agent.js";
import { formatListingsForWhatsApp, listingsSourceLine } from "../../presentation/property-cards.js";
import { describeFilters, type AgentReply } from "../property-search/agent.js";

const execFileAsync = promisify(execFile);

// Covers a cold Python start plus one embedding call with the SDK's retries.
const SEARCH_TIMEOUT_MS = 20_000;
// Scores blend the whole-listing similarity with the best sentence of the
// remarks (see python/idx/embeddings/search.py). Off-topic questions score
// 0.10-0.21 against listings and 0.12-0.24 blended; real matches 0.23+ and 0.29+.
export const MIN_RELEVANCE_SCORE = 0.28;
export const MIN_LISTING_SCORE = 0.22;
// Above this the description is a close match; between, a loose one.
export const STRONG_RELEVANCE_SCORE = 0.45;
const MAX_TOP_K = 50;

export interface SemanticMatch {
  listingId: string;
  /** Requested feature words found in the listing's description. */
  matchedTerms?: string[];
  /** Blended relevance: half whole-listing cosine, half best-sentence cosine. */
  score: number;
  /** Whole-listing cosine alone, used as a second floor against off-topic text. */
  listingScore?: number;
  /** The sentence of the listing description that matched best, when indexed. */
  why?: string;
}

export interface SemanticSearchOptions {
  /** Hard constraints; only listings satisfying them are ranked. */
  filters?: Partial<PropertyFilters>;
  /** IDs already shown, skipped so "more" never repeats. */
  exclude?: readonly string[];
  /** Rank by similarity to this listing instead of to the query text. */
  seedId?: string;
  /** Feature words to confirm against each description ("backyard", "pool"). */
  terms?: readonly string[];
  topK?: number;
}

export interface SemanticSearchResult {
  matches: SemanticMatch[];
  listings: ActiveListing[];
  /** True when hard filters were applied before ranking. */
  filtered: boolean;
}

export type SemanticFn = (query: string, options?: SemanticSearchOptions) => Promise<SemanticSearchResult>;

export function parseSearchJson(raw: string): SemanticMatch[] {
  const data = JSON.parse(raw) as { results?: Array<{ listing_id?: unknown; score?: unknown; listing_score?: unknown; why?: unknown; matched_terms?: unknown }> };
  return (data.results ?? [])
    .filter((r) => typeof r.listing_id === "string" && typeof r.score === "number")
    .map((r) => ({
      listingId: r.listing_id as string,
      score: r.score as number,
      ...(typeof r.listing_score === "number" ? { listingScore: r.listing_score } : {}),
      ...(Array.isArray(r.matched_terms) ? { matchedTerms: (r.matched_terms as unknown[]).filter((t): t is string => typeof t === "string") } : {}),
      ...(typeof r.why === "string" && r.why ? { why: r.why } : {}),
    }));
}

export async function findSimilarListingIds(query: string, options: SemanticSearchOptions = {}): Promise<SemanticMatch[]> {
  const args = ["-m", "idx.cli.semantic_search", "--top-k", String(Math.min(MAX_TOP_K, options.topK ?? WHATSAPP_MAX_CARDS))];
  if (options.seedId) args.push("--seed", options.seedId);
  else args.push("--query", query);
  if (options.exclude?.length) args.push("--exclude", options.exclude.join(","));
  if (options.filters && Object.keys(options.filters).length) args.push("--filters", JSON.stringify(options.filters));
  if (options.terms?.length) args.push("--terms", options.terms.join(","));
  const { stdout } = await execFileAsync(pythonBin(), args, {
    cwd: REPO_ROOT,
    env: pythonEnv(),
    timeout: SEARCH_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
  });
  return parseSearchJson(stdout);
}

export async function semanticSearch(query: string, options: SemanticSearchOptions = {}): Promise<SemanticSearchResult> {
  // Ask for extra matches so listings that went off-market since indexing can be dropped.
  const matches = (await findSimilarListingIds(query, { ...options, topK: WHATSAPP_MAX_CARDS * 2 })).filter(isRelevant);
  const listings = (await getActiveListingsByIds(matches.map((m) => m.listingId))).slice(0, WHATSAPP_MAX_CARDS);
  return { matches, listings, filtered: Boolean(options.filters && Object.keys(options.filters).length) };
}

export function isRelevant(match: SemanticMatch): boolean {
  return match.score >= MIN_RELEVANCE_SCORE && (match.listingScore ?? match.score) >= MIN_LISTING_SCORE;
}

function strength(matches: SemanticMatch[]): string {
  const top = matches[0]?.score ?? 0;
  return top >= STRONG_RELEVANCE_SCORE ? "Close matches" : "Loose matches";
}

export function formatSemanticReply(
  query: string,
  listings: ActiveListing[],
  matches: SemanticMatch[] = [],
  options: { filters?: Partial<PropertyFilters>; page?: number; seed?: boolean; terms?: readonly string[] } = {},
): string {
  const subject = query.length > 80 ? `${query.slice(0, 77)}...` : query;
  const scope = options.filters && Object.keys(options.filters).length ? ` among ${describeFilters(options.filters)}` : "";
  if (listings.length === 0) {
    return options.page && options.page > 1
      ? "That's every listing that reads like that. Describe it differently, or add a city or budget."
      : `I couldn't find active listings${scope} that read like "${subject}". Try describing it differently, or search by city and budget.`;
  }
  const byId = new Map(matches.map((m) => [m.listingId, m]));
  const cards = listings
    .map((listing, i) => {
      const match = byId.get(listing.listingId);
      const card = formatListingsForWhatsApp([listing], { start: i + 1 });
      const lines = [card];
      if (match?.why) lines.push(`Why: "${match.why}"`);
      if (options.terms?.length && match?.matchedTerms) {
        // A term counts as confirmed when the description mentions it (or a word containing it: "backyard" covers
        // "yard") or when it was a hard filter the query already enforced (view, pool, garage).
        const enforced = new Set([...(options.filters?.view ? ["view", "views"] : []), ...(options.filters?.pool ? ["pool"] : []), ...(options.filters?.garage ? ["garage"] : [])]);
        const missing = options.terms.filter((t) => !enforced.has(t) && !match.matchedTerms!.some((m) => m.includes(t) || t.includes(m)));
        if (missing.length) lines.push(`Not confirmed in the description: ${missing.join(", ")} (verify with the agent).`);
      }
      return lines.join("\n");
    })
    .join("\n\n");
  const heading = options.seed
    ? `Homes that read like that one${scope}${options.page && options.page > 1 ? ` (page ${options.page})` : ""}:`
    : `${options.page && options.page > 1 ? `More ${strength(matches).toLowerCase()}` : strength(matches)} for "${subject}"${scope}${options.page && options.page > 1 ? ` (page ${options.page})` : ""}:`;
  return [heading, "", cards, "", "Ranked by how closely the description matches."].join("\n");
}

/** The closing invitation after ranked matches (D139): a line on WhatsApp, buttons on the web. */
export function semanticFollowUp(shown: number): FollowUp {
  return shown >= WHATSAPP_MAX_CARDS
    ? followUp('Say "more" for the next batch, "#2" for details, or add a city or budget to narrow it.', [{ label: "More matches", message: "more" }], "Add a city or budget to narrow the matches.")
    : followUp('Say "#2" for details, or add a city or budget to narrow it.', [], "Add a city or budget to narrow the matches.");
}

export interface SemanticAgentOptions {
  semantic?: SemanticFn;
  asOf?: () => Promise<string | null>;
  page?: number;
  /** Rank by similarity to this listing ("more like #2"). */
  seedId?: string;
  seedLabel?: string;
}

/** Semantic ("describe") and hybrid ("describe + filters") requests. */
export async function semanticAgent(
  session: UserSession,
  interp: Interpretation,
  options: SemanticAgentOptions = {},
): Promise<AgentReply> {
  const run = options.semantic ?? semanticSearch;
  const page = options.page ?? 1;
  const focus = session.discourse.focus;
  // Waterfront and basement exist only on sales: the listing feed cannot filter on them, so the heading must not claim them.
  const { waterfront: soldOnlyWaterfront, basement: soldOnlyBasement, ...requested } = interp.intent === "hybrid" || interp.intent === "search" ? interp.filters : {};
  const filters: Partial<PropertyFilters> = { ...requested };
  const soldOnly = [soldOnlyWaterfront ? "waterfront" : null, soldOnlyBasement ? "basement" : null].filter(Boolean);
  const soldOnlyNote = soldOnly.length ? `The listing feed has no ${soldOnly.join(" or ")} flag, so I can't apply that to homes for sale; say "homes that sold" to filter sales on it.\n\n` : "";
  // A remembered city or budget narrows a description only when the user gave one in this search.
  if (page > 1 && focus?.filters) Object.assign(filters, focus.filters);
  // A superseded city is replaced everywhere, including inside the descriptive text.
  const previousCity = focus?.filters?.city ?? focus?.city;
  const description = retargetDescription(interp.description ?? interp.resolvedText, previousCity, filters.city ?? undefined);
  const terms = requestedFeatures(description);
  const exclude = page > 1 ? session.discourse.shownIds : options.seedId ? [options.seedId] : [];

  const result = await run(description, { filters, exclude, ...(terms.length ? { terms } : {}), ...(options.seedId ? { seedId: options.seedId } : {}) });
  const seed = Boolean(options.seedId);
  const asOf = await (options.asOf ?? getListingsAsOf)();
  const body = formatSemanticReply(options.seedLabel ?? description, result.listings, result.matches, { filters, page, seed, terms });
  const statedNote = statedPriceNote(interp);
  const priceNote = statedNote ? `${statedNote.charAt(0).toUpperCase()}${statedNote.slice(1)}.\n\n` : "";
  const reply = `${priceNote}${soldOnlyNote}${result.listings.length ? `${body}\n\n${listingsSourceLine(asOf)}` : body}`;
  const provenance = [
    seed
      ? `Ranked active listings by cosine similarity between their descriptions and listing ${options.seedId}.`
      : `Ranked active listings by cosine similarity between their descriptions and "${description}".`,
    ...(result.filtered ? [`Only listings matching ${describeFilters(filters)} were ranked.`] : []),
    `Scores: ${result.matches.slice(0, 5).map((m) => `${m.listingId} ${m.score.toFixed(2)}`).join(", ") || "none above the relevance floor"}.`,
    `Matches below ${MIN_RELEVANCE_SCORE} are dropped as unrelated.`,
  ];

  const nextFocus: Focus = {
    kind: "listings",
    mode: seed ? "similar" : Object.keys(filters).length ? "hybrid" : "describe",
    query: description,
    description,
    filters,
    city: filters.city ?? focus?.city,
    itemIds: result.listings.map((l) => l.listingId),
    page,
    ...(options.seedId ? { seedId: options.seedId } : {}),
  };

  return {
    reply,
    summary: `${seed ? "similar to " + options.seedId : "semantic"}: ${result.listings.length} listings (page ${page})`,
    results: result.listings,
    focus: nextFocus,
    provenance,
    pendingQuestion: null,
    sessionChanges: { ...(filters.city ? { city: filters.city } : {}), lastResults: result.listings, page },
    ...(result.listings.length ? { followUp: semanticFollowUp(result.listings.length) } : {}),
  };
}

/** "3 bed homes in Irvine with a big backyard" asked again for San Francisco must not keep "in Irvine". */
export function retargetDescription(description: string, fromCity: string | undefined, toCity: string | undefined): string {
  if (!fromCity || !toCity || fromCity === toCity) return description;
  const pattern = new RegExp(`\\b${fromCity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
  return pattern.test(description) ? description.replace(pattern, toCity) : description;
}
