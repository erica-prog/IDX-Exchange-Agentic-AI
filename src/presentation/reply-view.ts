// Structured views of a reply for surfaces that draw components (plan chat-ux-refresh, D138). An agent builds the
// view from the same facts as its text, so the two cannot disagree; WhatsApp ignores views and sends the text.
// The web chat draws the view in place of the text and keeps the text for Copy. A view's figures are rounded the
// way the text writes them; the monthly rows are the same complete months the trend is computed from.

/** A whole primer section as cards: "5 property types in this primer". */
export interface SectionCardsView {
  kind: "sectionCards";
  title: string;
  intro: string;
  /** How many items the document itself lists; never a claim about every MLS category (AC-C3). */
  count: number;
  cards: Array<{
    name: string;
    definition: string;
    /** A search the listing parser reads as this type ("condos"); absent when the search has no such filter. */
    search?: string;
  }>;
  note?: string;
  /** The document and section, as a reader names them. */
  source: string;
  /** Other standard values to mention beside the document's own list (the Trestle field's examples). */
  alsoKnown?: string;
}

/** This assistant's rule beside the document's definition (the DOM answer of the design). */
export interface MetricCompareView {
  kind: "metricCompare";
  title: string;
  lead: string;
  assistant: { title: string; badge: string; text: string; minSales?: number; cautionBelow?: number };
  document: { title: string; badge: string; text: string };
  note: string;
}

export interface MarketKpi {
  label: string;
  /** Already formatted ("$1,298,000", "17 days", "103.2%"), or "Unavailable" when the data has no value. */
  value: string;
  detail?: string;
}

export interface MarketMonth {
  /** "2026-04" */
  month: string;
  /** "Apr 2026" */
  label: string;
  sales: number;
  avgPrice: number;
  avgPpsf: number | null;
  avgDom: number | null;
  /** Too few sales to read as a month (under a quarter of a typical month): listed, never charted. */
  thin?: boolean;
}

/** A one-city closed-sales snapshot: scope first, KPIs, dated monthly observations, and the mean comparison. */
export interface MarketPanelView {
  kind: "marketPanel";
  title: string;
  city: string;
  /** "441 closed residential sales · Mar 31 to Aug 12, 2026 · data through Aug 14, 2026" */
  scope: string;
  kpis: MarketKpi[];
  /** Complete months only (the partial last month and thin edge months are left out), oldest first. */
  months: MarketMonth[];
  /** The mean of complete months, recent vs prior (AC-C8): never a change in the median. */
  meanChange?: { direction: "up" | "down" | "flat"; pct: number; recentLabel: string; priorLabel: string; recentAvg: number; priorAvg: number; recentSales: number; priorSales: number };
  /** "My read", marked as the assistant's interpretation. */
  read?: string;
  verdict?: string;
  /** Cautions and window notes the text gives (small samples, what a named window means). */
  notes: string[];
  /** The monthly figures could not be computed (re-review N4): "unavailable", never "not enough sales". */
  chartUnavailable?: boolean;
}

/** One home, sold or for sale (D156): the same facts as the details text, grouped as the detail prototype shows them. */
export interface HomeDetailView {
  kind: "homeDetail";
  id: string;
  status: "Sold" | "Active";
  /** "Aug 12, 2026" for a sale. */
  statusDate?: string;
  address: string;
  /** "Pasadena, CA 91105" */
  place: string;
  /** "Condo · built 2007 · one level" */
  summary?: string;
  homeKind: "condo" | "townhouse" | "house" | "other";
  /** True when the reply also carries the listing's photo; the page then shows the photo, not the illustration. */
  hasPhoto: boolean;
  kpis: MarketKpi[];
  timeline: Array<{ label: string; value: string }>;
  groups: Array<{ title: string; rows: Array<{ label: string; value: string }> }>;
  /** The listing and buyer agents and offices from the closed record: names only, never contact details (D56). */
  representation: Array<{ label: string; value: string }>;
  /** Feed coordinates, for the map (D151); absent when the record has none. */
  location?: { lat: number; lng: number };
  /** A note the text gives beside the facts (a relisting). */
  note?: string;
  /** The text's source line: data, price kind and freshness (CLAUDE.md: every reply names them). */
  source?: string;
}

export type ReplyView = SectionCardsView | MetricCompareView | MarketPanelView | HomeDetailView;
