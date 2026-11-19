// The single entry point for a conversation turn: classify, dispatch, remember.

import { countActiveListings, getActiveListingsByIds, getListingDetails, getListingsAsOf, listCitiesWithListings, searchActiveListings, type ActiveListing, type CityListingCount, type ListingCoverage, type ListingDetails } from "../data/listings.js";
import { getLastSales, getSoldHomeDetails, getSoldHomesByIds, isSoldHome, isSoldId, searchSoldHomes, soldIdFor, type LastSale, type SoldHome } from "../data/sold-homes.js";
import type { PropertyFilters } from "../nlu/property-filters.js";
import { getCityRanking, getComps, getMarketStats, getMonthlySeries, getSoldDataFrom, getSoldDataThrough, listSoldCities, windowEndingAt, type SoldComp } from "../data/sold.js";
import type { LlmProvider } from "../llm/provider.js";
import { narrateIfEnabled } from "../llm/narrative.js";
import {
  clearSession,
  freshSession,
  getSession,
  pushHistory,
  pushTurn,
  rememberShown,
  sessionFilters,
  updateSession,
  type Focus,
  type PendingConfirmation,
  type PriorConversation,
  type UserSession,
} from "../memory/session.js";
import type { Intent, Interpretation } from "../nlu/interpretation.js";
import { hasFilters } from "../nlu/interpretation.js";
import { compact, hashUser, logTurn, traced, type ToolCall, type TurnContext, type TurnRecord } from "../observability/turn-log.js";
import { formatDateLabel, formatListingDetails, formatSoldComp, formatSoldHomeDetails, percentOfList, relistedNote } from "../presentation/property-cards.js";
import { ragAgent } from "../agents/knowledge/agent.js";
import { runKnowledgeSearch, type KnowledgeFn } from "../agents/knowledge/python-bridge.js";
import { defaultTrend, marketAgent, type MarketDeps } from "../agents/market-analytics/agent.js";
import type { MarketFacts } from "../agents/market-analytics/facts.js";
import { explainRecommendation, recommendationAgent, type RecommendationDeps } from "../agents/recommendation/agent.js";
import { agentFor } from "../agents/registry.js";
import {
  applyRefinement,
  currentFilters,
  describeFilters,
  FILTER_FIELDS,
  mergeFilters,
  money,
  propertySearchAgent,
  QUESTIONS,
  type AgentReply,
  type SearchFn,
} from "../agents/property-search/agent.js";
import { semanticAgent, semanticSearch, type SemanticFn } from "../agents/semantic-search/agent.js";
import { similarSalesFilters, type SoldDeps } from "../agents/property-search/sold.js";
import { describeCandidates, HELP_TEXT, nothingToContinue, resolveReference } from "./discourse.js";
import { classify } from "./router.js";
import { AUDIO_OFFER, voiceEnabled } from "../channels/whatsapp/voice.js";
import { SPOKEN_HELP, SPOKEN_OFFER, toSpoken } from "../presentation/spoken.js";

export interface OrchestratorDeps {
  search?: SearchFn;
  /** Cities with matching listings, for "which cities have homes under $3M?". */
  cities?: (filters: Partial<PropertyFilters>, limit?: number) => Promise<CityListingCount[]>;
  semantic?: SemanticFn;
  market?: MarketDeps;
  recommendation?: RecommendationDeps;
  details?: (listingId: string) => Promise<ListingDetails | null>;
  byIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
  knownCities?: () => Promise<string[]>;
  asOf?: () => Promise<string | null>;
  /** Active listings statewide and in a city: a city with none pivots to its sales (ADR-0007). */
  coverage?: (city: string | null) => Promise<ListingCoverage>;
  /** Closed sales as homes: search, "#2" details, and ids (ADR-0007). */
  sold?: SoldDeps;
  /** The latest earlier sale of active listings, for "Last sold ..." notes. */
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
  /** Retrieval over the knowledge index for definitional questions (ADR-0008). */
  knowledge?: KnowledgeFn;
  /** The inbound message was a voice note: answer aloud too unless the user turned audio off. */
  voiceInput?: boolean;
  llm?: LlmProvider;
  now?: () => number;
}

export interface TurnResult {
  reply: string;
  /** A one-time introduction for a brand-new conversation; shown before the reply. */
  welcome?: string;
  /** Asked once per user: whether they want voice notes beside the written replies. */
  audioOffer?: string;
  /** The script to speak for this reply; absent means text only. */
  spoken?: string;
  interpretation: Interpretation;
  session: UserSession;
  agent: string;
  /** The sanitized diagnostic record written to the turn log (printed by the CLI under --debug). */
  trace: TurnRecord;
}

/**
 * Every data tool the turn can call, wrapped so its arguments land in the trace.
 * Injected test doubles are wrapped too; real implementations fill the gaps.
 */
function tracedDeps(deps: OrchestratorDeps, calls: ToolCall[]): OrchestratorDeps {
  const m = deps.market ?? {};
  const s = deps.sold ?? {};
  const windowArgs = (window: { start: string; end: string; months: number }) => ({ window: `${window.start}..${window.end}`, months: window.months });
  return {
    ...deps,
    coverage: traced("listing_coverage", deps.coverage ?? countActiveListings, (city) => compact({ city }), calls),
    lastSales: traced("last_sales", deps.lastSales ?? getLastSales, (ids) => ({ ids: [...ids] }), calls),
    // Filters, window, and ids only: never an address or an agent's name.
    sold: {
      ...s,
      search: traced("search_sold", s.search ?? searchSoldHomes, (filters, window, opts) => compact({ ...filters, ...windowArgs(window), page: opts.page, limit: opts.limit, sqftRange: opts.sqftRange?.join("-"), excluded: opts.excludeKeys?.length }), calls),
      byIds: traced("sold_by_id", s.byIds ?? getSoldHomesByIds, (ids) => ({ ids: [...ids] }), calls),
      details: traced("sold_details", s.details ?? getSoldHomeDetails, (id) => ({ id }), calls),
      dataThrough: s.dataThrough ?? m.dataThrough ?? getSoldDataThrough,
      dataFrom: s.dataFrom ?? getSoldDataFrom,
    },
    search: traced("search_listings", deps.search ?? searchActiveListings, (filters, opts) => compact({ ...filters, page: opts.page, limit: opts.limit }), calls),
    cities: traced("list_cities", deps.cities ?? listCitiesWithListings, (filters, limit) => compact({ ...filters, limit }), calls),
    semantic: traced("semantic_search", deps.semantic ?? semanticSearch, (_query, opts) => compact({ ...(opts?.filters ?? {}), seedId: opts?.seedId, excluded: opts?.exclude?.length, terms: opts?.terms?.length, topK: opts?.topK }), calls),
    details: traced("listing_details", deps.details ?? getListingDetails, (listingId) => ({ listingId }), calls),
    byIds: traced("listings_by_id", deps.byIds ?? getActiveListingsByIds, (ids) => ({ ids: [...ids] }), calls),
    // The question text never lands in the trace; the chunk ids and scores do (AC-K12).
    knowledge: traced(
      "knowledge_search",
      deps.knowledge ?? runKnowledgeSearch,
      (_query, opts) => compact({ topK: opts?.topK, sources: opts?.sources?.join(",") }),
      calls,
      (r) => ({ abstain: r.abstain, chunks: r.hits.map((h) => h.chunkId), scores: r.hits.map((h) => Number(h.score.toFixed(3))), stale: r.stale.length }),
    ),
    market: {
      ...m,
      stats: traced("market_stats", m.stats ?? getMarketStats, (city, window, segment) => compact({ city, ...windowArgs(window), ...(segment ?? {}) }), calls),
      monthly: traced("market_monthly", m.monthly ?? getMonthlySeries, (city, window, segment) => compact({ city, ...windowArgs(window), ...(segment ?? {}) }), calls),
      trend: traced("price_trend", m.trend ?? defaultTrend, (city, months) => ({ city, months }), calls),
      ranking: traced("city_ranking", m.ranking ?? getCityRanking, (window, options, segment) => compact({ ...windowArgs(window), ...options, ...(segment ?? {}) }), calls),
      comps: traced("sold_comps", m.comps ?? getComps, (city, window, options) => compact({ city, ...windowArgs(window), ...options }), calls),
    },
  };
}

