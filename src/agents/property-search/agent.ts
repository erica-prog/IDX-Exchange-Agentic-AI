// Structured listing search with the "answer first, ask at most one question"
// policy: a request with a city and any other constraint is searched at once;
// a bare city gets one question (budget) that is easy to skip.

import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import { getListingsAsOf, listCitiesWithListings, searchActiveListings, type ActiveListing, type CityListingCount, type SearchOptions, type SearchResult } from "../../data/listings.js";
import type { Focus, PendingConfirmation, UserSession } from "../../memory/session.js";
import type { Interpretation, QuestionSlot, Refinement } from "../../nlu/interpretation.js";
import type { PropertyFilters } from "../../nlu/property-filters.js";
import { formatListingsForWhatsApp, listingsSourceLine } from "../../presentation/property-cards.js";

export type SearchFn = (filters: Partial<PropertyFilters>, options: SearchOptions) => Promise<SearchResult>;

export interface AgentReply {
  reply: string;
  /** One-line record of what happened, kept in the session's turn summaries. */
  summary: string;
  results?: ActiveListing[];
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

export const QUESTIONS = {
  city: 'Which city should I search? (for example "Pasadena", or describe the home you want)',
  budget: 'What price range should I search? Give a maximum purchase price ("under $800k"), a monthly housing budget ("$3,500 a month"), or say "show me" to see a few options first.',
  type: 'Any preference on type: condo, townhome, or single family? (or "no preference")',
  beds: 'Any minimum number of bedrooms? Or say "more" for the next page.',
} as const;

export function budgetQuestionFor(city: string): string {
  return `What price range should I search in ${city}? Give a maximum purchase price ("under $800k"), a monthly housing budget ("$3,500 a month"), or say "show me" to see a few options first.`;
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
};

// Rough affordability used only to turn "$3,000 a month" into a search cap:
// 20% down, 6.5% over 30 years, plus about 1.5% of the price per year for
// taxes and insurance. Stated in the reply as an estimate.
const MONTHLY_PAYMENT_PER_DOLLAR = 0.8 * 0.0063207 + 0.015 / 12;

export function estimatePriceFromMonthly(monthly: number): number {
  return Math.max(50_000, Math.round(monthly / MONTHLY_PAYMENT_PER_DOLLAR / 10_000) * 10_000);
}

export function money(value: number): string {
  return `$${value.toLocaleString("en-US")}`;
}

function describePrice(filters: Partial<PropertyFilters>): string | null {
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

export function describeFilters(filters: Partial<PropertyFilters>): string {
  const subject = [
    filters.type ? TYPE_LABELS[filters.type] ?? filters.type : "homes",
    filters.city ? `in ${filters.city}` : null,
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

/** Progressively looser versions of the filters, least important constraint first. */
export function relaxationSteps(filters: Partial<PropertyFilters>): RelaxStep[] {
  const steps: RelaxStep[] = [];
  let current = { ...filters };
  const drop = (field: keyof PropertyFilters, note: string) => {
    if (current[field] == null) return;
    current = { ...current };
    delete current[field];
    steps.push({ filters: current, note });
  };
  drop("maxDaysOnMarket", "including older listings");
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
    steps.push({ filters: current, note: `with ${current.beds}+ beds` });
  }
  drop("type", "across all property types");
  const cap = current.maxPrice;
  if (cap) {
    for (const factor of [1.15, 1.3]) {
      const raised = Math.ceil((cap * factor) / 10_000) * 10_000;
      current = { ...current, maxPrice: raised };
      steps.push({ filters: current, note: `with the budget raised to ${money(raised)}` });
    }
  }
  const onlyCity = filters.city ? { city: filters.city } : {};
  if (filters.city && Object.keys(current).length > 1) {
    steps.push({ filters: onlyCity, note: "ignoring everything except the city" });
  }
  return steps.slice(0, 8);
}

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
    text: 'Tell me what to change, say "#2" for details, or ask "how\'s the market there" for the numbers.',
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
  /** Notes to prepend, such as refinements that were applied. */
  notes?: string[];
}

function unsupportedNote(interp: Interpretation): string | null {
  const items = (interp.unsupported ?? []).filter((i) => i !== "rentals");
  const rental = interp.transaction === "rent";
  const parts: string[] = [];
  if (rental) parts.push("I only cover homes for sale in California, so I can't search rentals; I'll show homes to buy and leave any monthly rent figure aside");
  if (items.length) parts.push(`I can't verify ${items.join(" or ")} from the listing data, so check that with the listing agent`);
  return parts.length ? parts.join(". ") : null;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export async function propertySearchAgent(
  session: UserSession,
  interp: Interpretation,
  options: PropertySearchOptions = {},
): Promise<AgentReply> {
  const search = options.search ?? searchActiveListings;
  const asOf = options.asOf ?? getListingsAsOf;
  const page = options.page ?? 1;
  const changes = mergeFilters(session, interp);
  const merged: UserSession = { ...session, ...changes };
  const filters = currentFilters(merged);
  const notes = [...(options.notes ?? [])];
  if (interp.monthlyBudget != null && interp.filters.maxPrice == null && changes.maxPrice) {
    notes.push(
      `treating ${money(interp.monthlyBudget)} a month as roughly ${money(changes.maxPrice)} purchase price (an estimate: 20% down, 6.5% over 30 years, taxes and insurance included); give me a price instead if you prefer`,
    );
  }
  const unsupported = unsupportedNote(interp);
  if (unsupported) notes.push(unsupported);
  if (interp.transaction === "buy" && !unsupported) notes.push("got it, you're buying");

  if (interp.unknownCity && !filters.city) {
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

  if (!filters.city) {
    const repeated = session.discourse.pendingQuestion?.slot === "city" && !interp.answersQuestion;
    const reply = repeated ? REPHRASED_QUESTIONS.city : QUESTIONS.city;
    return { reply, summary: "asked for a city", provenance: [], pendingQuestion: "city", sessionChanges: changes };
  }

  // A bare city ("need a house in Pasadena"): one question that is easy to skip.
  const onlyCity = Object.keys(filters).length === 1 && !merged.noMaxPrice;
  if (onlyCity && page === 1 && !session.budgetAsked && !interp.answersQuestion && !interp.declinedQuestion && !options.notes?.length) {
    return {
      reply: `${notes.length ? `${capitalize(notes.join(". "))}.\n\n` : ""}${budgetQuestionFor(filters.city)}`,
      summary: `asked for a budget in ${filters.city}`,
      provenance: [],
      pendingQuestion: "budget",
      sessionChanges: { ...changes, budgetAsked: true },
    };
  }

  let { listings } = await search(filters, { page, limit: WHATSAPP_MAX_CARDS });
  let effective = filters;
  let relaxedNote: string | null = null;

  if (listings.length === 0 && page === 1) {
    for (const step of relaxationSteps(filters)) {
      const attempt = await search(step.filters, { page: 1, limit: WHATSAPP_MAX_CARDS });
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
    `Active listings from rets_property matching: ${summary}. Prices are asking prices, not sale prices.`,
    `Sorted by asking price, lowest first; at most 5 per page${dataAsOf ? `; listing feed last updated ${dataAsOf}` : ""}.`,
    ...(relaxedNote ? [`Nothing matched exactly, so the results are ${relaxedNote}.`] : []),
  ];

  if (listings.length === 0) {
    const reply =
      page > 1
        ? `That's everything I have for ${summary}. Say "reset" to start a new search, or change a requirement.`
        : `I couldn't find any active listings for ${summary}, even after loosening the requirements. Try a nearby city, or say "no max" to search every price.`;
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
    ? `Nothing matched ${summary} exactly. Here's the closest, ${relaxedNote} (asking prices):`
    : page > 1
      ? `More ${summary} (page ${page}, asking prices):`
      : `Here's what I found for ${summary} (asking prices):`;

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
      confirmed.length ? formatListingsForWhatsApp(confirmed) : null,
      unknown.length ? `HOA not reported (verify with the agent):\n\n${formatListingsForWhatsApp(unknown)}` : null,
    ]
      .filter(Boolean)
      .join("\n\n");
  } else {
    body = formatListingsForWhatsApp(listings);
  }

  const invitation = page === 1 && !relaxedNote ? nextInvitation(merged, filters, interp.answersQuestion) : { text: "", slot: null, changes: {} };
  const paging = listings.length === WHATSAPP_MAX_CARDS ? 'Reply "more" for the next page.' : "That's all of them.";
  const footer = [paging, invitation.text].filter(Boolean).join(" ");
  const prefix = notes.length ? `${capitalize(notes.join(". "))}.\n\n` : "";

  const focus: Focus = {
    kind: "listings",
    mode: "search",
    query: interp.resolvedText,
    filters: effective,
    city: filters.city,
    itemIds: listings.map((l) => l.listingId),
    page,
  };

  return {
    reply: [`${prefix}${heading}`, hoaNote, body, footer, listingsSourceLine(dataAsOf)].filter(Boolean).join("\n\n"),
    summary: `showed ${listings.length} listings for ${describeFilters(effective)} (page ${page})`,
    results: listings,
    focus,
    provenance,
    pendingQuestion: invitation.slot,
    sessionChanges: { ...changes, ...invitation.changes, page, lastResults: listings },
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
    return { reply: `No California city has active listings matching ${what}. Loosen a requirement or say "no max".`, summary: `no cities for ${what}`, provenance: [], pendingQuestion: null };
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
