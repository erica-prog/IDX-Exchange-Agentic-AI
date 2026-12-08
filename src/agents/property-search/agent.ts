// Structured listing search with the "answer first, ask at most one question"
// policy: a request with a city and any other constraint is searched at once;
// a bare city gets one question (budget) that is easy to skip.

import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import { getListingsAsOf, listCitiesWithListings, searchActiveListings, type ActiveListing, type CityListingCount, type ListingCoverage, type SearchOptions, type SearchResult } from "../../data/listings.js";
import type { LastSale } from "../../data/sold-homes.js";
import type { Focus, PendingConfirmation, UserSession } from "../../memory/session.js";
import type { Interpretation, QuestionSlot, Refinement } from "../../nlu/interpretation.js";
import { priceBand, type PropertyFilters } from "../../nlu/property-filters.js";
import { followUp, withInlineHint, type FollowUp, type ReplyAction } from "../../presentation/follow-up.js";
import type { ReplyView } from "../../presentation/reply-view.js";
import { formatListingsForWhatsApp, lastSaleNote, listingsSourceLine } from "../../presentation/property-cards.js";
import { soldHomesAgent, type SoldDeps, type SoldHomesOptions } from "./sold.js";

export type SearchFn = (filters: Partial<PropertyFilters>, options: SearchOptions) => Promise<SearchResult>;

export interface AgentReply {
  reply: string;
  /** One-line record of what happened, kept in the session's turn summaries. */
  summary: string;
  results?: ActiveListing[];
  /** Photos belonging to the opened listing; channels may render a gallery. */
  listingPhotos?: { title: string; urls: string[] };
  /** The opened listing's remarks, kept separate so web chat can expand the preview. */
  listingDescription?: { preview: string; full: string };
  focus?: Focus;
  /** Where the numbers and listings came from, for "why?". */
  provenance: string[];
  /** Question the reply ends with, if any. */
  pendingQuestion?: QuestionSlot | null;
  /** Session fields to persist. */
  sessionChanges?: Partial<UserSession>;
  /** The computed facts behind a market reply, for narration and grounding. */
  facts?: unknown;
  /** The listing this reply was about ("#2"), remembered for "can I offer less?". */
  referencedId?: string;
  referencedCity?: string;
  /** A yes/no the reply asks for, with what to run on "yes". */
  confirm?: PendingConfirmation;
  /** The conversation is over: it is condensed into memory and the next message starts a new one. */
  endsConversation?: boolean;
  /** A fixed spoken script for this reply, when the written one must not be read aloud (contact details). */
  spoken?: string;
  /** Keep this turn out of the summary email's record (it holds a third party's contact details). */
  unrecorded?: boolean;
  /** The invitation that closes the reply, kept apart from `reply` (D139): a line on WhatsApp, buttons on the web. */
  followUp?: FollowUp;
  /** A structured view of the same answer for surfaces that draw components (D138). WhatsApp uses `reply`. */
  view?: ReplyView;
}

export const FILTER_FIELDS = [
  "city",
  "minPrice",
  "maxPrice",
  "beds",
  "maxBeds",
  "baths",
  "sqft",
  "type",
  "pool",
  "view",
  "maxHoa",
  "garage",
  "maxDaysOnMarket",
  "stories",
  "maxPriceExclusive",
  "priceTarget",
  "minLotSqft",
  "minYearBuilt",
  "maxYearBuilt",
  "schoolDistrict",
  "fireplace",
  "waterfront",
  "basement",
  "newConstruction",
] as const satisfies ReadonlyArray<keyof PropertyFilters>;

const TYPE_LABELS: Record<string, string> = {
  SingleFamilyResidence: "single family",
  Condominium: "condo",
  Townhouse: "townhome",
  MultiFamily: "multifamily",
  Land: "land",
  Cabin: "cabin",
  ManufacturedOnLand: "manufactured home",
};

/** The budget question's typed hint; on the web its examples are buttons (UI formatting F5, D179). */
export const BUDGET_HINT = 'Give a maximum purchase price ("under $800k"), a monthly housing budget ("$3,500 a month"), or say "show me" to see a few options first.';
export const BUDGET_ACTIONS: ReplyAction[] = [
  { label: "Under $800k", message: "under $800k" },
  { label: "$3,500 a month", message: "$3,500 a month" },
  // "show me" declines the budget question only while it is pending, so the button is good for this question only.
  { label: "Show me a few", message: "show me", once: true },
];
/** The budget question on the web: the examples are the buttons; the visitor can still write their own. */
export const BUDGET_WEB = "Pick one below, or tell me a maximum price or a monthly budget.";
export const budgetFollowUp = (base?: FollowUp): FollowUp => withInlineHint(base, { text: BUDGET_HINT, web: BUDGET_WEB }, BUDGET_ACTIONS);