function pendingLabel(session: UserSession): string | null {
  return session.discourse.pendingQuestion?.slot ?? (session.discourse.pendingConfirmation ? `confirm:${session.discourse.pendingConfirmation.kind}` : null);
}

function turnContext(before: UserSession, after: UserSession): TurnContext {
  const focus = after.discourse.focus;
  return {
    cityBefore: before.city ?? before.discourse.focus?.city ?? null,
    cityAfter: after.city ?? focus?.city ?? null,
    filtersBefore: sessionFilters(before),
    filtersAfter: sessionFilters(after),
    pendingBefore: pendingLabel(before),
    pendingAfter: pendingLabel(after),
    focusAfter: focus ? `${focus.kind}${focus.mode ? `:${focus.mode}` : ""}${focus.city ? ` ${focus.city}` : ""}` : null,
  };
}

type Outcome = { reply: AgentReply; agent: string };

export const WELCOME =
  "Hi! I'm AI IDXExchange, your real estate assistant. I can help you find homes, explore recent sales, and understand local market data. Ask naturally, for example \"Find three-bedroom homes in Irvine under $1.2 million\" or \"How's the market in San Diego?\" Type help anytime for examples.";

const SMALLTALK_REPLY = `${WELCOME}`;

function blank(interp: Interpretation): Interpretation {
  return { ...interp, filters: {}, noMaxPrice: false, monthlyBudget: null, unknownCity: undefined, unsupported: undefined };
}

function plain(reply: string, summary: string, extra: Partial<AgentReply> = {}): AgentReply {
  return { reply, summary, provenance: [], ...extra };
}

type SearchExtra = { page?: number; notes?: string[]; status?: "active" | "sold"; windowMonths?: number; similar?: Focus["similar"] };

function searchOptions(deps: OrchestratorDeps, extra: SearchExtra = {}) {
  return {
    search: deps.search,
    asOf: deps.asOf,
    cities: deps.cities,
    coverage: deps.coverage,
    sold: deps.sold,
    lastSales: deps.lastSales,
    activeByIds: deps.byIds ?? getActiveListingsByIds,
    ...extra,
  };
}

/** The list "#2" points into: listings (active or sold) or the numbered recent-sales list. */
function listingsFocus(session: UserSession): Focus | undefined {
  const focus = session.discourse.focus;
  return focus?.kind === "listings" || focus?.kind === "comps" ? focus : session.discourse.lastListings;
}

/** The shown homes in display order; sold ids (`sold:<key>`) load from the sales table. */
async function shownListings(session: UserSession, deps: OrchestratorDeps): Promise<ActiveListing[]> {
  const focus = listingsFocus(session);
  if (!focus || (focus.kind !== "listings" && focus.kind !== "comps")) return [];
  const cached = session.lastResults ?? [];
  if (focus.itemIds.length && focus.itemIds.every((id) => cached.some((l) => l.listingId === id))) return cached;
  const soldIds = focus.itemIds.filter(isSoldId);
  const activeIds = focus.itemIds.filter((id) => !isSoldId(id));
  const [active, sold] = await Promise.all([
    activeIds.length ? (deps.byIds ?? getActiveListingsByIds)(activeIds) : Promise.resolve([] as ActiveListing[]),
    soldIds.length ? (deps.sold?.byIds ?? getSoldHomesByIds)(soldIds) : Promise.resolve([] as SoldHome[]),
  ]);
  const byId = new Map<string, ActiveListing>([...active, ...sold].map((l) => [l.listingId, l]));
  return focus.itemIds.flatMap((id) => byId.get(id) ?? []);
}

async function rerun(session: UserSession, interp: Interpretation, deps: OrchestratorDeps, notes: string[]): Promise<AgentReply> {
  const focus = session.discourse.focus;
  if (focus?.kind === "listings" && focus.mode === "sold") {
    // "Never mind the price" on a similar-sales list drops it from the comparison, which lives in the focus.
    const dropped = new Set(interp.refinement?.remove ?? []);
    const kept = Object.fromEntries(Object.entries(focus.filters ?? {}).filter(([k]) => !dropped.has(k as keyof PropertyFilters))) as Partial<PropertyFilters>;
    const again: Interpretation = focus.similar ? { ...blank(interp), intent: "sold_search", filters: kept } : blank(interp);
    return propertySearchAgent(session, again, searchOptions(deps, { page: 1, notes, status: "sold", ...(focus.windowMonths ? { windowMonths: focus.windowMonths } : {}), ...(focus.similar ? { similar: focus.similar } : {}) }));
  }
  if (focus?.kind === "listings" && focus.mode === "recommend") {
    const shown = await shownListings(session, deps);
    const reply = await recommendationAgent(session, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, shown });
    return notes.length ? { ...reply, reply: `${notes.join(". ")}.\n\n${reply.reply}` } : reply;
  }
  if (focus?.kind === "listings" && focus.mode && focus.mode !== "search") {
    const again: Interpretation = { ...blank(interp), intent: "hybrid", description: focus.description ?? focus.query, filters: currentFilters(session) };
    const reply = await semanticAgent(session, again, { semantic: deps.semantic, asOf: deps.asOf, ...(focus.seedId ? { seedId: focus.seedId } : {}) });
    return notes.length ? { ...reply, reply: `${notes.join(". ")}.\n\n${reply.reply}` } : reply;
  }
  return propertySearchAgent(session, blank(interp), searchOptions(deps, { page: 1, notes }));
}

// ---------------------------------------------------------------------------
// Follow-ups
// ---------------------------------------------------------------------------

