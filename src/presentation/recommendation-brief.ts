// UI formatting plan F2 (Intent B, D175-D178): "why this home?" and "how match scoring works" as briefs for the web
// chat, built from the breakdown stored with the recommendation list (no engine call). The WhatsApp text is built
// beside them in agents/recommendation/agent.ts from the same stored facts.

import type { BriefCard, BriefRow, BriefView } from "./reply-view.js";
import { money } from "./market-summary.js";
import { formatDateLabel } from "./property-cards.js";

/** The stored facts for one recommended home (RecommendationState.items). */
export interface WhyItem {
  score: number;
  notes: string[];
  why: string | null;
  comps: { verdict: string; compCount: number; compPrice: number | null; deltaPct: number | null; window?: { start: string; end: string } };
}

/** What the list was built from: a listing seen, what the user asked for (a price drawn from the budget), or a sale. */
export type SeedKind = "listing" | "criteria" | "sold";

export interface WhyInput {
  /** "19 Rippling, Irvine" */
  home: string;
  seedKind: SeedKind;
  /** What the list was compared with: "2 Test Ave, Hemet" or "what you asked for (homes in Irvine)". */
  seedLabel: string;
  item: WhyItem;
  /** The listing feed's refresh date (ISO), as the list's own source line gives it. */
  asOf: string | null;
}

/**
 * D178: the similarity number is method, not a reason, so both channels say it in words. The scorer adds the note for
 * every home, so the words carry its strength: a loose resemblance is not claimed as a match (review F2-4).
 */
export function alikeBand(note: string): "very" | "somewhat" | "loosely" | null {
  const m = /^reads alike \((\d*\.?\d+)\)/.exec(note);
  if (!m) return null;
  const sim = Number(m[1]);
  return sim >= 0.75 ? "very" : sim >= 0.5 ? "somewhat" : "loosely";
}
const ALIKE: Record<"very" | "somewhat" | "loosely", string> = {
  very: "descriptions read very much alike",
  somewhat: "descriptions read somewhat alike",
  loosely: "descriptions read only loosely alike",
};
export const plainNote = (note: string): string => (note.startsWith("reads alike") ? ALIKE[alikeBand(note) ?? "somewhat"] : note);

/** What a price note is measured from, in words. */
function priceReference(kind: SeedKind): string {
  return kind === "criteria" ? "a price set by your budget" : kind === "sold" ? "the sale price" : "the reference home's asking price";
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** One scorer note as a labelled fact, and whether it is a strength or a trade-off. Unknown notes stay as written. */
function noteRow(note: string, item: WhyItem, kind: SeedKind): { row: BriefRow; strength: boolean; short?: string } {
  const price = /^price within (.+?)(?: of that sale)?$/.exec(note);
  if (price) return { row: { label: "Price", value: `Within ${price[1]} of ${priceReference(kind)}` }, strength: true, short: "price" };
  const differs = /^price differs by (.+)$/.exec(note);
  if (differs) return { row: { label: "Price", value: `Differs by ${differs[1]} from ${priceReference(kind)}` }, strength: false };
  if (note === "same bed count") return { row: { label: "Bedrooms", value: "Same bed count" }, strength: true, short: "bed count" };
  if (note === "one bedroom apart") return { row: { label: "Bedrooms", value: "One bedroom apart" }, strength: true, short: "bedrooms" };
  if (note === "same city") return { row: { label: "Location", value: "Same city" }, strength: true, short: "city" };
  if (note.startsWith("same region")) return { row: { label: "Location", value: "Same region (ZIP prefix)" }, strength: true, short: "region" };
  const size = /^size within (.+)$/.exec(note);
  if (size) return { row: { label: "Size", value: `Within ${size[1]}` }, strength: true, short: "size" };
  if (note === "same type") return { row: { label: "Property type", value: "Same type" }, strength: true, short: "property type" };
  if (note.startsWith("reads alike")) {
    const band = alikeBand(note) ?? "somewhat";
    const value = cap(ALIKE[band].replace(/^descriptions read /, "reads "));
    return {
      row: { label: "Description", value, ...(item.why ? { notes: [`Best-matching line: “${clip(item.why, 170)}”`] } : {}) },
      strength: band !== "loosely",
      ...(band !== "loosely" ? { short: "how its description reads" } : {}),
    };
  }
  return { row: { label: "Also", value: cap(note) }, strength: true };
}

/** "price, bed count and city" */
function words(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0] ?? "";
}