export const QUESTIONS = {
  city: 'Which city should I search? (for example "Pasadena", or describe the home you want)',
  budget: `What price range should I search? ${BUDGET_HINT}`,
  type: 'Any preference on type: condo, townhome, or single family? (or "no preference")',
  beds: 'Any minimum number of bedrooms? Or say "more" for the next page.',
} as const;

export function budgetQuestionFor(city: string): string {
  return `What price range should I search in ${city}? ${BUDGET_HINT}`;
}

export const REPHRASED_QUESTIONS = {
  city: 'Sorry, I didn\'t catch a city there. Which California city should I search, for example "San Diego"?',
  budget: 'Sorry, I didn\'t catch a price there. Reply with a max like "under $900k", a monthly budget like "$3,500 a month", "no max", or "show me".',
  type: QUESTIONS.type,
} as const;

const FILTER_LABELS: Record<keyof PropertyFilters, string> = {
  city: "city",
  minPrice: "minimum price",
  maxPrice: "budget cap",
  priceTarget: "stated price",
  beds: "bedroom minimum",
  maxBeds: "bedroom maximum",
  baths: "bathroom minimum",
  sqft: "size minimum",
  type: "property type",
  pool: "pool requirement",
  view: "view requirement",
  maxHoa: "HOA cap",
  maxPriceExclusive: "strict budget",
  garage: "garage requirement",
  maxDaysOnMarket: "listing-age limit",
  stories: "single-story requirement",
  minLotSqft: "lot-size minimum",
  minYearBuilt: "year-built minimum",
  maxYearBuilt: "year-built maximum",
  schoolDistrict: "school district",
  fireplace: "fireplace requirement",
  waterfront: "waterfront requirement",
  basement: "basement requirement",
  newConstruction: "new-construction requirement",
};

// Rough affordability used only to turn "$3,000 a month" into a search cap:
// 20% down, 6.5% over 30 years, plus about 1.5% of the price per year for
// taxes and insurance. Stated in the reply as an estimate.
const MONTHLY_PAYMENT_PER_DOLLAR = 0.8 * 0.0063207 + 0.015 / 12;

export function estimatePriceFromMonthly(monthly: number): number {
  return Math.max(50_000, Math.round(monthly / MONTHLY_PAYMENT_PER_DOLLAR / 10_000) * 10_000);
}

/** "$1M", "$1.2M", "$950k": how a person would type the price back. */
export function shortMoney(value: number): string {
  if (value >= 1_000_000) return `$${Number((value / 1_000_000).toFixed(2))}M`;
  return `$${Math.round(value / 1_000)}k`;
}

export function money(value: number): string {
  return `$${value.toLocaleString("en-US")}`;
}

function describePrice(filters: Partial<PropertyFilters>): string | null {
  // D98: the stated price is named only while the bounds are still the ones it produced.
  const target = filters.priceTarget;
  if (target && filters.minPrice === target && filters.maxPrice === target) return `priced at exactly ${money(target)}`;
  if (target && filters.minPrice && filters.maxPrice) {
    const band = priceBand(target);
    if (band.minPrice === filters.minPrice && band.maxPrice === filters.maxPrice) return `around ${money(target)} (${money(band.minPrice)}-${money(band.maxPrice)})`;
  }
  if (filters.minPrice && filters.maxPrice) return `${money(filters.minPrice)}-${money(filters.maxPrice)}`;
  if (filters.minPrice) return `over ${money(filters.minPrice)}`;
  if (filters.maxPrice) return filters.maxPriceExclusive ? `below ${money(filters.maxPrice)} (strictly less)` : `up to ${money(filters.maxPrice)}`;
  return null;
}

export function currentFilters(session: Partial<PropertyFilters>): Partial<PropertyFilters> {
  const filters: Partial<PropertyFilters> = {};
  for (const field of FILTER_FIELDS) {
    if (session[field] != null) Object.assign(filters, { [field]: session[field] });
  }
  return filters;
}

function describeLot(sqft: number): string {
  return sqft >= 10_890 ? `on ${Number((sqft / 43_560).toFixed(2))}+ acres` : `on a ${sqft.toLocaleString("en-US")}+ sqft lot`;
}

function describeYears(min: number | null | undefined, max: number | null | undefined): string | null {
  if (min != null && max != null) return min === max ? `built in ${min}` : `built ${min}-${max}`;
  if (min != null) return `built ${min} or later`;
  if (max != null) return `built ${max} or earlier`;
  return null;
}