async function handleContinue(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const focus = session.discourse.focus;
  if (!focus) return { reply: plain(nothingToContinue(session.discourse), "nothing to continue"), agent: "orchestrator" };
  if (focus.kind === "listings") {
    const page = focus.page + 1;
    if (focus.mode === "sold") {
      // "Similar sales" pages the same comparison; a sold search pages the remembered filters.
      const again: Interpretation = focus.similar ? { ...blank(interp), intent: "sold_search", filters: focus.filters ?? {} } : blank(interp);
      return { reply: await propertySearchAgent(session, again, searchOptions(deps, { page, status: "sold", ...(focus.windowMonths ? { windowMonths: focus.windowMonths } : {}), ...(focus.similar ? { similar: focus.similar } : {}) })), agent: "property-search" };
    }
    if (focus.mode === "recommend") {
      const shown = await shownListings(session, deps);
      return { reply: await recommendationAgent(session, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, shown, page }), agent: "recommendation" };
    }
    if (focus.mode && focus.mode !== "search") {
      const again: Interpretation = { ...blank(interp), intent: focus.mode === "hybrid" ? "hybrid" : "describe", description: focus.description ?? focus.query, filters: focus.filters ?? {} };
      return { reply: await semanticAgent(session, again, { semantic: deps.semantic, asOf: deps.asOf, page, ...(focus.seedId ? { seedId: focus.seedId, seedLabel: focus.query } : {}) }), agent: "semantic-search" };
    }
    return { reply: await propertySearchAgent(session, blank(interp), searchOptions(deps, { page })), agent: "property-search" };
  }
  if (focus.kind === "market") {
    const comps: Interpretation = { ...blank(interp), intent: "comps", market: { metrics: [], scope: { cities: [focus.city ?? ""] }, depth: "quick" } };
    const reply = await marketAgent(session, comps, deps.market);
    return { reply: { ...reply, reply: `Here are the recent sales behind those numbers.\n\n${reply.reply}` }, agent: "market-analytics" };
  }
  // comps: the next five older sales
  const shown = focus.itemIds.length;
  const dataThrough = await (deps.market?.dataThrough ?? getSoldDataThrough)();
  const window = windowEndingAt(dataThrough, focus.market?.scope.windowMonths ?? 12);
  const all = await (deps.market?.comps ?? getComps)(focus.city ?? "", window, { limit: Math.min(50, shown + 5) });
  const next = all.slice(shown, shown + 5);
  if (next.length === 0) return { reply: plain(`That's all the recent sales I have for ${focus.city}.`, "no more comps"), agent: "market-analytics" };
  return {
    reply: {
      reply: [`*More sales in ${focus.city}* (sale prices)`, ...next.map((c, i) => `#${shown + i + 1} ${formatSoldComp(c)}`), "", `Say "#${shown + 1}" for a sale's details or "more" for older sales.`].join("\n"),
      summary: `showed ${next.length} more comps`,
      focus: { ...focus, itemIds: [...focus.itemIds, ...next.map((c) => soldIdFor(c.listingKey))], page: focus.page + 1 },
      provenance: [`Older closed sales for ${focus.city}, newest first (sale prices).`],
    },
    agent: "market-analytics",
  };
}

