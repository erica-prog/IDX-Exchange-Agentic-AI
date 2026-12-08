// recommendationAgent: similar active listings ranked by the hybrid score
// and checked against recent sales. Seeds are a listing the
// user pointed at, the last one they opened, or their own criteria.

import { followUp, inlineFollowUp, type FollowUp, type ReplyAction, withInlineHint } from "../../presentation/follow-up.js";
import type { BriefView } from "../../presentation/reply-view.js";
import { emptyRecommendationBrief, plainNote, whyBrief, whySourceLine, type SeedKind } from "../../presentation/recommendation-brief.js";
import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import { getActiveListingsByIds, getListingsAsOf, type ActiveListing } from "../../data/listings.js";
import { isSoldHome, isSoldId, type LastSale } from "../../data/sold-homes.js";
import { getSoldDataThrough } from "../../data/sold.js";
import type { Focus, RecommendationState, UserSession } from "../../memory/session.js";
import type { Interpretation, Reference } from "../../nlu/interpretation.js";
import type { PropertyFilters } from "../../nlu/property-filters.js";
import { resolveReference } from "../../orchestrator/discourse.js";
import { formatDateLabel, formatPropertyCard, homeLabel, listingsSourceLine } from "../../presentation/property-cards.js";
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
  /** The latest closed sale on record, for an empty answer that cites a sale when the engine gave no date. */
  dataThrough?: () => Promise<string>;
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
  const base = homeLabel(listing);
  return isSoldHome(listing) ? `${base} (sold ${formatDateLabel(listing.closeDate)} for ${money(listing.closePrice)})` : base;
}

export const RECOMMEND_QUESTION =
  'Tell me a city and either a budget or what you like ("quiet, with a yard, under $600k in Hemet"), or open a listing and say "more like that".';