export function describeFilters(filters: Partial<PropertyFilters>): string {
  const subject = [
    filters.type ? TYPE_LABELS[filters.type] ?? filters.type : "homes",
    filters.city ? `in ${filters.city}` : null,
    filters.schoolDistrict ? `in the ${filters.schoolDistrict} school district` : null,
  ]
    .filter(Boolean)
    .join(" ");
  const parts = [
    subject,
    describePrice(filters),
    filters.beds && filters.maxBeds ? `${filters.beds}-${filters.maxBeds} beds` : filters.beds ? `${filters.beds}+ beds` : filters.maxBeds ? `up to ${filters.maxBeds} beds` : null,
    filters.baths ? `${filters.baths}+ baths` : null,
    filters.sqft ? `${filters.sqft.toLocaleString("en-US")}+ sqft` : null,
    filters.pool ? "with a pool" : null,
    filters.view ? "with a view" : null,
    filters.garage ? "with a garage" : null,
    filters.stories != null ? "single-story" : null,
    filters.maxHoa != null ? (filters.maxHoa === 0 ? "no HOA" : `HOA up to $${filters.maxHoa}`) : null,
    filters.maxDaysOnMarket != null ? `listed in the last ${filters.maxDaysOnMarket} days` : null,
    filters.minLotSqft != null ? describeLot(filters.minLotSqft) : null,
    describeYears(filters.minYearBuilt, filters.maxYearBuilt),
    filters.fireplace ? "with a fireplace" : null,
    filters.basement ? "with a basement" : null,
    filters.waterfront ? "waterfront" : null,
    filters.newConstruction ? "new construction" : null,
  ];
  return parts.filter(Boolean).join(", ");
}

/**
 * Applies the message's filters to the remembered ones. New answers overwrite
 * old ones, a contradicting bound replaces the old bound, "no max" clears the cap.
 */
export function mergeFilters(
  session: UserSession,
  interp: Pick<Interpretation, "filters" | "noMaxPrice" | "monthlyBudget">,
): Partial<UserSession> {
  const changes: Partial<UserSession> = {};
  for (const field of FILTER_FIELDS) {
    const value = interp.filters[field];
    if (value != null) Object.assign(changes, { [field]: value });
  }
  if (interp.noMaxPrice) {
    changes.maxPrice = null;
    changes.maxPriceExclusive = null;
    changes.noMaxPrice = true;
  } else if (interp.filters.maxPrice != null) {
    changes.noMaxPrice = false;
    // A new cap decides its own strictness; "under $900k" after "less than $3M" is inclusive again.
    changes.maxPriceExclusive = interp.filters.maxPriceExclusive ?? null;
  } else if (interp.monthlyBudget != null && interp.filters.maxPrice == null) {
    changes.maxPrice = estimatePriceFromMonthly(interp.monthlyBudget);
    changes.noMaxPrice = false;
  }
  // "under $800k" after "around $1M" is a new kind of price: the old stated price no longer describes the bounds.
  if ((interp.filters.minPrice != null || interp.filters.maxPrice != null || interp.noMaxPrice || interp.monthlyBudget != null) && interp.filters.priceTarget == null) {
    changes.priceTarget = null;
    // The band's other side came from the stated price too (review F8): "no max" after "costs $1M" keeps no floor.
    if (session.priceTarget != null) {
      if (interp.filters.minPrice == null) changes.minPrice = null;
      if (interp.filters.maxPrice == null && changes.maxPrice === undefined) changes.maxPrice = null;
    }
  }
  const newMin = interp.filters.minPrice;
  const newMax = changes.maxPrice ?? null;
  if (newMin != null && newMax == null && session.maxPrice != null && session.maxPrice <= newMin) changes.maxPrice = null;
  if (newMax != null && newMin == null && session.minPrice != null && session.minPrice >= newMax) changes.minPrice = null;
  return changes;
}