async function resolveTarget(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<{ listing: ActiveListing; position: number } | { ask: string } | { ambiguous: string }> {
  const shown = await shownListings(session, deps);
  if (interp.reference) {
    const resolution = resolveReference(interp.reference, listingsFocus(session), shown);
    if (resolution.kind === "one") return { listing: resolution.listing, position: resolution.position };
    if (resolution.kind === "ambiguous") return { ambiguous: `Which one did you mean?\n${describeCandidates(resolution.candidates)}` };
    return { ask: `Sorry, ${resolution.reason}. Say "#2" or "the second one" after I show listings.` };
  }
  const lastId = session.discourse.lastReferencedId;
  const last = lastId ? shown.find((l) => l.listingId === lastId) : undefined;
  if (last) return { listing: last, position: shown.indexOf(last) + 1 };
  if (shown.length === 1) return { listing: shown[0]!, position: 1 };
  return { ask: shown.length ? 'Which listing do you mean? Say "#2" or the address.' : "Which listing? Show me some homes first, then say \"#2\"." };
}

async function handleReference(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const reference = interp.reference!;
  if (session.discourse.pendingQuestion?.slot === "listing") return handleNegotiate(session, interp, deps);
  if (session.discourse.pendingQuestion?.slot === "similar_sales") return handleSimilarSales(session, { ...interp, similarTo: reference }, deps);
  const target = await resolveTarget(session, interp, deps);
  if ("ask" in target) return { reply: plain(target.ask, "I couldn't tell which listing you meant"), agent: "orchestrator" };
  if ("ambiguous" in target) return { reply: plain(target.ambiguous, "asked which listing you meant"), agent: "orchestrator" };
  const { listing, position } = target;
  if (reference.wantsSimilar) {
    const label = `${listing.address}, ${listing.city}`;
    const again: Interpretation = { ...blank(interp), intent: "describe", description: label };
    const reply = await semanticAgent(session, again, { semantic: deps.semantic, asOf: deps.asOf, seedId: listing.listingId, seedLabel: label });
    return { reply: { ...reply, referencedId: listing.listingId }, agent: "semantic-search" };
  }
  if (isSoldHome(listing) || isSoldId(listing.listingId)) return soldDetails(listing, position, deps);
  const details = await (deps.details ?? getListingDetails)(listing.listingId);
  if (!details) return { reply: plain(`#${position} (${listing.address}) is no longer active.`, "details unavailable"), agent: "property-search" };
  const asOf = await (deps.asOf ?? getListingsAsOf)();
  const lastSale = (await (deps.lastSales ?? getLastSales)([listing.listingId])).get(listing.listingId) ?? null;
  return {
    reply: {
      reply: `${formatListingDetails(details, position, lastSale)}\n\nSource: active MLS listing (asking price)${asOf ? `, feed updated ${formatDateLabel(asOf)}` : ""}.`,
      summary: `details for #${position} ${listing.listingId}`,
      provenance: [`Listing ${listing.listingId} from the MLS listing feed, including the agent's remarks and its recorded price history.`, ...(lastSale ? ["Its earlier sale is the latest closed sale recorded for the same MLS key."] : [])],
      referencedId: listing.listingId,
      referencedCity: details.city,
    },
    agent: "property-search",
  };
}

/** "#2" on a sold list: the grouped sale record, with a note when the home is for sale again. */
async function soldDetails(listing: ActiveListing, position: number, deps: OrchestratorDeps): Promise<Outcome> {
  const details = await (deps.sold?.details ?? getSoldHomeDetails)(listing.listingId);
  if (!details) return { reply: plain(`I couldn't find the sale record for #${position} any more.`, "sold details unavailable"), agent: "property-search" };
  const [relisted] = await (deps.byIds ?? getActiveListingsByIds)([String(details.listingKey)]);
  const dataThrough = await (deps.sold?.dataThrough ?? getSoldDataThrough)();
  return {
    reply: {
      reply: `${formatSoldHomeDetails(details, position, relisted?.listingId === String(details.listingKey) ? relisted : null)}\n\nSource: MLS closed sale (sale price); data through ${formatDateLabel(dataThrough)}.`,
      summary: `details for #${position} (${details.address || "a sale"}, ${details.city})`,
      provenance: ["The latest recorded sale of this home: sale and list prices, dates, home facts, location, and the listing and buyer offices as reported to the MLS."],
      referencedId: listing.listingId,
      referencedCity: details.city,
    },
    agent: "property-search",
  };
}

/** "What did homes like #2 sell for?": sales in the same city and type, one bedroom either way, within 20% of the size. */
async function handleSimilarSales(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const reference = interp.similarTo?.word === "this one" ? undefined : interp.similarTo;
  const target = await resolveTarget(session, { ...interp, ...(reference ? { reference } : { reference: undefined }) }, deps);
  if ("ambiguous" in target) return { reply: plain(target.ambiguous, "asked which home you meant"), agent: "orchestrator" };
  if ("ask" in target) return { reply: plain(target.ask.replace("Which listing", "Sales like which home"), "asked which home to compare", { pendingQuestion: "similar_sales" }), agent: "orchestrator" };
  const { listing } = target;
  const { filters, sqftRange } = similarSalesFilters(listing);
  const label = `${listing.address || `MLS# ${listing.displayId}`}, ${listing.city}`;
  const again: Interpretation = { ...blank(interp), intent: "sold_search", filters };
  const similar = { label, ...(sqftRange ? { sqftRange } : {}), excludeKeys: isSoldHome(listing) ? [listing.listingKey] : [] };
  const reply = await propertySearchAgent(session, again, searchOptions(deps, { page: 1, similar }));
  return { reply: { ...reply, referencedId: listing.listingId, referencedCity: listing.city }, agent: "property-search" };
}

async function handleNegotiate(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const target = await resolveTarget(session, interp, deps);
  if ("ambiguous" in target) return { reply: plain(target.ambiguous, "asked which listing you meant"), agent: "orchestrator" };
  if ("ask" in target) return { reply: plain(target.ask, "asked which listing to check", { pendingQuestion: "listing" }), agent: "orchestrator" };
  const { listing } = target;
  if (isSoldHome(listing)) {
    const pct = percentOfList(listing.closePrice, listing.listPrice);
    const share = pct ? ` (${pct} of its ${money(listing.listPrice!)} final list price)` : "";
    const [active] = await (deps.byIds ?? getActiveListingsByIds)([String(listing.listingKey)]);
    const dataThrough = await (deps.sold?.dataThrough ?? getSoldDataThrough)();
    return {
      reply: plain(
        [
          `*${listing.address}, ${listing.city} already sold*`,
          `It sold on ${formatDateLabel(listing.closeDate)} for ${money(listing.closePrice)}${share}${listing.daysOnMarket != null ? ` after ${listing.daysOnMarket} days on market` : ""}, so there is no offer to make on it. That sale is one data point for negotiating on similar homes.`,
          ...(active ? [relistedNote(listing, active)] : []),
          'Say "more like this" for homes for sale like it, or "similar sales" for what homes like it sold for.',
          `Source: MLS closed sale (sale price); data through ${formatDateLabel(dataThrough)}.`,
        ].join("\n\n"),
        `explained that ${listing.address}, ${listing.city} already sold`,
        { referencedId: listing.listingId, referencedCity: listing.city, provenance: ["The recorded sale of this home: close date, sale price, and final list price."] },
      ),
      agent: "negotiation",
    };
  }
  const details = (await (deps.details ?? getListingDetails)(listing.listingId)) ?? { ...listing, remarks: null, yearBuilt: null };
  const dataThrough = await (deps.market?.dataThrough ?? getSoldDataThrough)();
  const window = windowEndingAt(dataThrough, 12);
  const sqftRange: [number, number] | undefined = details.sqft ? [Math.round(details.sqft * 0.8), Math.round(details.sqft * 1.2)] : undefined;
  const compsOptions = { limit: 5, ...(details.beds != null ? { beds: details.beds } : {}), ...(details.type ? { type: details.type } : {}), ...(sqftRange ? { sqftRange } : {}) };
  const [comps, stats] = await Promise.all([
    (deps.market?.comps ?? getComps)(details.city, window, compsOptions),
    (deps.market?.stats ?? getMarketStats)(details.city, window),
  ]);
  const prices = comps.map((c) => c.closePrice);
  const low = prices.length ? Math.min(...prices) : null;
  const high = prices.length ? Math.max(...prices) : null;
  const reduced = details.previousPrice != null && details.previousPrice > details.price;
  const dom = details.daysOnMarket;

  const facts: string[] = [`Asking ${money(details.price)}.`];
  if (dom != null) facts.push(`It has been listed for ${dom} days${details.onMarketDate ? ` (since ${formatDateLabel(details.onMarketDate)})` : ""}.`);
  facts.push(
    reduced
      ? `The price was reduced from ${money(details.previousPrice!)}${details.priceChangedAt ? ` on ${formatDateLabel(details.priceChangedAt)}` : ""}.`
      : details.previousPrice != null
        ? "No price reduction recorded."
        : "No price history is recorded for this listing.",
  );
  const compDescription = [details.beds != null ? `${details.beds}-bed` : null, details.type === "Condominium" ? "condos" : details.type === "Townhouse" ? "townhomes" : "homes", sqftRange ? `around ${details.sqft!.toLocaleString("en-US")} sq ft` : null].filter(Boolean).join(" ");
  if (comps.length && low != null && high != null) {
    facts.push(`${comps.length} comparable ${compDescription} in ${details.city} sold between ${money(low)} and ${money(high)} in the last 12 months (sale prices, data through ${formatDateLabel(dataThrough)}).`);
  } else {
    facts.push(`I found no closed sales of comparable ${compDescription} in ${details.city} in the last 12 months, so there is no direct comp range.`);
  }
  if (stats.listToClosePct != null && stats.soldCount >= 10) {
    facts.push(`Across ${details.city}, sellers got ${stats.listToClosePct}% of list price on average (${stats.soldCount.toLocaleString("en-US")} sales).`);
  }

  const belowComps = high != null && details.price > high;
  const insideComps = low != null && high != null && details.price >= low && details.price <= high;
  const buyerSignals = Number(belowComps) + Number(reduced) + Number((dom ?? 0) > 60) + Number(stats.listToClosePct != null && stats.listToClosePct < 99);
  const assessment =
    buyerSignals >= 2
      ? "Those facts could support an offer below asking."
      : insideComps && (dom ?? 0) < 21 && (stats.listToClosePct ?? 0) >= 100
        ? "Those facts point to a competitive listing, so a low offer is less likely to land."
        : "Those facts are mixed: there is some basis for negotiating, but not a strong one.";

  const reply = [
    `*${details.address}, ${details.city}: the negotiating picture*`,
    facts.join(" "),
    `${assessment} Condition, the seller's situation, and competing offers matter, and I can't see those.`,
    comps.length ? "Would you like to see those comparable sales?" : 'Say "what sold recently there" for the nearest sales I do have.',
  ].join("\n\n");

  const confirm: PendingConfirmation | undefined = comps.length
    ? {
        kind: "comps",
        city: details.city,
        interpretation: {
          ...blank(interp),
          intent: "comps",
          resolvedText: `what sold recently in ${details.city}`,
          market: { metrics: [], scope: { cities: [details.city], segment: details.beds != null ? { beds: details.beds } : {} }, depth: "quick", ...(details.sqft ? { sqft: details.sqft } : {}) },
        },
      }
    : undefined;

  return {
    reply: {
      reply,
      summary: `negotiating picture for ${details.listingId}`,
      provenance: [
        `Listing ${details.listingId}: asking price, days on market, and price history from the MLS listing feed.`,
        `Comparables: closed sales for ${details.city} matching ${compDescription}, newest first, last 12 months (sale prices).`,
        `Sale-to-list ratio: city-wide average of close price over list price.`,
      ],
      referencedId: details.listingId,
      referencedCity: details.city,
      pendingQuestion: confirm ? "comps_offer" : null,
      ...(confirm ? { confirm } : {}),
    },
    agent: "negotiation",
  };
}

async function handleRefine(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const shown = await shownListings(session, deps);
  const refinement = interp.refinement ?? { remove: [], unsupported: [] };
  const applied = applyRefinement(session, refinement, shown);
  const merged: UserSession = { ...session, ...applied.changes, ...mergeFilters({ ...session, ...applied.changes }, interp) };
  if (applied.alreadyCheapest && !hasFilters(interp.filters)) {
    const cheapest = shown.length ? Math.min(...shown.map((l) => l.price)) : null;
    const text = cheapest
      ? `Those were already the cheapest ${describeFilters(currentFilters(session))} (asking prices): the lowest is ${money(cheapest)}. Try a nearby city, fewer requirements, or a smaller home.`
      : `Those were already sorted cheapest first. Try a nearby city or fewer requirements.`;
    return { reply: plain(text, "already cheapest", { provenance: session.discourse.provenance ?? [] }), agent: "property-search" };
  }
  const notes = applied.notes;
  const focus = session.discourse.focus;
  if (focus?.kind === "listings" && focus.mode === "sold") {
    const windowOpt = focus.windowMonths ? { windowMonths: focus.windowMonths } : {};
    if (focus.similar) {
      // "Cheaper" on a similar-sales list narrows that comparison, not the remembered search.
      const overlay: Partial<PropertyFilters> = {};
      for (const field of FILTER_FIELDS) {
        const value = (applied.changes as Partial<PropertyFilters>)[field] ?? interp.filters[field];
        if (value != null) Object.assign(overlay, { [field]: value });
      }
      const again: Interpretation = { ...blank(interp), intent: "sold_search", filters: { ...(focus.filters ?? {}), ...overlay } };
      const reply = await propertySearchAgent(session, again, searchOptions(deps, { page: 1, notes, status: "sold", similar: focus.similar, ...windowOpt }));
      return { reply, agent: "property-search" };
    }
    const reply = await propertySearchAgent(merged, blank(interp), searchOptions(deps, { page: 1, notes, status: "sold", ...windowOpt }));
    return { reply: { ...reply, sessionChanges: { ...applied.changes, ...mergeFilters(session, interp), ...reply.sessionChanges } }, agent: "property-search" };
  }
  if (focus?.mode === "recommend") {
    const shown = await shownListings(session, deps);
    const reply = await recommendationAgent(merged, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, shown });
    const prefix = notes.length ? `${notes.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join(". ")}.\n\n` : "";
    return { reply: { ...reply, reply: `${prefix}${reply.reply}`, sessionChanges: { ...applied.changes, ...mergeFilters(session, interp), ...reply.sessionChanges } }, agent: "recommendation" };
  }
  if (focus?.mode && focus.mode !== "search") {
    const again: Interpretation = { ...blank(interp), intent: "hybrid", description: focus.description ?? focus.query, filters: currentFilters(merged) };
    const reply = await semanticAgent(merged, again, { semantic: deps.semantic, asOf: deps.asOf });
    const prefix = notes.length ? `${notes.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join(". ")}.\n\n` : "";
    return { reply: { ...reply, reply: `${prefix}${reply.reply}`, sessionChanges: { ...applied.changes, ...reply.sessionChanges } }, agent: "semantic-search" };
  }
  const reply = await propertySearchAgent(merged, blank(interp), searchOptions(deps, { page: 1, notes }));
  return { reply: { ...reply, sessionChanges: { ...applied.changes, ...mergeFilters(session, interp), ...reply.sessionChanges } }, agent: "property-search" };
}

