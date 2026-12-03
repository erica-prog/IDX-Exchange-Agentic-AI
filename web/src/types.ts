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
  /** Live replies: the home's number in the agent's list, so a click asks for "#2". */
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
  /** A note the text gives beside the facts (a relisting). */
  note?: string;
  /** The text's source line: data, price kind and freshness (CLAUDE.md: every reply names them). */
  source?: string;
}

export type ReplyView = SectionCardsView | MetricCompareView | MarketPanelView | HomeDetailView;

/** A button under an answer that sends `message` as the next turn (D139). */
export interface ReplyAction {
  label: string;
  message: string;
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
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
  /** Live replies: the answer as components, drawn in place of `text` (which Copy still uses). */
  view?: ReplyView;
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