function medianOf(values: number[]): number | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Turns "cheaper" / "bigger" / "more bedrooms" into concrete filter changes against what was shown. */
export function applyRefinement(
  session: UserSession,
  refinement: Refinement,
  shown: readonly ActiveListing[],
): { changes: Partial<UserSession>; notes: string[]; alreadyCheapest: boolean } {
  const changes: Partial<UserSession> = {};
  const notes: string[] = [];
  let alreadyCheapest = false;

  for (const field of refinement.remove) {
    Object.assign(changes, { [field]: null });
    // Dropping the budget after a stated price drops the whole band around it (review F8).
    if ((field === "maxPrice" || field === "minPrice") && session.priceTarget != null) Object.assign(changes, { minPrice: null, maxPrice: null, priceTarget: null });
    if (field === "maxPrice") changes.noMaxPrice = true;
    notes.push(`dropped the ${FILTER_LABELS[field]}`);
  }

  if (refinement.price === "lower") {
    const prices = shown.map((l) => l.price);
    const median = medianOf(prices);
    if (session.discourse.focus?.mode === "search" && (session.discourse.focus.page ?? 1) === 1) {
      alreadyCheapest = true;
    } else if (median) {
      const cap = Math.max(50_000, Math.floor(median / 10_000) * 10_000);
      changes.maxPrice = cap;
      changes.noMaxPrice = false;
      notes.push(`capped the price at ${money(cap)}`);
    }
  } else if (refinement.price === "higher") {
    const prices = shown.map((l) => l.price);
    const median = medianOf(prices);
    if (median) {
      const floor = Math.ceil(median / 10_000) * 10_000;
      changes.minPrice = floor;
      if (session.maxPrice != null && session.maxPrice <= floor) changes.maxPrice = null;
      notes.push(`raised the minimum to ${money(floor)}`);
    }
  }

  if (refinement.size === "bigger") {
    const median = medianOf(shown.map((l) => l.sqft ?? NaN));
    const floor = median ? Math.ceil((median + 1) / 100) * 100 : (session.sqft ?? 1_500) + 500;
    changes.sqft = floor;
    notes.push(`asked for at least ${floor.toLocaleString("en-US")} sqft`);
  } else if (refinement.size === "smaller") {
    notes.push("I can only set a minimum size, so I left size alone");
  }

  if (refinement.beds === "more") {
    const current = session.beds ?? Math.min(...shown.map((l) => l.beds ?? 99), 2);
    changes.beds = current + 1;
    notes.push(`asked for ${current + 1}+ beds`);
  } else if (refinement.beds === "fewer") {
    const current = session.beds ?? Math.min(...shown.map((l) => l.beds ?? 99), 3);
    changes.beds = Math.max(1, current - 1);
    notes.push(`asked for ${Math.max(1, current - 1)}+ beds`);
  }

  for (const label of refinement.unsupported) notes.push(`I can't filter on ${label} yet`);

  return { changes, notes, alreadyCheapest };
}

interface RelaxStep {
  filters: Partial<PropertyFilters>;
  note: string;
}

/** "without the HOA cap, with 2+ beds and the budget raised to $1,950,000". */
export function joinRelaxations(texts: readonly string[]): string {
  const trimmed = texts.map((t, i) => (i > 0 && t.startsWith("with ") && texts[i - 1]!.startsWith("with ") ? t.slice(5) : t));
  if (trimmed.length <= 1) return trimmed[0] ?? "";
  return `${trimmed.slice(0, -1).join(", ")} and ${trimmed.at(-1)}`;
}

/**
 * Progressively looser versions of the filters, least important constraint first.
 * Steps are cumulative, so each step's note names every relaxation applied so far.
 */
export function relaxationSteps(filters: Partial<PropertyFilters>): RelaxStep[] {
  const steps: RelaxStep[] = [];
  let current = { ...filters };
  const applied: Array<{ key: string; text: string }> = [];
  const record = (key: string, text: string) => {
    const existing = applied.findIndex((a) => a.key === key);
    if (existing >= 0) applied[existing] = { key, text };
    else applied.push({ key, text });
    steps.push({ filters: current, note: joinRelaxations(applied.map((a) => a.text)) });
  };
  const drop = (field: keyof PropertyFilters, note: string) => {
    if (current[field] == null) return;
    current = { ...current };
    delete current[field];
    record(field, note);
  };
  // "Exactly $1M" rarely matches a listing to the dollar; the first loosening is the band around it (D98).
  const target = current.priceTarget;
  if (target && current.minPrice === target && current.maxPrice === target) {
    current = { ...current, ...priceBand(target) };
    record("priceTarget", `with nothing listed at exactly ${money(target)}, around it (${money(current.minPrice!)}-${money(current.maxPrice!)})`);
  }
  drop("maxDaysOnMarket", "including older listings");
  drop("waterfront", "without requiring waterfront");
  drop("basement", "without requiring a basement");
  drop("newConstruction", "including older homes");
  drop("fireplace", "without requiring a fireplace");
  drop("minLotSqft", "without the lot-size minimum");
  drop("minYearBuilt", "without the year-built minimum");
  drop("maxYearBuilt", "without the year-built maximum");
  drop("maxHoa", "without the HOA cap");
  drop("stories", "including multi-story homes");
  drop("garage", "without requiring a garage");
  drop("sqft", "without the size minimum");
  drop("baths", "without the bathroom minimum");
  drop("view", "without requiring a view");
  drop("pool", "without requiring a pool");
  drop("maxBeds", "without the bedroom maximum");
  if (current.beds && current.beds > 1) {
    current = { ...current, beds: current.beds - 1 };
    record("beds", `with ${current.beds}+ beds`);
  }
  drop("type", "across all property types");
  const cap = current.maxPrice;
  if (cap) {
    for (const factor of [1.15, 1.3]) {
      const raised = Math.ceil((cap * factor) / 10_000) * 10_000;
      current = { ...current, maxPrice: raised };
      record("maxPrice", `with the budget raised to ${money(raised)}`);
    }
  }
  const onlyCity = filters.city ? { city: filters.city } : {};
  if (filters.city && Object.keys(current).length > 1) {
    steps.push({ filters: onlyCity, note: "ignoring everything except the city" });
  }
  // Keep the last (widest) step when there are many, so a heavily filtered search can still reach "city only".
  return steps.length > 8 ? [...steps.slice(0, 7), steps.at(-1)!] : steps;
}