async function handleUndo(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const field = interp.refinement?.remove[0];
  if (field) {
    const similarFocus = session.discourse.focus?.kind === "listings" && session.discourse.focus.mode === "sold" ? session.discourse.focus.similar : undefined;
    const inComparison = similarFocus != null && session.discourse.focus?.filters?.[field] != null;
    if (session[field] == null && !inComparison) return { reply: plain(`There was no ${field === "maxPrice" ? "budget cap" : field} to drop.`, "nothing to drop"), agent: "orchestrator" };
    const restored: UserSession = { ...session, [field]: null, ...(field === "maxPrice" ? { noMaxPrice: true } : {}) };
    const reply = await rerun(restored, interp, deps, [`Dropped the ${field === "maxPrice" ? "budget cap" : field === "maxHoa" ? "HOA cap" : field} requirement`]);
    return { reply: { ...reply, sessionChanges: { [field]: null, ...(field === "maxPrice" ? { noMaxPrice: true } : {}), ...reply.sessionChanges } }, agent: "property-search" };
  }
  const previous = session.discourse.history[session.discourse.history.length - 1];
  if (!previous) return { reply: plain("Nothing to undo yet.", "nothing to undo"), agent: "orchestrator" };
  const restoredFilters: Partial<UserSession> = {};
  for (const f of FILTER_FIELDS) Object.assign(restoredFilters, { [f]: previous.filters[f] ?? null });
  const discourse = { ...session.discourse, focus: previous.focus, history: session.discourse.history.slice(0, -1) };
  if (!previous.focus) {
    return { reply: plain("Okay, back to the start. Tell me a city, a budget, or describe the home you want.", "undo to start", { sessionChanges: { ...restoredFilters, discourse } }), agent: "orchestrator" };
  }
  if (previous.focus.kind !== "listings") {
    return {
      reply: plain(`Okay, back to the ${previous.focus.kind === "market" ? "market snapshot" : "recent sales"} for ${previous.focus.city ?? "that city"}. Ask "why?" for its basis or "more" to go on.`, "undo to market", { sessionChanges: { ...restoredFilters, discourse } }),
      agent: "orchestrator",
    };
  }
  const restored: UserSession = { ...session, ...restoredFilters, discourse };
  const reply = await rerun(restored, interp, deps, ["Okay, back to the previous search"]);
  return { reply: { ...reply, sessionChanges: { ...restoredFilters, ...reply.sessionChanges } }, agent: "property-search" };
}

