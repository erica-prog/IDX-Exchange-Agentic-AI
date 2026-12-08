// The shared, structured reading of one user message. Every agent consumes
// this instead of re-parsing the text.

import type { CompSubject } from "../data/sold.js";
import type { PropertyFilters } from "./property-filters.js";

export type Intent =
  | "search" // structured listing search (city, budget, beds, type ...)
  | "sold_search" // homes that sold, with the same filters plus a window ("3 bed homes that sold in Pasadena")
  | "describe" // free-text description ranked by embedding similarity
  | "hybrid" // both: hard filters plus a description
  | "market" // statistics from closed sales
  | "comps" // recent individual sales
  | "price_check" // "is $950k fair for a 3bd in Pasadena?"
  | "continue" // "more", "next", "what else"
  | "reference" // "#2", "the second one", "the Topanga one"
  | "refine" // "cheaper", "with a pool", "what about Glendale"
  | "explain" // "why?", "what is that based on?"
  | "email" // "email me these listings", an address, "send", "cancel": the draft-and-approve workflow (ADR-0009)
  | "close" // "bye", "that's all", "thanks": the closing message
  | "audio" // "audio on", "audio off", "read that to me": voice notes beside the written reply
  | "primer" // "enable the primer always", "primer off": answer explanations from the primer first (D85)
  | "knowledge" // "what does DOM mean?", "which column holds the HOA fee?", "how do you compute the trend?" (ADR-0008)
  | "undo" // "never mind the pool", "go back"
  | "negotiate" // "can I offer less than asking?"
  | "recommend" // "recommend something like #2", "what else would I like?"
  | "recall" // "what did we talk about?", "where were we?"
  | "resume" // "pick up where we left off"
  | "reset"
  | "help"
  | "smalltalk"
  | "mixed" // a search and a market question in one message
  | "unknown";

export type QuestionSlot = "city" | "budget" | "type" | "confirm_city" | "confirm_price" | "listing" | "comps_offer" | "sold_city" | "similar_sales";

export interface Reference {
  /** 1-based position in the last shown list; -1 means "the last one". */
  index?: number;
  /** A word to match against the shown items: a city, a type, or "cheapest". */
  word?: string;
  wantsSimilar: boolean;
  wantsDetails: boolean;
}

export interface Refinement {
  /** Fields the user explicitly removed ("never mind the pool", "no HOA limit"). */
  remove: Array<keyof PropertyFilters>;
  /** Relative changes resolved against what was shown. */
  price?: "lower" | "higher";
  size?: "bigger" | "smaller";
  beds?: "more" | "fewer";
  /** Requirements the data cannot enforce, acknowledged rather than dropped. */
  unsupported: string[];
}

export interface MarketScope {
  cities: string[];
  windowMonths?: number;
  windowLabel?: string;
  segment?: { beds?: number; type?: string; minPrice?: number; maxPrice?: number };
}

export interface MarketQuestion {
  metrics: string[];
  scope: MarketScope;
  comparison?: "cities" | "periods" | "types";
  /** Property types to compare when comparison is "types". */
  types?: string[];
  ranking?: { by: string; order: "asc" | "desc"; limit: number };
  /** quick: the standard paragraph; analysis: everything; brief: one verdict in plain words. */
  depth: "quick" | "analysis" | "brief";
  targetPrice?: number;
  sqft?: number;
  /** D63: comparable sales for one home ("yes" after the negotiating picture), chosen by the same rules. */
  subject?: CompSubject & { label: string };
  /** D192: cities named past the comparison limit, in the order named, so the reply can say they were left out. */
  leftOutCities?: string[];
}

export interface EmailAsk {
  action: "request" | "address" | "confirm_yes" | "confirm_no" | "close" | "send" | "cancel" | "unsupported" | "clarify" | "nudge";
  kind?: "report" | "listing";
  address?: string;
  /** What was given in place of an address: a mistyped one, or one spelled out in words (a voice note). */
  problem?: "malformed" | "spoken";
  /** The city of a market report. */
  city?: string;
  /** Positions of shown homes named for the email ("include #1 and #3"). */
  include?: number[];
}