/** The closing invitation after a page of homes with nothing left to ask. */
export const GENERIC_INVITATION = 'Tell me what to change, say "#2" for details, "what sold here" for recent sales, or ask "how\'s the market there" for the numbers.';

function nextInvitation(
  session: UserSession,
  filters: Partial<PropertyFilters>,
  justAnswered: QuestionSlot | undefined,
): { text: string; slot: QuestionSlot | null; changes: Partial<UserSession> } {
  const hasBudget = filters.maxPrice != null || filters.minPrice != null || session.noMaxPrice;
  if (justAnswered === "budget" && !filters.beds) {
    return { text: QUESTIONS.beds, slot: null, changes: {} };
  }
  if (!hasBudget && !session.budgetAsked) {
    return { text: QUESTIONS.budget, slot: "budget", changes: { budgetAsked: true } };
  }
  if (!filters.type && !session.typeAsked) {
    return { text: QUESTIONS.type, slot: "type", changes: { typeAsked: true } };
  }
  return {
    text: GENERIC_INVITATION,
    slot: null,
    changes: {},
  };
}

/** Listings whose HOA status is confirmed vs. those with no HOA information. */
export function splitByHoa(listings: ActiveListing[], cap: number): { confirmed: ActiveListing[]; unknown: ActiveListing[] } {
  const confirmed: ActiveListing[] = [];
  const unknown: ActiveListing[] = [];
  for (const l of listings) {
    if (l.hasHoa === false || (l.hoa != null && l.hoa <= cap)) confirmed.push(l);
    else unknown.push(l);
  }
  return { confirmed, unknown };
}

export interface PropertySearchOptions {
  search?: SearchFn;
  asOf?: () => Promise<string | null>;
  cities?: (filters: Partial<PropertyFilters>, limit?: number) => Promise<CityListingCount[]>;
  /** Page to fetch; 1 starts a new result set. */
  page?: number;
  webGrid?: boolean;
  exact?: boolean;
  /** Notes to prepend, such as refinements that were applied. */
  notes?: string[];
  /** Active listings statewide and in a city; when given, a city with none pivots to its sales (ADR-0007). */
  coverage?: (city: string | null) => Promise<ListingCoverage>;
  /** Sold-homes data, for the pivot and for sold searches. */
  sold?: SoldDeps;
  /** "sold" runs the sold-homes search (a sold focus being paged or refined). */
  status?: "active" | "sold";
  windowMonths?: number;
  similar?: SoldHomesOptions["similar"];
  /** The latest earlier sale of shown listings, for "Last sold ..." notes. */
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
  /** Active listings by id, for "listed again" notes on sales. */
  activeByIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
}

function soldOptions(options: PropertySearchOptions, extra: Partial<SoldHomesOptions> = {}): SoldHomesOptions {
  return {
    ...(options.sold ? { sold: options.sold } : {}),
    webGrid: options.webGrid,
    exact: options.exact,
    ...(options.page ? { page: options.page } : {}),
    ...(options.notes ? { notes: options.notes } : {}),
    ...(options.windowMonths ? { windowMonths: options.windowMonths } : {}),
    ...(options.similar ? { similar: options.similar } : {}),
    ...(options.activeByIds ? { activeByIds: options.activeByIds } : {}),
    ...extra,
  };
}

function unsupportedNote(interp: Interpretation): string | null {
  const items = (interp.unsupported ?? []).filter((i) => i !== "rentals");
  const rental = interp.transaction === "rent";
  const parts: string[] = [];
  if (rental) parts.push("I only cover homes for sale in California, so I can't search rentals; I'll show homes to buy and leave any monthly rent figure aside");
  if (items.length) parts.push(`I can't verify ${items.join(" or ")} from the listing data, so check that with the listing agent`);
  return parts.length ? parts.join(". ") : null;
}