// ---------------------------------------------------------------------------
// Memory: recap and resume
// ---------------------------------------------------------------------------

function describePrior(p: PriorConversation): string {
  const when = formatDateLabel(p.endedAt.slice(0, 10)) ?? p.endedAt.slice(0, 10);
  const what =
    p.focusMode === "sold"
      ? `homes that sold: ${describeFilters(p.filters)}`
      : p.focusKind === "market"
      ? `the ${p.city ?? ""} market`.trim()
      : p.focusKind === "comps"
        ? `recent sales in ${p.city ?? "a city"}`
        : p.description
          ? `homes that read like "${p.description}"${p.city ? ` in ${p.city}` : ""}`
          : Object.keys(p.filters).length
            ? describeFilters(p.filters)
            : p.lastQuery ?? "a search";
  return `${when}: ${what}${p.shownCount ? ` (${p.shownCount} listings shown)` : ""}`;
}

export function priorHint(session: UserSession): string | null {
  const prior = session.discourse.prior[0];
  if (!prior || session.conversationStep > 1) return null;
  return `Last time (${describePrior(prior)}). Say "pick up where we left off" to continue, or "what did we talk about" for a recap.`;
}

function handleRecall(session: UserSession): Outcome {
  const d = session.discourse;
  const lines: string[] = [];
  if (d.turns.length) {
    lines.push("*This conversation*");
    for (const t of d.turns) lines.push(`• You: "${t.user}" → ${t.summary}`);
    const filters = sessionFilters(session);
    if (Object.keys(filters).length) lines.push(`Current search: ${describeFilters(filters)}.`);
    if (d.focus?.kind === "market" && d.focus.city) lines.push(`Last market look: ${d.focus.city}.`);
  } else {
    lines.push("We haven't talked yet in this conversation.");
  }
  if (d.prior.length) {
    lines.push("", "*Earlier conversations*");
    for (const p of d.prior) {
      lines.push(`• ${describePrior(p)}`);
      for (const t of p.turns.slice(-2)) lines.push(`   "${t.user}" → ${t.summary}`);
    }
    lines.push("", 'Say "pick up where we left off" to resume the most recent one.');
  } else if (!d.turns.length) {
    lines.push("Tell me a city, describe the home you want, or ask about a market.");
  }
  return { reply: plain(lines.join("\n"), "recapped the conversation", { provenance: ["Recap from this conversation's turn summaries and the remembered summaries of earlier conversations (kept for the last three)."] }), agent: "memory" };
}

