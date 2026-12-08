// The single entry point for a conversation turn: classify, dispatch, remember.

import { provenanceBrief } from "../presentation/provenance-brief.js";
import { randomUUID } from "node:crypto";
import { RESULT_TYPES, type DetailAsk, type PageAction, type ResultAction, type ResultPage, type SavedHomeAction } from "../presentation/result-page.js";
import { countActiveListings, getActiveListingByMls, getActiveListingsByIds, getListingAgentContact, getListingDetails, getListingsAsOf, type ListingAgentContact, listCitiesWithListings, searchActiveListings, type ActiveListing, type CityListingCount, type ListingCoverage, type ListingDetails } from "../data/listings.js";
import { getLastSales, getSoldHomeDetails, getSoldHomesByIds, isSoldHome, isSoldId, searchSoldHomes, soldIdFor, type LastSale, type SoldHome } from "../data/sold-homes.js";
import { priceBand, type PropertyFilters } from "../nlu/property-filters.js";
import { getCityRanking, getComps, getMarketStats, getQualifiedComps, getMonthlySeries, getSoldDataFrom, getSoldDataThrough, listSoldCities, windowEndingAt, type CompSubject, type SoldComp } from "../data/sold.js";
import type { LlmProvider } from "../llm/provider.js";
import { narrateIfEnabled } from "../llm/narrative.js";
import {
  clearSession,
  freshSession,
  getSession,
  pushHistory,
  pushTurn,
  summarizeConversation,
  rememberShown,
  sessionFilters,
  updateSession,
  type Focus,
  type PendingConfirmation,
  type PriorConversation,
  type UserSession,
} from "../memory/session.js";
import type { Intent, Interpretation } from "../nlu/interpretation.js";
import { emptyInterpretation, hasFilters } from "../nlu/interpretation.js";
import { compact, hashUser, logTurn, traced, type ToolCall, type TurnContext, type TurnRecord } from "../observability/turn-log.js";
import { followUp, inlineFollowUp, mergeFollowUps, WEB_MAX_ACTIONS, withInlineHint, type FollowUp, type InlineHint, type ReplyAction } from "../presentation/follow-up.js";
import { escapeRegExp } from "../nlu/location.js";
import type { ReplyView } from "../presentation/reply-view.js";
import { activeDetailView, locationFacts, soldDetailView } from "../presentation/home-detail.js";
import { compsSourceLine } from "../presentation/market-facts.js";
import { WHATSAPP_MAX_CARDS, activeDetailFollowUp, boundDetailFollowUp, closedAfterListing, soldDetailFollowUp, domSentence, formatDateLabel, formatListingDetails, listingDescription, listingDays, formatSoldComp, formatSoldHomeDetails, homeLabel, percentOfList, relistedNote } from "../presentation/property-cards.js";
import { CLOSING_THANKS, setAsideEmailStep } from "../agents/email/agent.js";
import { ragAgent } from "../agents/knowledge/agent.js";
import { runKnowledgeSearch, type KnowledgeFn } from "../agents/knowledge/python-bridge.js";
import { defaultTrend, marketAgent, segmentFrom, type MarketDeps } from "../agents/market-analytics/agent.js";
import type { MarketFacts } from "../agents/market-analytics/facts.js";
import { allAfter, closedRange, criteriaParts, findComparables, impliedRange, MIN_QUALIFIED_COMPS, rangeText } from "../agents/market-analytics/comparables.js";
import { negotiationBrief, type NegotiationBriefInput, type NegotiationVerdict } from "../presentation/negotiation-brief.js";
import { recommendationAgent, recommendationWhy, seedKindOf, type RecommendationDeps } from "../agents/recommendation/agent.js";
import { scoringMethodBrief } from "../presentation/recommendation-brief.js";
import { agentFor } from "../agents/registry.js";
import {
  applyRefinement,
  clearedFilters,
  currentFilters,
  describeFilters,
  FILTER_FIELDS,
  mergeFilters,
  money,
  shortMoney,
  propertySearchAgent,
  QUESTIONS,
  type AgentReply,
  type SearchFn,
  noteHints,
} from "../agents/property-search/agent.js";
import { semanticAgent, semanticSearch, type SemanticFn } from "../agents/semantic-search/agent.js";
import { similarSalesFilters, type SoldDeps } from "../agents/property-search/sold.js";
import { describeCandidates, HELP_TEXT, HELP_VIEW, nothingToContinue, resolveReference } from "./discourse.js";
import { classify } from "./router.js";
import { AUDIO_OFFER, voiceEnabled } from "../channels/whatsapp/voice.js";
import { channelOf, type Channel } from "../config/channels.js";
import { collapseRepeatedWords } from "../nlu/known-terms.js";
import { SPOKEN_HELP, SPOKEN_OFFER, toSpoken } from "../presentation/spoken.js";
import { BUY_INTENT, LISTING_BY_ID, MLS_NUMBER } from "../nlu/commands.js";

export interface OrchestratorDeps {
  search?: SearchFn;
  /** Cities with matching listings, for "which cities have homes under $3M?". */
  cities?: (filters: Partial<PropertyFilters>, limit?: number) => Promise<CityListingCount[]>;
  semantic?: SemanticFn;
  market?: MarketDeps;
  recommendation?: RecommendationDeps;
  details?: (listingId: string) => Promise<ListingDetails | null>;
  byIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
  byMls?: (mlsNumber: string) => Promise<ActiveListing | null>;
  knownCities?: () => Promise<string[]>;
  asOf?: () => Promise<string | null>;
  /** Active listings statewide and in a city: a city with none pivots to its sales (ADR-0007). */
  coverage?: (city: string | null) => Promise<ListingCoverage>;
  /** Closed sales as homes: search, "#2" details, and ids (ADR-0007). */
  sold?: SoldDeps;
  /** The latest earlier sale of active listings, for "Last sold ..." notes. */
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
  /** The listing agent's business contact for an active listing (D55). */
  agentContact?: (listingId: string) => Promise<ListingAgentContact | null>;
  /** Retrieval over the knowledge index for definitional questions (ADR-0008). */
  knowledge?: KnowledgeFn;
  /** The inbound message was a voice note: answer aloud too unless the user turned audio off. */
  voiceInput?: boolean;
  /** D84: the web's "Ask the primer" is selected for this message: answer from the primer only. */
  primerOnly?: boolean;
  webGrid?: boolean;
  resultAction?: ResultAction;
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
  /** The homes this reply lists, in the order shown; a surface with cards (the web chat) draws them from here. */
  shown?: ActiveListing[];
  resultPage?: ResultPage;
  /** Ordered photo URLs of the home opened in this reply; never diagnostic text. */
  listingPhotos?: { title: string; urls: string[] };
  listingDescription?: { preview: string; full: string };
  /** The closing invitation (D139). `reply` already ends with its text for WhatsApp; the web chat drops that
   * paragraph and shows the actions as buttons. */
  followUp?: FollowUp;
  /** The same answer as components for the web chat (D138); WhatsApp sends `reply`. */
  view?: ReplyView;
  /** What `reply` says after the answer itself (a set-aside email step, a pointer to an earlier conversation), so a
   * surface that draws `view` in place of the text still shows it. */
  trailing?: string;
  /** Where this reply's figures and listings came from, as the agent wrote it. */
  provenance: string[];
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
    // The id only: the contact details never reach the trace.
    agentContact: traced("listing_agent", deps.agentContact ?? getListingAgentContact, (listingId) => ({ listingId }), calls, (c) => ({ found: c != null })),
    byIds: traced("listings_by_id", deps.byIds ?? getActiveListingsByIds, (ids) => ({ ids: [...ids] }), calls),
    byMls: traced("listing_by_mls", deps.byMls ?? getActiveListingByMls, (mlsNumber) => ({ mlsNumber }), calls, (l) => ({ found: l != null })),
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
      // Coordinates stay out of the log: the arguments name the city, the matching rules, and whether distance was used.
      qualifiedComps: traced(
        "qualified_comps",
        m.qualifiedComps ?? getQualifiedComps,
        (subject, window, radiusMiles) => compact({ city: subject.city, type: subject.type, beds: subject.beds, baths: subject.baths, sqft: subject.sqft, yearBuilt: subject.yearBuilt, located: subject.latitude != null, radiusMiles: radiusMiles ?? "city", ...windowArgs(window) }),
        calls,
      ),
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

/** Who is asking, for the one agent that must know: only the requester can approve an email. */
interface TurnIdentity {
  owner: string;
  now: number;
  /** WhatsApp or web chat, from the raw ID; never logged (D69). */
  channel: Channel;
}

/** D140 (answer first, ADR-0005): a first message that asks something gets the answer without the introduction. */
const ANSWERS_DIRECTLY = new Set<Intent>(["search", "sold_search", "describe", "hybrid", "market", "comps", "price_check", "knowledge", "negotiate", "recommend", "mixed"]);

const WELCOME_HELP = "Type help anytime for examples.";
export const WELCOME =
  `Hi! I'm AI IDXExchange, your real estate assistant. I can help you find homes, explore recent sales, and understand local market data. Ask naturally, for example "Find three-bedroom homes in Irvine under $1.2 million" or "How's the market in San Diego?" ${WELCOME_HELP}`;

const SMALLTALK_REPLY = `${WELCOME}`;

function blank(interp: Interpretation): Interpretation {
  return { ...interp, filters: {}, noMaxPrice: false, monthlyBudget: null, unknownCity: undefined, unsupported: undefined };
}

function plain(reply: string, summary: string, extra: Partial<AgentReply> = {}): AgentReply {
  return { reply, summary, provenance: [], ...extra };
}

/**
 * UI formatting F5 (D179): a typed hint inside a reply. WhatsApp keeps the sentence; the web replaces it with `web`
 * (or nothing) and offers the actions as buttons.
 */
function hinted(text: string, actions: ReplyAction[], web?: string, base?: FollowUp): { followUp: FollowUp } {
  return { followUp: withInlineHint(base, { text, ...(web ? { web } : {}) }, actions) };
}

/** The answer buttons of "which home?": each shown home's card ask, on the page it was shown on (web only). */
function cardAsks(session: UserSession, homes: readonly ActiveListing[], kind: "open" | "sales" | "negotiate"): ReplyAction[] {
  const ids = homes.map((h) => h.listingId);
  const page = [...(session.webPages ?? [])].reverse().find((p) => ids.length > 0 && ids.every((id) => p.focus.itemIds.includes(id)));
  if (!page) return [];
  return homes.slice(0, 4).map((h) => {
    const street = h.address || `MLS# ${h.displayId}`;
    const label = kind === "sales" ? `Sales like ${street}` : kind === "negotiate" ? `Can I offer less on ${street}?` : `Open ${street}`;
    return { label, message: label, resultAction: { page: page.id, kind: kind === "sales" ? "sales" : kind, home: h.listingId } };
  });
}

type TargetAsk = { ask: string; hint: string; web: string; homes: ActiveListing[] };

/** "Which listing do you mean?": the question, with its typed hint as card buttons on the web. */
function askReply(session: UserSession, target: TargetAsk, kind: "open" | "sales" | "negotiate", ask: string, summary: string, extra: Partial<AgentReply> = {}): AgentReply {
  const buttons = cardAsks(session, target.homes, kind);
  // Without a page to bind the buttons to (the homes came from an older turn), the sentence points at the cards.
  const lead = target.web.startsWith(". ") ? ". " : "";
  return plain(ask, summary, { ...extra, ...hinted(target.hint, buttons, buttons.length || !target.homes.length ? target.web : `${lead}Open one of the homes above to choose it.`) });
}

type SearchExtra = { exact?: boolean; page?: number; notes?: string[]; status?: "active" | "sold"; windowMonths?: number; similar?: Focus["similar"] };

function searchOptions(deps: OrchestratorDeps, extra: SearchExtra = {}) {
  return {
    webGrid: deps.webGrid,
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
  // A search that found nothing shows nothing: "#1" still means the last list that had homes in it.
  return (focus?.kind === "listings" || focus?.kind === "comps") && focus.itemIds.length > 0 ? focus : session.discourse.lastListings;
}

const plainAddress = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * "No, I want 320 Bronze, Irvine": a home already shown in this conversation, named by its street address.
 * Looks only among homes the user has seen (the list on screen first, then earlier ones), and only acts when
 * exactly one matches.
 */
async function shownHomeByAddress(session: UserSession, text: string, deps: OrchestratorDeps): Promise<{ listing: ActiveListing; position?: number } | null> {
  if (!/\b\d{1,6}\s+[A-Za-z]/.test(text)) return null;
  const said = ` ${plainAddress(text)} `;
  const matches = (homes: readonly ActiveListing[]) => homes.filter((h) => h.address && plainAddress(h.address).length >= 5 && said.includes(` ${plainAddress(h.address)} `));
  const onScreen = await shownListings(session, deps);
  const here = matches(onScreen);
  if (here.length === 1) return { listing: here[0]!, position: onScreen.indexOf(here[0]!) + 1 };
  if (here.length > 1) return null;
  const earlier = session.discourse.shownIds.filter((id) => !onScreen.some((h) => h.listingId === id)).slice(-50);
  if (!earlier.length) return null;
  const soldIds = earlier.filter(isSoldId);
  const activeIds = earlier.filter((id) => !isSoldId(id));
  const [active, sold] = await Promise.all([
    activeIds.length ? (deps.byIds ?? getActiveListingsByIds)(activeIds) : Promise.resolve([] as ActiveListing[]),
    soldIds.length ? (deps.sold?.byIds ?? getSoldHomesByIds)(soldIds) : Promise.resolve([] as SoldHome[]),
  ]);
  const found = matches([...active, ...sold]);
  return found.length === 1 ? { listing: found[0]! } : null;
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
    const reply = await recommendationAgent(session, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown });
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
      return { reply: await recommendationAgent(session, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown, page }), agent: "recommendation" };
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
  // A matched list ("sales most like ...") is complete: paging on would mix in sales that don't match (D63).
  if (focus.market?.subject) {
    return {
      reply: plain(`Those are all the sales that match ${focus.market.subject.label} by the rules shown.`, "no more matching comps", {
        followUp: followUp(`Say "what sold recently in ${focus.city}" for other sales there.`, [{ label: `Recent sales in ${focus.city}`, message: `what sold recently in ${focus.city}` }]),
      }),
      agent: "market-analytics",
    };
  }
  return { reply: await olderComps(focus, deps), agent: "market-analytics" };
}

