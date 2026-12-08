import type { ResultAction, ResultPage } from "../../src/presentation/result-page.js";
export interface SourceCard {
  id: string;
  title: string;
  kind: "listings" | "sales" | "reference";
  geography: string;
  period: string;
  freshness: string;
  priceType: string;
  detail: string;
}
export interface Home {
  id: string;
  name: string;
  city: string;
  /** The price shown: an asking price unless `priceLabel` says otherwise. */
  askingPrice: number;
  /** Null means the listing does not report it, which is not the same as zero. */
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  description: string;
  /** Live replies: the home's number in the agent's list. Never shown on the web (D173); cards act by `id`. */
  position?: number;
  pageId?: string;
  /** Live replies: "asking price" or "sale price". */
  priceLabel?: string;
  /** Live replies: the home's first MLS photo. */
  photoUrl?: string;
  /** Live replies (D155): card facts, each absent when the record does not have it. */
  zip?: string;
  kind?: "condo" | "townhouse" | "house" | "other";
  hoa?: number;
  hoaStatus?: "fee" | "none" | "unreported";
  yearBuilt?: number;
  daysOnMarket?: number;
  closeDate?: string;
  /** Live replies (D154): the map pin, when the record has coordinates. */
  lat?: number;
  lng?: number;
  /** Live replies (D173): a matched sale's difference from the home it was matched to. */
  note?: string;
}
/** The home a user message acted on (D173): the bubble shows its thumbnail and "<street>, <city>", not "#N". */
export interface MessageHome {
  id: string;
  name: string;
  city: string;
  /** What the visitor did with it: "View details", "Hide", "Why this home?". */
  action: string;
  photoUrl?: string;
  kind?: Home["kind"];
}
export interface ListingPhotoData {
  url: string;
  alt: string;
  count: number;
  /** Optional for older saved conversations, which only kept the first photo. */
  urls?: string[];
  title?: string;
}
export interface ListingDescriptionData {
  preview: string;
  full: string;
}
// The answer as components (D138). Mirrors src/presentation/reply-view.ts, the server's definition; the client
// checks every field before drawing it (client.ts) and saved chats are checked again on load (store.ts).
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

/** A lesson's stepper, table or term list, as the Guides draw it. */
export type LessonVisual =
  | { kind: "flow"; steps: string[]; /** The stage this answer is about, 0-based. */ current?: number }
  | { kind: "table"; columns: [string, string, string]; rows: Array<[string, string, string]>; caption?: string }
  | { kind: "list"; items: Array<{ term: string; text: string }> };

/** One passage the text shows: its paragraphs, and the items its inline bullets list. */
export interface ReferencePassage {
  heading: string;
  paragraphs: string[];
  items?: Array<{ term?: string; text: string }>;
  source: string;
}

/**
 * Every answer from the reference material in one frame (Issues-2 D163-D168): a primer answer as a lesson card;
 * Trestle fields, schema notes, this assistant's methods and saved summaries with their own header; and the
 * "not covered" notices.
 */
export interface ReferenceAnswerView {
  kind: "referenceAnswer";
  origin: "primer" | "trestle" | "schema" | "method" | "summary" | "notice";
  title: string;
  /** Issues-3 D195: the column a field card explains, for its "Copy name" button. */
  column?: { name: string; table: string };
  header: string;
  badge: string;
  lesson?: { number: number; total: number; slug: string; title: string; next?: { title: string; ask: string } };
  continued?: boolean;
  lead?: string;
  passages: ReferencePassage[];
  compare?: { order: "assistant-first" | "document-first"; assistant: MetricCompareView["assistant"]; document: MetricCompareView["document"]; note: string };
  cards?: SectionCardsView["cards"];
  alsoKnown?: string;
  visual?: LessonVisual;
  callouts: Array<{ label: string; text: string; tone: "assistant" | "note" | "document" }>;
  takeaway?: string;
  /** Issues-3 D197: the named city's figure under the definition. */
  figure?: ReferenceFigure;
  source: string;
}

/** Issues-3 D197: one city's figure for the metric a definition card explains (heading, KPIs, period, source). */
export interface ReferenceFigure {
  heading: string;
  kpis: MarketKpi[];
  period: string;
  notes?: string[];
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

/** A group of short names drawn as chips, such as a table's columns with their types (D181; explained on click with `chipTable`, D195). */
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

/** A button under an answer that sends `message` as the next turn (D139); on a result page, bound to one listing (D173). */
export interface ReplyAction {
  label: string;
  message: string;
  resultAction?: ResultAction;
  /** Only meaningful as the reply to its own message (a bare "yes"): shown only on the latest answer. */
  once?: true;
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** A user message sent from a card or a card-bound button (D173). */
  home?: MessageHome;
  sources?: SourceCard[];
  homes?: Home[];
  resultPage?: ResultPage;
  suggestions?: string[];
  activity?: string[];
  /** Live replies: the opened home's first MLS photo. */
  photo?: ListingPhotoData;
  description?: ListingDescriptionData;
  /** Live replies: what the assistant wrote below its list of homes. */
  after?: string;
  /** Live replies: the agent's own source lines for this answer. */
  sourceLines?: string[];
  /** True when the reply came from the real assistant, not the scripted demo. */
  live?: boolean;
  /** Live replies: follow-up buttons in place of the typed hints a text channel shows. */
  actions?: ReplyAction[];
  /** Live replies: the answer as components, drawn in place of `text`; Copy copies a brief as drawn (copy-text.ts). */
  view?: ReplyView;
  /** F7 (D182): search and sold cards the visitor hid from this list, in this browser only. */
  hiddenHomes?: string[];
  /** F7: the visitor removed the map card from this home's details. */
  mapRemoved?: boolean;
}
export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: ChatMessage[];
  /** "Ask the primer" is selected for this conversation until Clear (D84). */
  primer?: boolean;
}
export interface DemoScenario {
  id: "search" | "market" | "term" | "detail" | "unsupported";
  title: string;
  prompt: string;
}
export interface ChatClient {
  /** True for the server-backed client; the scripted demo labels its data as samples. */
  readonly live: boolean;
  reply(
    message: string,
    history: readonly ChatMessage[],
    conversationId: string,
    options?: { source?: "primer"; resultAction?: ResultAction },
  ): Promise<Omit<ChatMessage, "id" | "role">>;
  /** Tells the server to forget a deleted chat. Best effort: the chat is gone from this browser either way. */
  forget?(conversationId: string): Promise<void>;
}