async function handleResume(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const prior = session.discourse.prior[0];
  if (!prior) return { reply: plain("I don't have an earlier conversation to pick up. Tell me a city or describe the home you want.", "nothing to resume"), agent: "memory" };
  const note = `Picking up where we left off (${describePrior(prior)})`;
  if (prior.focusKind === "market" && prior.city) {
    const again: Interpretation = { ...blank(interp), intent: "market", market: { metrics: [], scope: { cities: [prior.city] }, depth: "quick" } };
    const reply = await marketAgent(session, again, deps.market);
    return { reply: { ...reply, reply: `${note}.\n\n${reply.reply}` }, agent: "market-analytics" };
  }
  const restored: UserSession = { ...session, ...prior.filters, budgetAsked: true, typeAsked: true };
  if (prior.focusMode === "sold" && Object.keys(prior.filters).length) {
    const reply = await propertySearchAgent(restored, blank(interp), searchOptions(deps, { page: 1, notes: [note], status: "sold" }));
    return { reply: { ...reply, sessionChanges: { ...prior.filters, ...reply.sessionChanges } }, agent: "property-search" };
  }
  if (prior.description) {
    const again: Interpretation = { ...blank(interp), intent: Object.keys(prior.filters).length ? "hybrid" : "describe", description: prior.description, filters: prior.filters };
    const reply = await semanticAgent(restored, again, { semantic: deps.semantic, asOf: deps.asOf });
    return { reply: { ...reply, reply: `${note}.\n\n${reply.reply}`, sessionChanges: { ...prior.filters, ...reply.sessionChanges } }, agent: "semantic-search" };
  }
  if (!Object.keys(prior.filters).length) return { reply: plain(`${note}, but there were no filters to restore. Tell me a city or a budget.`, "nothing to restore"), agent: "memory" };
  const reply = await propertySearchAgent(restored, blank(interp), searchOptions(deps, { page: 1, notes: [note] }));
  return { reply: { ...reply, sessionChanges: { ...prior.filters, budgetAsked: true, typeAsked: true, ...reply.sessionChanges } }, agent: "property-search" };
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

async function dispatch(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  if (interp.needsConfirmation) {
    const city = interp.needsConfirmation.city;
    const stored: Interpretation = {
      ...interp,
      needsConfirmation: undefined,
      filters: { ...interp.filters, city },
      market: interp.market ? { ...interp.market, scope: { ...interp.market.scope, cities: [city] } } : interp.market,
    };
    return {
      reply: plain(`Do you mean ${city}, where we've been searching?`, `asked to confirm ${city}`, {
        pendingQuestion: "confirm_city",
        confirm: { kind: "city", city, interpretation: stored },
      }),
      agent: "orchestrator",
    };
  }

  if (interp.confirmation === "no" && (interp.intent === "market" || interp.intent === "comps" || interp.intent === "price_check") && !interp.market?.scope.cities.length) {
    return { reply: plain('Which California city should I look at? For example "Glendale".', "asked which city after a declined suggestion", { pendingQuestion: "city" }), agent: "market-analytics" };
  }

  switch (interp.intent) {
    case "help":
      return { reply: plain(HELP_TEXT, "help"), agent: "orchestrator" };
    case "smalltalk":
      if (interp.confirmation === "no") return { reply: plain("No problem. Ask me anything else about this listing or the market.", "declined the offer"), agent: "orchestrator" };
      return { reply: plain(SMALLTALK_REPLY, "greeting"), agent: "orchestrator" };
    case "recall":
      return handleRecall(session);
    case "resume":
      return handleResume(session, interp, deps);
    case "negotiate":
      return handleNegotiate(session, interp, deps);
    case "recommend": {
      const shown = await shownListings(session, deps);
      return { reply: await recommendationAgent(session, interp, { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, shown }), agent: "recommendation" };
    }
    case "search": {
      if (interp.declinedQuestion && !hasFilters(interp.filters) && !interp.noMaxPrice) {
        const slot = interp.answersQuestion;
        const changes: Partial<UserSession> = slot === "budget" ? { budgetAsked: true } : slot === "type" ? { typeAsked: true } : {};
        if (slot === "budget" && session.city) {
          // "show me" / "not sure": search the city uncapped, as promised.
          const reply = await propertySearchAgent({ ...session, budgetAsked: true }, { ...blank(interp), answersQuestion: "budget", declinedQuestion: true }, searchOptions(deps, { page: 1 }));
          return { reply: { ...reply, sessionChanges: { ...changes, ...reply.sessionChanges } }, agent: "property-search" };
        }
        const focus = session.discourse.focus;
        const next = slot === "budget" && !session.typeAsked && !session.type ? QUESTIONS.type : focus ? 'Say "more" for the next page, or tell me what to change.' : QUESTIONS.city;
        const pending = slot === "budget" && !session.typeAsked && !session.type ? "type" : focus ? null : "city";
        return { reply: plain(`No problem. ${next}`, `declined ${slot}`, { pendingQuestion: pending, sessionChanges: { ...changes, ...(pending === "type" ? { typeAsked: true } : {}) } }), agent: "property-search" };
      }
      return { reply: await agentFor("search")!.run(session, interp, deps), agent: "propertySearchAgent" };
    }
    case "sold_search":
      if (interp.similarTo) return handleSimilarSales(session, interp, deps);
      return { reply: await agentFor("sold_search")!.run(session, interp, deps), agent: "propertySearchAgent" };
    case "describe":
    case "hybrid": {
      // "Cozy craftsman in Pasadena": a city with nothing for sale is answered with its sales, not a dead end.
      if (interp.filters.city && deps.coverage && (await deps.coverage(interp.filters.city)).inCity === 0) {
        const structured: Interpretation = { ...interp, intent: "search", description: undefined };
        return { reply: await agentFor("search")!.run(session, structured, deps), agent: "propertySearchAgent" };
      }
      return { reply: await agentFor(interp.intent)!.run(session, interp, deps), agent: "semanticSearchAgent" };
    }
    case "market":
    case "comps":
    case "price_check":
      return { reply: await agentFor(interp.intent)!.run(session, interp, deps), agent: "marketStatsAgent" };
    case "knowledge":
      return { reply: await agentFor("knowledge")!.run(session, interp, deps), agent: "ragAgent" };
    case "audio": {
      const current = session.prefs?.audio;
      const prefs = (audio: "on" | "off") => ({ sessionChanges: { prefs: { ...session.prefs, audio, audioAsked: true } } });
      switch (interp.audio) {
        case "on":
          return { reply: plain('Audio is on. I\'ll send a voice note with each answer. Say "audio off" for text only.', "turned voice notes on", prefs("on")), agent: "orchestrator" };
        case "off":
          return { reply: plain('Audio is off. You\'ll get text only. Say "audio on" to hear the answers again.', "turned voice notes off", prefs("off")), agent: "orchestrator" };
        case "once":
          return {
            reply: plain(session.discourse.lastSpoken ? "Here is that answer as a voice note." : "There's nothing to read out yet. Ask me something first.", "read the last answer aloud"),
            agent: "orchestrator",
          };
        default:
          return {
            reply: plain(
              current === "on"
                ? 'Audio is on: each answer comes with a voice note. Say "audio off" for text only.'
                : current === "off"
                  ? 'Audio is off: answers are text only. Say "audio on" to hear them.'
                  : 'Audio is not set. Say "audio on" for a voice note with each answer, or "audio off" for text only.',
              "said whether voice notes are on",
            ),
            agent: "orchestrator",
          };
      }
    }
    case "mixed": {
      if (interp.secondary === "knowledge") {
        // "What is sale-to-list in Pasadena?": the definition, then the city's current figure with its own source line.
        const [definition, market] = await Promise.all([ragAgent(session, interp, { knowledge: deps.knowledge }), marketAgent(session, { ...interp, intent: "market" }, deps.market)]);
        const city = market.focus?.city ?? interp.market?.scope.cities[0];
        // The figure is historical: the header carries the data date, never "now".
        const through = (market.facts as MarketFacts | undefined)?.window?.dataThrough;
        const header = city ? `*In ${city}${through ? `, sales through ${formatDateLabel(through) ?? through}` : ", from closed sales"}*\n` : "";
        return {
          reply: {
            reply: `${definition.reply}\n\n${header}${market.reply}`,
            summary: `${definition.summary}; ${market.summary}`,
            focus: market.focus,
            provenance: [...definition.provenance, ...market.provenance],
            pendingQuestion: market.pendingQuestion ?? null,
            facts: market.facts,
          },
          agent: "mixed",
        };
      }
      const listingIntent: Interpretation = { ...interp, intent: interp.soldListings ? "sold_search" : interp.description ? (hasFilters(interp.filters) ? "hybrid" : "describe") : "search" };
      const marketIntent: Interpretation = { ...interp, intent: interp.secondary === "comps" ? "comps" : "market" };
      const [listings, market] = await Promise.all([
        listingIntent.intent === "search" || listingIntent.intent === "sold_search" ? propertySearchAgent({ ...session, budgetAsked: true }, listingIntent, searchOptions(deps)) : semanticAgent(session, listingIntent, { semantic: deps.semantic, asOf: deps.asOf }),
        marketAgent(session, marketIntent, deps.market),
      ]);
      return {
        reply: {
          reply: `${listings.reply}\n\n${market.reply}`,
          summary: `${listings.summary}; ${market.summary}`,
          results: listings.results,
          focus: listings.focus,
          provenance: [...listings.provenance, ...market.provenance],
          pendingQuestion: listings.pendingQuestion,
          sessionChanges: { ...market.sessionChanges, ...listings.sessionChanges },
        },
        agent: "mixed",
      };
    }
    case "continue":
      return handleContinue(session, interp, deps);
    case "reference":
      return handleReference(session, interp, deps);
    case "refine":
      return handleRefine(session, interp, deps);
    case "explain": {
      if (interp.feedback?.explain) {
        const shown = await shownListings(session, deps);
        return { reply: plain(explainRecommendation(session, interp.feedback.explain, shown), "explained a recommendation"), agent: "recommendation" };
      }
      const lines = session.discourse.provenance ?? [];
      const text = lines.length ? `*Where that came from*\n${lines.map((l) => `• ${l}`).join("\n")}` : "Nothing to explain yet. Ask me about a market or for homes first.";
      return { reply: plain(text, "explained provenance", { provenance: lines }), agent: "orchestrator" };
    }
    case "undo":
      return handleUndo(session, interp, deps);
    case "unknown":
    default: {
      const hint = interp.unknownCity
        ? interp.unknownCity.suggestions.length
          ? `I don't know "${interp.unknownCity.raw}". Did you mean ${interp.unknownCity.suggestions.join(" or ")}?`
          : `I don't have data for "${interp.unknownCity.raw}".`
        : "I'm not sure how to help with that.";
      return { reply: plain(`${hint} I can find homes ("condos in Irvine under $1M"), describe a market ("how's the market in Pasadena?"), or show recent sales. Say "help" for more.`, "I didn't understand that one"), agent: "orchestrator" };
    }
  }
}

export async function orchestrate(userId: string, message: string, rawDeps: OrchestratorDeps = {}): Promise<TurnResult> {
  const started = Date.now();
  const calls: ToolCall[] = [];
  const deps = tracedDeps(rawDeps, calls);
  const now = deps.now ?? Date.now;
  const knownCities = await (deps.knownCities ?? listSoldCities)();
  let session = getSession(userId, now());
  const before = session;
  const interp = await classify(message, { session, knownCities, llm: deps.llm });
  const step = session.conversationStep + 1;

  if (interp.intent === "reset") {
    const prior = session.discourse.prior;
    const prefs = session.prefs;
    clearSession(userId);
    // A reset clears the search, not the user's choice about voice notes.
    session = updateSession(userId, { ...freshSession(now(), prior, prefs), conversationStep: step }, now());
    const reply = "Okay, starting fresh. Tell me a city, a budget, or describe the home you want.";
    // Someone who listens instead of reading must hear that the reset happened.
    const speakReset = voiceEnabled() && (prefs?.audio === "on" || (deps.voiceInput === true && prefs?.audio !== "off"));
    const trace: TurnRecord = {
      ts: new Date().toISOString(), user: hashUser(userId), intent: "reset", confidence: 1, source: "rules", agent: "orchestrator", ms: Date.now() - started, ok: true, context: turnContext(before, session), tools: calls,
      ...(voiceEnabled() ? { audio: { spoken: speakReset, chars: speakReset ? reply.length : 0, voiceIn: deps.voiceInput === true, pref: prefs?.audio ?? ("unset" as const) } } : {}),
    };
    logTurn(trace);
    return { reply, ...(speakReset ? { spoken: toSpoken(reply) } : {}), interpretation: interp, session, agent: "orchestrator", trace };
  }

  let outcome: Outcome;
  let ok = true;
  try {
    outcome = await dispatch(session, interp, deps);
  } catch (error) {
    ok = false;
    console.error("orchestrate:", error);
    outcome = { reply: plain("Sorry, I hit an issue with that one. Please try again in a moment.", "something went wrong on my side"), agent: "error" };
  }

  const { reply, agent } = outcome;
  const hint = ["smalltalk", "help", "unknown", "continue"].includes(interp.intent) && !interp.confirmation ? priorHint(session) : null;
  // A new conversation gets one short introduction, on its first reply only.
  const welcome = session.conversationStep === 0 && !session.discourse.prior.length && !["help", "smalltalk"].includes(interp.intent) ? WELCOME : null;
  const previousFocus = session.discourse.focus;
  const changesFocus = reply.focus != null && JSON.stringify(reply.focus) !== JSON.stringify(previousFocus);
  const discourseFromReply = (reply.sessionChanges?.discourse as UserSession["discourse"] | undefined) ?? session.discourse;
  const keepsConfirmation = reply.confirm != null;
  const discourse = {
    ...discourseFromReply,
    lastIntent: (interp.intent === "mixed" ? "search" : interp.intent) as Intent,
    focus: reply.focus ?? discourseFromReply.focus,
    shownIds: reply.focus ? rememberShown(discourseFromReply, reply.focus.itemIds) : discourseFromReply.shownIds,
    pendingQuestion:
      reply.pendingQuestion === undefined
        ? discourseFromReply.pendingQuestion
        : reply.pendingQuestion
          ? { slot: reply.pendingQuestion, askedTurn: step }
          : undefined,
    pendingConfirmation: keepsConfirmation ? reply.confirm : undefined,
    // An opened listing stops being "the subject" as soon as a new list or snapshot takes the focus.
    lastReferencedId: reply.referencedId ?? (reply.focus ? undefined : discourseFromReply.lastReferencedId),
    lastReferencedCity: reply.referencedId ? reply.referencedCity ?? discourseFromReply.lastReferencedCity : reply.focus ? undefined : discourseFromReply.lastReferencedCity,
    lastListings: reply.focus?.kind === "listings" ? reply.focus : discourseFromReply.lastListings,
    provenance: reply.provenance.length ? reply.provenance : discourseFromReply.provenance,
    history: changesFocus && previousFocus && !reply.sessionChanges?.discourse ? pushHistory(session.discourse, currentFilters(session)) : discourseFromReply.history,
    turns: pushTurn(discourseFromReply, message, reply.summary),
  } satisfies UserSession["discourse"];
  if (reply.confirm) discourse.lastIntent = reply.confirm.interpretation.intent;
  const { discourse: _ignored, ...otherChanges } = reply.sessionChanges ?? {};
  void _ignored;
  const final = updateSession(userId, { ...otherChanges, conversationStep: step, discourse }, now());

  const narrated = await narrateIfEnabled(reply.reply, { agent, interpretation: interp, session: final, llm: deps.llm, facts: reply.facts });

  // Voice notes (plan D31-A, D33): the script is built from the reply that is actually sent, so every spoken
  // figure is a written one. Spoken when the user chose audio, or sent a voice note and has not turned audio off.
  const voice = voiceEnabled() && ok;
  const pref = final.prefs?.audio;
  const once = interp.intent === "audio" && interp.audio === "once";
  const offer = voice && pref == null && !final.prefs?.audioAsked && interp.intent !== "audio";
  let script = once
    ? before.discourse.lastSpoken ?? ""
    : toSpoken(narrated.text, interp.intent === "help" || interp.intent === "smalltalk" ? { override: SPOKEN_HELP } : {});
  const speak = voice && script.length > 0 && (once || (interp.audio !== "off" && (pref === "on" || (deps.voiceInput === true && pref !== "off"))));
  // Someone who cannot read cannot read the offer either: when they spoke, the offer is spoken too.
  if (speak && offer) script = `${script} ${SPOKEN_OFFER}`;
  const afterVoice = updateSession(
    userId,
    {
      ...(offer ? { prefs: { ...final.prefs, audioAsked: true } } : {}),
      discourse: { ...final.discourse, audioOffered: offer, ...(interp.intent === "audio" ? {} : { lastSpoken: script }) },
    },
    now(),
  );

  const trace: TurnRecord = {
    ts: new Date().toISOString(),
    user: hashUser(userId),
    intent: interp.intent,
    confidence: interp.confidence,
    source: interp.source,
    agent,
    ms: Date.now() - started,
    ok,
    ...(narrated.usage ? { llm: narrated.usage } : {}),
    context: turnContext(before, final),
    tools: calls,
    ...(voice ? { audio: { spoken: speak, chars: speak ? script.length : 0, voiceIn: deps.voiceInput === true, pref: pref ?? ("unset" as const) } } : {}),
  };
  logTurn(trace);
  const text = [narrated.text, hint].filter(Boolean).join("\n\n");
  return {
    reply: text,
    ...(welcome ? { welcome } : {}),
    ...(offer ? { audioOffer: AUDIO_OFFER } : {}),
    ...(speak ? { spoken: script } : {}),
    interpretation: interp,
    session: afterVoice,
    agent,
    trace,
  };
}

export type { Focus };
