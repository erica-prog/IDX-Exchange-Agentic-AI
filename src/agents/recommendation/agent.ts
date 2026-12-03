// recommendationAgent: similar active listings ranked by the hybrid score
// and checked against recent sales. Seeds are a listing the
// user pointed at, the last one they opened, or their own criteria.

import { followUp } from "../../presentation/follow-up.js";
import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import { getActiveListingsByIds, getListingsAsOf, type ActiveListing } from "../../data/listings.js";
import { isSoldHome, isSoldId, type LastSale } from "../../data/sold-homes.js";
import type { Focus, RecommendationState, UserSession } from "../../memory/session.js";
import type { Interpretation, Reference } from "../../nlu/interpretation.js";
import type { PropertyFilters } from "../../nlu/property-filters.js";
import { resolveReference } from "../../orchestrator/discourse.js";
import { formatDateLabel, formatPropertyCard, listingsSourceLine } from "../../presentation/property-cards.js";
import { currentFilters, describeFilters, money, type AgentReply } from "../property-search/agent.js";
import { runRecommend, type RecommendFn, type RecommendItem } from "./python-bridge.js";

export interface RecommendationDeps {
  engine?: RecommendFn;
  byIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
  asOf?: () => Promise<string | null>;
  /** Listings currently shown, for resolving "#2" without a database call. */
  shown?: ActiveListing[];
  page?: number;
  /** The latest recorded sale of each listing: a home that closed after it was listed is not recommended as for sale. */
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
}

/** How far a recommendation may be from the home it is "like" and still be called similar. */
export const SIMILAR_PRICE_BAND = 0.3;
export const SIMILAR_SIZE_BAND = 0.4;
export const SIMILAR_BEDS_APART = 1;
/** Candidates asked from the ranking engine, so that filtering still leaves a page. */
const CANDIDATE_POOL = 20;

function comparable(seed: ActiveListing, home: ActiveListing): boolean {
  if (seed.price > 0 && Math.abs(home.price - seed.price) / seed.price > SIMILAR_PRICE_BAND) return false;
  if (seed.beds != null && home.beds != null && Math.abs(home.beds - seed.beds) > SIMILAR_BEDS_APART) return false;
  if (seed.sqft && home.sqft && Math.abs(home.sqft - seed.sqft) / seed.sqft > SIMILAR_SIZE_BAND) return false;
  return true;
}

const CRITERIA_FIELDS = ["city", "minPrice", "maxPrice", "beds", "sqft", "type"] as const;
const HARD_FILTER_FIELDS: Array<keyof PropertyFilters> = [
  "city", "minPrice", "maxPrice", "beds", "maxBeds", "baths", "sqft", "type", "pool", "view", "maxHoa", "garage", "maxDaysOnMarket", "stories",
  "minLotSqft", "minYearBuilt", "maxYearBuilt", "schoolDistrict", "fireplace", "newConstruction",
];

/** "239 S Marengo Avenue 201, Pasadena (sold Aug 12, 2026 for $840,000)": a sold seed always says it sold. */
function seedLabel(listing: ActiveListing): string {
  const base = `${listing.address}, ${listing.city}`;
  return isSoldHome(listing) ? `${base} (sold ${formatDateLabel(listing.closeDate)} for ${money(listing.closePrice)})` : base;
}

export const RECOMMEND_QUESTION =
  'Tell me a city and either a budget or what you like ("quiet, with a yard, under $600k in Hemet"), or open a listing and say "more like that".';

function compLine(item: RecommendItem, price: number): string {
  const c = item.comps;
  if (c.deltaPct == null || c.compPrice == null) {
    return `Comps: ${c.compCount ? `only ${c.compCount} comparable ${c.compCount === 1 ? "sale" : "sales"}` : "no comparable sales"} in the last 6 months, so no price check.`;
  }
  const sign = c.deltaPct > 0 ? "+" : "";
  return `Comps: ${c.compCount} similar sales suggest about ${money(c.compPrice)} (estimate); asking ${money(price)} is ${c.verdict} (${sign}${c.deltaPct}%).`;
}

function matchLine(item: RecommendItem): string {
  const notes = item.notes.filter((n) => !n.startsWith("reads alike") && !n.includes("no price"));
  const alike = item.notes.find((n) => n.startsWith("reads alike"));
  const parts = [...notes, ...(alike ? [alike.replace(/\s*\(.*\)/, "")] : [])];
  return `Match ${Math.round(item.score)}/100: ${parts.length ? parts.join(", ") : "mostly how it reads"}.`;
}

