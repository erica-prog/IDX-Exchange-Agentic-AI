// Sold homes as homes (ADR-0007, D10-B): the same filter vocabulary as the
// active search, a time window the data can honour, numbered cards that "#2",
// "more", and "more like #2" follow. Sale prices only: one list, one kind of price.

import { followUp, withInlineHint } from "../../presentation/follow-up.js";
import { WHATSAPP_MAX_CARDS } from "../../channels/whatsapp/format.js";
import type { ActiveListing } from "../../data/listings.js";
import { getSoldHomeDetails, getSoldHomesByIds, searchSoldHomes, type LastSale, type SoldHome, type SoldHomeDetails, type SoldSearchFn } from "../../data/sold-homes.js";
import { getSoldDataFrom, getSoldDataThrough, resolveSoldWindow, type MarketWindow } from "../../data/sold.js";
import type { Focus, UserSession } from "../../memory/session.js";
import type { Interpretation } from "../../nlu/interpretation.js";
import type { PropertyFilters } from "../../nlu/property-filters.js";
import { formatDateLabel, formatListingsForWhatsApp, relistedNote, soldSourceLine } from "../../presentation/property-cards.js";
import { clearedFilters, currentFilters, describeFilters, mergeFilters, relaxationSteps, splitByHoa, type AgentReply } from "./agent.js";

export const DEFAULT_SOLD_WINDOW_MONTHS = 12;

/** Data access for sold homes; the orchestrator supplies real implementations and tests supply stubs. */
export interface SoldDeps {
  search?: SoldSearchFn;
  byIds?: (ids: readonly string[]) => Promise<SoldHome[]>;
  details?: (id: string) => Promise<SoldHomeDetails | null>;
  dataThrough?: () => Promise<string>;
  /** The earliest real close date; windows are cut to it so no reply claims more months than the data holds. */
  dataFrom?: () => Promise<string>;
}