export interface KnowledgeAsk {
  /** The question as the retriever should see it (a resolved "that" becomes the metric's name). */
  query: string;
  /** The metric id when the question names one this assistant computes ("what does sale-to-list mean?"). */
  metric?: string;
  /** True when the term came from the conversation focus rather than the message. */
  deictic?: boolean;
  /** "Tell me more" after a definition: the full passages, not the short answer (D81). */
  full?: boolean;
  /** Search only these sources ("primer" in primer mode, D84-D85). */
  sources?: string[];
  /** D84: the web's "Ask the primer": primer passages only, and say so when the primer does not cover it. */
  strict?: boolean;
  /** D85: the primer turned on by the user: the primer first, then every source when it has nothing. */
  preferPrimer?: boolean;
  /** D141: a broad question about a whole primer section ("primer:9"): every passage of it, in order. */
  section?: string;
  /** F4: a table's whole column list, read from the schema notes' "columns of <table>" passage instead of ranked. */
  columns?: { table: string; named: boolean };
  /** Issues-3 D194: one column by its exact name, answered from its own sources (no retriever call). */
  field?: { name: string; table: string };
  /** Issues-3 D197: the city in focus (never named in the message) whose figure for `metric` the reply offers. */
  figure?: { city: string };
  /** D142: passages already shown for this question, so "tell me more" adds only new ones. Ids, or "<id>#full". */
  seen?: string[];
}

export interface Interpretation {
  intent: Intent;
  confidence: number;
  source: "rules" | "llm";
  /** Second intent of a mixed message. */
  secondary?: Intent;
  /** Structured constraints found in the text. */
  filters: Partial<PropertyFilters>;
  noMaxPrice: boolean;
  /** The free-text part worth embedding. */
  description?: string;
  market?: MarketQuestion;
  reference?: Reference;
  refinement?: Refinement;
  /** The message, with "there" / "that city" replaced by the remembered city. */
  resolvedText: string;
  /** True when the message answered the question the assistant asked last. */
  answersQuestion?: QuestionSlot;
  /** The user declined or skipped the pending question ("no preference", "skip"). */
  declinedQuestion?: boolean;
  /** Set when a pronoun was resolved against the conversation focus. */
  pivot?: boolean;
  /** A question outside what this assistant has data for, or a request it does not handle yet. */
  outOfScope?: "weather" | "alerts";
  /** "Who is the listing agent?": the business contact of the home in view, from the listing feed (D55). */
  agentContact?: boolean;
  /** "Where is it?": where the home in view is. */
  homeLocation?: boolean;
  /** "I want to buy this house": the home's details with the next steps toward buying (D56). */
  purchase?: boolean;
  /** A place name that is not in the sales data, with close spellings. */
  unknownCity?: { raw: string; suggestions: string[] };
  /** "$3,000 a month": converted to an estimated purchase price by the search agent. */
  monthlyBudget?: number | null;
  /** How the message's price was read (D98, D99); "stated" makes the search reply say it read the price as "around". */
  priceMeaning?: "around" | "exact" | "stated" | null;
  /** "I'm buying" / "I'm renting". */
  transaction?: "buy" | "rent" | null;
  /** Requirements the data cannot filter on, named so the reply can say so. */
  unsupported?: string[];
  /** "yes" / "no" to the question the assistant asked last. */
  confirmation?: "yes" | "no";
  /** A pronoun was resolved to a city from a different agent's context; confirm before answering. */
  needsConfirmation?: { city: string } | { price: number };
  /** "Which cities have homes under $3M?": a discovery across cities, not a search in one. */
  discoverCities?: boolean;
  /** A search verb naming a different city ("search for homes at Pasadena"): start from this message's filters only. */
  freshSearch?: boolean;
  /** Sold search: how far back to look ("in the last 3 months"); twelve months when absent. */
  soldWindow?: { months: number; label: string };
  /** Sold search: sales like this home ("what did homes like #2 sell for?"). */
  similarTo?: Reference;
  /** Mixed message whose listing half asks for homes that sold. */
  soldListings?: boolean;
  /** Recommendation feedback: "more like #1, less like #3", "not this one", "same city only", "why #3?". */
  feedback?: { like: Reference[]; dislike: Reference[]; sameCityOnly?: boolean; explain?: Reference };
  /** A step of the email workflow (ADR-0009). The address travels here and nowhere else. */
  email?: EmailAsk;
  /** How firmly the conversation is closing: "bye" ends it, "thanks" only gets the closing message. */
  close?: "hard" | "soft";
  /** The user's choice about voice notes ("audio on", "audio off", "read that to me", "is audio on?"). */
  audio?: "on" | "off" | "once" | "status";
  /** D85: offer (describe it and ask), on, off, decline (a "no" to the offer), about. */
  primer?: "offer" | "on" | "off" | "decline" | "about";
  /** A definitional question (ADR-0008): the term asked about, or none when "what does that mean?" found nothing in focus. */
  knowledge?: KnowledgeAsk;
  reasoning: string;
}

export function emptyInterpretation(text: string): Interpretation {
  return {
    intent: "unknown",
    confidence: 0.3,
    source: "rules",
    filters: {},
    noMaxPrice: false,
    resolvedText: text,
    reasoning: "no rule matched",
  };
}

export function hasFilters(filters: Partial<PropertyFilters>): boolean {
  return Object.values(filters).some((value) => value != null);
}