/** The why answer's source, period and freshness, one line for both channels (CLAUDE.md; owner-approved D178 exception). */
export function whySourceLine(asOfIso: string | null, window: { start: string; end: string } | undefined): string {
  const asOf = formatDateLabel(asOfIso);
  return `Source: MLS listing feed (asking price, ${asOf ? `as of ${asOf}` : "feed date unavailable"}) and MLS closed sales (comparable sale prices, ${window ? `${formatDateLabel(window.start)} to ${formatDateLabel(window.end)}` : "the 6 months to the latest sale on record"}).`;
}

export function whyBrief(input: WhyInput): BriefView {
  const { item } = input;
  const strengths: BriefRow[] = [];
  const tradeoffs: BriefRow[] = [];
  const shorts: string[] = [];
  const notes: string[] = [];
  for (const note of item.notes) {
    // Missing data is not a trade-off: said as a caution, outside the tinted cards (unavailable is not "no").
    if (note === "no price to compare") {
      notes.push("No price to compare with, so price was not scored.");
      continue;
    }
    const { row, strength, short } = noteRow(note, item, input.seedKind);
    (strength ? strengths : tradeoffs).push(row);
    if (strength && short) shorts.push(short);
  }
  const c = item.comps;
  // The comp check is not a matching criterion: above comps is a trade-off; otherwise it is a neutral price check.
  const check: BriefRow[] = [];
  const above = c.deltaPct != null && c.compPrice != null && c.deltaPct > 5;
  if (c.deltaPct != null && c.compPrice != null) {
    const sign = c.deltaPct > 0 ? "+" : "";
    const row: BriefRow = {
      label: "Price against comps",
      value: `Asking is ${c.verdict} (${sign}${c.deltaPct}%)`,
      notes: [`${c.compCount.toLocaleString("en-US")} similar sales suggest about ${money(c.compPrice)}`, "An estimate, not an appraisal"],
    };
    (above ? tradeoffs : check).push(row);
  } else {
    notes.push(`No price check: ${c.compCount ? `only ${c.compCount} comparable ${c.compCount === 1 ? "sale" : "sales"}` : "no comparable sales"} in the 6 months to the latest sale on record.`);
  }
  // The lead names the main trade-off too, so the one sentence never hides it.
  const differs = item.notes.map((n) => /^price differs by (.+)$/.exec(n)?.[1]).find(Boolean);
  const loose = item.notes.some((n) => alikeBand(n) === "loosely");
  const but = above ? `, but its asking price is ${c.verdict}` : differs ? `, but its price differs by ${differs} from ${priceReference(input.seedKind)}` : loose ? ", though its description reads only loosely alike" : "";
  const matched = shorts.length ? `it matches on ${words(shorts)}` : "it ranked on its overall score";
  const lead = `Compared with ${input.seedLabel}, ${matched}${but}.`;
  const cards: BriefCard[] = [
    ...(strengths.length ? [{ title: "Why it matched", tone: "strength" as const, rows: strengths }] : []),
    ...(tradeoffs.length ? [{ title: tradeoffs.length === 1 ? "Key trade-off" : "Trade-offs", tone: "alert" as const, rows: tradeoffs }] : []),
    ...(check.length ? [{ title: "Price check", rows: check }] : []),
  ];
  const source = whySourceLine(input.asOf, c.window);
  return {
    kind: "brief",
    title: `Why ${input.home}`,
    status: { label: `${Math.round(item.score)} / 100 match`, tone: "neutral" },
    lead,
    kpis: [],
    cards,
    ...(notes.length ? { notes } : {}),
    source,
  };
}

/**
 * "How match scoring works" in words (AC-U6): what earns points, how the price is checked, and the variety rule. The
 * exact points and the formula stay in the drawer ("Where this came from"), which carries the provenance lines.
 */
