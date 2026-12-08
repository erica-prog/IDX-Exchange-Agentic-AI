// Comparable sales for one home (D63, D64): the nearest closed sales like it, how each differs, and whether
// there are enough of them to say anything about its asking price.

import { getQualifiedComps, type CompSubject, type MarketWindow, type SoldComp } from "../../data/sold.js";
import { money } from "../../presentation/market-summary.js";

/** Fewer qualified sales than this gives no lean on the asking price. */
export const MIN_QUALIFIED_COMPS = 3;
/** Radii tried in order, in miles; the city is the last resort. */
export const COMP_RADII = [1, 2] as const;

export type QualifiedCompsFn = (subject: CompSubject, window: MarketWindow, radiusMiles: number | null, limit?: number) => Promise<SoldComp[]>;

export interface ComparableSet {
  comps: SoldComp[];
  /** The radius that was used, or null for the whole city. */
  radiusMiles: number | null;
  /** The matching rules in words, for the reply and "why?". */
  criteria: string;
  /** At least MIN_QUALIFIED_COMPS sales. */
  enough: boolean;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** Where the sales came from, in words. */
export function whereText(subject: CompSubject, radiusMiles: number | null): string {
  if (radiusMiles != null) return `within ${plural(radiusMiles, "mile")}`;
  return subject.latitude == null || subject.longitude == null ? `in ${subject.city}, since the listing has no map location` : `in ${subject.city}, since too few sold within 2 miles`;
}

/** The matching rules, one per item: the brief stacks them (UI formatting D176), the text joins them. */
export function criteriaParts(subject: CompSubject, radiusMiles: number | null): string[] {
  return [
    subject.type ? "same property type" : null,
    subject.beds != null && subject.baths != null ? "beds and baths within one" : subject.beds != null ? "beds within one" : subject.baths != null ? "baths within one" : null,
    subject.sqft != null ? `size within 20% of ${subject.sqft.toLocaleString("en-US")} sq ft` : null,
    subject.yearBuilt != null ? `built within 20 years of ${subject.yearBuilt}` : null,
    whereText(subject, radiusMiles),
  ].filter((p): p is string => Boolean(p));
}

export function criteriaText(subject: CompSubject, radiusMiles: number | null): string {
  return criteriaParts(subject, radiusMiles).join(", ");
}

/**
 * Nearest first: 1 mile, then 2, then the city, stopping at the first radius with enough sales. When none has
 * enough, the largest set found is kept (the nearer one on a tie) so the reply can say how few there are.
 */
export async function findComparables(subject: CompSubject, window: MarketWindow, fetch: QualifiedCompsFn = getQualifiedComps, limit = 5): Promise<ComparableSet> {
  const located = subject.latitude != null && subject.longitude != null;
  const radii: Array<number | null> = located ? [...COMP_RADII, null] : [null];
  let best: { comps: SoldComp[]; radius: number | null } | null = null;
  for (const radius of radii) {
    const comps = await fetch(subject, window, radius, limit);
    if (!best || comps.length > best.comps.length) best = { comps, radius };
    if (comps.length >= MIN_QUALIFIED_COMPS) break;
  }
  const chosen = best ?? { comps: [], radius: null };
  return { comps: chosen.comps, radiusMiles: chosen.radius, criteria: criteriaText(subject, chosen.radius), enough: chosen.comps.length >= MIN_QUALIFIED_COMPS };
}

/** How one sale differs from the subject: "0.4 mi away; 1 more bed, 300 sq ft smaller". */
export function compDifference(subject: CompSubject, comp: SoldComp): string {
  const where = comp.distanceMiles != null ? `${comp.distanceMiles < 0.1 ? "under 0.1" : comp.distanceMiles.toFixed(1)} mi away` : null;
  const diffs: string[] = [];
  if (subject.beds != null && comp.beds != null && comp.beds !== subject.beds) {
    const d = comp.beds - subject.beds;
    diffs.push(`${Math.abs(d)} ${d > 0 ? "more" : "fewer"} ${Math.abs(d) === 1 ? "bed" : "beds"}`);
  }
  if (subject.baths != null && comp.baths != null && Math.abs(comp.baths - subject.baths) >= 1) {
    const d = Math.round(comp.baths - subject.baths);
    diffs.push(`${Math.abs(d)} ${d > 0 ? "more" : "fewer"} ${Math.abs(d) === 1 ? "bath" : "baths"}`);
  }
  if (subject.sqft != null && comp.livingArea != null && Math.abs(comp.livingArea - subject.sqft) >= 50) {
    const d = Math.round((comp.livingArea - subject.sqft) / 10) * 10;
    diffs.push(`${Math.abs(d).toLocaleString("en-US")} sq ft ${d > 0 ? "larger" : "smaller"}`);
  }
  if (subject.yearBuilt != null && comp.yearBuilt != null && Math.abs(comp.yearBuilt - subject.yearBuilt) >= 5) {
    diffs.push(`built ${comp.yearBuilt}, ${Math.abs(comp.yearBuilt - subject.yearBuilt)} years ${comp.yearBuilt < subject.yearBuilt ? "older" : "newer"}`);
  }
  const how = diffs.length ? diffs.join(", ") : "similar size and layout";
  return where ? `${where}; ${how}` : how;
}

/** The comparables' price per sq ft applied to the subject's size: an estimate, not a valuation. */
export function impliedRange(subject: CompSubject, comps: SoldComp[]): { low: number; high: number; ppsfLow: number; ppsfHigh: number } | null {
  const ppsf = comps.map((c) => c.pricePerSqft).filter((v): v is number => v != null && v > 0);
  if (!subject.sqft || ppsf.length < MIN_QUALIFIED_COMPS) return null;
  const ppsfLow = Math.min(...ppsf);
  const ppsfHigh = Math.max(...ppsf);
  const round = (v: number) => Math.round(v / 1000) * 1000;
  return { low: round(ppsfLow * subject.sqft), high: round(ppsfHigh * subject.sqft), ppsfLow, ppsfHigh };
}

/** "Apr 3 to Aug 1, 2026": the dates the sales actually closed (D62). */
export function closedRange(comps: SoldComp[], format: (iso: string) => string): string | null {
  const dates = comps.map((c) => c.closeDate).filter(Boolean).sort();
  if (!dates.length) return null;
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  return first === last ? format(first) : `${format(first)} to ${format(last)}`;
}

/** D64: every sale closed after the date the asking price was set, so it shows later prices, not the seller's. */
export function allAfter(comps: SoldComp[], priceDate: string | null): boolean {
  return Boolean(priceDate) && comps.length > 0 && comps.every((c) => c.closeDate > priceDate!);
}

export function rangeText(comps: SoldComp[]): string | null {
  const prices = comps.map((c) => c.closePrice);
  if (!prices.length) return null;
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return low === high ? money(low) : `${money(low)} to ${money(high)}`;
}