/** Every remembered filter set to null, plus the question flags, for a search that starts over. */
export function clearedFilters(): Partial<UserSession> {
  const cleared: Partial<UserSession> = { noMaxPrice: false, budgetAsked: false, typeAsked: false };
  for (const field of FILTER_FIELDS) Object.assign(cleared, { [field]: null });
  return cleared;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** How a bare price was read (D99), for every search that applies it: listings, sales, descriptions. */
export function statedPriceNote(interp: Pick<Interpretation, "priceMeaning" | "filters">): string | null {
  if (interp.priceMeaning !== "stated" || interp.filters.priceTarget == null) return null;
  const target = interp.filters.priceTarget;
  const band = priceBand(target);
  return `reading ${money(target)} as around ${money(target)} (${money(band.minPrice)}-${money(band.maxPrice)})${statedPriceAsk(target)}`;
}

const statedPriceAsk = (target: number) => `; say "up to ${shortMoney(target)}" for a ceiling or "exactly ${shortMoney(target)}"`;

/** A sales-only flag's note ends in this typed ask (listings and descriptions alike). */
export const SOLD_ONLY_ASK = '; say "homes that sold" to filter sales on it';

/**
 * UI formatting F5 (D179): the typed asks inside a reply's notes, as hints the web replaces with buttons: how a bare
 * price was read, and a flag only sales have. Each is offered only when its words are in the reply.
 */
export function noteHints(interp: Pick<Interpretation, "priceMeaning" | "filters">, reply: string): Array<{ text: string; actions: ReplyAction[] }> {
  const hints: Array<{ text: string; actions: ReplyAction[] }> = [];
  const target = interp.priceMeaning === "stated" ? interp.filters.priceTarget : undefined;
  if (target != null && reply.includes(statedPriceAsk(target))) {
    const short = shortMoney(target);
    hints.push({ text: statedPriceAsk(target), actions: [{ label: `Up to ${short}`, message: `up to ${short}` }, { label: `Exactly ${short}`, message: `exactly ${short}` }] });
  }
  if (reply.includes(SOLD_ONLY_ASK)) hints.push({ text: SOLD_ONLY_ASK, actions: [{ label: "Homes that sold", message: "homes that sold" }] });
  return hints;
}

export async function propertySearchAgent(
  session: UserSession,
  interp: Interpretation,
  options: PropertySearchOptions = {},
): Promise<AgentReply> {
  if (options.status === "sold" || interp.intent === "sold_search") {
    const priceNote = statedPriceNote(interp);
    return soldHomesAgent(session, interp, soldOptions(priceNote ? { ...options, notes: [...(options.notes ?? []), priceNote] } : options));
  }
  const search = options.search ?? searchActiveListings;
  const asOf = options.asOf ?? getListingsAsOf;
  const page = options.page ?? 1;
  const limit = options.webGrid ? 4 : WHATSAPP_MAX_CARDS;
  // A new search in another city starts from this message's filters, not the old search's.
  const reset: Partial<UserSession> = interp.freshSearch ? clearedFilters() : {};
  const base: UserSession = { ...session, ...reset };
  const changes: Partial<UserSession> = { ...reset, ...mergeFilters(base, interp) };
  const merged: UserSession = { ...base, ...changes };
  // Waterfront and basement exist only on sales: remembered for "homes that sold", never claimed for homes for sale.
  const { waterfront: soldOnlyWaterfront, basement: soldOnlyBasement, ...filters } = currentFilters(merged);
  const notes = [...(options.notes ?? [])];
  if (interp.monthlyBudget != null && interp.filters.maxPrice == null && changes.maxPrice) {
    notes.push(
      `treating ${money(interp.monthlyBudget)} a month as roughly ${money(changes.maxPrice)} purchase price (an estimate: 20% down, 6.5% over 30 years, taxes and insurance included); give me a price instead if you prefer`,
    );
  }
  const priceNote = statedPriceNote(interp);
  if (priceNote) notes.push(priceNote);
  const unsupported = unsupportedNote(interp);
  if (unsupported) notes.push(unsupported);
  const soldOnly = [soldOnlyWaterfront ? "waterfront" : null, soldOnlyBasement ? "basement" : null].filter(Boolean);
  if (soldOnly.length) notes.push(`the listing feed has no ${soldOnly.join(" or ")} flag, so I can't apply that to homes for sale${SOLD_ONLY_ASK}`);
  if (interp.transaction === "buy" && !unsupported) notes.push("got it, you're buying");

  // A place this message names but the data does not know is asked about, even with another city remembered:
  // "homes in Pasenda" after an Irvine search is not a request to search Irvine again.
  if (interp.unknownCity && !interp.filters.city) {
    const { raw, suggestions } = interp.unknownCity;
    const reply =
      suggestions.length === 1
        ? `I don't have listings for "${raw}". Did you mean ${suggestions[0]}?`
        : suggestions.length > 1
          ? `I don't have listings for "${raw}". Did you mean one of: ${suggestions.join(", ")}?`
          : `I don't have listings for "${raw}". Which California city should I search?`;
    return { reply, summary: `unknown city ${raw}`, provenance: [], pendingQuestion: "city", sessionChanges: changes };
  }

  if (interp.discoverCities) {
    return discoverCities(filters, options);
  }

  if (!filters.city && !filters.schoolDistrict) {
    const repeated = session.discourse.pendingQuestion?.slot === "city" && !interp.answersQuestion;
    const reply = repeated ? REPHRASED_QUESTIONS.city : QUESTIONS.city;
    return { reply, summary: "asked for a city", provenance: [], pendingQuestion: "city", sessionChanges: changes };
  }

  // A city with no active listings: say so and show what sold there, instead of asking for a budget (ADR-0007).
  const pivotToSold = async (): Promise<AgentReply | null> => {
    if (options.exact || !options.coverage || !filters.city || page !== 1) return null;
    const coverage = await options.coverage(filters.city);
    if (coverage.inCity > 0) return null;
    const soldInterp: Interpretation = { ...interp, intent: "sold_search", filters: {}, noMaxPrice: false, monthlyBudget: null };
    return soldHomesAgent(merged, soldInterp, soldOptions(options, { notes, baseChanges: changes, pivot: { statewide: coverage.statewide, asOf: await asOf() } }));
  };

  // A bare city ("need a house in Pasadena"): one question that is easy to skip.
  const onlyCity = Boolean(filters.city) && Object.keys(filters).length === 1 && !merged.noMaxPrice;
  if (onlyCity && page === 1) {
    const pivot = await pivotToSold();
    if (pivot) return pivot;
  }
  if (onlyCity && page === 1 && !base.budgetAsked && !interp.answersQuestion && !interp.declinedQuestion && !options.notes?.length) {
    return {
      reply: `${notes.length ? `${capitalize(notes.join(". "))}.\n\n` : ""}${budgetQuestionFor(filters.city ?? "")}`,
      summary: `asked for a budget in ${filters.city}`,
      provenance: [],
      pendingQuestion: "budget",
      sessionChanges: { ...changes, budgetAsked: true },
      followUp: budgetFollowUp(),
    };
  }

  let { listings } = await search(filters, { page, limit });
  let effective = filters;
  let relaxedNote: string | null = null;

  if (listings.length === 0 && page === 1 && !onlyCity) {
    // Loosening filters cannot help in a city with no listings at all.
    const pivot = await pivotToSold();
    if (pivot) return pivot;
  }
  if (!options.exact && listings.length === 0 && page === 1) {
    for (const step of relaxationSteps(filters)) {
      const attempt = await search(step.filters, { page: 1, limit });
      if (attempt.listings.length > 0) {
        listings = attempt.listings;
        effective = step.filters;
        relaxedNote = step.note;
        break;
      }
    }
  }

  const summary = describeFilters(filters);
  const dataAsOf = await asOf();
  const provenance = [
    `Active listings from the MLS listing feed matching: ${summary}. Prices are asking prices, not sale prices.`,
    `Sorted by asking price, lowest first; at most ${limit} per page${dataAsOf ? `; listing feed last updated ${dataAsOf}` : ""}.`,
    ...(relaxedNote ? [`Nothing matched exactly, so the results are ${relaxedNote}.`] : []),
  ];

  if (listings.length === 0) {
    const reply = options.webGrid
      ? page > 1
        ? `That's everything I have for ${summary}.\n\n${listingsSourceLine(dataAsOf)}`
        : `I couldn't find any active listings for ${summary}, ${options.exact ? "with these filters" : "even after loosening the requirements"}. ${options.exact ? "Choose another property type below, or try another city or budget." : "Try a nearby city or fewer requirements."}\n\n${listingsSourceLine(dataAsOf)}`
      : page > 1
        ? `That's everything I have for ${summary}. Say "reset" to start a new search, or change a requirement.`
        : `I couldn't find any active listings for ${summary}, ${options.exact ? "with these filters" : "even after loosening the requirements"}. Try a nearby city${filters.maxPrice != null ? ', or say "no max" to search every price' : " or fewer requirements"}.`;
    return {
      reply,
      summary: `no results for ${summary}`,
      results: [],
      provenance,
      pendingQuestion: null,
      sessionChanges: { ...changes, page, lastResults: [] },
    };
  }

  if (relaxedNote?.startsWith("ignoring")) listings = listings.slice(0, 3);
  const heading = relaxedNote
    ? `Nothing matched ${summary}${/\bexactly\b/.test(summary) ? "" : " exactly"}. Here's the closest, ${relaxedNote} (asking prices):`
    : page > 1
      ? `More ${summary} (page ${page}, asking prices):`
      : `Here's what I found for ${summary} (asking prices):`;

  const sales = options.lastSales ? await options.lastSales(listings.map((l) => l.listingId)) : new Map<string, LastSale>();
  const cardNotes = new Map([...sales].flatMap(([id, sale]) => {
    const listing = listings.find((l) => l.listingId === id);
    return listing ? [[id, lastSaleNote(sale, listing)] as const] : [];
  }));
  let body: string;
  let hoaNote: string | null = null;
  if (filters.maxHoa != null && !relaxedNote) {
    const { confirmed, unknown } = splitByHoa(listings, filters.maxHoa);
    const what = filters.maxHoa === 0 ? "no HOA" : "an HOA within the cap";
    hoaNote =
      unknown.length === 0
        ? `All ${listings.length} report ${what}.`
        : `${confirmed.length} ${confirmed.length === 1 ? "reports" : "report"} ${what}; ${unknown.length} ${unknown.length === 1 ? "has" : "have"} no HOA information, so I've listed ${unknown.length === 1 ? "it" : "them"} separately for verification.`;
    body = [
      confirmed.length ? formatListingsForWhatsApp(confirmed, { notes: cardNotes }) : null,
      unknown.length ? `HOA not reported (verify with the agent):\n\n${formatListingsForWhatsApp(unknown, { notes: cardNotes })}` : null,
    ]
      .filter(Boolean)
      .join("\n\n");
  } else {
    body = formatListingsForWhatsApp(listings, { notes: cardNotes });
  }

  const invitation = page === 1 && !relaxedNote ? nextInvitation(merged, filters, interp.answersQuestion) : { text: "", slot: null, changes: {} };
  // D139: questions stay in the reply; the generic invitation and paging are the closing follow-up.
  const morePages = listings.length === limit;
  const generic = invitation.slot === null && invitation.text === GENERIC_INVITATION;
  const webTypeQuestion = Boolean(options.webGrid && invitation.slot === "type");
  const invitationText = options.webGrid && invitation.text === QUESTIONS.beds ? "Any minimum number of bedrooms?" : invitation.text;
  const footer = [morePages ? "" : "That's all of them.", generic || webTypeQuestion ? "" : invitationText].filter(Boolean).join(" ");
  // Review F9: the bedrooms question already says "or say more for the next page"; the line is not repeated.
  const pagingInQuestion = /say "more"/i.test(invitation.text) && !generic;
  const hint = [morePages && !pagingInQuestion ? 'Reply "more" for the next page.' : "", generic ? invitation.text : ""].filter(Boolean).join(" ");
  const closing = hint
    ? followUp(hint, [
        ...(morePages && !pagingInQuestion ? [{ label: "More homes", message: "more" }] : []),
        ...(generic ? [{ label: "Recent sales here", message: "what sold here" }, { label: "Market summary", message: "how's the market there" }] : []),
      ])
    : undefined;
  // F5 (D179): the budget question under the homes keeps its sentence on WhatsApp; the web answers it with buttons.
  const next = invitation.slot === "budget" ? budgetFollowUp(closing) : closing;
  const prefix = notes.length ? `${capitalize(notes.join(". "))}.\n\n` : "";

  const focus: Focus = {
    kind: "listings",
    mode: "search",
    query: interp.resolvedText,
    filters: effective,
    ...(filters.city ? { city: filters.city } : {}),
    itemIds: listings.map((l) => l.listingId),
    page,
  };

  return {
    reply: [`${prefix}${heading}`, hoaNote, body, footer, listingsSourceLine(dataAsOf)].filter(Boolean).join("\n\n"),
    summary: `showed ${listings.length} listings for ${describeFilters(effective)} (page ${page})`,
    results: listings,
    focus,
    provenance,
    pendingQuestion: webTypeQuestion ? null : invitation.slot,
    sessionChanges: { ...changes, ...invitation.changes, page, lastResults: listings },
    ...(next ? { followUp: next } : {}),
  };
}

/** "Which cities have homes under $3M?": the cities that do, busiest first, with their asking-price range. */
async function discoverCities(filters: Partial<PropertyFilters>, options: PropertySearchOptions): Promise<AgentReply> {
  const { city: _ignored, ...statewide } = filters;
  void _ignored;
  const rows = await (options.cities ?? listCitiesWithListings)(statewide, 10);
  const asOf = await (options.asOf ?? getListingsAsOf)();
  const what = describeFilters(statewide);
  if (!rows.length) {
    return {
      reply: `No California city has active listings matching ${what}. Loosen a requirement or say "no max".`, summary: `no cities for ${what}`, provenance: [], pendingQuestion: null,
      // F5 review: on the web the typed "no max" is a button when there is a price to drop, and otherwise just leaves.
      followUp: withInlineHint(undefined, { text: ' or say "no max"' }, filters.maxPrice != null ? [{ label: "No price limit", message: "no max" }] : []),
    };
  }
  const lines = rows.map((r) => `• ${r.city}: ${r.count} ${r.count === 1 ? "listing" : "listings"}, asking ${r.minPrice === r.maxPrice ? money(r.minPrice) : `${money(r.minPrice)} to ${money(r.maxPrice)}`}`);
  const total = rows.reduce((n, r) => n + r.count, 0);
  return {
    reply: [
      `Cities with active listings matching ${what} (top ${rows.length}, ${total} listings):`,
      lines.join("\n"),
      'Tell me a city ("homes in Walnut") to see them, or add a requirement to narrow the list.',
      listingsSourceLine(asOf),
    ].join("\n\n"),
    summary: `listed ${rows.length} cities with ${what}`,
    provenance: [`Active listings grouped by city for ${what}; cities ordered by listing count, then lowest asking price. The sample feed has 100 active listings statewide.`],
    pendingQuestion: "city",
    sessionChanges: { ...statewide, city: null },
  };
}