export function scoringMethodBrief(seedLabel: string, profile: string, seedKind: SeedKind, dates: { asOf: string | null; through: string | null }): BriefView {
  const structured = profile === "structured";
  const points: BriefRow[] = structured
    ? [
        { label: "Price", value: "Closer to the sale price earns more" },
        { label: "Bedrooms", value: "Same count, or one apart" },
        { label: "Location", value: "Same city, or the same ZIP region" },
        { label: "Size", value: "Within 10% or 25%" },
        { label: "Property type", value: "Same type" },
        { label: "Description", value: "Not used: a sold home has no description to compare" },
      ]
    : [
        { label: "Price", value: `Closer to ${priceReference(seedKind)} earns more` },
        { label: "Bedrooms", value: profile === "baseline" ? "Same bed count" : "Same count, or one apart" },
        { label: "Location", value: profile === "baseline" ? "Same city" : "Same city, or the same ZIP region" },
        ...(profile === "baseline" ? [] : [{ label: "Size", value: "Within 10% or 25%" }, { label: "Price against comps", value: "Loses points when well above comps" }]),
        { label: "Description", value: "How closely its description reads, the largest share" },
      ];
  return {
    kind: "brief",
    title: "How match scoring works",
    lead: `Each home earns points for what it shares with ${seedLabel}, then its asking price is checked against recent sales.`,
    kpis: [],
    cards: [
      { title: "What earns points", rows: points },
      {
        title: "Price check",
        rows: [
          { label: "Compared with", value: "Residential sales in the same city within 20% of its size, the same subtype when at least 3 sold" },
          { label: "Period", value: "The 6 months before the latest sale on record" },
          { label: "Verdict", value: "None with fewer than 3 sales" },
        ],
      },
      { title: "Variety", rows: [{ label: "Near-identical listings", value: "Spread out so they do not fill the page" }] },
    ],
    notes: ["The exact points are under “Where this came from”."],
    source: `Source: match scoring of the MLS listing feed (asking prices, ${formatDateLabel(dates.asOf) ? `as of ${formatDateLabel(dates.asOf)}` : "feed date unavailable"}), checked against MLS closed sales (sale prices${dates.through ? `, data through ${formatDateLabel(dates.through)}` : ""}).`,
  };
}

/** The reference home of an empty "homes like this" answer, and the limits that held candidates back (Intent C). */
export interface EmptyInput {
  /** What the list was built from, short, for the heading: "2 Test Ave, Hemet", or "what you asked for (homes in Hemet)". */
  home: string;
  /** The same in full for the lead: a sale keeps its price and date ("…, Bradbury (sold Jul 8, 2026 for $1,375,000)"). */
  label: string;
  seedKind: SeedKind;
  /** The home's facts, when the list was built from a home (its asking price, or a sale's price and date). */
  reference: { price: number; priceKind: "asking" | "sale"; closed: string | null; beds: number | null; sqft: number | null } | null;
  /** The closeness limits in agents/recommendation/agent.ts, when they applied (an active listing seed). */
  bands: { price: number; bedsApart: number; size: number } | null;
  /** The user's own filters in words ("in Hemet, up to $500,000"), or "" for none. */
  filters: string;
  /** "same city only" was said for this list: the city it kept to. */
  sameCity: string | null;
  heldBack: { laterSale: number; outsideLimits: number };
  /** The list's own source line (listing feed, asking prices, feed date); closed sales are added when a sale is used. */
  source: string;
  /** The latest closed sale on record (ISO), for the closed-sales source. */
  salesThrough: string | null;
  /** Whether relaxation buttons go with the brief; without them it ends on a plain next step. */
  buttons: boolean;
}

