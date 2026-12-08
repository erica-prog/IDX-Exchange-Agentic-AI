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
  /** Issues-3 D199: address, community, ZIP, county, school district, shown when the map cannot load. */
  locationFacts?: Array<{ label: string; value: string }>;
  /** A note the text gives beside the facts (a relisting). */
  note?: string;
  /** The text's source line: data, price kind and freshness (CLAUDE.md: every reply names them). */
  source?: string;
}

/** A stepper, table or list from the matching Guides lesson (curated content, checked against the primer's chunks). */
export type LessonVisual =
  | { kind: "flow"; steps: string[]; /** The stage this answer is about, 0-based. */ current?: number }
  | { kind: "table"; columns: [string, string, string]; rows: Array<[string, string, string]>; caption?: string }
  | { kind: "list"; items: Array<{ term: string; text: string }> };

/** One passage the text shows, split into paragraphs and the items its inline bullets list. */
export interface ReferencePassage {
  heading: string;
  paragraphs: string[];
  items?: Array<{ term?: string; text: string }>;
  /** The passage's own citation line, as the text gives it. */
  source: string;
}

/**
 * Every answer from the reference material, in one frame (Issues-2 D163-D166): the primer as a lesson card, and
 * Trestle fields, schema notes, this assistant's methods, saved summaries and "not covered" notices with their own
 * header. Built from the same passages as the text; the lesson's stepper or table, notes and takeaway come from the
 * Guides lesson the passage belongs to.
 */
export interface ReferenceAnswerView {
  kind: "referenceAnswer";
  origin: "primer" | "trestle" | "schema" | "method" | "summary" | "notice";
  title: string;
  /** Issues-3 D195: the column a field card explains, for its "Copy name" button. */
  column?: { name: string; table: string };
  /** "Lesson 08 of 11 · Real Estate Data Analyst Primer", "Trestle Property field list (RESO standard) · AssociationFee". */
  header: string;
  /** "Reference guide" for the primer (D167: never "verified"). */
  badge: string;
  lesson?: { number: number; total: number; slug: string; title: string; next?: { title: string; ask: string } };
  /** A "tell me more" answer, drawn as "continued". */
  continued?: boolean;
  lead?: string;
  passages: ReferencePassage[];
  /** A metric this assistant computes: its rule beside a document's definition (D164), in the order the text gives. */
  compare?: { order: "assistant-first" | "document-first"; assistant: MetricCompareView["assistant"]; document: MetricCompareView["document"]; note: string };
  /** A whole primer section's rows (property types), one card each. */
  cards?: SectionCardsView["cards"];
  alsoKnown?: string;
  visual?: LessonVisual;
  /** "In this assistant's numbers" and the lesson's notes ("Why this matters for analysis"). */
  callouts: Array<{ label: string; text: string; tone: "assistant" | "note" | "document" }>;
  takeaway?: string;
  /** Issues-3 D197: a metric asked with a city named ("what is DOM in Irvine?"): that city's figure under the definition. */
  figure?: ReferenceFigure;
  /** The text's source line. */
  source: string;
}

/** Issues-3 D197: one city's figure for the metric a definition card explains: the KPIs, their period and source. */
export interface ReferenceFigure {
  /** "In Irvine, sales through Aug 14, 2026" (the data date, never "now"). */
  heading: string;
  kpis: MarketKpi[];
  /** "794 closed residential sales in Irvine from Mar 31 to Aug 13, 2026." */
  period: string;
  /** Cautions beside the figure (a small sample, a partial month). */
  notes?: string[];
  /** Source, geography, period and freshness, in one line (CLAUDE.md). */
  source: string;
}

/** One labelled fact of a brief: a bold label with its value indented under it, and short sub-notes (D176). */
export interface BriefRow {
  label: string;
  /** Empty when the row is a stacked list (`items`) instead of one value. */
  value: string;
  /** Three or more items stacked one per line under the label (the spec's comma rule), in the value's own style. */
  items?: string[];
  /** What a semicolon or a parenthetical would have chained on: a date, a sample size, a condition. */
  notes?: string[];
}

/** A card of rows. `strength` and `alert` tint it (D185); its title always says what it is, so colour is never alone. */
export interface BriefCard {
  title: string;
  tone?: "strength" | "alert";
  rows: BriefRow[];
}

/** A group of short names drawn as copyable chips, such as a table's columns with their types (D181). */
export interface BriefChipGroup {
  title: string;
  items: Array<{ name: string; type?: string }>;
}

/**
 * The generic structured answer of the UI formatting plan (D175): a one-sentence lead, up to four KPIs, cards of
 * labelled rows, chip groups, cautions that must stay visible, and one visible source caption (D177). Agents build it
 * from the same values as their text; method notes stay in the reply's provenance ("Where this came from").
 */
export interface BriefView {
  kind: "brief";
  /** The entity or question: "22085 Manarola Way, Walnut", "california_sold columns". */
  title: string;
  status?: { label: string; tone?: "neutral" | "positive" | "alert" };
  lead: string;
  kpis: MarketKpi[];
  cards: BriefCard[];
  chips?: BriefChipGroup[];
  /** Issues-3 D195-D196: the chips are this table's columns: each explains its column, with a filter and a cap. */
  chipTable?: string;
  /** Cautions the reader needs beside the figures (a small sample), never method or formulas. */
  notes?: string[];
  /** Source, geography, period and freshness, in one line (CLAUDE.md). */
  source: string;
}

/**
 * UI formatting F5 (D179): Help on the web, as grouped example buttons. Each button sends its example as the next
 * message; the note names what each home's card offers, since those asks have no example of their own on the web.
 */
export interface ExamplesView {
  kind: "examples";
  title: string;
  lead: string;
  groups: Array<{ title: string; examples: Array<{ label: string; message: string }> }>;
  note?: string;
}

export type ReplyView = SectionCardsView | MetricCompareView | MarketPanelView | HomeDetailView | ReferenceAnswerView | BriefView | ExamplesView;