/**
 * The sold homes behind a recent-sales list, for the web's cards (Issues-2 D172): the "#N" lines of the reply name
 * positions in the focus, and those sales are read by their IDs (parameterized, at most 50). Only when every line
 * found its sale do the cards replace the lines. A matched list ("sales most like ...") is drawn as cards too
 * (D173), each with its difference from the home as a note. Returns how many cards were set.
 */
async function recentSalesCards(reply: AgentReply, deps: OrchestratorDeps): Promise<number> {
  const focus = reply.focus;
  if (focus?.kind !== "comps" || reply.results?.length) return 0;
  const positions = [...reply.reply.matchAll(/^#(\d+) \d{4}-\d{2}-\d{2}: /gm)].map((m) => Number(m[1]));
  const ids = positions.map((p) => focus.itemIds[p - 1]).filter((id): id is string => id != null && isSoldId(id));
  if (!ids.length || ids.length !== positions.length) return 0;
  const homes = await (deps.sold?.byIds ?? getSoldHomesByIds)(ids);
  if (homes.length !== ids.length) return 0;
  reply.results = homes;
  return homes.length;
}

/** A page of recent sales holds five (the first page and each "more"); a full page means there may be older ones. */
const COMPS_PAGE = 5;

/**
 * The next five older sales after a recent-sales list: typed "more" on WhatsApp, "Show more homes" on the web
 * (Issues-2 D172). The same type or bedroom filter as the list; the window and the data's end are named.
 */
async function olderComps(focus: Focus, deps: OrchestratorDeps): Promise<AgentReply> {
  const shown = focus.itemIds.length;
  const dataThrough = await (deps.market?.dataThrough ?? getSoldDataThrough)();
  const window = windowEndingAt(dataThrough, focus.market?.scope.windowMonths ?? 12);
  const segment = focus.market ? segmentFrom(focus.market) : undefined;
  const all = await (deps.market?.comps ?? getComps)(focus.city ?? "", window, {
    limit: Math.min(50, shown + COMPS_PAGE),
    ...(segment?.beds != null ? { beds: segment.beds } : {}),
    ...(segment?.type ? { type: segment.type } : {}),
  });
  const next = all.slice(shown, shown + COMPS_PAGE);
  if (next.length === 0) return plain(`That's all the recent sales I have for ${focus.city}.`, "no more comps");
  return {
    reply: [[`*More sales in ${focus.city}* (sale prices)`, ...next.map((c, i) => `#${shown + i + 1} ${formatSoldComp(c)}`)].join("\n"), compsSourceLine(next, { ...window, dataThrough })].join("\n\n"),
    followUp: followUp(`Say "#${shown + 1}" for a sale's details or "more" for older sales.`, [
      { label: `Open sale #${shown + 1}`, message: `#${shown + 1}` },
      { label: "Older sales", message: "more" },
    ]),
    summary: `showed ${next.length} more comps`,
    focus: { ...focus, itemIds: [...focus.itemIds, ...next.map((c) => soldIdFor(c.listingKey))], page: focus.page + 1 },
    provenance: [`Older closed sales for ${focus.city}, newest first (sale prices), from ${window.start} to ${window.end}; data through ${dataThrough}.`],
  };
}

async function resolveTarget(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<{ listing: ActiveListing; position: number } | TargetAsk | { ambiguous: TargetAsk }> {
  const shown = await shownListings(session, deps);
  if (interp.reference) {
    const resolution = resolveReference(interp.reference, listingsFocus(session), shown);
    if (resolution.kind === "one") return { listing: resolution.listing, position: resolution.position };
    if (resolution.kind === "ambiguous") {
      // F5 review: the numbered candidates are WhatsApp's; the web offers each as a card button instead.
      const list = describeCandidates(resolution.candidates);
      return { ambiguous: { ask: `Which one did you mean?\n${list}`, hint: list, web: "Choose one below.", homes: resolution.candidates.map((c) => c.listing) } };
    }
    const base = 'Say "#2" or "the second one" after I show listings.';
    const web = shown.length ? "Choose one of these homes:" : "Search for homes first, then choose one.";
    // A reason that ends in its own typed ask ("…; say "#2" instead") is cut from its semicolon on the web.
    const tail = /; say "#\d+" instead$/.exec(resolution.reason)?.[0];
    return { ask: `Sorry, ${resolution.reason}. ${base}`, hint: tail ? `${tail}. ${base}` : base, web: tail ? `. ${web}` : web, homes: shown };
  }
  const lastId = session.discourse.lastReferencedId;
  const last = lastId ? shown.find((l) => l.listingId === lastId) : undefined;
  if (last) return { listing: last, position: shown.indexOf(last) + 1 };
  // The home in question may have been chosen by its address and not be in the list on screen: it is still "it".
  if (lastId) {
    const [selected] = isSoldId(lastId) ? await (deps.sold?.byIds ?? getSoldHomesByIds)([lastId]) : await (deps.byIds ?? getActiveListingsByIds)([lastId]);
    if (selected) return { listing: selected, position: 0 };
  }
  if (shown.length === 1) return { listing: shown[0]!, position: 1 };
  if (shown.length) return { ask: 'Which listing do you mean? Say "#2" or the address.', hint: 'Say "#2" or the address.', web: "Choose one below, or write its address.", homes: shown };
  return { ask: 'Which listing? Show me some homes first, then say "#2".', hint: 'Show me some homes first, then say "#2".', web: "Search for homes first, then choose one.", homes: [] };
}

async function handleReference(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const reference = interp.reference!;
  if (session.discourse.pendingQuestion?.slot === "listing") return handleNegotiate(session, interp, deps);
  if (session.discourse.pendingQuestion?.slot === "similar_sales") return handleSimilarSales(session, { ...interp, similarTo: reference }, deps);
  const target = await resolveTarget(session, interp, deps);
  if ("ask" in target) return { reply: askReply(session, target, "open", target.ask, "I couldn't tell which listing you meant"), agent: "orchestrator" };
  if ("ambiguous" in target) return { reply: askReply(session, target.ambiguous, "open", target.ambiguous.ask, "asked which listing you meant"), agent: "orchestrator" };
  const { listing, position } = target;
  if (!reference.wantsSimilar) return openHome(listing, position, deps, interp.purchase === true);
  {
    const label = homeLabel(listing);
    const again: Interpretation = { ...blank(interp), intent: "describe", description: label };
    const reply = await semanticAgent(session, again, { semantic: deps.semantic, asOf: deps.asOf, seedId: listing.listingId, seedLabel: label });
    return { reply: { ...reply, referencedId: listing.listingId }, agent: "semantic-search" };
  }
}

/**
 * Exactly the homes a listing email names: every "#n", every address of a home the user was shown, "these" or
 * "both" for the list on screen, or else the home just opened. Addresses that match nothing are counted so the
 * preview can say they were left out; nothing outside what was named is added.
 */
async function homesForListingEmail(session: UserSession, interp: Interpretation, shown: ActiveListing[], deps: OrchestratorDeps): Promise<{ listings: ActiveListing[]; unmatched: number }> {
  const text = interp.resolvedText;
  const out: ActiveListing[] = [];
  const add = (h: ActiveListing | undefined) => {
    if (h && !out.some((x) => x.listingId === h.listingId)) out.push(h);
  };
  for (const n of interp.email?.include ?? []) add(shown[n - 1]);
  // Each address-like phrase is looked up on its own, among homes on screen first, then homes seen earlier.
  const phrases = text.match(/\b\d{1,6}\s+[A-Za-z][A-Za-z.' -]*?(?=,|\band\b|&|$|[.?!;])/g) ?? [];
  let unmatched = 0;
  for (const phrase of phrases) {
    const found = await shownHomeByAddress(session, phrase, deps).catch(() => null);
    if (found) add(found.listing);
    else unmatched++;
  }
  if (!out.length && !phrases.length) {
    if (/\b(?:these|those|both|them|all)\b/i.test(text)) for (const h of shown.slice(0, /\bboth\b|\btwo\b/i.test(text) ? 2 : 5)) add(h);
    else {
      const lastId = session.discourse.lastReferencedId;
      add(lastId ? shown.find((l) => l.listingId === lastId) ?? (isSoldId(lastId) ? (await (deps.sold?.byIds ?? getSoldHomesByIds)([lastId]))[0] : (await (deps.byIds ?? getActiveListingsByIds)([lastId]))[0]) : undefined);
      if (!out.length && shown.length === 1) add(shown[0]);
    }
  }
  return { listings: out, unmatched };
}

/** D56's next steps as typed asks; on the web they are buttons (F5). */
const BUYING_HINT = 'Here you can ask "can I offer less?" for the negotiating picture, "similar sales" for what homes like it sold for, "who is the listing agent?" for the agent\'s business contact, or "email me this listing" to keep the details.';
const BUYING_ACTIONS: ReplyAction[] = [
  { label: "Can I offer less?", message: "can I offer less?" },
  { label: "Similar sales", message: "similar sales" },
  { label: "Who is the listing agent?", message: "who is the listing agent?" },
  { label: "Email me this listing", message: "email me this listing" },
];

/** D56: what to do next when someone says they want to buy this home. Nothing here acts on their behalf. */
function buyingSteps(home: ActiveListing, asOf: string | null): string {
  return [
    `*Buying ${home.address || `MLS# ${home.displayId}`}, ${home.city}*`,
    `This listing comes from the MLS feed${asOf ? ` as of ${formatDateLabel(asOf)}` : ""}, so first check that it is still for sale. ${BUYING_HINT} A licensed agent can help you make an offer.`,
  ].join("\n");
}

/** What a sold home invites (D139): homes for sale like it, or what homes like it sold for. */
const SOLD_HOME_FOLLOW_UP = followUp('Say "more like this" for homes like it that are for sale, or "similar sales" for what homes like it sold for.', [
  { label: "Homes for sale like it", message: "more like this" },
  { label: "Similar sales", message: "similar sales" },
]);

/** One home's details: by its number in the list on screen, or by its address when it is not on screen. */
async function openHome(listing: ActiveListing, position: number | undefined, deps: OrchestratorDeps, purchase = false): Promise<Outcome> {
  if (isSoldHome(listing) || isSoldId(listing.listingId)) return soldDetails(listing, position, deps);
  const details = await (deps.details ?? getListingDetails)(listing.listingId);
  // The address alone, as before ("That home" stands in for one that left the feed), never an empty name.
  const street = listing.address || `MLS# ${listing.displayId}`;
  const label = position ? `#${position}` : street;
  if (!details) return { reply: plain(`${label}${position ? ` (${street})` : ""} is no longer active.`, "details unavailable"), agent: "property-search" };
  const asOf = await (deps.asOf ?? getListingsAsOf)();
  const lastSale = (await (deps.lastSales ?? getLastSales)([listing.listingId])).get(listing.listingId) ?? null;
  const name = `${details.address || `MLS# ${details.displayId}`}, ${details.city}`;
  if (closedAfterListing(lastSale, details)) {
    // The status leads, the old listing follows as history, and nothing invites an offer on it.
    const card = formatListingDetails(details, position, null);
    const lead = `*${name} sold on ${formatDateLabel(lastSale.closeDate) ?? lastSale.closeDate} for ${money(lastSale.closePrice)}* (sale price). The details below are from its earlier listing: ${money(details.price)} is an old asking price, and I can't confirm a newer listing.`;
    const next = purchase ? "There is no offer to make on it unless it is listed again." : "";
    return {
      reply: {
        reply: [lead, card, next, `Source: MLS listing (historical asking price) and MLS closed sale (sale price)${asOf ? `; listing feed updated ${formatDateLabel(asOf)}` : ""}.`].filter(Boolean).join("\n\n"),
        followUp: boundDetailFollowUp(SOLD_HOME_FOLLOW_UP, details, "Active", [["similar", (s) => `Homes for sale like ${s}`], ["sales", (s) => `Sales like ${s}`]]),
        summary: `details for ${position ? `#${position} ` : ""}${listing.listingId} (sold after listing)`,
        provenance: [`Listing ${listing.listingId} from the MLS listing feed, and the closed sale recorded for the same MLS key on or after its on-market date.`],
        referencedId: listing.listingId,
        referencedCity: details.city,
        ...(details.photoUrls?.length ? { listingPhotos: { title: name, urls: details.photoUrls } } : {}),
        listingDescription: listingDescription(details),
      },
      agent: "property-search",
    };
  }
  return {
    reply: {
      reply: `${formatListingDetails(details, position, lastSale)}${purchase ? `\n\n${buyingSteps(details, asOf)}` : ""}\n\nSource: active MLS listing (asking price)${asOf ? `, feed updated ${formatDateLabel(asOf)}` : ""}.`,
      summary: `details for ${position ? `#${position} ` : ""}${listing.listingId}`,
      provenance: [`Listing ${listing.listingId} from the MLS listing feed, including the agent's remarks and its recorded price history.`, ...(lastSale ? ["Its earlier sale is the latest closed sale recorded for the same MLS key."] : [])],
      referencedId: listing.listingId,
      referencedCity: details.city,
      ...(details.photoUrls?.length ? { listingPhotos: { title: name, urls: details.photoUrls } } : {}),
      listingDescription: listingDescription(details),
      // Buying steps list the same next steps in prose, so the closing hint and the view are only for a plain open.
      ...(purchase ? hinted(BUYING_HINT, BUYING_ACTIONS) : { followUp: activeDetailFollowUp(details), view: { ...activeDetailView(details, lastSale), source: `Active MLS listing (asking price)${asOf ? `, feed updated ${formatDateLabel(asOf)}` : ""}.` } }),
    },
    agent: "property-search",
  };
}

/** "#2" on a sold list: the grouped sale record, with a note when the home is for sale again. */
async function soldDetails(listing: ActiveListing, position: number | undefined, deps: OrchestratorDeps): Promise<Outcome> {
  const details = await (deps.sold?.details ?? getSoldHomeDetails)(listing.listingId);
  if (!details) return { reply: plain(`I couldn't find the sale record for ${position ? `#${position}` : "that home"} any more.`, "sold details unavailable"), agent: "property-search" };
  const [found] = await (deps.byIds ?? getActiveListingsByIds)([String(details.listingKey)]);
  const relisted = found?.listingId === String(details.listingKey) ? found : null;
  const dataThrough = await (deps.sold?.dataThrough ?? getSoldDataThrough)();
  return {
    reply: {
      reply: `${formatSoldHomeDetails(details, position, relisted)}\n\nSource: MLS closed sale (sale price); data through ${formatDateLabel(dataThrough)}.`,
      followUp: soldDetailFollowUp({ listingId: listing.listingId, address: details.address, displayId: details.displayId, city: details.city }),
      // D156: the same sale as the detail view for the web.
      // Clash review F1: the web draws the view in place of the text, so the view carries the text's source line.
      view: { ...soldDetailView(details, relisted), source: `MLS closed sale (sale price); data through ${formatDateLabel(dataThrough)}.` },
      summary: `details for ${position ? `#${position} ` : ""}(${homeLabel(details)})`,
      provenance: [
        "The latest recorded sale of this home: sale and list prices, dates, home facts, location, and the listing and buyer offices as reported to the MLS.",
        // AC-W17: the two figures the web tiles derive, stated with how they are computed.
        ...(details.listPrice ? [`Sale price minus final list price: ${details.closePrice >= details.listPrice ? "+" : "−"}${money(Math.abs(details.closePrice - details.listPrice))}.`] : []),
        ...(details.sqft ? [`Price per square foot: ${money(Math.round(details.closePrice / details.sqft))} (sale price ÷ living area).`] : []),
      ],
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
  if ("ambiguous" in target) return { reply: askReply(session, target.ambiguous, "sales", target.ambiguous.ask, "asked which home you meant", { pendingQuestion: "similar_sales" }), agent: "orchestrator" };
  if ("ask" in target) return { reply: askReply(session, target, "sales", target.ask.replace("Which listing", "Sales like which home"), "asked which home to compare", { pendingQuestion: "similar_sales" }), agent: "orchestrator" };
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
  if ("ambiguous" in target) return { reply: askReply(session, target.ambiguous, "negotiate", target.ambiguous.ask, "asked which listing you meant", { pendingQuestion: "listing" }), agent: "orchestrator" };
  if ("ask" in target) return { reply: askReply(session, target, "negotiate", target.ask, "asked which listing to check", { pendingQuestion: "listing" }), agent: "orchestrator" };
  const { listing } = target;
  if (isSoldHome(listing)) {
    const pct = percentOfList(listing.closePrice, listing.listPrice);
    const share = pct ? ` (${pct} of its ${money(listing.listPrice!)} final list price)` : "";
    const [active] = await (deps.byIds ?? getActiveListingsByIds)([String(listing.listingKey)]);
    const dataThrough = await (deps.sold?.dataThrough ?? getSoldDataThrough)();
    return {
      reply: plain(
        [
          `*${homeLabel(listing)} already sold*`,
          `It sold on ${formatDateLabel(listing.closeDate)} for ${money(listing.closePrice)}${share}${listing.daysOnMarket != null ? ` after ${listing.daysOnMarket} days on market` : ""}, so there is no offer to make on it. That sale is one data point for negotiating on similar homes.`,
          ...(active ? [relistedNote(listing, active)] : []),
          `Source: MLS closed sale (sale price); data through ${formatDateLabel(dataThrough)}.`,
        ].join("\n\n"),
        `explained that ${homeLabel(listing)} already sold`,
        { referencedId: listing.listingId, referencedCity: listing.city, provenance: ["The recorded sale of this home: close date, sale price, and final list price."], followUp: SOLD_HOME_FOLLOW_UP },
      ),
      agent: "negotiation",
    };
  }
  const details = (await (deps.details ?? getListingDetails)(listing.listingId)) ?? { ...listing, remarks: null, yearBuilt: null };
  // A listing whose own closing is on record is not a negotiation: an old asking price is not a current offer opportunity.
  const closing = (await (deps.lastSales ?? getLastSales)([listing.listingId]).catch(() => new Map<string, LastSale>())).get(listing.listingId);
  if (closedAfterListing(closing, details)) {
    const name = `${details.address || `MLS# ${details.displayId}`}, ${details.city}`;
    const soldThrough = await (deps.sold?.dataThrough ?? getSoldDataThrough)();
    return {
      reply: plain(
        [
          `*${name} already sold*`,
          `The records here show it closed on ${formatDateLabel(closing.closeDate)} for ${money(closing.closePrice)} (sale price). ${money(details.price)} is an older asking price, so there is no offer to make on it unless it is listed again, and I can't confirm a newer listing.`,
          `Source: MLS listing (historical asking price) and MLS closed sale (sale price); sales data through ${formatDateLabel(soldThrough)}.`,
        ].join("\n\n"),
        `explained that ${details.listingId} sold after it was listed`,
        { referencedId: details.listingId, referencedCity: details.city, pendingQuestion: null, provenance: ["The listing's own closing: a sale recorded for the same MLS key on or after its on-market date."], followUp: SOLD_HOME_FOLLOW_UP },
      ),
      agent: "negotiation",
    };
  }
  const dataThrough = await (deps.market?.dataThrough ?? getSoldDataThrough)();
  const window = windowEndingAt(dataThrough, 12);
  // D63: the nearest qualified sales (1 mile, then 2, then the city), each with how it differs from this home.
  const subject: CompSubject = {
    city: details.city,
    type: details.type,
    beds: details.beds,
    baths: details.baths,
    sqft: details.sqft,
    yearBuilt: details.yearBuilt,
    latitude: details.latitude ?? null,
    longitude: details.longitude ?? null,
  };
  const [set, stats] = await Promise.all([
    findComparables(subject, window, deps.market?.qualifiedComps),
    (deps.market?.stats ?? getMarketStats)(details.city, window),
  ]);
  const comps = set.comps;
  const implied = set.enough ? impliedRange(subject, comps) : null;
  let impliedText: NegotiationBriefInput["comps"]["implied"] = null;
  let later: NegotiationBriefInput["comps"]["later"] = null;
  let saleToListSpan: string | null = null;
  const prices = comps.map((c) => c.closePrice);
  // The direction is judged against the sale prices stated in the reply; the implied range is context only.
  const low = prices.length ? Math.min(...prices) : null;
  const high = prices.length ? Math.max(...prices) : null;
  const reduced = details.previousPrice != null && details.previousPrice > details.price;
  const days = listingDays(details);
  // The city's average sale-to-list ratio counts only from 10 sales up: the figure, the facts that lean on it, and the
  // verdict all apply the same minimum, so no conclusion rests on a sample the reply itself calls too small.
  const cityRatio = stats.soldCount >= 10 ? stats.listToClosePct : null;
  const priceDate = details.priceChangedAt ?? details.onMarketDate;
  const dateText = (iso: string) => formatDateLabel(iso.slice(0, 10)) ?? iso;

  const facts: string[] = [`Asking ${money(details.price)} (asking price).`];
  const compFacts: string[] = [];
  const domText = domSentence(details);
  if (domText) facts.push(domText);
  facts.push(
    reduced
      ? `The price was reduced from ${money(details.previousPrice!)}${details.priceChangedAt ? ` on ${formatDateLabel(details.priceChangedAt)}` : ""}.`
      : details.previousPrice != null
        ? "No price reduction recorded."
        : "No price history is recorded for this listing.",
  );
  if (comps.length) {
    const closed = closedRange(comps, dateText);
    const count = `${comps.length} comparable ${comps.length === 1 ? "sale" : "sales"}`;
    compFacts.push(`${count} closed${closed ? ` ${closed}` : ""} for ${rangeText(comps)} (sale prices), matched on ${set.criteria}.`);
    if (implied) {
      const ppsf = implied.ppsfLow === implied.ppsfHigh ? money(implied.ppsfLow) : `${money(implied.ppsfLow)} to ${money(implied.ppsfHigh)}`;
      const value = implied.low === implied.high ? money(implied.low) : `${money(implied.low)} to ${money(implied.high)}`;
      compFacts.push(`At their ${ppsf} per sq ft, this home's ${subject.sqft!.toLocaleString("en-US")} sq ft implies about ${value} (an estimate, not an appraisal).`);
      impliedText = { value, ppsf, sqft: subject.sqft! };
    }
    if (!set.enough) compFacts.push(`That is too few to judge the asking price.`);
    // D64: sales after the asking price was set show later prices, not what the seller priced against.
    const laterCount = priceDate ? comps.filter((c) => c.closeDate > priceDate).length : 0;
    const since = formatDateLabel(priceDate) ?? "";
    if (allAfter(comps, priceDate)) {
      compFacts.push(`All of them closed after this asking price was set (${formatDateLabel(priceDate)}), so they show what similar homes fetched later, not what the seller was pricing against.`);
      later = { count: comps.length, all: true, since };
    } else if (laterCount > 0) {
      compFacts.push(`${laterCount} of them closed after this asking price was set (${formatDateLabel(priceDate)}), so they show later prices than the seller had.`);
      later = { count: laterCount, all: false, since };
    }
  } else {
    compFacts.push(`I found no closed sales like it (${set.criteria}), so there is no comparable range.`);
  }
  if (cityRatio != null) {
    saleToListSpan = stats.firstCloseDate && stats.lastCloseDate ? `${dateText(stats.firstCloseDate)} to ${dateText(stats.lastCloseDate)}` : null;
    const span = saleToListSpan ? ` closed ${saleToListSpan}` : "";
    compFacts.push(`Across ${details.city}, sellers got ${cityRatio}% of the final list price on average (${stats.soldCount.toLocaleString("en-US")} sales${span}).`);
  }

  // No lean either way without enough close comparables (D63); with them, the comparables decide the direction
  // and the other facts only strengthen or soften it.
  const aboveComps = set.enough && high != null && details.price > high;
  const belowRange = set.enough && low != null && details.price < low;
  // An unknown or reset day count is not a signal either way, and a total across relistings is not one listing's time.
  const domDays = days && !days.acrossRelistings ? days.days : null;
  // Each supporting fact carries its date: a price cut and a day count are as old as the feed says they are.
  const cutWhen = details.priceChangedAt ? ` (${formatDateLabel(details.priceChangedAt)})` : "";
  const domWhen = details.updatedAt ? ` (as of ${formatDateLabel(details.updatedAt)})` : "";
  const otherSignals = [reduced ? `the earlier price cut${cutWhen}` : null, domDays != null && domDays > 60 ? `the long time on market${domWhen}` : null, cityRatio != null && cityRatio < 99 ? "the city-wide sale-to-list ratio" : null].filter((x): x is string => Boolean(x));
  const others = otherSignals.length > 1 ? `${otherSignals.slice(0, -1).join(", ")} and ${otherSignals[otherSignals.length - 1]}` : otherSignals[0] ?? "";
  const assessment = !set.enough
    ? "Without enough close comparable sales, I can't say whether there is room below asking; price history and time on market are only part of the picture."
    : aboveComps
      ? otherSignals.length
        ? `The asking price is above what the comparable homes sold for, and ${others} also point the same way, so those facts could support an offer below asking.`
        : "The asking price is above what the comparable homes sold for, which could support an offer below asking."
      : belowRange
        ? "The asking price is below what the comparable homes sold for, so the comparable sales don't support a lower offer."
        : domDays != null && domDays < 21 && (cityRatio ?? 0) >= 100
          ? "The asking price is within what the comparable homes sold for, and homes in the city sold at or above list on average, so a low offer is less likely to land."
          : otherSignals.length
            ? `Mixed: the asking price is within what the comparable homes sold for, while ${others} suggest some room to negotiate.`
            : "The asking price is within what the comparable homes sold for, so there is no strong basis for a lower offer.";

  const label = `${details.address || `MLS# ${details.displayId}`}, ${details.city}`;
  const listingsAsOf = details.updatedAt ? formatDateLabel(details.updatedAt) : null;
  const sourceLine = `Source: MLS listing feed (asking price${listingsAsOf ? `, as of ${listingsAsOf}` : ""}) and MLS closed sales (sale prices; data through ${formatDateLabel(dataThrough)}).`;
  // The brief's verdict follows the same branches, in the same order, as the assessment above.
  const verdict: NegotiationVerdict = !set.enough
    ? "thin"
    : aboveComps
      ? "above"
      : belowRange
        ? "below"
        : domDays != null && domDays < 21 && (cityRatio ?? 0) >= 100
          ? "hot"
          : otherSignals.length
            ? "mixed"
            : "within";
  const view = negotiationBrief({
    title: label,
    city: details.city,
    verdict,
    price: details.price,
    asOf: listingsAsOf,
    listed: formatDateLabel(details.onMarketDate),
    days,
    dayCountReported: details.daysOnMarket != null,
    history: reduced
      ? { kind: "reduced", from: details.previousPrice!, on: formatDateLabel(details.priceChangedAt) }
      : details.previousPrice != null
        ? details.previousPrice < details.price
          ? { kind: "raised", from: details.previousPrice }
          : { kind: "unchanged" }
        : { kind: "none" },
    saleToList: cityRatio != null ? { pct: cityRatio, sales: stats.soldCount, span: saleToListSpan } : { pct: null, sales: stats.soldCount },
    comps: {
      count: comps.length,
      range: comps.length ? rangeText(comps) : null,
      closed: comps.length ? (closedRange(comps, dateText) || null) : null,
      criteria: criteriaParts(subject, set.radiusMiles),
      implied: impliedText,
      later,
    },
    signals: otherSignals,
    minComps: MIN_QUALIFIED_COMPS,
    source: sourceLine,
  });
  const closingLine = comps.length ? "Would you like to see those comparable sales, with how each one differs?" : 'Say "what sold recently there" for the nearest sales I do have.';
  const reply = [
    `*${label}: the negotiating picture*`,
    facts.join(" "),
    compFacts.join(" "),
    `${assessment} Condition, the seller's situation, and competing offers matter, and I can't see those.`,
    closingLine,
    sourceLine,
  ].join("\n\n");
  // The web draws the brief and offers the closing question as buttons; the text above, closing question included,
  // is what WhatsApp sends (D178). The follow-up names that line so the web's text (kept for Copy) drops it.
  const actions = comps.length
    ? [
        { label: `See the ${comps.length} comparable ${comps.length === 1 ? "sale" : "sales"}`, message: "yes", once: true as const },
        { label: `Compare with the ${details.city} market`, message: `how is the market in ${details.city}?` },
      ]
    : [{ label: `Recent sales in ${details.city}`, message: `what sold recently in ${details.city}` }];

  const confirm: PendingConfirmation | undefined = comps.length
    ? {
        kind: "comps",
        city: details.city,
        interpretation: {
          ...blank(interp),
          intent: "comps",
          resolvedText: `comparable sales for ${label}`,
          market: { metrics: [], scope: { cities: [details.city] }, depth: "quick", subject: { ...subject, label } },
        },
      }
    : undefined;

  return {
    reply: {
      reply,
      summary: `negotiating picture for ${details.listingId}`,
      provenance: [
        `Listing ${details.listingId}: asking price, days on market (as of the feed's last refresh), and price history from the MLS listing feed.`,
        `Comparables: closed sales matching ${set.criteria}; nearest first, then newest${comps.length ? `, closed ${closedRange(comps, (d) => d)}` : ""} (sale prices; data through ${dataThrough}). At least 3 are needed before the reply leans either way.`,
        ...(implied ? ["Implied range: the comparables' lowest and highest price per sq ft times this home's size; an estimate, not an appraisal."] : []),
        `Sale-to-list ratio: city-wide average of close price over list price.`,
      ],
      referencedId: details.listingId,
      referencedCity: details.city,
      pendingQuestion: confirm ? "comps_offer" : null,
      ...(confirm ? { confirm } : {}),
      followUp: inlineFollowUp(closingLine, actions),
      view,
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
  // A recommendation list is "homes like one home": a change that names another city ("cheaper in Chico") leaves it
  // for a search there, as a bare new city does (router), rather than re-running the list and dropping the city.
  const otherCity = interp.filters.city != null && interp.filters.city !== focus?.city;
  if (focus?.mode === "recommend" && !otherCity) {
    const shown = await shownListings(session, deps);
    const reply = await recommendationAgent(merged, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown });
    const prefix = notes.length ? `${notes.map((n) => n.charAt(0).toUpperCase() + n.slice(1)).join(". ")}.\n\n` : "";
    return { reply: { ...reply, reply: `${prefix}${reply.reply}`, sessionChanges: { ...applied.changes, ...mergeFilters(session, interp), ...reply.sessionChanges } }, agent: "recommendation" };
  }
  if (focus?.mode && focus.mode !== "search" && focus.mode !== "recommend") {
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
    // After a stated price the band's two sides came from it together, so dropping the budget drops both (review F8).
    const band = (field === "maxPrice" || field === "minPrice") && session.priceTarget != null ? { minPrice: null, maxPrice: null, priceTarget: null } : {};
    const cleared = { [field]: null, ...band, ...(field === "maxPrice" ? { noMaxPrice: true } : {}) };
    const restored: UserSession = { ...session, ...cleared };
    const reply = await rerun(restored, interp, deps, [`Dropped the ${field === "maxPrice" ? "budget cap" : field === "maxHoa" ? "HOA cap" : field} requirement`]);
    return { reply: { ...reply, sessionChanges: { ...cleared, ...reply.sessionChanges } }, agent: "property-search" };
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
      reply: plain(`Okay, back to the ${previous.focus.kind === "market" ? "market snapshot" : "recent sales"} for ${previous.focus.city ?? "that city"}. Ask "why?" for its basis or "more" to go on.`, "undo to market", { sessionChanges: { ...restoredFilters, discourse }, ...hinted('Ask "why?" for its basis or "more" to go on.', [{ label: "Where this came from", message: "why?" }, { label: "More", message: "more" }]) }),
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

const RESUME_HINT = 'Say "pick up where we left off" to resume the most recent one.';
const AUDIO_ON: ReplyAction = { label: "Audio on", message: "audio on" };
const AUDIO_OFF: ReplyAction = { label: "Audio off", message: "audio off" };
/** The fallback's examples: buttons on the web (F5). */
const UNKNOWN_HINT = 'I can find homes ("condos in Irvine under $1M"), describe a market ("how\'s the market in Pasadena?"), or show recent sales. Say "help" for more.';
const UNKNOWN_ACTIONS: ReplyAction[] = [
  { label: "Condos in Irvine under $1M", message: "condos in Irvine under $1M" },
  { label: "How's the market in Pasadena?", message: "how's the market in Pasadena?" },
  { label: "What sold recently in Pasadena?", message: "what sold recently in Pasadena?" },
  { label: "Help", message: "help" },
];
/** The returning visitor's line: its typed asks are buttons on the web (F5). */
export const PRIOR_HINT_ASK = 'Say "pick up where we left off" to continue, or "what did we talk about" for a recap.';
const PRIOR_HINT_ACTIONS: ReplyAction[] = [{ label: "Pick up where we left off", message: "pick up where we left off" }, { label: "Recap", message: "what did we talk about" }];

export function priorHint(session: UserSession): string | null {
  const prior = session.discourse.prior[0];
  if (!prior || session.conversationStep > 1) return null;
  return `Last time (${describePrior(prior)}). ${PRIOR_HINT_ASK}`;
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
    lines.push("", RESUME_HINT);
  } else if (!d.turns.length) {
    lines.push("Tell me a city, describe the home you want, or ask about a market.");
  }
  return { reply: plain(lines.join("\n"), "recapped the conversation", { ...(d.prior.length ? hinted(RESUME_HINT, [{ label: "Pick up where we left off", message: "pick up where we left off" }]) : {}), provenance: ["Recap from this conversation's turn summaries and the remembered summaries of earlier conversations (kept for the last three)."] }), agent: "memory" };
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

/** The questions whose "Did you mean …?" for a place I don't know can be answered with yes or a button (Issues-3 D201). */
const SPELLING_INTENTS: ReadonlySet<Intent> = new Set<Intent>(["search", "sold_search", "market", "comps", "price_check"]);

/**
 * Issues-3 D201: a reply that asked "Did you mean Hemet?" stores the request with the suggested city in place (its other
 * filters kept), so "yes" or the web's "Yes, search Hemet" button runs it. With several suggestions the request is stored
 * as asked, a plain yes asks which, and the web shows one button per city (the message with that city in place of the
 * misspelling). The reply's text is unchanged on every channel: the buttons carry no closing line.
 */
function withSpellingConfirmation(interp: Interpretation, outcome: Outcome): Outcome {
  const { reply } = outcome;
  const unknown = interp.unknownCity;
  if (!unknown?.suggestions.length || reply.confirm || !SPELLING_INTENTS.has(interp.intent)) return outcome;
  if (interp.filters.city || interp.market?.scope.cities.length) return outcome;
  if (reply.pendingQuestion !== "city" && reply.pendingQuestion !== "sold_city") return outcome;
  const stored: Interpretation = { ...interp, confirmation: undefined, needsConfirmation: undefined };
  let confirm: PendingConfirmation;
  let actions: ReplyAction[];
  if (unknown.suggestions.length === 1) {
    const city = unknown.suggestions[0]!;
    confirm = {
      kind: "spelling",
      city,
      interpretation: {
        ...stored,
        unknownCity: undefined,
        filters: { ...interp.filters, city },
        market: interp.market ? { ...interp.market, scope: { ...interp.market.scope, cities: [city] } } : interp.market,
      },
    };
    actions = [{ label: interp.intent === "search" ? `Yes, search ${city}` : `Yes, ${city}`, message: "yes", once: true }];
  } else {
    // A button's message stands on its own (the request with the city in place), so it needs no "once". After a plain
    // yes the interpretation is the stored one, so its text is still the original request.
    const asked = interp.resolvedText;
    const misspelt = new RegExp(String.raw`\b${escapeRegExp(unknown.raw)}\b`, "i");
    confirm = { kind: "spelling", choices: unknown.suggestions, interpretation: stored };
    actions = unknown.suggestions.slice(0, WEB_MAX_ACTIONS).map((city) => ({
      label: city,
      message: misspelt.test(asked) ? asked.replace(misspelt, city) : city,
    }));
  }
  const own = reply.followUp;
  return { ...outcome, reply: { ...reply, confirm, followUp: { ...(own ?? {}), text: own?.text ?? "", actions: [...actions, ...(own?.actions ?? [])] } } };
}

async function dispatch(session: UserSession, interp: Interpretation, deps: OrchestratorDeps, who: TurnIdentity): Promise<Outcome> {
  if (interp.needsConfirmation && "price" in interp.needsConfirmation) {
    // D100: "a million door home". Yes searches around that price; no searches without it (the budget question follows).
    const price = interp.needsConfirmation.price;
    const band = priceBand(price);
    const stored: Interpretation = {
      ...interp,
      needsConfirmation: undefined,
      priceMeaning: "around",
      filters: { ...interp.filters, ...band, priceTarget: price },
    };
    return {
      reply: plain(
        `Did you mean a ${money(price)} home? Say "yes" to search around ${money(price)} (${money(band.minPrice)}-${money(band.maxPrice)}), or tell me "up to ${shortMoney(price)}" or "exactly ${shortMoney(price)}".`,
        "asked what the price meant",
        {
          pendingQuestion: "confirm_price",
          confirm: { kind: "price", interpretation: stored },
          ...hinted(
            `Say "yes" to search around ${money(price)} (${money(band.minPrice)}-${money(band.maxPrice)}), or tell me "up to ${shortMoney(price)}" or "exactly ${shortMoney(price)}".`,
            [
              { label: `Around ${shortMoney(price)}`, message: "yes", once: true },
              { label: `Up to ${shortMoney(price)}`, message: `up to ${shortMoney(price)}` },
              { label: `Exactly ${shortMoney(price)}`, message: `exactly ${shortMoney(price)}` },
            ],
            `Around ${money(price)} means ${money(band.minPrice)} to ${money(band.maxPrice)}.`,
          ),
        },
      ),
      agent: "orchestrator",
    };
  }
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

  if (interp.agentContact) return handleAgentContact(session, interp, deps);
  if (interp.homeLocation) return handleHomeLocation(session, interp, deps);

  if (interp.confirmation === "no" && (interp.intent === "market" || interp.intent === "comps" || interp.intent === "price_check") && !interp.market?.scope.cities.length) {
    return { reply: plain('Which California city should I look at? For example "Glendale".', "asked which city after a declined suggestion", { pendingQuestion: "city" }), agent: "market-analytics" };
  }
  // Issues-3 D201: "no" to a suggested spelling of a search's city asks for the city, as the market questions above do.
  if (interp.confirmation === "no" && (interp.intent === "search" || interp.intent === "sold_search") && !interp.filters.city) {
    return { reply: plain('Which California city should I look at? For example "Glendale".', "asked which city after a declined spelling", { pendingQuestion: interp.intent === "sold_search" ? "sold_city" : "city" }), agent: "orchestrator" };
  }
  // D201: a plain "yes" to several suggested spellings cannot pick one, so it asks which (each city is a button on the web).
  const unresolved = interp.unknownCity;
  if (interp.confirmation === "yes" && unresolved && unresolved.suggestions.length > 1 && !interp.filters.city && !interp.market?.scope.cities.length) {
    const names = unresolved.suggestions;
    const list = names.length === 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
    return { reply: plain(`Which one did you mean: ${list}?`, `asked which of ${names.length} spellings`, { pendingQuestion: interp.intent === "sold_search" ? "sold_city" : "city" }), agent: "orchestrator" };
  }

  switch (interp.intent) {
    case "help":
      return { reply: plain(HELP_TEXT, "help", { view: HELP_VIEW }), agent: "orchestrator" };
    case "smalltalk":
      // A declined offer is answered: its question does not stay open behind the next message.
      if (interp.confirmation === "no") return { reply: plain("No problem. Ask me anything else about this listing or the market.", "declined the offer", { pendingQuestion: null }), agent: "orchestrator" };
      if (interp.confirmation === "yes") return { reply: plain("Sure. What else would you like to know?", "has more to ask"), agent: "orchestrator" };
      return { reply: plain(SMALLTALK_REPLY, "greeting"), agent: "orchestrator" };
    case "recall":
      return handleRecall(session);
    case "resume":
      return handleResume(session, interp, deps);
    case "negotiate":
      return handleNegotiate(session, interp, deps);
    case "recommend": {
      const shown = await shownListings(session, deps);
      return { reply: await recommendationAgent(session, interp, { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown }), agent: "recommendation" };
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
        const paging = next.startsWith('Say "more"') ? hinted('Say "more" for the next page, or tell me what to change.', [{ label: "More homes", message: "more" }], "You can also tell me what to change.") : {};
        return { reply: plain(`No problem. ${next}`, `declined ${slot}`, { pendingQuestion: pending, sessionChanges: { ...changes, ...(pending === "type" ? { typeAsked: true } : {}) }, ...paging }), agent: "property-search" };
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
    case "email": {
      const shown = await shownListings(session, deps);
      let picked: { listings: ActiveListing[]; unmatched: number } | undefined;
      if (interp.email?.action === "request" && interp.email.kind === "listing") picked = await homesForListingEmail(session, interp, shown, deps);
      return { reply: await agentFor("email")!.run(session, interp, { ...deps, email: { ...who, shown, ...(picked ? { listings: picked.listings, unmatched: picked.unmatched } : {}) } }), agent: "emailDraftAgent" };
    }
    case "close":
      // "Bye" ends the conversation; "thanks" only gets the closing message (D44).
      return { reply: plain(CLOSING_THANKS, "said goodbye", interp.close === "hard" ? { endsConversation: true } : {}), agent: "orchestrator" };
    case "primer":
      return primerReply(session, interp.primer ?? "about");
    case "audio": {
      const current = session.prefs?.audio;
      const prefs = (audio: "on" | "off") => ({ sessionChanges: { prefs: { ...session.prefs, audio, audioAsked: true } } });
      switch (interp.audio) {
        case "on":
          return { reply: plain('Audio is on. I\'ll send a voice note with each answer. Say "audio off" for text only.', "turned voice notes on", { ...prefs("on"), ...hinted('Say "audio off" for text only.', [AUDIO_OFF]) }), agent: "orchestrator" };
        case "off":
          return { reply: plain('Audio is off. You\'ll get text only. Say "audio on" to hear the answers again.', "turned voice notes off", { ...prefs("off"), ...hinted('Say "audio on" to hear the answers again.', [AUDIO_ON]) }), agent: "orchestrator" };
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
              current === "on"
                ? hinted('Say "audio off" for text only.', [AUDIO_OFF])
                : current === "off"
                  ? hinted('Say "audio on" to hear them.', [AUDIO_ON])
                  : hinted('Say "audio on" for a voice note with each answer, or "audio off" for text only.', [AUDIO_ON, AUDIO_OFF]),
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
        const heading = city ? `In ${city}${through ? `, sales through ${formatDateLabel(through) ?? through}` : ", from closed sales"}` : "";
        const header = heading ? `*${heading}*\n` : "";
        // Issues-3 D197: the web keeps the definition card and draws the figure under it, from the market's own brief
        // (its KPIs, period and source line). Review M1: the heading is the city alone, since the data date is not the
        // last sale's; the period and source give the dates. Without a one-city brief the web shows the text, as before.
        const brief = market.view?.kind === "brief" ? market.view : undefined;
        // Review M3 and the owner (2026-12-07, every answer draws the card): an "Unavailable" value is never drawn as a
        // figure; when nothing is left (supply), the block carries the brief's note saying why there is no figure.
        const kpis = brief?.kpis.filter((k) => k.value !== "Unavailable") ?? [];
        const notes = brief?.notes ?? [];
        const view = definition.view?.kind === "referenceAnswer" && brief && heading && (kpis.length || notes.length)
          ? { ...definition.view, figure: { heading: `In ${city}`, kpis, period: brief.lead, ...(notes.length ? { notes } : {}), source: brief.source } }
          : undefined;
        return {
          reply: {
            reply: `${definition.reply}\n\n${header}${market.reply}`,
            ...(view ? { view } : {}),
            summary: `${definition.summary}; ${market.summary}`,
            focus: market.focus,
            provenance: [...definition.provenance, ...market.provenance],
            pendingQuestion: market.pendingQuestion ?? null,
            facts: market.facts,
            // One closing line (AC-C7): the figure's, since "tell me more" does not follow a mixed answer.
            ...(market.followUp ? { followUp: market.followUp } : {}),
          },
          agent: "mixed",
        };
      }
      const listingIntent: Interpretation = { ...interp, intent: interp.soldListings ? "sold_search" : interp.description ? (hasFilters(interp.filters) ? "hybrid" : "describe") : "search" };
      const marketIntent: Interpretation = { ...interp, intent: interp.secondary === "comps" ? "comps" : "market" };
      const [listings, market] = await Promise.all([
        listingIntent.intent === "search" || listingIntent.intent === "sold_search" ? propertySearchAgent({ ...session, budgetAsked: true }, listingIntent, searchOptions({ ...deps, webGrid: false })) : semanticAgent(session, listingIntent, { semantic: deps.semantic, asOf: deps.asOf }),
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
          // Review F8: the homes' paging and invitation first (the focus is the homes), then the market's.
          ...(() => {
            const merged = mergeFollowUps(listings.followUp, market.followUp);
            return merged ? { followUp: merged } : {};
          })(),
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
        const asOf = await (deps.asOf ?? getListingsAsOf)().catch(() => null);
        const why = recommendationWhy(session, interp.feedback.explain, shown, asOf);
        const reply = plain(why.text, "explained a recommendation", why.referencedId ? { referencedId: why.referencedId, referencedCity: why.referencedCity } : {});
        return { reply: { ...reply, ...(why.view ? { view: why.view } : {}), ...(why.followUp ? { followUp: why.followUp } : {}) }, agent: "recommendation" };
      }
      const lines = session.discourse.provenance ?? [];
      const text = lines.length ? `*Where that came from*\n${lines.map((l) => `• ${l}`).join("\n")}` : "Nothing to explain yet. Ask me about a market or for homes first.";
      // F2: right after a recommendation list (or a why on it), the method is said in words on the web; the points and
      // the formula are these same provenance lines, in the drawer. WhatsApp keeps the bullets.
      const rec = session.discourse.focus?.mode === "recommend" ? session.discourse.focus.recommendation : undefined;
      // Only when the lines are the scoring method's own: a negotiation on a recommended home keeps the list in focus.
      const scoring = lines.some((l) => /^(?:Hybrid|Structured) score\b/.test(l));
      const through = rec ? Object.values(rec.items).map((i) => i.comps.window?.end).find(Boolean) ?? null : null;
      const method = rec && scoring ? scoringMethodBrief(rec.seedLabel, rec.profile, seedKindOf(rec), { asOf: await (deps.asOf ?? getListingsAsOf)().catch(() => null), through }) : undefined;
      const reply = plain(text, "explained provenance", { provenance: lines });
      // The owner, 2026-12-07: "why?" draws the same card as every answer on the web; WhatsApp keeps the bullets.
      const card = method ?? (lines.length ? provenanceBrief(lines) : null);
      return { reply: card ? { ...reply, view: card } : reply, agent: "orchestrator" };
    }
    case "undo":
      return handleUndo(session, interp, deps);
    case "unknown":
    default: {
      if (interp.outOfScope) return outOfScopeReply(session, interp.outOfScope, deps);
      const hint = interp.unknownCity
        ? interp.unknownCity.suggestions.length
          ? `I don't know "${interp.unknownCity.raw}". Did you mean ${interp.unknownCity.suggestions.join(" or ")}?`
          : `I don't have data for "${interp.unknownCity.raw}".`
        : "I'm not sure how to help with that.";
      return { reply: plain(`${hint} ${UNKNOWN_HINT}`, "I didn't understand that one", hinted(UNKNOWN_HINT, UNKNOWN_ACTIONS, "I can find homes, describe a market, or show recent sales.")), agent: "orchestrator" };
    }
  }
}

/** D55: the listing agent's business contact for the home in question, from the listing feed. Never spoken or emailed. */
async function handleAgentContact(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const named = await shownHomeByAddress(session, interp.resolvedText, deps).catch(() => null);
  const target = named ? { listing: named.listing } : await resolveTarget(session, interp, deps);
  const keep = { spoken: "The listing agent's contact details are in the text message.", unrecorded: true } as const;
  if ("ask" in target) return { reply: plain('Which home\'s listing agent? Open a home first ("#2"), then ask "who is the listing agent?".', "asked which home", { pendingQuestion: null, ...hinted('Open a home first ("#2"), then ask "who is the listing agent?".', [], "Open a home first, then ask who its listing agent is.") }), agent: "orchestrator" };
  if ("ambiguous" in target) return { reply: askReply(session, target.ambiguous, "open", target.ambiguous.ask, "asked which home you meant"), agent: "orchestrator" };
  const { listing } = target;
  const name = `${listing.address || `MLS# ${listing.displayId}`}, ${listing.city}`;
  if (isSoldHome(listing) || isSoldId(listing.listingId)) {
    return { reply: plain(`${name} already sold, so there is no listing agent to contact about buying it. Say "more like this" for homes like it that are for sale.`, "explained the home sold", { referencedId: listing.listingId, ...hinted('Say "more like this" for homes like it that are for sale.', [{ label: "Homes for sale like it", message: "more like this" }]) }), agent: "orchestrator" };
  }
  const contact = await (deps.agentContact ?? getListingAgentContact)(listing.listingId);
  if (!contact) return { reply: plain(`${name} is no longer in the listing feed, so I have no listing agent for it.`, "listing no longer active", { referencedId: listing.listingId }), agent: "orchestrator" };
  const lines = [
    contact.name ? `Agent: ${contact.name}` : null,
    contact.office ? `Office: ${contact.office}` : null,
    contact.email ? `Email: ${contact.email}` : null,
    contact.phone ? `Phone: ${contact.phone}` : contact.officePhone ? `Office phone: ${contact.officePhone}` : null,
  ].filter(Boolean);
  const asOf = (await (deps.asOf ?? getListingsAsOf)().catch(() => null)) ?? contact.updatedAt;
  const source = `Source: the MLS listing feed${asOf ? ` (updated ${formatDateLabel(asOf) ?? asOf})` : ""}; contact details may have changed since.`;
  const reply = lines.length
    ? [`*Listing agent for ${name}*`, ...lines, "", "These are the agent's business details from the listing, so buyers can reach them about this home. The listing agent represents the seller; your own agent can represent you.", "", source].join("\n")
    : `The listing feed has no contact details for the listing agent of ${name}. Your own agent can reach them through the MLS.\n\n${source}`;
  return { reply: plain(reply, `listing agent contact for ${listing.listingId}`, { referencedId: listing.listingId, referencedCity: listing.city, provenance: [`Listing ${listing.listingId}: listing agent and office as reported in the MLS listing feed.`], ...keep }), agent: "property-search" };
}

async function handleHomeLocation(session: UserSession, interp: Interpretation, deps: OrchestratorDeps): Promise<Outcome> {
  const target = await resolveTarget(session, interp, deps);
  if ("ask" in target) return { reply: plain('Which home? Open one first ("#2"), then ask "where is it?".', "asked which home", { pendingQuestion: null, ...hinted('Open a home first ("#2"), then ask "where is it?".', [], "Open a home first, then ask where it is.") }), agent: "orchestrator" };
  if ("ambiguous" in target) return { reply: askReply(session, target.ambiguous, "open", target.ambiguous.ask, "asked which home you meant"), agent: "orchestrator" };
  const { listing } = target;
  const name = `${listing.address || `MLS# ${listing.displayId}`}, ${listing.city}`;
  const sold = isSoldHome(listing) || isSoldId(listing.listingId);
  const details = sold ? null : await (deps.details ?? getListingDetails)(listing.listingId).catch(() => null);
  const facts = locationFacts(details?.address ?? listing.address, details?.city ?? listing.city, details?.zip ?? listing.zip, details?.county, details?.highSchoolDistrict);
  const asOf = sold ? null : await (deps.asOf ?? getListingsAsOf)().catch(() => null);
  const source = sold ? "Source: the closed-sale record." : `Source: the MLS listing feed${asOf ? ` (updated ${formatDateLabel(asOf) ?? asOf})` : ""}.`;
  const reply = [`*Where ${name} is*`, ...facts.map((f) => `${f.label}: ${f.value}`), "", "The listing record has no cross streets or nearby landmarks.", "", source].join("\n");
  return { reply: plain(reply, `location of ${listing.listingId}`, { referencedId: listing.listingId, referencedCity: listing.city, provenance: [`Listing ${listing.listingId}: address, ZIP, county and school district as recorded in the listing.`] }), agent: "property-search" };
}

/** The home the user is looking at, by name, for a reply that is about it. */
async function homeInView(session: UserSession, deps: OrchestratorDeps): Promise<string | null> {
  const id = session.discourse.lastReferencedId;
  if (!id) return null;
  const shown = await shownListings(session, deps);
  const home = shown.find((l) => l.listingId === id) ?? (isSoldId(id) ? undefined : (await (deps.byIds ?? getActiveListingsByIds)([id]))[0]);
  return home ? `${home.address || `MLS# ${home.displayId}`}, ${home.city}` : null;
}

async function outOfScopeReply(session: UserSession, kind: NonNullable<Interpretation["outOfScope"]>, deps: OrchestratorDeps): Promise<Outcome> {
  const home = await homeInView(session, deps);
  const city = home ? home.split(", ").at(-1) : session.city ?? session.discourse.focus?.city;
  switch (kind) {
    case "weather":
      return {
        reply: plain(`I don't have weather information. I can help with homes and the housing market${city ? ` in ${city}` : ""}: for example "how's the market${city ? ` in ${city}` : " in Pasadena"}?" or "homes${city ? ` in ${city}` : " in Irvine"} under $1M".`, "said weather is not available"),
        agent: "orchestrator",
      };
    case "alerts":
      return {
        reply: plain(`I can't send alerts when new homes are listed: the listing feed here is a snapshot, not a live feed. I can search it now, for example "homes${city ? ` in ${city}` : " in Irvine"} under $900k", or email you a listing or a market report.`, "said alerts are not available"),
        agent: "orchestrator",
      };
  }
}

/** D85: what the primer is, shown before anyone turns it on. */
export const PRIMER_DESCRIPTION = [
  "*The Real Estate Data Analyst Primer*",
  "A reference guide to real-estate data, written for analysts. Its 11 sections cover where MLS data comes from, the transaction lifecycle, list price vs. close price, commissions and agent fields, home financing basics, listings vs. sold data, MLS status codes, days on market, property types, the analytics workflow, and the analyst mindset. It explains terms and methods; it holds no data about any home or market.",
  "With the primer on, I answer questions about terms and concepts from the primer first, and say when this assistant measures something differently. Home searches, sold homes and market figures work as before.",
].join("\n");

const PRIMER_OFF: ReplyAction = { label: "Primer off", message: "primer off" };
const PRIMER_ON: ReplyAction = { label: "Turn the primer on", message: "enable the primer always" };

function primerReply(session: UserSession, action: NonNullable<Interpretation["primer"]>): Outcome {
  const on = session.prefs?.primer === "on";
  const set = (primer: "on" | "off") => ({ sessionChanges: { prefs: { ...session.prefs, primer } } });
  switch (action) {
    case "offer":
      if (on) return { reply: plain('The primer is already on. Say "primer off" to stop using it.', "the primer was already on", hinted('Say "primer off" to stop using it.', [PRIMER_OFF])), agent: "orchestrator" };
      return {
        reply: plain(`${PRIMER_DESCRIPTION}\n\nReply "yes" to turn it on, or "no" to leave it off. It stays on until you say "primer off".`, "described the primer and asked before turning it on", hinted('Reply "yes" to turn it on, or "no" to leave it off. It stays on until you say "primer off".', [{ label: "Turn it on", message: "yes", once: true }, { label: "Leave it off", message: "no", once: true }], "It stays on until you turn it off.")),
        agent: "orchestrator",
      };
    case "on":
      return { reply: plain('The primer is on. Questions about terms and concepts are answered from the Real Estate Data Analyst Primer first; searches and market figures work as before. Say "primer off" to stop.', "turned the primer on", { ...set("on"), ...hinted('Say "primer off" to stop.', [PRIMER_OFF]) }), agent: "orchestrator" };
    case "decline":
      return { reply: plain("Okay, the primer stays off. You can still ask what any term means.", "left the primer off"), agent: "orchestrator" };
    case "off":
      return { reply: plain(on ? 'The primer is off. Explanations come from all my reference material again. Say "enable the primer" to turn it back on.' : "The primer isn't on, so nothing changed.", "turned the primer off", { ...set("off"), ...(on ? hinted('Say "enable the primer" to turn it back on.', [PRIMER_ON]) : {}) }), agent: "orchestrator" };
    case "about":
      return { reply: plain(`${PRIMER_DESCRIPTION}\n\n${on ? 'It is on for you. Say "primer off" to stop.' : 'It is off. Say "enable the primer always" to turn it on.'}`, "described the primer", on ? hinted('Say "primer off" to stop.', [PRIMER_OFF]) : hinted('Say "enable the primer always" to turn it on.', [{ label: "Turn the primer on", message: "enable the primer always" }])), agent: "orchestrator" };
  }
}

/** Intents that keep their meaning with the primer selected: commands, not questions. */
const PRIMER_KEEPS = new Set(["explain", "reset", "help", "close", "email", "audio", "primer"]);

/**
 * D84: with "Ask the primer" selected, every question is a primer question, and the reply says when the primer does
 * not cover it. D85: with the primer turned on, a definition question searches the primer first.
 */
export function withPrimer(interp: Interpretation, message: string, only: boolean, preferred: boolean): Interpretation {
  if (only) {
    if (PRIMER_KEEPS.has(interp.intent)) return interp;
    const ask = interp.intent === "knowledge" && interp.knowledge?.query ? interp.knowledge : { query: collapseRepeatedWords(message) };
    return { ...interp, intent: "knowledge", secondary: undefined, knowledge: { ...ask, sources: ["primer"], strict: true }, reasoning: `${interp.reasoning}; answered from the primer` };
  }
  if (preferred && (interp.intent === "knowledge" || (interp.intent === "mixed" && interp.secondary === "knowledge")) && interp.knowledge?.query && !interp.knowledge.sources) {
    return { ...interp, knowledge: { ...interp.knowledge, preferPrimer: true } };
  }
  return interp;
}

export class ResultPageExpired extends Error {}

/** Resolve the clicked page inside the visitor's current conversation. A removed home must never shift an ordinal. */
function resultContext(session: UserSession, action: PageAction, message: string) {
  const original = session.webPages?.find((page) => page.id === action.page)?.focus;
  if (!original || ("home" in action && !original.itemIds.includes(action.home))) throw new ResultPageExpired();
  const filters = { ...original.filters };
  if (action.kind === "filter") {
    if (action.type) filters.type = action.type;
    else delete filters.type;
  }
  const card = "home" in action;
  // Issues-2 D172: a page of recent sales is a market answer, not a search. Its controls page or filter the sales
  // themselves and never touch the search filters; its cards open a sale like a sold search's cards.
  const sales = original.kind === "comps";
  // D173: recommendations are not a search either: paging them never rewrites the search filters, and a matched or
  // recommended list has no type filter to apply.
  const recommend = original.kind === "listings" && original.mode === "recommend";
  if (action.kind === "filter" && (recommend || (sales && original.market?.subject))) throw new ResultPageExpired();
  // Opening a card preserves the page's list for typed follow-ups ("#2"); "More like this" points at that seed home.
  const focus: Focus = { ...original, ...(sales ? {} : { filters }), itemIds: action.kind === "similar" ? [action.home] : original.itemIds };
  // Clash review C: only paging and filtering change the search; opening a card or "More like this" leaves the
  // session's filters alone, so an older page cannot rewind the current search or carry a sale-price cap forward.
  const changes = card || sales || recommend ? undefined : { ...clearedFilters(), ...filters, budgetAsked: true, typeAsked: true };
  const context = {
    ...session,
    // A card action runs with no search filters for this one turn (they are not saved, see above).
    ...(changes ?? { ...clearedFilters() }),
    lastResults: [],
    discourse: {
      ...session.discourse,
      focus,
      lastListings: sales ? session.discourse.lastListings : focus,
      lastReferencedId: undefined,
      pendingQuestion: undefined,
      pendingConfirmation: undefined,
    },
  };
  // D173: a card's Hide, Why and Can-I-offer-less are the typed asks for that home's place on the page it was shown
  // on ("not #3"), read against that page, so they reach the right listing after paging or another search.
  const position = "home" in action ? original.itemIds.indexOf(action.home) + 1 : 0;
  const ask = action.kind === "hide" ? `not #${position}` : action.kind === "why" ? `why #${position}?` : action.kind === "negotiate" ? `can I offer less on #${position}?` : action.kind === "sales" ? `similar sales to #${position}` : undefined;
  const interp: Interpretation = {
    ...emptyInterpretation(message),
    confidence: 1,
    reasoning: "selected a control on a result page",
    intent: card ? (action.kind === "open" ? "reference" : "recommend") : focus.mode === "sold" ? "sold_search" : "search",
    // Card actions must not copy a sold search's sale-price cap or city into hard active-listing filters.
    filters: card ? {} : filters,
    ...(card ? { reference: { index: 1, wantsDetails: action.kind === "open", wantsSimilar: action.kind === "similar" } } : {}),
  };
  return {
    context,
    changes,
    interp,
    focus,
    browse: !card,
    kind: action.kind,
    sales,
    recommend,
    /** The typed ask a card's Hide, Why or Can-I-offer-less stands for, classified like the text a channel types. */
    ask,
    /** A sales page's type filter: the type chosen, or null for every type. */
    salesType: sales && action.kind === "filter" ? action.type : undefined,
    openHomeId: action.kind === "open" ? action.home : undefined,
    page: action.kind === "next" ? original.page + 1 : 1,
  };
}

/** Issues-3 D198: the typed ask each details button stands for. The market summary names the home's own city. */
const HOME_ASKS_TYPED: Record<DetailAsk, (home: ActiveListing) => string> = {
  similar: () => "more like this",
  negotiate: () => "can I offer less?",
  sales: () => "similar sales",
  market: (home) => `how's the market in ${home.city}?`,
};

/** The home a details button names, read again by its ID with the parameterized lookups; null when it is gone. */
async function boundHome(id: string, deps: OrchestratorDeps): Promise<ActiveListing | null> {
  const [found] = isSoldId(id) ? await (deps.sold?.byIds ?? getSoldHomesByIds)([id]) : await (deps.byIds ?? getActiveListingsByIds)([id]);
  return found ?? null;
}

/** D170: a Saved Homes button names its home by ID. "Email me listing" is the listing-email request for it. */
function savedHomeInterpretation(action: SavedHomeAction, message: string): Interpretation {
  const base = { ...emptyInterpretation(message), confidence: 1, resolvedText: action.email ? "email me this listing" : message };
  return action.email
    ? { ...base, intent: "email", email: { action: "request", kind: "listing" }, reasoning: "emailing a saved home's listing" }
    : { ...base, intent: "reference", reference: { index: 1, wantsDetails: true, wantsSimilar: false }, reasoning: "opened a saved home" };
}

/**
 * A saved home, read again by its ID with the parameterized lookups (the drawer's copy can be days old). A closed
 * sale opens its sale record; an active listing that has left the feed says so. An email is offered for an active
 * listing only, and then runs the ordinary draft-and-approve flow: nothing is sent until the user says "send".
 */
async function openSavedHome(session: UserSession, action: SavedHomeAction, interp: Interpretation, deps: OrchestratorDeps, ctx: TurnIdentity): Promise<Outcome> {
  const id = action.home;
  const [found] = isSoldId(id) ? await (deps.sold?.byIds ?? getSoldHomesByIds)([id]) : await (deps.byIds ?? getActiveListingsByIds)([id]);
  if (action.email) {
    if (isSoldId(id)) return { reply: plain(`${found ? `${found.address || "That home"}, ${found.city}` : "That home"} is a closed sale, not a listing, so there is no listing to email.`, "saved home is a closed sale"), agent: "emailDraftAgent" };
    if (!found) return { reply: plain("That home is no longer in the active listings, so there is no listing to email. It may have sold or been taken off the market.", "saved home no longer active"), agent: "emailDraftAgent" };
    return dispatch(session, interp, deps, ctx);
  }
  if (!found && !isSoldId(id)) return { reply: plain("That home is no longer in the active listings. It may have sold or been taken off the market.", "saved home no longer active"), agent: "property-search" };
  return openHome(found ?? ({ listingId: id, displayId: id, address: "That home", city: "" } as ActiveListing), undefined, deps, false);
}

export async function orchestrate(userId: string, message: string, rawDeps: OrchestratorDeps = {}): Promise<TurnResult> {
  const started = Date.now();
  const calls: ToolCall[] = [];
  const deps = tracedDeps(rawDeps, calls);
  const now = deps.now ?? Date.now;
  let session = getSession(userId, now());
  const before = session;
  // A message naming an MLS number, such as the one an email's "Open WhatsApp" button types, opens that listing
  // directly, exactly as a Saved Homes button would.
  const mls = deps.resultAction ? undefined : MLS_NUMBER.exec(message)?.[1];
  const byMls = mls ? await deps.byMls!(mls).catch(() => null) : null;
  // "Show me listing <id>" is what the web link sends; typed or pasted, it opens the same home.
  const typedId = deps.resultAction || mls ? undefined : LISTING_BY_ID.exec(message)?.[1];
  const saved: SavedHomeAction | undefined =
    deps.resultAction?.kind === "openHome" ? deps.resultAction : byMls ? { kind: "openHome", home: byMls.listingId, status: "Active" } : typedId ? { kind: "openHome", home: typedId, status: "Active" } : undefined;
  const missingMls = mls && !byMls ? mls : undefined;
  const homeAsk = deps.resultAction?.kind === "homeAsk" ? deps.resultAction : undefined;
  const control = deps.resultAction && deps.resultAction.kind !== "openHome" && deps.resultAction.kind !== "homeAsk" ? resultContext(session, deps.resultAction, message) : undefined;
  if (control) session = control.context;
  // A Saved Homes button (D170): that home is the subject of this turn, by its ID; the visible message is not parsed.
  if (saved) session = { ...session, discourse: { ...session.discourse, lastReferencedId: saved.home, pendingQuestion: undefined, pendingConfirmation: undefined } };
  // Issues-3 D198: a button on a home's details. The home is read again by its ID and becomes the subject of this turn;
  // the typed ask the button stands for is classified in place of its label, as a card's Hide or Why is (D173).
  const bound = homeAsk ? await boundHome(homeAsk.home, deps) : undefined;
  if (bound) session = { ...session, discourse: { ...session.discourse, lastReferencedId: bound.listingId, pendingQuestion: undefined, pendingConfirmation: undefined } };
  const typed = control?.ask ?? (homeAsk && bound ? HOME_ASKS_TYPED[homeAsk.ask](bound) : undefined);
  let interp = typed
    ? await classify(typed, { session, knownCities: await (deps.knownCities ?? listSoldCities)(), llm: deps.llm })
    : control?.interp ?? (saved ? savedHomeInterpretation(saved, message) : missingMls ? { ...emptyInterpretation(message), confidence: 1, reasoning: "an MLS number with no active listing" } : homeAsk ? { ...emptyInterpretation(message), confidence: 1, reasoning: "a details button for a home that is gone" } : await classify(message, { session, knownCities: await (deps.knownCities ?? listSoldCities)(), llm: deps.llm }));
  // A home the user has already seen, named by its address, is that home: not a new search, and not a description.
  const named = !control && !saved && !missingMls && !homeAsk && ["search", "refine", "describe", "hybrid", "unknown", "sold_search", "smalltalk"].includes(interp.intent) && !interp.confirmation && !interp.outOfScope
    ? await shownHomeByAddress(session, interp.resolvedText || message, deps).catch(() => null)
    : null;
  if (named) interp = { ...interp, intent: "reference", confidence: 0.9, filters: {}, unknownCity: undefined, description: undefined, ...(BUY_INTENT.test(message) ? { purchase: true } : {}), reasoning: "named a shown home by its address" };
  const step = session.conversationStep + 1;
  const owner = hashUser(userId);

  // An address read-back or an email preview is good for the next message only (ADR-0009). This message is about
  // something else, so the draft is cancelled before anything runs: a later "yes" or "send" finds nothing waiting.
  let aside: string | null = null;
  let asideHint: (InlineHint & { actions: ReplyAction[] }) | undefined;
  const openEmail = session.discourse.email;
  if (openEmail && interp.intent !== "email") {
    const result = await setAsideEmailStep(openEmail, owner, now());
    if (result) {
      session = updateSession(userId, { discourse: { ...session.discourse, email: result.email } }, now());
      aside = result.note;
      asideHint = result.hint;
    }
  }

  if (interp.intent === "reset") {
    const prior = session.discourse.prior;
    const prefs = session.prefs;
    clearSession(userId);
    // A reset clears the search, not the user's choice about voice notes.
    session = updateSession(userId, { ...freshSession(now(), prior, prefs), conversationStep: step }, now());
    // A reset drops an email that was arranged or waiting, and says so.
    const droppedEmail = openEmail != null && openEmail.stage !== "idle";
    const reply = `Okay, starting fresh.${droppedEmail ? " No email was sent, and none is arranged now." : ""} Tell me a city, a budget, or describe the home you want.`;
    // Someone who listens instead of reading must hear that the reset happened.
    const speakReset = voiceEnabled() && (prefs?.audio === "on" || (deps.voiceInput === true && prefs?.audio !== "off"));
    const trace: TurnRecord = {
      ts: new Date().toISOString(), user: hashUser(userId), intent: "reset", confidence: 1, source: "rules", agent: "orchestrator", ms: Date.now() - started, ok: true, context: turnContext(before, session), tools: calls,
      ...(voiceEnabled() ? { audio: { spoken: speakReset, chars: speakReset ? reply.length : 0, voiceIn: deps.voiceInput === true, pref: prefs?.audio ?? ("unset" as const) } } : {}),
    };
    logTurn(trace);
    return { reply, ...(speakReset ? { spoken: toSpoken(reply) } : {}), provenance: [], interpretation: interp, session, agent: "orchestrator", trace };
  }

  // D84-D85: the primer as the source. The web's "Ask the primer" answers from it only; the saved setting prefers it.
  interp = withPrimer(interp, message, deps.primerOnly === true, session.prefs?.primer === "on");

  let outcome: Outcome;
  let ok = true;
  let newOnPage: number | undefined;
  try {
    if (control?.browse && control.recommend) {
      // D173: "Show more homes" on recommendations is "more": the next page of the same ranking.
      const shown = await shownListings(session, deps);
      outcome = { reply: await recommendationAgent(session, blank(interp), { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown, page: control.page }), agent: "recommendation" };
    } else if (control?.browse && control.sales) {
      // D172: "Show more homes" on recent sales is "more" (older sales); a type pill re-asks for that type's sales.
      if (control.kind === "next") {
        outcome = { reply: await olderComps(control.focus, deps), agent: "market-analytics" };
      } else {
        const question = control.focus.market ?? { metrics: [], scope: { cities: [control.focus.city ?? ""] }, depth: "quick" as const };
        const { type: _type, ...rest } = question.scope.segment ?? {};
        void _type;
        const segment = control.salesType ? { ...rest, type: control.salesType } : rest;
        const market = { ...question, scope: { ...question.scope, segment: Object.keys(segment).length ? segment : undefined } };
        outcome = { reply: await marketAgent(session, { ...interp, intent: "comps", market }, deps.market), agent: "market-analytics" };
      }
    } else if (control?.browse) {
      const reply = await propertySearchAgent(session, interp, searchOptions(deps, { page: control.page, exact: true,
        status: control.focus.mode === "sold" ? "sold" : "active", windowMonths: control.focus.windowMonths, similar: control.focus.similar }));
      reply.focus ??= { ...control.focus, page: control.page, itemIds: [] };
      newOnPage = reply.focus.itemIds.length;
      // Clash review D: "Show more homes" appends to the cards on screen, so typed "#2" or "the cheapest" resolve
      // against all of them (pages kept in order, at most 50 ids), not just the newest page.
      if (control.kind === "next") reply.focus = { ...reply.focus, itemIds: [...new Set([...control.focus.itemIds, ...reply.focus.itemIds])].slice(0, 50) };
      outcome = { reply, agent: "property-search" };
    } else if (missingMls) {
      outcome = { reply: plain(`I couldn't find an active listing with MLS# ${missingMls}. It may have sold or been taken off the market. You can search by city, such as "homes in Long Beach".`, "MLS number not active"), agent: "property-search" };
    } else if (saved) {
      outcome = await openSavedHome(session, saved, interp, deps, { owner, now: now(), channel: channelOf(userId) });
    } else if (homeAsk && !bound) {
      outcome = isSoldId(homeAsk.home)
        ? { reply: plain("I couldn't find that sale record any more.", "bound home's sale record missing"), agent: "property-search" }
        : { reply: plain("That home is no longer in the active listings. It may have sold or been taken off the market.", "bound home no longer active"), agent: "property-search" };
    } else if (homeAsk && bound && interp.intent === "recommend") {
      // "More like" starts from the bound home even when it is not in the list on screen (a chat from Saved Homes).
      outcome = { reply: await recommendationAgent(session, interp, { ...deps.recommendation, byIds: deps.byIds, asOf: deps.asOf, lastSales: deps.lastSales, dataThrough: deps.sold?.dataThrough, shown: [bound] }), agent: "recommendation" };
    } else if (control?.openHomeId) {
      const id = control.openHomeId;
      const [found] = isSoldId(id) ? await (deps.sold?.byIds ?? getSoldHomesByIds)([id]) : await (deps.byIds ?? getActiveListingsByIds)([id]);
      const target = found ?? ({ listingId: id, displayId: id, address: "That home", city: control.focus.city ?? "" } as ActiveListing);
      outcome = await openHome(target, undefined, deps, false);
    } else outcome = named ? await openHome(named.listing, named.position, deps, interp.purchase === true) : await dispatch(session, interp, deps, { owner, now: now(), channel: channelOf(userId) });
  } catch (error) {
    ok = false;
    console.error("orchestrate:", error);
    outcome = { reply: plain("Sorry, I hit an issue with that one. Please try again in a moment.", "something went wrong on my side"), agent: "error" };
  }

  if (ok) outcome = withSpellingConfirmation(interp, outcome);
  const { reply, agent } = outcome;
  const hint = ["smalltalk", "help", "unknown", "continue"].includes(interp.intent) && !interp.confirmation ? priorHint(session) : null;
  // A new conversation gets one short introduction, on its first reply only.
  // Help and smalltalk include it already; a direct question is answered without it (D140).
  // A Saved Homes button is not a greeting: it answers straight away, even as a chat's first turn.
  const welcome = !saved && !homeAsk && session.conversationStep === 0 && !session.discourse.prior.length && !["help", "smalltalk"].includes(interp.intent) && !ANSWERS_DIRECTLY.has(interp.intent) ? WELCOME : null;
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
    // The primer offer is answered by the next message only (D85).
    primerOffered: interp.intent === "primer" && interp.primer === "offer" && session.prefs?.primer !== "on" ? true : undefined,
    // An opened listing stops being "the subject" as soon as a new list or snapshot takes the focus.
    lastReferencedId: reply.referencedId ?? (reply.focus ? undefined : discourseFromReply.lastReferencedId),
    lastReferencedCity: reply.referencedId ? reply.referencedCity ?? discourseFromReply.lastReferencedCity : reply.focus ? undefined : discourseFromReply.lastReferencedCity,
    // An empty result is not a list: it never replaces the last one that had homes in it.
    lastListings: reply.focus?.kind === "listings" && reply.focus.itemIds.length > 0 ? reply.focus : discourseFromReply.lastListings,
    provenance: reply.provenance.length ? reply.provenance : discourseFromReply.provenance,
    history: changesFocus && previousFocus && !reply.sessionChanges?.discourse ? pushHistory(session.discourse, currentFilters(session)) : discourseFromReply.history,
    turns: pushTurn(discourseFromReply, message, reply.summary),
  } satisfies UserSession["discourse"];
  if (reply.confirm) discourse.lastIntent = reply.confirm.interpretation.intent;
  const { discourse: _ignored, ...otherChanges } = reply.sessionChanges ?? {};
  void _ignored;
  // Issues-2 D172: on the web a list of recent sales is drawn as sold cards on a result page, like a sold search.
  const salesCards = deps.webGrid && ok ? await recentSalesCards(reply, deps) : 0;
  // D173: a recommendation list is a result page too, so its cards carry the listing's ID, never a number.
  const recommended = deps.webGrid && ok && agent === "recommendation" && reply.focus?.kind === "listings" && reply.focus.mode === "recommend" && (reply.results?.length ?? 0) > 0;
  const gridFocus = deps.webGrid && ok && (((agent === "property-search" || agent === "propertySearchAgent") && reply.focus?.kind === "listings"
    && (reply.focus.mode === "sold" || reply.focus.mode === "search")) || salesCards > 0 || recommended) ? reply.focus : undefined;
  const salesType = salesCards ? reply.focus?.market?.scope.segment?.type : undefined;
  const matched = salesCards > 0 && Boolean(reply.focus?.market?.subject);
  const resultPage: ResultPage | undefined = gridFocus
    ? recommended
      ? { id: randomUUID(), type: null, more: reply.results!.length === WHATSAPP_MAX_CARDS, mode: "recommend" }
      : matched
        ? { id: randomUUID(), type: null, more: false, mode: "matched" }
        : salesCards
          ? { id: randomUUID(), type: RESULT_TYPES.find((t) => t === salesType) ?? null, more: salesCards === COMPS_PAGE }
          : { id: randomUUID(), type: gridFocus.filters?.type ?? null, more: (newOnPage ?? gridFocus.itemIds.length) === 4 }
    : undefined;
  const webPages = resultPage && gridFocus ? [...(before.webPages ?? []).slice(-99), { id: resultPage.id, focus: gridFocus }] : undefined;
  const final = updateSession(userId, { ...control?.changes, ...otherChanges, ...(webPages ? { webPages } : {}), conversationStep: step, discourse }, now());

  const narrated = await narrateIfEnabled(reply.reply, { agent, interpretation: interp, session: final, llm: deps.llm, facts: reply.facts });

  // Voice notes (plan D31-A, D33): the script is built from the reply that is actually sent, so every spoken
  // figure is a written one. Spoken when the user chose audio, or sent a voice note and has not turned audio off.
  const emailAfter = final.discourse.email;
  const voice = voiceEnabled() && ok;
  const pref = final.prefs?.audio;
  const once = interp.intent === "audio" && interp.audio === "once";
  // The audio offer is a yes-or-no question too: it waits for a reply that asks nothing else.
  const offer = voice && pref == null && !final.prefs?.audioAsked && !["audio", "email", "close"].includes(interp.intent) && !aside;
  const answer = once
    ? before.discourse.lastSpoken ?? ""
    : interp.intent === "help" || interp.intent === "smalltalk" && !interp.confirmation
      ? toSpoken(narrated.text, { override: SPOKEN_HELP })
      : reply.spoken ?? toSpoken(narrated.text);
  let script = answer;
  if (aside && !once) script = `${script} ${aside}`;
  const speak = voice && script.length > 0 && (once || (interp.audio !== "off" && (pref === "on" || (deps.voiceInput === true && pref !== "off"))));
  // Someone who cannot read cannot read the offer either: when they spoke, the offer is spoken too.
  if (speak && offer) script = `${script} ${SPOKEN_OFFER}`;
  const afterVoice = updateSession(
    userId,
    {
      ...(offer ? { prefs: { ...final.prefs, audioAsked: true } } : {}),
      discourse: {
        ...final.discourse,
        audioOffered: offer,
        // "Read that to me" repeats the answer, not the questions that followed it.
        ...(interp.intent === "audio" ? {} : { lastSpoken: answer }),
      },
    },
    now(),
  );
  // "Bye": the conversation is condensed into memory and the next message starts a new one.
  let ended = afterVoice;
  if (ok && reply.endsConversation) {
    const condensed = summarizeConversation(afterVoice);
    clearSession(userId);
    ended = updateSession(userId, freshSession(now(), [...(condensed ? [condensed] : []), ...afterVoice.discourse.prior], afterVoice.prefs), now());
  }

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
    // The step and the stage, never the address or the body.
    ...(interp.intent === "email" || emailAfter ? { email: { action: interp.email?.action ?? null, kind: emailAfter?.kind ?? null, stage: emailAfter?.stage ?? null, ...(aside ? { setAside: true } : {}) } } : {}),
  };
  logTurn(trace);
  // The follow-up closes the answer itself, after any narration, so a rewrite can never drop or reword it.
  // F5: the returning visitor's line asks by typed words; on the web its asks are buttons.
  const withPrior = ok && hint ? withInlineHint(reply.followUp, { text: PRIOR_HINT_ASK }, PRIOR_HINT_ACTIONS, { reserve: true }) : reply.followUp;
  // F5 review: the welcome's "Type help anytime" is a Help button on the web.
  const withHelp = ok && (welcome || narrated.text.includes(WELCOME_HELP)) ? withInlineHint(withPrior, { text: WELCOME_HELP }, withPrior?.actions.some((a) => a.message === "help") ? [] : [{ label: "Help", message: "help" }], { aside: true }) : withPrior;
  // F5: typed asks inside the answer's notes (how a price was read, a sales-only flag) become buttons on the web.
  const notes = ok ? noteHints(interp, narrated.text) : [];
  const withNotes = notes.reduce<FollowUp | undefined>((f, n) => withInlineHint(f, { text: n.text }, n.actions), withHelp);
  const followUp = ok ? (asideHint ? withInlineHint(withNotes, { text: asideHint.text, ...(asideHint.web ? { web: asideHint.web } : {}) }, asideHint.actions, { reserve: true }) : withNotes) : undefined;
  const text = [narrated.text, followUp?.inReply ? undefined : followUp?.text, aside, hint].filter(Boolean).join("\n\n");
  return {
    reply: text,
    ...(followUp ? { followUp } : {}),
    ...(ok && reply.view ? { view: reply.view } : {}),
    ...(aside || hint ? { trailing: [aside, hint].filter(Boolean).join("\n\n") } : {}),
    ...(welcome ? { welcome } : {}),
    ...(offer ? { audioOffer: AUDIO_OFFER } : {}),
    ...(speak ? { spoken: script } : {}),
    ...(resultPage ? { resultPage } : {}),
    ...(reply.results?.length ? { shown: reply.results } : {}),
    ...(reply.listingPhotos ? { listingPhotos: reply.listingPhotos } : {}),
    ...(reply.listingDescription ? { listingDescription: reply.listingDescription } : {}),
    provenance: reply.provenance,
    interpretation: interp,
    session: ended,
    agent,
    trace,
  };
}

export type { Focus };