/** F5 (D179): the question's example is a button on the web, and "more like that" is a card's own button there. */
const RECOMMEND_QUESTION_FOLLOW_UP = withInlineHint(undefined, { text: RECOMMEND_QUESTION, web: "Tell me a city and either a budget or what you like, or open a listing and choose More like this." }, [
  { label: "Quiet, with a yard, under $600k in Hemet", message: "quiet, with a yard, under $600k in Hemet" },
]);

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
    if (r.kind === "ambiguous") return { ambiguous: `Which one did you mean?\n${r.candidates.map((c) => `#${c.position} ${homeLabel(c.listing)}`).join("\n")}` };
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

/**
 * D180: the relaxations an empty answer may offer, each a phrasing the router already turns into a new recommendation
 * (checked by IDX-REC-033/034). A raised budget re-runs "homes like #N" from the same list with the cap 30% higher,
 * offered only when the cap sits under the price limit (otherwise the limits, not the budget, held homes back).
 * "Include other cities" re-runs a home-seeded list without "same city only", which a home seed does not keep. Fewer
 * bedrooms, a named nearby city, and the closest held-back home have no phrasing that re-runs it, so they are not offered.
 */
function relaxations(args: {
  seed: { seedId: string } | { criteria: Record<string, unknown> };
  banded: ActiveListing | null;
  filters: Partial<PropertyFilters>;
  focus: Focus | undefined;
  previous: RecommendationState | undefined;
  sameCity: boolean;
  /** Homes the limits held back, and whether the engine returned any at all under the cap. */
  outsideLimits: number;
  poolEmpty: boolean;
}): ReplyAction[] {
  const out: ReplyAction[] = [];
  const { seed, banded, filters, focus } = args;
  const cap = filters.maxPrice;
  const position = "seedId" in seed && focus && (focus.kind === "listings" || focus.kind === "comps") ? focus.itemIds.indexOf(seed.seedId) + 1 : 0;
  const raised = cap != null ? Math.ceil((cap * 1.3) / 5000) * 5000 : 0;
  // Only when the higher cap reaches into the price limit (review F3-4) and the limits or an empty pool held homes back.
  const reaches = banded != null && banded.price > 0 && cap != null && cap < banded.price * (1 + SIMILAR_PRICE_BAND) && raised >= banded.price * (1 - SIMILAR_PRICE_BAND);
  if (banded && position > 0 && reaches && (args.outsideLimits > 0 || args.poolEmpty)) {
    out.push({ label: `Raise the budget to ${money(raised)}`, message: `homes like #${position} under ${money(raised)}`, once: true });
  }
  if (args.sameCity && "seedId" in seed && args.previous?.seedId === seed.seedId && !args.previous.criteria) {
    out.push({ label: "Include other cities", message: "recommend homes like it", once: true });
  }
  return out;
}

export async function recommendationAgent(session: UserSession, interp: Interpretation, deps: RecommendationDeps = {}): Promise<AgentReply> {
  const engine = deps.engine ?? runRecommend;
  const page = deps.page ?? 1;
  const focus = session.discourse.focus;
  const previous = focus?.mode === "recommend" ? focus.recommendation : undefined;

  const seed = await resolveSeed(session, interp, deps);
  if ("ask" in seed) return { reply: seed.ask, summary: "asked what to recommend from", provenance: [], pendingQuestion: "city", ...(seed.ask === RECOMMEND_QUESTION ? { followUp: RECOMMEND_QUESTION_FOLLOW_UP } : {}) };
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
    const keptFocus = focus && focus.mode === "recommend" ? focus : undefined;
    if (page > 1) return { reply: `That's every recommendation I have${scope}.`, summary: "no recommendations", provenance: [], focus: keptFocus };
    const closing = leftOut ? "Tell me what may differ (a higher budget, another city, fewer bedrooms) and I'll look again." : 'Loosen a filter or say "reset".';
    const reply = leftOut ? `I couldn't find active listings close enough to ${seed.label} to recommend${scope}: ${leftOut}. ${closing}` : `I couldn't find active listings to recommend${scope}. ${closing}`;
    const banded = seedHome && !isSoldHome(seedHome) ? seedHome : null;
    const sameCity = sameCityOnly && seedCity ? seedCity : null;
    const actions = relaxations({ seed, banded, filters, focus, previous, sameCity: Boolean(interp.feedback?.sameCityOnly && sameCity), outsideLimits: tooDifferent, poolEmpty: result.items.length === 0 });
    const sold = seedHome && isSoldHome(seedHome) ? seedHome : null;
    const view = emptyRecommendationBrief({
      // The short name: a sale's price and date go in the reference card, not the heading.
      home: seedHome ? homeLabel(seedHome) : seed.label.replace(/ \(sold [^)]*\)$/, ""),
      label: seed.label,
      seedKind: "seedId" in seed ? (isSoldId(seed.seedId) ? "sold" : "listing") : "criteria",
      reference: banded
        ? { price: banded.price, priceKind: "asking", closed: null, beds: banded.beds, sqft: banded.sqft }
        : sold
          ? { price: sold.closePrice, priceKind: "sale", closed: formatDateLabel(sold.closeDate), beds: sold.beds, sqft: sold.sqft }
          : null,
      bands: banded ? { price: SIMILAR_PRICE_BAND, bedsApart: SIMILAR_BEDS_APART, size: SIMILAR_SIZE_BAND } : null,
      // A criteria seed's label already names its filters; a city kept by "same city only" has its own row.
      filters: "seedId" in seed ? describeFilters(sameCity ? { ...filters, city: undefined } : filters).replace(/^homes,?\s*/, "") : "",
      sameCity,
      heldBack: { laterSale: soldSince.length, outsideLimits: tooDifferent },
      source: listingsSourceLine(asOf),
      salesThrough: result.dataThrough ?? (sold || isSoldId("seedId" in seed ? seed.seedId : "") || soldSince.length ? await (deps.dataThrough ?? getSoldDataThrough)().catch(() => null) : null),
      buttons: actions.length > 0,
    });
    return {
      reply,
      summary: "no recommendations",
      provenance: [],
      focus: keptFocus,
      view,
      // The closing ask stays in the WhatsApp text (D178); on the web the brief replaces it and the buttons carry it.
      ...(actions.length ? { followUp: inlineFollowUp(closing, actions) } : {}),
    };
  }

  const cards = ordered.map((item, i) => formatRecommendation(byId.get(item.listingId)!, item, i + 1)).join("\n\n");
  // A sale-seeded list ranks on structured facts, so "more like #1" cannot re-rank it; only "not #3" changes it.
  const structuredSeed = result.seedKind === "sold";
  const reranked = feedbackNotes.length > 0 && (!structuredSeed || dislike.size > 0);
  const heading = `${page > 1 ? "More homes" : "Homes"} like ${seed.label}${scope}, ranked by how closely they match and checked against recent sales${page > 1 ? ` (page ${page})` : reranked ? " (re-ranked)" : ""}:`;
  // Said without a number, because the web drops a home with the card's Hide button, not "not #3" (D173).
  const likeNote = structuredSeed && (interp.feedback?.like?.length ?? 0) > 0 ? "Likes do not change a ranking built from a sale's facts; dropping a home still does. " : "";
  const notes = feedbackNotes.join("; ");
  const prefix = `${notes ? `${notes[0]!.toUpperCase()}${notes.slice(1)}. ` : ""}${likeNote}`;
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
    items: Object.fromEntries(ordered.map((i) => [i.listingId, { score: i.score, notes: i.notes, why: i.why, comps: { verdict: i.comps.verdict, compCount: i.comps.compCount, compPrice: i.comps.compPrice, deltaPct: i.comps.deltaPct, ...(i.comps.window ? { window: { start: i.comps.window.start, end: i.comps.window.end } } : {}) } }])),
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
      // On the web a numbered button is bound to that card's listing and named by its address, "More like" and
      // paging are the cards' own buttons, and Hide drops a home (D173); the text keeps the numbers for WhatsApp.
      { label: "Why #1?", message: "why #1?" },
      { label: "Can I offer less on #1?", message: "can I offer less on #1?" },
      { label: "More like #1", message: "more like #1" },
      ...(sameCityOnly ? [] : [{ label: seedCity ? `Same city only (${seedCity})` : "Same city only", message: "same city only" }]),
      { label: "More", message: "more" },
    ], "Use Hide on a card to drop a home, or More like on a card for homes like it.", { replace: [{ text: ` (${result.profile} profile)` }] }),
  };
}