const homes = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "home" : "homes"}`;
const k = (v: number) => Math.round(v / 1000) * 1000;

/**
 * AC-U7 (D180): nothing close enough to recommend. The reference home, what was held back and why, and the limits as
 * stacked rows; the relaxations are buttons beside it, never typed asks. Built from the same counts as the text.
 */
export function emptyRecommendationBrief(input: EmptyInput): BriefView {
  const { reference: ref, heldBack } = input;
  const bands = ref && ref.priceKind === "asking" ? input.bands : null;
  const homeSeed = input.seedKind !== "criteria";
  // "Close" only where the closeness limits ran (an active listing); a sale seed is matched without them.
  const title = bands ? `0 close matches near ${input.home}` : homeSeed ? `0 active listings like ${input.home}` : "0 matches for your criteria";
  const where = input.sameCity ? ` in ${input.sameCity}` : "";
  // The limits are named as the cause only when they held a home back; "your filters" only when the user set some.
  const within = input.filters ? " within your filters" : "";
  const lead = bands && heldBack.outsideLimits
    ? `No active listing${where} was close enough to ${input.label} in price, bedrooms and size to recommend.`
    : homeSeed
      ? `No active listing${where}${within} could be recommended from ${input.label}.`
      : `No active listing could be recommended for ${input.label}.`;
  const cards: BriefCard[] = [];
  if (ref) {
    const price: BriefRow[] = ref.price > 0
      ? [ref.priceKind === "sale" ? { label: "Sale price", value: money(ref.price), ...(ref.closed ? { notes: [`Closed ${ref.closed}; a sale, not a listing`] } : {}) } : { label: "Asking price", value: money(ref.price) }]
      : [];
    cards.push({
      title: "Reference home",
      rows: [
        { label: "Home", value: input.home },
        ...price,
        ...(ref.beds != null ? [{ label: "Bedrooms", value: ref.beds.toLocaleString("en-US") }] : []),
        ...(ref.sqft ? [{ label: "Size", value: `${ref.sqft.toLocaleString("en-US")} sq ft` }] : []),
      ],
    });
  }
  const held: BriefRow[] = [];
  if (heldBack.outsideLimits) held.push({ label: "Outside the limits", value: homes(heldBack.outsideLimits), notes: ["Top-ranked by the match scoring, then outside the price, bedroom or size limits below"] });
  if (heldBack.laterSale) held.push({ label: "Later sale on record", value: homes(heldBack.laterSale), notes: ["A closing after the listing date, so no longer for sale"] });
  const none = input.filters ? "None within your filters" : input.sameCity ? `None for sale in ${input.sameCity}` : "None found";
  cards.push({ title: "Held back", rows: held.length ? held : [{ label: "Candidates", value: none }] });
  const limits: BriefRow[] = [];
  if (ref && bands) {
    if (ref.price > 0) limits.push({ label: "Price", value: `Within ${Math.round(bands.price * 100)}% of ${money(ref.price)}`, notes: [`${money(k(ref.price * (1 - bands.price)))} to ${money(k(ref.price * (1 + bands.price)))} asking`] });
    if (ref.beds != null) limits.push({ label: "Bedrooms", value: `Within ${bands.bedsApart === 1 ? "one" : bands.bedsApart} of ${ref.beds}`, notes: [`${Math.max(0, ref.beds - bands.bedsApart)} to ${ref.beds + bands.bedsApart} beds`] });
    if (ref.sqft) limits.push({ label: "Size", value: `Within ${Math.round(bands.size * 100)}% of ${ref.sqft.toLocaleString("en-US")} sq ft`, notes: [`${Math.round(ref.sqft * (1 - bands.size)).toLocaleString("en-US")} to ${Math.round(ref.sqft * (1 + bands.size)).toLocaleString("en-US")} sq ft`] });
  }
  if (input.sameCity) limits.push({ label: "Location", value: `${input.sameCity} only`, notes: ["You asked for the same city only"] });
  if (input.filters) {
    // describeFilters joins with ", "; a figure's own comma ("$500,000") has no space after it.
    const parts = input.filters.split(/,\s+/).filter(Boolean).map(cap);
    limits.push(parts.length >= 3 ? { label: "Your filters", value: "", items: parts } : { label: "Your filters", value: parts.join(", ") });
  }
  if (limits.length) cards.push({ title: "Limits", rows: limits });
  // A sale price or a later sale comes from closed sales, which the listing feed's line does not name.
  const sales = input.seedKind === "sold" || ref?.priceKind === "sale" || heldBack.laterSale > 0;
  const through = formatDateLabel(input.salesThrough);
  const source = sales ? `${input.source} Sale prices and later sales: MLS closed sales${through ? `, data through ${through}` : ""}.` : input.source;
  // No button can carry the next step, so it is said plainly (never as a typed command).
  const notes = input.buttons ? [] : [homeSeed ? "Ask again with a higher budget, another city or fewer requirements to widen the search." : "Ask again with a higher budget, another city or fewer requirements."];
  return { kind: "brief", title, lead, kpis: [], cards, ...(notes.length ? { notes } : {}), source };
}