export interface SoldHomesOptions {
  sold?: SoldDeps;
  page?: number;
  webGrid?: boolean;
  exact?: boolean;
  notes?: string[];
  /** The window a previous page used ("more" keeps it). */
  windowMonths?: number;
  /** The city has no active listings: say so before the sales (the Pasadena case). */
  pivot?: { statewide: number; asOf: string | null };
  /** "Similar sales to #2": the seed's label, size band, and the seed itself to leave out. */
  similar?: { label: string; sqftRange?: [number, number]; excludeKeys: number[] };
  /** Session fields the caller already changed (a fresh search's cleared filters). */
  baseChanges?: Partial<UserSession>;
  /** Active listings by id, for "still in the feed" notes on sales whose home is listed. */
  activeByIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Sold filters: listing age ("listed in the last two weeks") has no meaning for a sale. */
function soldFilters(filters: Partial<PropertyFilters>): Partial<PropertyFilters> {
  const { maxDaysOnMarket: _age, ...rest } = filters;
  void _age;
  return rest;
}

function span(window: MarketWindow): string {
  return `${formatDateLabel(window.start)} to ${formatDateLabel(window.end)}`;
}

/**
 * The window in words, never claiming more than the data holds:
 * "closed in the last 3 months (May 14 to Aug 14, 2026)", "closed in June (Jun 1 to Jun 30, 2026)",
 * or, when the request reaches past the data, "closed Mar 31 to Aug 14, 2026 (every sale I have)".
 */
export function describeWindow(resolved: { window: MarketWindow; clamped: boolean; named: string | null }, requestedMonths: number): string {
  const { window, clamped, named } = resolved;
  if (named) return `closed ${named} (${span(window)}${clamped ? ", as far as my sales go" : ""})`;
  if (clamped) return `closed ${span(window)} (every sale I have)`;
  return `closed in the last ${requestedMonths} months (${span(window)})`;
}

interface SoldStep {
  filters: Partial<PropertyFilters>;
  months: number;
  note: string;
}

/** Filters relax first (cumulative, as for active listings); the window widens last. */
function soldRelaxation(filters: Partial<PropertyFilters>, months: number): SoldStep[] {
  const steps: SoldStep[] = relaxationSteps(filters).map((s) => ({ filters: s.filters, months, note: s.note }));
  if (months < DEFAULT_SOLD_WINDOW_MONTHS) {
    const widest = steps.at(-1)?.filters ?? filters;
    const last = steps.at(-1)?.note;
    steps.push({ filters: widest, months: DEFAULT_SOLD_WINDOW_MONTHS, note: `${last ? `${last}, ` : ""}over every sale I have` });
  }
  return steps;
}

/** The similar-sales band in words, naming only the parts the seed supplied. */
function describeSimilar(filters: Partial<PropertyFilters>, similar: NonNullable<SoldHomesOptions["similar"]>): string {
  const parts = [
    filters.city ? `in ${filters.city}` : null,
    filters.type ? `same type (${describeFilters({ type: filters.type })})` : "any type",
    filters.beds != null && filters.maxBeds != null ? `${filters.beds}-${filters.maxBeds} beds` : null,
    similar.sqftRange ? `about ${similar.sqftRange[0].toLocaleString("en-US")}-${similar.sqftRange[1].toLocaleString("en-US")} sqft` : null,
    // A cap the user added to the comparison ("under 1m") is named, so the heading never claims less than it applied.
    filters.minPrice || filters.maxPrice ? describeFilters({ minPrice: filters.minPrice, maxPrice: filters.maxPrice, maxPriceExclusive: filters.maxPriceExclusive }).replace(/^homes, /, "") : null,
  ].filter(Boolean);
  return parts.join(", ");
}

const NO_SALES_HINT = 'Try a nearby city or say "how\'s the market there" for the citywide numbers.';

export async function soldHomesAgent(session: UserSession, interp: Interpretation, options: SoldHomesOptions = {}): Promise<AgentReply> {
  const deps = options.sold ?? {};
  const search = deps.search ?? searchSoldHomes;
  const page = options.page ?? 1;
  const limit = options.webGrid ? 4 : WHATSAPP_MAX_CARDS;
  // A new search in another city starts from this message's filters; "similar sales" uses the seed's for this reply only.
  const reset: Partial<UserSession> = interp.freshSearch && !options.similar ? clearedFilters() : {};
  const base: UserSession = { ...session, ...reset };
  const changes: Partial<UserSession> = options.similar ? {} : { ...reset, ...(options.baseChanges ?? {}), ...mergeFilters(base, interp) };
  const merged: UserSession = { ...base, ...changes };
  const filters = soldFilters(options.similar ? interp.filters : currentFilters(merged));
  // "Sold homes there" after a market snapshot: the snapshot's city.
  const focusCity = session.discourse.focus?.kind === "market" || session.discourse.focus?.kind === "comps" ? session.discourse.focus.city : undefined;
  if (!filters.city && !filters.schoolDistrict && focusCity && !options.similar) {
    filters.city = focusCity;
    changes.city = focusCity;
  }

  if (interp.unknownCity && !filters.city) {
    const { raw, suggestions } = interp.unknownCity;
    const reply =
      suggestions.length === 1
        ? `I don't have sales for "${raw}". Did you mean ${suggestions[0]}?`
        : suggestions.length > 1
          ? `I don't have sales for "${raw}". Did you mean one of: ${suggestions.join(", ")}?`
          : `I don't have sales for "${raw}". Which California city's sales should I show?`;
    return { reply, summary: `unknown city ${raw}`, provenance: [], pendingQuestion: "sold_city", sessionChanges: changes };
  }
  if (!filters.city && !filters.schoolDistrict) {
    return {
      reply: 'Which city\'s sales should I show? For example "3 bed homes that sold in Pasadena under $1.5M".',
      summary: "asked which city's sales to show",
      provenance: [],
      pendingQuestion: "sold_city",
      sessionChanges: changes,
    };
  }

  const months = interp.soldWindow?.months ?? options.windowMonths ?? DEFAULT_SOLD_WINDOW_MONTHS;
  const [dataThrough, dataFrom] = await Promise.all([(deps.dataThrough ?? getSoldDataThrough)(), (deps.dataFrom ?? getSoldDataFrom)()]);
  const requested = resolveSoldWindow({ months, ...(interp.soldWindow?.label ? { label: interp.soldWindow.label } : {}) }, dataThrough, dataFrom);
  const searchOptions = { page, limit, ...(options.similar?.sqftRange ? { sqftRange: options.similar.sqftRange } : {}), ...(options.similar ? { excludeKeys: options.similar.excludeKeys } : {}) };

  let { homes } = await search(filters, requested.window, searchOptions);
  let effective = filters;
  let resolved = requested;
  let effectiveMonths = months;
  let relaxedNote: string | null = null;
  if (!options.exact && homes.length === 0 && page === 1) {
    for (const step of soldRelaxation(filters, months)) {
      const stepWindow = step.months === months ? requested : resolveSoldWindow({ months: step.months }, dataThrough, dataFrom);
      const attempt = await search(step.filters, stepWindow.window, { ...searchOptions, page: 1 });
      if (attempt.homes.length) {
        homes = attempt.homes;
        effective = step.filters;
        resolved = stepWindow;
        effectiveMonths = step.months;
        relaxedNote = step.note;
        break;
      }
    }
  }

  const window = resolved.window;
  const windowText = describeWindow(resolved, effectiveMonths);
  const summary = options.similar ? describeSimilar(filters, options.similar) : describeFilters(filters);
  const notes = [...(options.notes ?? [])];
  const prefix = notes.length ? `${capitalize(notes.join(". "))}.\n\n` : "";
  const pivotLine = options.pivot
    ? `Nothing is for sale in ${filters.city} in this feed: it has ${options.pivot.statewide} active ${options.pivot.statewide === 1 ? "listing" : "listings"} statewide${options.pivot.asOf ? `, as of ${formatDateLabel(options.pivot.asOf)}` : ""}.`
    : null;
  const provenance = [
    `Closed residential sales matching ${summary}, ${window.start} to ${window.end}, newest first; a home that sold more than once shows its latest sale. Prices are sale prices, not asking prices.`,
    ...(options.similar ? [`Similar to ${options.similar.label}: ${describeSimilar(filters, options.similar)}, newest first; not a valuation.`] : []),
    ...(relaxedNote ? [`Nothing matched exactly, so the results are ${relaxedNote}.`] : []),
  ];

  if (homes.length === 0) {
    const none =
      page > 1
        ? `That's every sale I have for ${summary} (${windowText}).`
        : options.webGrid && options.exact
          ? `I found no sales matching ${summary} (${windowText}) with these filters. Choose another property type below, or ask for the citywide numbers.`
          : `I found no sales matching ${summary} (${windowText}), ${options.exact ? "with these filters" : "even after loosening the requirements"}.${options.pivot ? "" : ` ${NO_SALES_HINT}`}`;
    return {
      // The notes (how a price was read, what was dropped) apply to an empty answer too.
      reply: [`${prefix}${[pivotLine, none].filter(Boolean).join(" ")}`, options.webGrid ? soldSourceLine(dataThrough, windowText) : null].filter(Boolean).join("\n\n"),
      summary: `no sold homes for ${summary}`,
      results: [],
      provenance,
      pendingQuestion: null,
      sessionChanges: { ...changes, page, lastResults: [] },
      // F5 (D179): on the web the citywide numbers are a button.
      ...(none.endsWith(NO_SALES_HINT) ? { followUp: withInlineHint(undefined, { text: NO_SALES_HINT, web: "Try a nearby city, or see the citywide numbers." }, [{ label: "Market summary", message: "how's the market there" }]) } : {}),
    };
  }

  const heading = relaxedNote
    ? `No sales matched ${options.similar ? `sales similar to ${options.similar.label} (${summary})` : summary}, ${windowText}. Here are the closest, ${relaxedNote} (sale prices):`
    : options.similar
      ? page > 1
        ? `More sales similar to ${options.similar.label} (page ${page}, sale prices):`
        : `Sales similar to ${options.similar.label}: ${summary}, ${windowText}, newest first (sale prices):`
      : page > 1
        ? `More sales: ${summary} (page ${page}, sale prices):`
        : pivotLine
          ? `Here's what sold there instead: ${summary}, ${windowText}, newest first (sale prices):`
          : `Homes that sold: ${summary}, ${windowText}, newest first (sale prices):`;

  // A home that is also in the listing feed: the feed predates every sale in this dump, so say that, not "listed again".
  const relisted = options.activeByIds ? await options.activeByIds(homes.map((h) => String(h.listingKey))) : [];
  const cardNotes = new Map<string, string>();
  for (const active of relisted) {
    const home = homes.find((h) => String(h.listingKey) === active.listingId);
    if (home) cardNotes.set(home.listingId, relistedNote(home, active));
  }

  // An HOA cap on sales: a reported fee within the cap is confirmed; a missing fee is listed apart, never claimed.
  let body: string;
  let hoaNote: string | null = null;
  if (effective.maxHoa != null && !relaxedNote) {
    const { confirmed, unknown } = splitByHoa(homes, effective.maxHoa);
    const what = effective.maxHoa === 0 ? "no HOA fee" : "an HOA fee within the cap";
    hoaNote =
      unknown.length === 0
        ? `All ${homes.length} report ${what}.`
        : `${confirmed.length} ${confirmed.length === 1 ? "reports" : "report"} ${what}; ${unknown.length} ${unknown.length === 1 ? "has" : "have"} no HOA fee recorded, so I've listed ${unknown.length === 1 ? "it" : "them"} separately.`;
    body = [
      confirmed.length ? formatListingsForWhatsApp(confirmed, { notes: cardNotes }) : null,
      unknown.length ? `HOA fee not recorded:\n\n${formatListingsForWhatsApp(unknown, { notes: cardNotes, start: confirmed.length + 1 })}` : null,
    ]
      .filter(Boolean)
      .join("\n\n");
    homes = [...confirmed, ...unknown] as SoldHome[];
  } else {
    body = formatListingsForWhatsApp(homes, { notes: cardNotes });
  }

  // D139: "That's all of them" is information; the invitations are the closing follow-up (a line, or buttons).
  const morePages = homes.length === limit;
  const invitation = page === 1 ? 'Say "#2" for a sale\'s details, "more like #2" for homes for sale like it, "similar sales to #2", or "how\'s the market there" for the numbers.' : "";
  const hint = [morePages ? 'Reply "more" for older sales.' : "", invitation].filter(Boolean).join(" ");
  const next = hint
    ? followUp(hint, [
        ...(morePages ? [{ label: "Older sales", message: "more" }] : []),
        ...(invitation && homes.length
          ? [{ label: "Homes for sale like #1", message: "more like #1" }, { label: "Similar sales to #1", message: "similar sales to #1" }, { label: "Market summary", message: "how's the market there" }]
          : []),
      ])
    : undefined;
  const focus: Focus = {
    kind: "listings",
    mode: "sold",
    query: interp.resolvedText,
    filters: effective,
    ...(effective.city ? { city: effective.city } : {}),
    itemIds: homes.map((h) => h.listingId),
    page,
    windowMonths: effectiveMonths,
    ...(options.similar ? { similar: options.similar } : {}),
  };

  return {
    reply: [
      [pivotLine, `${prefix}${heading}`].filter(Boolean).join("\n\n"),
      hoaNote,
      body,
      morePages ? "" : "That's all of them.",
      soldSourceLine(dataThrough, windowText),
    ].filter(Boolean).join("\n\n"),
    ...(next ? { followUp: next } : {}),
    summary: `showed ${homes.length} sold homes for ${describeFilters(effective)} (page ${page})`,
    results: homes,
    focus,
    provenance,
    pendingQuestion: null,
    sessionChanges: { ...changes, budgetAsked: true, page, lastResults: homes },
  };
}

/** The filters for "similar sales to #2": same city and type, one bedroom either way, within 20% of the size. */
export function similarSalesFilters(home: ActiveListing): { filters: Partial<PropertyFilters>; sqftRange?: [number, number] } {
  const filters: Partial<PropertyFilters> = { city: home.city };
  if (home.type) filters.type = home.type as PropertyFilters["type"];
  if (home.beds != null && home.beds > 0) {
    filters.beds = Math.max(1, home.beds - 1);
    filters.maxBeds = home.beds + 1;
  }
  const sqftRange: [number, number] | undefined = home.sqft ? [Math.round(home.sqft * 0.8), Math.round(home.sqft * 1.2)] : undefined;
  return { filters, ...(sqftRange ? { sqftRange } : {}) };
}

/** The sale's details by id, for "#2" on a sold list. */
export async function soldHomeDetails(id: string, deps: SoldDeps = {}): Promise<SoldHomeDetails | null> {
  return (deps.details ?? getSoldHomeDetails)(id);
}

export async function soldHomesByIds(ids: readonly string[], deps: SoldDeps = {}): Promise<SoldHome[]> {
  return (deps.byIds ?? getSoldHomesByIds)(ids);
}

export type { LastSale };