/** The why answer: the text both channels share, and for the web a brief, buttons, and the home it is about. */
export interface RecommendationWhy {
  text: string;
  view?: BriefView;
  followUp?: FollowUp;
  /** The explained home becomes "it" (and its city "there"), so "can I offer less?" is about this home. */
  referencedId?: string;
  referencedCity?: string;
}

/** What a stored recommendation list was built from. */
export function seedKindOf(state: RecommendationState): SeedKind {
  return state.criteria ? "criteria" : state.seedId && isSoldId(state.seedId) ? "sold" : "listing";
}

/** "Why #2?" from the stored breakdown; no engine call. */
export function explainRecommendation(session: UserSession, reference: Reference, shown: ActiveListing[]): string {
  return recommendationWhy(session, reference, shown).text;
}

export function recommendationWhy(session: UserSession, reference: Reference, shown: ActiveListing[], asOf: string | null = null): RecommendationWhy {
  const focus = session.discourse.focus;
  const state = focus?.mode === "recommend" ? focus.recommendation : undefined;
  if (!focus || !state) {
    const hint = 'Say "more like #2" after I show listings, or "recommend something in Hemet".';
    return { text: `Nothing recommended yet. ${hint}`, followUp: withInlineHint(undefined, { text: hint, web: "Open a listing and choose More like this, or ask for recommendations in a city." }, [{ label: "Recommend something in Hemet", message: "recommend something in Hemet" }]) };
  }
  const r = resolveReference(reference, focus, shown);
  if (r.kind !== "one") return { text: `I couldn't tell which recommendation you meant. Say "why #2?".`, followUp: withInlineHint(undefined, { text: 'Say "why #2?".', web: "Use Why on a card to choose one." }) };
  const item = state.items[r.listing.listingId];
  if (!item) return { text: `#${r.position} wasn't one of my recommendations.` };
  const c = item.comps;
  const compText =
    c.deltaPct == null || c.compPrice == null
      ? `Comps: ${c.compCount ? `only ${c.compCount}` : "no"} comparable sales, so no price check.`
      : `Comps: ${c.compCount} similar sales suggest about ${money(c.compPrice)} (estimate); the asking price is ${c.verdict} (${c.deltaPct > 0 ? "+" : ""}${c.deltaPct}%).`;
  const closing = `Scoring: ${state.profile} profile. Say "why?" for the full method.`;
  const home = homeLabel(r.listing);
  const text = [
    `*Why ${home}* (match ${Math.round(item.score)}/100, compared with ${state.seedLabel})`,
    // D178's one exception: the similarity number becomes words on both channels.
    `• ${item.notes.map(plainNote).join("\n• ")}`,
    ...(item.why ? [`• The description that matched best: "${item.why}"`] : []),
    `• ${compText}`,
    // The owner approved this change to the WhatsApp text (2026-12-04): every reply names its source, period and
    // freshness. The closing line stays last, so the web still drops it.
    `\n${whySourceLine(asOf, item.comps.window)}`,
    closing,
  ].join("\n");
  return {
    text,
    view: whyBrief({ home, seedKind: seedKindOf(state), seedLabel: state.seedLabel, item, asOf }),
    // On the web the closing line leaves the text (it names the profile and a typed command); buttons replace it.
    // Both buttons depend on this answer being the latest ("it", "why?"), so an older one is hidden (F1, once).
    followUp: inlineFollowUp(closing, [
      { label: `Can I offer less on ${r.listing.address || `MLS# ${r.listing.displayId}`}?`, message: "can I offer less?", once: true },
      { label: "How match scoring works", message: "why?", once: true },
    ]),
    referencedId: r.listing.listingId,
    referencedCity: r.listing.city,
  };
}