export function formatRecommendation(listing: ActiveListing, item: RecommendItem, position: number): string {
  const lines = [`#${position} ${formatPropertyCard(listing)}`, matchLine(item)];
  if (item.why) lines.push(`Why: "${item.why}"`);
  lines.push(compLine(item, listing.price));
  return lines.join("\n");
}

async function resolveSeed(
  session: UserSession,
  interp: Interpretation,
  deps: RecommendationDeps,
): Promise<{ seedId: string; label: string } | { criteria: Record<string, unknown>; label: string } | { ask: string } | { ambiguous: string }> {
  const focus = session.discourse.focus;
  // The numbered recent-sales list counts as a list "#2" can point into.
  const listingsFocus = focus?.kind === "listings" || focus?.kind === "comps" ? focus : session.discourse.lastListings;
  const shown = deps.shown ?? (listingsFocus ? await (deps.byIds ?? getActiveListingsByIds)(listingsFocus.itemIds) : []);

  const pointAt = async (reference: Reference) => {
    if (reference.word === "this one") {
      const last = session.discourse.lastReferencedId;
      const l = shown.find((x) => x.listingId === last) ?? shown[0];
      return l ? { seedId: l.listingId, label: seedLabel(l) } : { ask: RECOMMEND_QUESTION };
    }
    const r = resolveReference(reference, listingsFocus, shown);
    if (r.kind === "one") return { seedId: r.listing.listingId, label: seedLabel(r.listing) };
    if (r.kind === "ambiguous") return { ambiguous: `Which one did you mean?\n${r.candidates.map((c) => `#${c.position} ${c.listing.address}, ${c.listing.city}`).join("\n")}` };
    return null;
  };

  if (interp.reference) {
    const hit = await pointAt(interp.reference);
    if (hit) return hit;
  }
  // Feedback or paging on an existing recommendation list keeps its seed.
  if (focus?.mode === "recommend" && focus.recommendation && (interp.feedback || (deps.page ?? 1) > 1 || !hasCriteriaIn(interp))) {
    const r = focus.recommendation;
    if (r.seedId) return { seedId: r.seedId, label: r.seedLabel };
    if (r.criteria) return { criteria: r.criteria, label: r.seedLabel };
  }
  if (session.discourse.lastReferencedId && !hasCriteriaIn(interp)) {
    const l = shown.find((x) => x.listingId === session.discourse.lastReferencedId);
    if (l) return { seedId: l.listingId, label: seedLabel(l) };
  }
  // The user's own criteria (D7-B): remembered filters plus any description.
  const criteria: Record<string, unknown> = {};
  const filters = { ...(listingsFocus?.filters ?? {}), ...currentFilters(session), ...interp.filters };
  for (const key of CRITERIA_FIELDS) if (filters[key] != null) criteria[key] = filters[key];
  const description = interp.description ?? (focus?.description ?? session.discourse.lastListings?.description);
  if (description) criteria.description = description;
  if (!criteria.city && !criteria.description) return { ask: RECOMMEND_QUESTION };
  const asked = describeFilters({ ...filters, ...(criteria.city ? { city: criteria.city as string } : {}) });
  const label = description ? `what you described${asked && asked !== "homes" ? ` (${asked})` : ""}` : `what you asked for (${asked})`;
  return { criteria, label };
}

function hasCriteriaIn(interp: Interpretation): boolean {
  return Boolean(interp.description) || Object.values(interp.filters).some((v) => v != null);
}

function hardFilters(session: UserSession, interp: Interpretation, seedCity: string | undefined, sameCityOnly: boolean): Partial<PropertyFilters> {
  const listingsFocus = session.discourse.focus?.kind === "listings" ? session.discourse.focus : session.discourse.lastListings;
  const focusFilters = { ...(listingsFocus?.filters ?? {}) };
  delete focusFilters.city;
  // Session filters win over the focus's older ones (a "cheaper" cap must beat the budget the list was built with).
  const merged: Partial<PropertyFilters> = { ...focusFilters, ...currentFilters(session), ...interp.filters };
  // A sold list's price bounds were sale-price bounds: they do not become asking-price caps unless said again.
  if (listingsFocus?.mode === "sold") {
    if (interp.filters.minPrice == null) delete merged.minPrice;
    if (interp.filters.maxPrice == null) {
      delete merged.maxPrice;
      delete merged.maxPriceExclusive;
    }
  }
  const out: Partial<PropertyFilters> = {};
  for (const key of HARD_FILTER_FIELDS) {
    if (key === "city") continue; // city is a bonus in the score unless the user said "same city only"
    if (merged[key] != null) Object.assign(out, { [key]: merged[key] });
  }
  if (sameCityOnly && seedCity) out.city = seedCity;
  if (interp.filters.city && !sameCityOnly) out.city = interp.filters.city; // "homes like this in Glendale"
  return out;
}

export async function recommendationAgent(session: UserSession, interp: Interpretation, deps: RecommendationDeps = {}): Promise<AgentReply> {
  const engine = deps.engine ?? runRecommend;
  const page = deps.page ?? 1;
  const focus = session.discourse.focus;
  const previous = focus?.mode === "recommend" ? focus.recommendation : undefined;

  const seed = await resolveSeed(session, interp, deps);
  if ("ask" in seed) return { reply: seed.ask, summary: "asked what to recommend from", provenance: [], pendingQuestion: "city" };
  if ("ambiguous" in seed) return { reply: seed.ambiguous, summary: "ambiguous seed", provenance: [] };

  // Feedback: liked and disliked listings resolved against what was shown.
  const shownNow = deps.shown ?? (focus?.kind === "listings" ? await (deps.byIds ?? getActiveListingsByIds)(focus.itemIds) : []);
  const like = new Set(previous?.like ?? []);
  const dislike = new Set(previous?.dislike ?? []);
  const feedbackNotes: string[] = [];
  for (const [refs, bucket, verb] of [[interp.feedback?.like ?? [], like, "more like"], [interp.feedback?.dislike ?? [], dislike, "less like"]] as const) {
    for (const ref of refs) {
      const r = ref.word === "this one" ? { kind: "one" as const, listing: shownNow.find((l) => l.listingId === session.discourse.lastReferencedId) ?? shownNow[0]!, position: 0 } : resolveReference(ref, focus, shownNow);
      if (r.kind === "one" && r.listing) {
        bucket.add(r.listing.listingId);
        feedbackNotes.push(`${verb} ${r.listing.address || `MLS# ${r.listing.displayId}`}`);
      }
    }
  }
  const sameCityOnly = Boolean(interp.feedback?.sameCityOnly || previous?.criteria?.sameCityOnly);
  const seedCity = "seedId" in seed ? shownNow.find((l) => l.listingId === seed.seedId)?.city ?? session.discourse.lastListings?.city : (seed.criteria.city as string | undefined);
  const filters = hardFilters(session, interp, seedCity, sameCityOnly);
  const exclude = page > 1 ? session.discourse.shownIds : [];

  const result = await engine({
    ...("seedId" in seed ? { seedId: seed.seedId } : { criteria: seed.criteria }),
    filters,
    exclude,
    like: [...like],
    dislike: [...dislike],
    topK: CANDIDATE_POOL,
  });
  if (result.error) return { reply: `I couldn't build recommendations from that: ${result.error}.`, summary: "recommendation error", provenance: [] };

  const listings = await (deps.byIds ?? getActiveListingsByIds)(result.items.map((i) => i.listingId));
  const byId = new Map(listings.map((l) => [l.listingId, l]));
  // Hard limits first, ranking second: the engine's score never overrides them.
  let ranked = result.items.filter((i) => byId.has(i.listingId));
  // 1. A home with a closing recorded after it was listed is not for sale, whatever the older listing feed says.
  const sales = deps.lastSales ? await deps.lastSales(ranked.map((i) => i.listingId)).catch(() => new Map<string, LastSale>()) : new Map<string, LastSale>();
  const soldSince = ranked.filter((i) => {
    const sale = sales.get(i.listingId);
    const onMarket = byId.get(i.listingId)!.onMarketDate;
    return sale != null && onMarket != null && sale.closeDate >= onMarket;
  });
  ranked = ranked.filter((i) => !soldSince.includes(i));
  // 2. "Like this home" means near its price, bedrooms, and size; the user's own filters already went to the engine.
  const seedHome = "seedId" in seed ? shownNow.find((l) => l.listingId === seed.seedId) ?? (isSoldId(seed.seedId) ? undefined : (await (deps.byIds ?? getActiveListingsByIds)([seed.seedId]))[0]) : undefined;
  const beforeBands = ranked.length;
  if (seedHome && !isSoldHome(seedHome)) ranked = ranked.filter((i) => comparable(seedHome, byId.get(i.listingId)!));
  const tooDifferent = beforeBands - ranked.length;
  // The engine's order is kept (its score already favours the same city); homes elsewhere are called out below.
  const ordered = ranked.slice(0, WHATSAPP_MAX_CARDS);
  const leftOut = [
    soldSince.length ? `${soldSince.length} ${soldSince.length === 1 ? "home was" : "homes were"} left out because a later sale is on record` : null,
    tooDifferent ? `${tooDifferent} ${tooDifferent === 1 ? "was" : "were"} left out for being more than ${Math.round(SIMILAR_PRICE_BAND * 100)}% away in price, more than one bedroom apart, or more than ${Math.round(SIMILAR_SIZE_BAND * 100)}% away in size` : null,
  ].filter(Boolean).join("; ");
  const asOf = await (deps.asOf ?? getListingsAsOf)();
  // A criteria seed's label already states the filters; a listing seed shows the scope it was kept within.
  const scopeText = "seedId" in seed ? describeFilters(filters).replace(/^homes(?:,\s*|$)/, "") : "";
  const scope = scopeText ? ` within ${scopeText}` : "";

  if (ordered.length === 0) {
    return {
      reply: page > 1 ? `That's every recommendation I have${scope}.` : leftOut ? `I couldn't find active listings close enough to ${seed.label} to recommend${scope}: ${leftOut}. Tell me what may differ (a higher budget, another city, fewer bedrooms) and I'll look again.` : `I couldn't find active listings to recommend${scope}. Loosen a filter or say "reset".`,
      summary: "no recommendations",
      provenance: [],
      focus: focus && focus.mode === "recommend" ? focus : undefined,
    };
  }

  const cards = ordered.map((item, i) => formatRecommendation(byId.get(item.listingId)!, item, i + 1)).join("\n\n");
  // A sale-seeded list ranks on structured facts, so "more like #1" cannot re-rank it; only "not #3" changes it.
  const structuredSeed = result.seedKind === "sold";
  const reranked = feedbackNotes.length > 0 && (!structuredSeed || dislike.size > 0);
  const heading = `${page > 1 ? "More homes" : "Homes"} like ${seed.label}${scope}, ranked by how closely they match and checked against recent sales${page > 1 ? ` (page ${page})` : reranked ? " (re-ranked)" : ""}:`;
  const likeNote = structuredSeed && (interp.feedback?.like?.length ?? 0) > 0 ? 'Likes do not change a ranking built from a sale\'s facts; "not #3" still removes one. ' : "";
  const prefix = `${feedbackNotes.length ? `${feedbackNotes.join("; ")}. ` : ""}${likeNote}`;
  const window = ordered[0]?.comps.window;
  const inCity = seedCity ? ordered.filter((i) => byId.get(i.listingId)!.city === seedCity).length : ordered.length;
  const topOther = seedCity && inCity < ordered.length
    ? `${inCity === 0 ? `None of these is in ${seedCity}` : `Only ${inCity} of these ${inCity === 1 ? "is" : "are"} in ${seedCity}`}; the rest are the closest matches in other cities; say "same city only" to stay in ${seedCity}${structuredSeed ? " (if anything is for sale there)" : ""}.`
    : null;
  const footer = [
    topOther,
    leftOut ? `Not shown: ${leftOut}.` : null,
    `${result.seedKind === "sold" ? "Match scores compare price, size, bedrooms, type and location only, because a sold home has no description to compare." : `Match scores blend price, beds, city and how the description reads (${result.profile} profile).`} Comps are sales within 20% of each home's size${window ? `, ${formatDateLabel(window.start)} to ${formatDateLabel(window.end)}` : ""} (sale prices); asking prices are shown on the cards.`,
    listingsSourceLine(asOf),
  ].filter(Boolean).join("\n\n");

  const state: RecommendationState = {
    ...("seedId" in seed ? { seedId: seed.seedId } : { criteria: { ...seed.criteria, ...(sameCityOnly ? { sameCityOnly: true } : {}) } }),
    seedLabel: seed.label,
    like: [...like],
    dislike: [...dislike],
    profile: result.profile,
    items: Object.fromEntries(ordered.map((i) => [i.listingId, { score: i.score, notes: i.notes, why: i.why, comps: { verdict: i.comps.verdict, compCount: i.comps.compCount, compPrice: i.comps.compPrice, deltaPct: i.comps.deltaPct } }])),
  };
  const nextFocus: Focus = {
    kind: "listings",
    mode: "recommend",
    query: interp.resolvedText,
    filters,
    ...(seedCity ? { city: seedCity } : {}),
    ...("seedId" in seed ? { seedId: seed.seedId } : {}),
    itemIds: ordered.map((i) => i.listingId),
    page,
    recommendation: state,
  };
  return {
    reply: `${prefix}${heading}\n\n${cards}\n\n${footer}`,
    summary: `recommended ${ordered.length} homes like ${seed.label} (page ${page})`,
    results: ordered.map((i) => byId.get(i.listingId)!),
    focus: nextFocus,
    provenance: [
      `Seed: ${seed.label}${result.seedKind === "sold" ? " (a closed sale: structured match only, since there is no description to compare)" : "seedId" in seed ? ` (listing ${seed.seedId})` : " (your criteria, embedded as text)"}; ${result.candidates} active listings scored.`,
      result.seedKind === "sold"
        ? "Structured score: price within 10/25/50% of the sale (30/18/8), same beds (20, one apart 10), same city (20, same ZIP region 10), size within 10/25% (20/10), same type (10); no embedding part."
        : `Hybrid score (${result.profile} profile): price tier (20/12/5 for within $50k/$150k/$300k), same bed count (15), same city (15), embedding similarity x40; the tuned profile moves city points to region and size and docks homes well above comps.`,
      `Comp check: average price per sq ft of residential sales in the same city within 20% of the home's size over the 6 months before ${result.dataThrough ?? "the latest sale"}, times the size; fewer than 3 comps gives no verdict.`,
      "Results are diversified so near-identical listings do not fill the page.",
    ],
    pendingQuestion: null,
    sessionChanges: { lastResults: ordered.map((i) => byId.get(i.listingId)!), page },
    // D139: the closing invitation, apart from the cards: a line on WhatsApp, buttons on the web.
    followUp: followUp('Say "why #2?", "not #3", "more like #1", "same city only", "more", or "can I offer less on #1?".', [
      { label: "Why #1?", message: "why #1?" },
      { label: "More like #1", message: "more like #1" },
      { label: "Same city only", message: "same city only" },
      { label: "More", message: "more" },
    ], "You can also drop a home (\"not #3\") or ask about offering less on one (\"can I offer less on #1?\")."),
  };
}

/** "Why #2?" from the stored breakdown; no engine call. */
export function explainRecommendation(session: UserSession, reference: Reference, shown: ActiveListing[]): string {
  const focus = session.discourse.focus;
  const state = focus?.mode === "recommend" ? focus.recommendation : undefined;
  if (!focus || !state) return 'Nothing recommended yet. Say "more like #2" after I show listings, or "recommend something in Hemet".';
  const r = resolveReference(reference, focus, shown);
  if (r.kind !== "one") return `I couldn't tell which recommendation you meant. Say "why #2?".`;
  const item = state.items[r.listing.listingId];
  if (!item) return `#${r.position} wasn't one of my recommendations.`;
  const c = item.comps;
  const compText =
    c.deltaPct == null || c.compPrice == null
      ? `Comps: ${c.compCount ? `only ${c.compCount}` : "no"} comparable sales, so no price check.`
      : `Comps: ${c.compCount} similar sales suggest about ${money(c.compPrice)}; the asking price is ${c.verdict} (${c.deltaPct > 0 ? "+" : ""}${c.deltaPct}%).`;
  return [
    `*Why #${r.position}, ${r.listing.address}, ${r.listing.city}* (match ${Math.round(item.score)}/100, compared with ${state.seedLabel})`,
    `• ${item.notes.join("\n• ")}`,
    ...(item.why ? [`• The description that matched best: "${item.why}"`] : []),
    `• ${compText}`,
    `Scoring: ${state.profile} profile. Say "why?" for the full method.`,
  ].join("\n");
}
