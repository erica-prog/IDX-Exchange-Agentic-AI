// Intent classification: rules first (zero cost, testable), an optional LLM
// fallback for low-confidence turns (wired in src/llm, gated by IDX_LLM).

import type { LlmProvider } from "../llm/provider.js";
import { classifyWithLlm } from "../llm/intent.js";
import { redactContacts, redactEmails, type Focus, type UserSession } from "../memory/session.js";
import {
  ADDRESS_NO,
  ADDRESS_YES,
  AGENT_CONTACT,
  BUY_INTENT,
  LISTING_EMAIL,
  WEATHER,
  AUDIO_NO,
  AUDIO_YES,
  CLOSE_HARD,
  CLOSE_SOFT,
  CONTINUE_PATTERN,
  EMAIL_CANCEL,
  EMAIL_CANCEL_NAMED,
  EMAIL_NOT_OURS,
  EMAIL_NOUN,
  EMAIL_REPORT,
  EMAIL_REQUEST,
  EMAIL_SUMMARY,
  EMAIL_ALERT,
  STRONG_REPORT,
  EMAIL_SEND,
  findEmailAddress,
  EXPLAIN_PATTERN,
  GREETING_PATTERN,
  HELP_PATTERN,
  isDecline,
  HOME_PRICE_QUESTION,
  NEGOTIATE_PATTERN,
  NO_PATTERN,
  parseAudioCommand,
  parseEmbeddedReference,
  parseFeedback,
  parseReference,
  parseRefinement,
  parseUndo,
  RECALL_PATTERN,
  RECOMMEND_PATTERN,
  RESET_PATTERN,
  RESUME_PATTERN,
  SPOKEN_ADDRESS,
  YES_PATTERN,
  HOME_LOCATION,
} from "../nlu/commands.js";
import { CITY_DISCOVERY, descriptiveWordCount, extractDescription, FOR_SALE_NOW, looksLikeSearch, SEARCH_ACTION } from "../nlu/description.js";
import { emptyInterpretation, hasFilters, type Interpretation, type MarketQuestion, type QuestionSlot } from "../nlu/interpretation.js";
import { collapseRepeatedWords, isKnownTerm, normalizeTerm } from "../nlu/known-terms.js";

/** D85: a plain yes to the primer offer; "show me" or "go ahead" are left for any question still open. */
const PRIMER_YES = /^\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|turn\s+it\s+on|yes,?\s+(?:please|turn\s+it\s+on))\s*(?:please)?\s*[.!]*$/i;
/** D85: "enable the primer always", "always use the primer", "primer on". */
const PRIMER_ON = /\b(?:enable|turn\s+on|switch\s+on|start\s+using|activate|use)\s+(?:the\s+)?primer\b|\b(?:always|by\s+default)\s+(?:use|ask|answer\s+from)\s+the\s+primer\b|^\s*(?:the\s+)?primer\s+on\s*[.!]*$/i;
const PRIMER_OFF = /\b(?:disable|turn\s+off|switch\s+off|stop\s+using|don'?t\s+use|no\s+more)\s+(?:the\s+)?primer\b|^\s*(?:the\s+)?primer\s+off\s*[.!]*$/i;
const PRIMER_ABOUT = /^\s*(?:what(?:'s|\s+is)\s+the\s+primer|tell\s+me\s+about\s+the\s+primer|is\s+the\s+primer\s+on)\s*[?.!]*$/i;

/** "Tell me more", "more", "go on", "more detail": asked right after a definition. */
const MORE_ABOUT = /^\s*(?:(?:can\s+you\s+|please\s+)?(?:tell\s+me|say|explain)\s+(?:a\s+(?:bit|little)\s+)?more(?:\s+(?:about\s+(?:that|it|this)|on\s+(?:that|it|this)))?|more(?:\s+(?:detail|details|please|on\s+that|about\s+that))?|go\s+on|details?\s+please|full\s+(?:passage|definition|explanation))\s*(?:please)?\s*[.!?]*$/i;
import { NOW_QUESTION, parseColumnsQuestion, parseKnowledgeQuestion, parseSectionQuestion, SAVED_SUMMARY } from "../nlu/knowledge-question.js";
import { parseColumnQuestion } from "../nlu/columns.js";
import { escapeRegExp, findCityMentions, suggestCities } from "../nlu/location.js";
import { isMetricId, METRICS } from "../agents/market-analytics/metrics.js";
import { BRIEF_PATTERN, COMPS_PATTERN, MARKET_PATTERN, MAX_COMPARED_CITIES, parseMarketQuestion, parseWindow, PRICE_CHECK_PATTERN } from "../nlu/market-question.js";
import { parsePropertyQuery, withoutLocationPhrases, type PropertyFilters } from "../nlu/property-filters.js";
import { SIMILAR_SALES_PATTERN, SOLD_HOMES_PATTERN, SOLD_STATISTICS_PATTERN } from "../nlu/sold.js";

/** D193: "and Glendale", "add Glendale", "also Glendale too", "add Orange and Hemet to the comparison". */
const ADD_CITY_LEAD = /^\s*(?:and|add|also|plus|include)\b/i;
const ADD_CITY_FILLER = /^(?:[\s,.!?]|\b(?:and|add|also|plus|include|too|as\s+well|to|the|comparison|that|this|list|please)\b)*$/i;

/**
 * D193: a message that only adds cities, right after a city comparison, widens that comparison: same metrics, window
 * and segment, the new cities after the old ones up to the limit, and the ones that do not fit named as left out.
 * Anything else ("what about Glendale", a question of its own, a snapshot or a types comparison) routes as before.
 */
export function widenComparison(text: string, focus: Focus | undefined, knownCities: readonly string[]): MarketQuestion | null {
  const previous = focus?.kind === "market" ? focus.market : undefined;
  if (previous?.comparison !== "cities" || !ADD_CITY_LEAD.test(text)) return null;
  const mentions = findCityMentions(text, knownCities).sort((a, b) => a.index - b.index);
  if (!mentions.length) return null;
  let words = text.replace(/\s+/g, " ");
  for (const m of mentions) words = words.replace(new RegExp(escapeRegExp(m.city), "i"), " ");
  if (!ADD_CITY_FILLER.test(words)) return null;
  const added = mentions.map((m) => m.city).filter((c) => !previous.scope.cities.includes(c));
  const room = Math.max(0, MAX_COMPARED_CITIES - previous.scope.cities.length);
  const cities = [...previous.scope.cities, ...added.slice(0, room)].sort((a, b) => a.localeCompare(b));
  const widened: MarketQuestion = { ...previous, scope: { ...previous.scope, cities } };
  delete widened.leftOutCities;
  const leftOut = added.slice(room);
  if (leftOut.length) widened.leftOutCities = leftOut;
  return widened;
}

export interface RouterContext {
  session: UserSession;
  knownCities: readonly string[];
  llm?: LlmProvider;
  /** Below this confidence the LLM fallback runs when one is configured. */
  llmThreshold?: number;
}

export const LLM_FALLBACK_THRESHOLD = 0.6;

const HARD_FILTERS = [
  "city", "minPrice", "maxPrice", "maxPriceExclusive", "priceTarget", "beds", "maxBeds", "baths", "sqft", "type", "pool", "view", "maxHoa", "garage", "maxDaysOnMarket", "stories",
  "minLotSqft", "minYearBuilt", "maxYearBuilt", "schoolDistrict", "fireplace", "waterfront", "basement", "newConstruction",
] as const;

const NOT_A_PLACE = /\b(?:what|who|when|where|why|how|tell|joke|weather|time|thanks|please|can|could|would|should|do|does|is|are|hmm|umm|uh|well)\b/i;

function normalize(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

/** Replaces "there" / "here" / "that city" with the remembered city. */
/** Words that make a "property types" message a question about figures or sales, not about definitions (review F2). */
const SECTION_DATA_WORDS = /\b(?:sold|sell|sells|selling|sale|sales|price|prices|priced|cost|median|average|mean|fastest|slowest|cheapest|most\s+expensive|for\s+sale|available|listed|listings?|inventory|market|trend|compare\s+(?:prices|sales))\b/i;

export function resolveDeixis(text: string, city: string | undefined): { text: string; resolved: boolean } {
  if (!city) return { text, resolved: false };
  let resolved = false;
  const replaced = text.replace(
    /\b(?:over there|around there|around here|there|here|in that (?:city|area|town|place|market)|that (?:city|area|town|market)|in this (?:city|area|town|market)|this (?:city|area|town|market)|the same (?:city|area|town|place))\b(?!\s*(?:is|are|'s|was|were|any|anything|a |an |no |some|isn't|aren't|you go))/gi,
    () => {
      resolved = true;
      return `in ${city}`;
    },
  );
  return { text: resolved ? replaced.replace(/\bin in\b/gi, "in") : text, resolved };
}

function canonicalCity(raw: string | null, text: string, knownCities: readonly string[]): { city: string | null; unknown?: string } {
  const mention = findCityMentions(text, knownCities)[0]?.city ?? null;
  if (mention) return { city: mention };
  if (!raw) return { city: null };
  const exact = knownCities.find((c) => c.toLowerCase() === raw.toLowerCase());
  if (exact) return { city: exact };
  // A bare phrase only counts as a place name when it looks like one.
  if (raw.split(" ").length > 3 || NOT_A_PLACE.test(raw)) return { city: null };
  return { city: null, unknown: raw };
}

function pendingSlot(session: UserSession): QuestionSlot | undefined {
  return session.discourse.pendingQuestion?.slot;
}

function answers(slot: QuestionSlot | undefined, filters: Partial<PropertyFilters>, noMax: boolean, monthly: number | null): QuestionSlot | undefined {
  if (!slot) return undefined;
  if (slot === "city" && filters.city) return "city";
  if (slot === "sold_city" && filters.city) return "sold_city";
  if (slot === "budget" && (filters.maxPrice != null || filters.minPrice != null || noMax || monthly != null)) return "budget";
  if (slot === "type" && filters.type) return "type";
  return undefined;
}

export async function classifyByRules(message: string, ctx: RouterContext): Promise<Interpretation> {
  const raw = normalize(message);
  // An email address is read once, here, for the email workflow. Every other rule, the remembered query,
  // and the fallback model see the placeholder instead (ADR-0009).
  const typedAddress = findEmailAddress(raw);
  const text = redactEmails(raw);
  const { session, knownCities } = ctx;
  const focus = session.discourse.focus;
  const base = emptyInterpretation(text);

  if (!text) return { ...base, intent: "unknown", confidence: 1, reasoning: "empty message" };
  if (RESET_PATTERN.test(text)) return { ...base, intent: "reset", confidence: 1, reasoning: "reset command" };
  if (HELP_PATTERN.test(text)) return { ...base, intent: "help", confidence: 1, reasoning: "help request" };
  // Voice notes are the user's choice, whatever is in focus: "audio on", "audio off", "read that to me".
  const audio = parseAudioCommand(text);
  if (audio) return { ...base, intent: "audio", confidence: 0.95, audio, reasoning: `voice notes: ${audio}` };
  // The primer is the user's choice too (D85). A yes or no right after it was described answers that offer.
  if (session.discourse.primerOffered && PRIMER_YES.test(text)) return { ...base, intent: "primer", confidence: 0.95, primer: "on", reasoning: "accepted the primer" };
  if (session.discourse.primerOffered && AUDIO_NO.test(text)) return { ...base, intent: "primer", confidence: 0.95, primer: "decline", reasoning: "declined the primer" };
  const primer = PRIMER_OFF.test(text) ? "off" : PRIMER_ON.test(text) ? "offer" : PRIMER_ABOUT.test(text) ? "about" : null;
  if (primer) return { ...base, intent: "primer", confidence: 0.95, primer, reasoning: `primer: ${primer}` };

  // "Do you mean Pasadena?" / "Would you like to see those sales?" answered with yes or no.
  const pendingConfirmation = session.discourse.pendingConfirmation;
  if (pendingConfirmation && YES_PATTERN.test(text)) {
    return { ...pendingConfirmation.interpretation, needsConfirmation: undefined, confirmation: "yes", confidence: 0.95, source: "rules", reasoning: "confirmed the pending question" };
  }
  if (pendingConfirmation?.kind === "price" && (NO_PATTERN.test(text) || isDecline(text))) {
    // "No, under $900k" gives the price instead; a plain no or "skip" searches without one (the budget question follows).
    const { minPrice: _min, maxPrice: _max, priceTarget: _target, ...rest } = pendingConfirmation.interpretation.filters;
    void _min; void _max; void _target;
    const given = await parsePropertyQuery(text);
    const price = Object.fromEntries((['minPrice', 'maxPrice', 'priceTarget', 'maxPriceExclusive'] as const).filter((k) => given[k] != null).map((k) => [k, given[k]]));
    return { ...pendingConfirmation.interpretation, filters: { ...rest, ...price }, priceMeaning: given.priceMeaning, needsConfirmation: undefined, confirmation: "no", confidence: 0.95, source: "rules", reasoning: Object.keys(price).length ? "gave a different price" : "declined the suggested price" };
  }
  if (pendingConfirmation && NO_PATTERN.test(text)) {
    if (pendingConfirmation.kind === "spelling") {
      // Issues-3 D201: "no" to "Did you mean Hemet?" keeps the request and asks for its city; "no, Glendale" names it.
      const stored = pendingConfirmation.interpretation;
      const named = findCityMentions(text, knownCities)[0]?.city;
      const { city: _city, ...rest } = stored.filters;
      void _city;
      return {
        ...stored,
        unknownCity: undefined,
        needsConfirmation: undefined,
        confirmation: "no",
        confidence: 0.95,
        source: "rules",
        reasoning: named ? `declined the suggested spelling and named ${named}` : "declined the suggested spelling",
        filters: named ? { ...rest, city: named } : rest,
        market: stored.market ? { ...stored.market, scope: { ...stored.market.scope, cities: named ? [named] : [] } } : undefined,
      };
    }
    if (pendingConfirmation.kind === "city") {
      const market = pendingConfirmation.interpretation.market;
      const named = findCityMentions(text, knownCities)[0]?.city;
      const cities = named ? [named] : [];
      return {
        ...(named ? pendingConfirmation.interpretation : base),
        intent: pendingConfirmation.interpretation.intent === "comps" ? "comps" : pendingConfirmation.interpretation.intent === "price_check" ? "price_check" : "market",
        needsConfirmation: undefined,
        confirmation: "no",
        confidence: 0.95,
        source: "rules",
        reasoning: named ? `declined the suggested city and named ${named}` : "declined the suggested city",
        market: market ? { ...market, scope: { ...market.scope, cities } } : undefined,
        filters: named ? { ...pendingConfirmation.interpretation.filters, city: named } : {},
      };
    }
    return { ...base, intent: "smalltalk", confirmation: "no", confidence: 0.95, reasoning: "declined the offer" };
  }

  // The email workflow (ADR-0009). An open step (the address question, the read-back, the preview) is answered
  // before any other reading of the message. A read-back and a preview last for one message: the orchestrator
  // sets them aside when the next message is about something else.
  const emailState = session.discourse.email;
  const stage = emailState?.stage;
  const emailStep = (action: NonNullable<Interpretation["email"]>["action"], reasoning: string, extra: Partial<NonNullable<Interpretation["email"]>> = {}): Interpretation => ({
    ...base,
    intent: "email",
    confidence: 0.95,
    email: { action, ...extra },
    reasoning,
  });
  // Something given as an address that cannot be used as one: a typo ("pat@example") or one said aloud.
  const badAddress: "malformed" | "spoken" | null = typedAddress ? null : /\S@\S/.test(raw) ? "malformed" : SPOKEN_ADDRESS.test(text) ? "spoken" : null;
  if (stage === "confirm_address") {
    if (typedAddress) return emailStep("address", "gave a different email address", { address: typedAddress });
    if (badAddress) return emailStep("address", "gave something that is not a usable address", { problem: badAddress });
    if (ADDRESS_YES.test(text) || AUDIO_YES.test(text) || YES_PATTERN.test(text)) return emailStep("confirm_yes", "confirmed the email address");
    if (ADDRESS_NO.test(text) || AUDIO_NO.test(text)) return emailStep("confirm_no", "the email address was wrong");
    if (EMAIL_CANCEL.test(text)) return emailStep("cancel", "cancelled the email before confirming the address");
  }
  if (stage === "preview") {
    // Only a message with the word "send" approves. A bare "yes" is asked for that word.
    if (EMAIL_SEND.test(text)) return emailStep("send", "approved the email draft");
    if (EMAIL_CANCEL.test(text) || AUDIO_NO.test(text)) return emailStep("cancel", "cancelled the email draft");
    if (typedAddress) return emailStep("address", "changed the email address", { address: typedAddress });
    if (badAddress) return emailStep("address", "gave something that is not a usable address", { problem: badAddress });
    if (AUDIO_YES.test(text) || YES_PATTERN.test(text) || (CLOSE_SOFT.test(text) && !CLOSE_HARD.test(text))) return emailStep("nudge", "agreed without the word send");
    if (CLOSE_HARD.test(text)) return emailStep("close", "said goodbye without approving the draft");
  }
  if (stage === "address") {
    if (typedAddress) return emailStep("address", "gave an email address", { address: typedAddress });
    if (badAddress) return emailStep("address", "gave something that is not a usable address", { problem: badAddress });
    // A bare "cancel" answers the address question only when that question was the last thing said.
    if ((EMAIL_CANCEL.test(text) || AUDIO_NO.test(text)) && session.discourse.lastIntent === "email") return emailStep("cancel", "cancelled the email at the address question");
  }
  // The whole message must be the cancellation and must name the email: "skip the pool and show the market report" is a question.
  if (EMAIL_CANCEL_NAMED.test(text) && EMAIL_NOUN.test(text)) return emailStep("cancel", "cancelled the email by name");
  // Requests the assistant does not handle are answered for what they are, never run as a home search.
  if (WEATHER.test(text)) return { ...base, intent: "unknown", confidence: 0.95, outOfScope: "weather", reasoning: "asks about the weather" };
  if (AGENT_CONTACT.test(text)) {
    const which = parseEmbeddedReference(text);
    return { ...base, intent: "reference", confidence: 0.9, agentContact: true, ...(which ? { reference: which } : {}), reasoning: "asks for the listing agent's contact" };
  }
  if (HOME_LOCATION.test(text)) return { ...base, intent: "reference", confidence: 0.9, homeLocation: true, reasoning: "asks where the home in view is" };
  // "send it" or "send" alone answers a preview above; here a bare "send both" or "email me these listings" is a listing email.
  // Alerts when new homes come up: answered as not available, never as an email or a report.
  if (EMAIL_ALERT.test(text)) return { ...base, intent: "unknown", confidence: 0.95, outOfScope: "alerts", reasoning: "asks for alerts on new listings" };
  if (LISTING_EMAIL.test(text) && !/\b(?:summary|recap|conversation)\b/i.test(text) && !STRONG_REPORT.test(text) && stage !== "preview") {
    const include = [...text.matchAll(/#\s?(\d+)/g)].map((m) => Number(m[1]));
    return emailStep("request", "asked for one listing by email", { kind: "listing", ...(include.length ? { include } : {}), ...(typedAddress ? { address: typedAddress } : {}) });
  }
  // A request for something by email (D74-D78). The address is matched on the raw message, since `text` has it redacted.
  if (EMAIL_REQUEST.test(raw) && !EMAIL_NOT_OURS.test(text)) {
    const named = findCityMentions(withoutLocationPhrases(text), knownCities)[0]?.city;
    const marketCity = focus?.kind === "market" ? focus.city : undefined;
    const reportFor = (city: string | undefined, reasoning: string) => emailStep("request", reasoning, { kind: "report", ...(city ? { city } : {}), ...(typedAddress ? { address: typedAddress } : {}) });
    // A report by any of its names; "market summary" is a report, a plain summary or recap is the removed feature.
    if (EMAIL_REPORT.test(text)) return reportFor(named ?? marketCity, "asked for a market report by email");
    if (EMAIL_SUMMARY.test(text)) return emailStep("unsupported", "conversation-summary email has been removed");
    if (named) return reportFor(named, "asked for a city's market report by email");
    // "Email me this": what is on screen decides (D76).
    if (focus?.kind === "market") return reportFor(marketCity, "asked to email the market on screen");
    if (focus?.kind === "listings") return emailStep("request", "asked to email the home on screen", { kind: "listing", ...(typedAddress ? { address: typedAddress } : {}) });
    return emailStep("clarify", "asked to email something without saying what");
  }
  if (CLOSE_HARD.test(text) || CLOSE_SOFT.test(text)) {
    const hardClose = CLOSE_HARD.test(text);
    if (hardClose && emailState && (stage === "address" || stage === "confirm_address")) return emailStep("close", "said goodbye with an unfinished email");
    return { ...base, intent: "close", confidence: 0.95, close: hardClose ? "hard" : "soft", reasoning: hardClose ? "said goodbye" : "said thanks" };
  }

  // A bare yes or no right after the audio offer answers it, unless a real question is open.
  if (session.discourse.audioOffered && !pendingConfirmation && !session.discourse.pendingQuestion) {
    if (AUDIO_YES.test(text)) return { ...base, intent: "audio", confidence: 0.9, audio: "on", reasoning: "accepted the audio offer" };
    if (AUDIO_NO.test(text)) return { ...base, intent: "audio", confidence: 0.9, audio: "off", reasoning: "declined the audio offer" };
  }

  // "Tell me more" right after a definition: the full passages for the same question (D81).
  const lastKnowledge = session.discourse.lastKnowledge;
  const pagesHomes = focus?.kind === "listings" && /^\s*(?:more|go\s+on)\s*(?:please)?\s*[.!?]*$/i.test(text);
  if (lastKnowledge && session.discourse.lastIntent === "knowledge" && MORE_ABOUT.test(text) && !pagesHomes) {
    // The sources follow the mode now (the primer chip may have been cleared since), not the earlier question's.
    const { sources: _earlier, ...question } = lastKnowledge;
    void _earlier;
    return { ...base, intent: "knowledge", confidence: 0.9, knowledge: { ...question, full: true }, reasoning: "asked for more on the last definition" };
  }
  // Issues-3 D194: one column by its exact name ("tell me more about LA1_UserLastName", a bare "BuyerAgentLastName"), in
  // the table named, the table whose column list (or column) was just shown, or the table that has it.
  const shownTable = session.discourse.lastIntent === "knowledge" ? lastKnowledge?.columns?.table ?? lastKnowledge?.field?.table : undefined;
  const columnQ = parseColumnQuestion(text, shownTable);
  if (columnQ) {
    return { ...base, intent: "knowledge", confidence: 0.9, knowledge: { query: columnQ.name, field: { name: columnQ.name, table: columnQ.table } }, reasoning: `asks about one column (${columnQ.name} in ${columnQ.table})` };
  }
  if (CONTINUE_PATTERN.test(text)) return { ...base, intent: "continue", confidence: 0.95, reasoning: "continuation word" };
  // "And now?" after a saved summary or a snapshot: the live numbers for that city.
  if (NOW_QUESTION.test(text) && focus?.kind === "market" && focus.city) {
    return { ...base, intent: "market", confidence: 0.9, market: { metrics: [], scope: { cities: [focus.city] }, depth: "quick" }, reasoning: "asks for the current numbers of the market in focus" };
  }
  if (EXPLAIN_PATTERN.test(text)) return { ...base, intent: "explain", confidence: 0.95, reasoning: "asked for the basis" };
  if (RECALL_PATTERN.test(text) && !SAVED_SUMMARY.test(text)) return { ...base, intent: "recall", confidence: 0.95, reasoning: "asked for a recap" };
  if (RESUME_PATTERN.test(text)) return { ...base, intent: "resume", confidence: 0.95, reasoning: "asked to resume an earlier search" };

  const undo = parseUndo(text);
  if (undo) {
    const refinement = { remove: undo.field ? [undo.field] : [], unsupported: [] };
    return { ...base, intent: "undo", confidence: 0.9, refinement, reasoning: undo.field ? `drop ${undo.field}` : "undo last change" };
  }

  const reference = parseReference(text);
  if (reference && !NEGOTIATE_PATTERN.test(text) && !reference.wantsSimilar) {
    return {
      ...base,
      intent: "reference",
      ...(BUY_INTENT.test(text) ? { purchase: true } : {}),
      confidence: focus?.kind === "listings" || focus?.kind === "comps" ? 0.9 : 0.7,
      reference,
      reasoning: "reference to a shown item",
    };
  }

  // Feedback on a recommendation list: "not #3", "more like #1, less like #2", "why #2?", "same city only".
  const recommending = focus?.kind === "listings" && focus.mode === "recommend";
  const feedback = recommending ? parseFeedback(text) : null;
  if (feedback) {
    if (feedback.explain) return { ...base, intent: "explain", confidence: 0.9, feedback, reasoning: "asked why a recommendation was made" };
    return { ...base, intent: "recommend", confidence: 0.9, feedback, reasoning: "feedback on the recommendations" };
  }
  // On a plain list, "more like #2 and less like #3" starts recommendations from #2 with #3 pushed down.
  const listFeedback = focus?.kind === "listings" && !recommending ? parseFeedback(text) : null;
  if (listFeedback?.like.length && listFeedback.dislike.length) {
    const [seed, ...like] = listFeedback.like;
    return { ...base, intent: "recommend", confidence: 0.85, reference: { ...seed!, wantsSimilar: true }, feedback: { ...listFeedback, like }, reasoning: "recommend from one listed home, less like another" };
  }

  if (GREETING_PATTERN.test(text)) return { ...base, intent: "smalltalk", confidence: 0.95, reasoning: "greeting or acknowledgement" };

  const slot = pendingSlot(session);
  if (slot && slot !== "listing" && slot !== "comps_offer" && slot !== "confirm_city" && slot !== "similar_sales" && isDecline(text)) {
    return { ...base, intent: "search", confidence: 0.9, answersQuestion: slot, declinedQuestion: true, reasoning: `declined the ${slot} question` };
  }

  // Which city "there" means: the listing the user just opened, else the current focus, else the search city.
  // A market focus outranks an older opened listing, so "the full analysis" stays with the market just discussed.
  const rememberedCity =
    focus?.kind === "market" || focus?.kind === "comps"
      ? focus.city ?? session.discourse.lastReferencedCity ?? session.city ?? undefined
      : session.discourse.lastReferencedCity ?? focus?.city ?? session.city ?? undefined;
  // An explicitly named city always wins over "there" ("how is the market there in Malibu?").
  // "Walnut Valley Unified" names a school district, not the city of Walnut.
  const namesCity = findCityMentions(withoutLocationPhrases(text), knownCities).length > 0;
  const deixis = namesCity ? { text, resolved: false } : resolveDeixis(text, rememberedCity);
  const resolvedText = deixis.text;
  const parsed = await parsePropertyQuery(resolvedText);
  const cityInfo = canonicalCity(parsed.city, withoutLocationPhrases(resolvedText), knownCities);
  const filters: Partial<PropertyFilters> = {};
  for (const field of HARD_FILTERS) {
    if (field === "city") continue;
    if (parsed[field] != null) Object.assign(filters, { [field]: parsed[field] });
  }
  if (cityInfo.city) filters.city = cityInfo.city;
  if (parsed.priceMeaning === "stated" && parsed.priceTarget != null) {
    if (/#\s?\d/.test(resolvedText)) {
      // "#2 is $1m?" asks about a home on screen, not for a new price filter (review F6).
      delete filters.minPrice; delete filters.maxPrice; delete filters.priceTarget;
      parsed.priceMeaning = null;
    } else if (slot === "budget") {
      // The budget question asks for a maximum: "$800k" in reply is that maximum (review F3).
      delete filters.minPrice; delete filters.priceTarget;
      filters.maxPrice = parsed.priceTarget;
      parsed.priceMeaning = null;
    }
  }
  // Lot size, year built, and school district are real filters now; "good schools" is still unsupported.
  const covered = new Set([
    ...(parsed.minLotSqft != null ? ["lot size"] : []),
    ...(parsed.minYearBuilt != null || parsed.maxYearBuilt != null || parsed.newConstruction ? ["year built"] : []),
    ...(parsed.schoolDistrict ? ["school quality"] : []),
  ]);
  const unsupported = (parseRefinement(resolvedText)?.unsupported ?? []).filter((u) => !covered.has(u));
  // Descriptive words the new filters enforce, so "3 bed homes with a fireplace" stays a structured search.
  for (const [flag, words] of [[parsed.fireplace, ["fireplace"]], [parsed.waterfront, ["waterfront", "lakefront"]]] as const) {
    if (flag) for (const w of words) covered.add(w);
  }
  if (parsed.transaction === "rent") unsupported.push("rentals");
  const interp: Interpretation = {
    ...base,
    filters,
    noMaxPrice: parsed.noMaxPrice,
    // A rental budget is never a purchase-price estimate.
    monthlyBudget: parsed.transaction === "rent" ? null : parsed.monthlyBudget,
    ...(parsed.priceMeaning ? { priceMeaning: parsed.priceMeaning } : {}),
    transaction: parsed.transaction,
    resolvedText,
    pivot: deixis.resolved || undefined,
    ...(unsupported.length ? { unsupported } : {}),
  };
  if (cityInfo.unknown) interp.unknownCity = { raw: cityInfo.unknown, suggestions: suggestCities(cityInfo.unknown, knownCities) };
  // A capitalized place after "at", "near", or "around" that is not a known city but is close to one: a misspelling.
  const placeAfter = !cityInfo.city && !cityInfo.unknown ? /\b(?:at|near|around|in)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s*[?.!]*$/.exec(text)?.[1] : undefined;
  if (placeAfter && !knownCities.some((c) => c.toLowerCase() === placeAfter.toLowerCase())) {
    const close = suggestCities(placeAfter, knownCities);
    if (close.length) {
      interp.unknownCity = { raw: placeAfter, suggestions: close };
      cityInfo.unknown = placeAfter;
    }
  }

  // Definitional questions (ADR-0008) come before the market rules: "what does days on market mean?" is not a snapshot.
  // A hard filter other than the city or a type word ("what is a 3 bed condo in Irvine") is still a search.
  const knowledgeQ = parseKnowledgeQuestion(resolvedText);
  const constrainedBeyondCity = Object.keys(filters).some((k) => k !== "city" && k !== "maxPriceExclusive" && k !== "type");
  // D141: "what are the main property types?" asks for a whole section of the primer; with a city or a filter it is a search.
  // Review F7: read the user's own words, so "what types of homes are there?" after a Pasadena search is still this
  // question ("there" was resolved to the remembered city); a city the user typed keeps it a search.
  // Review F2: figures and sales by type ("median price by property type", "which types sell fastest", "what types
  // of homes sold recently") are market or sold questions, never the primer section.
  const sectionQ = parseSectionQuestion(text);
  const cityFromThere = deixis.resolved && Boolean(filters.city);
  // F8: the words that named the section do not count ("the stages of a home sale" asks about the process, not sales).
  const beyondSection = sectionQ ? text.replace(sectionQ.phrase, " ") : text;
  const asksData = MARKET_PATTERN.test(text) || COMPS_PATTERN.test(text) || PRICE_CHECK_PATTERN.test(text) || SECTION_DATA_WORDS.test(beyondSection);
  // "steps in buying a home": the parser's unknown place "buying a home" is part of the section's own words.
  const unknownPlace = cityInfo.unknown && !(sectionQ && sectionQ.phrase.toLowerCase().includes(cityInfo.unknown.toLowerCase()));
  if (sectionQ && (!filters.city || cityFromThere) && !unknownPlace && !constrainedBeyondCity && filters.maxPrice == null && !reference && !asksData) {
    return { ...interp, intent: "knowledge", confidence: 0.9, knowledge: { query: collapseRepeatedWords(resolvedText), section: sectionQ.section }, filters: {}, unknownCity: undefined, reasoning: "asks for a whole primer section (D141)" };
  }
  // F4 (owner-approved follow-up): "what columns are in the dataset?", "list the columns of the sold homes table": the
  // table's whole column list from the schema notes. Read from the user's own words; a city the user typed is a search.
  // An unknown place is no bar: "in the dataset" reads as one, and the parser accepts only table words.
  const columnsQ = parseColumnsQuestion(text);
  if (columnsQ && (!filters.city || cityFromThere) && !reference) {
    return { ...interp, intent: "knowledge", confidence: 0.9, knowledge: { query: `columns of ${columnsQ.table}`, columns: columnsQ }, filters: {}, unknownCity: undefined, reasoning: `asks for a table's column list (${columnsQ.table}${columnsQ.named ? "" : ", by default"})` };
  }
  if (knowledgeQ && !constrainedBeyondCity && !reference && !SIMILAR_SALES_PATTERN.test(resolvedText)) {
    if (knowledgeQ.form === "deictic") {
      const metric = focus?.kind === "market" ? focus.market?.metrics.find(isMetricId) : undefined;
      const knowledge = metric ? { query: `what does ${METRICS[metric].label} mean`, metric, deictic: true } : { query: "", deictic: true };
      return { ...interp, intent: "knowledge", confidence: 0.85, knowledge, filters: {}, unknownCity: undefined, reasoning: metric ? `asks what the last metric (${metric}) means` : "asks what that means with no term in focus" };
    }
    const market = await parseMarketQuestion(resolvedText, knownCities, undefined);
    // Issues-2 R1: a longer named term that contains a metric's name is its own concept ("cumulative days on market"
    // is CDOM, not DOM), so this assistant's DOM rule is not attached to it.
    const subject = normalizeTerm(knowledgeQ.subject);
    const found = market.metrics.find(isMetricId);
    const ownConcept = found != null && subject !== METRICS[found].label && subject.includes(METRICS[found].label) && isKnownTerm(subject);
    const metric = ownConcept ? undefined : found;
    // The whole question goes to the retriever (a bare "DOM" embeds poorly); a city phrase is removed when the figure is asked too.
    // Issues-3 U2 review: the focus city stands in only when the message names no place (F1: "what is DOM in Fresno?"
    // is not Irvine's), and only when the focus is one city's answer (F2: a comparison or a ranking has no one subject).
    const placeNamed = Boolean(cityInfo.unknown || interp.unknownCity);
    const oneCityFocus = focus?.kind === "market" && !focus.market?.ranking && (focus.market?.scope.cities.length ?? 0) <= 1;
    const city = filters.city ?? market.scope.cities[0] ?? (metric && oneCityFocus && !placeNamed ? focus.city : undefined);
    const asked = collapseRepeatedWords(resolvedText);
    const query = city ? asked.replace(new RegExp(`\\s+(?:in|for|at|around)\\s+${city}(?=\\s*[?.!]*\\s*$)`, "i"), "") : asked;
    // "What's a good price in Pasadena?": a city with no metric word is a figure or a listing, not a term; the later rules decide.
    const figureNotTerm = knowledgeQ.form === "what_is" && Boolean(city) && !metric;
    // Issues-3 D197: "what does DOM mean?" after a Pasadena snapshot names no city: the definition alone, with
    // Pasadena's figure offered. A city in the message ("in Pasadena", or "there", resolved above) still adds it.
    if (metric && city && !filters.city && !market.scope.cities.length) {
      return { ...interp, intent: "knowledge", confidence: 0.9, knowledge: { query, metric, figure: { city } }, filters: {}, unknownCity: undefined, reasoning: "asks what a metric means; the city in focus is offered, not added" };
    }
    if (metric && city) {
      // "What is sale-to-list in Pasadena?": the definition plus the city's current figure.
      interp.market = { metrics: [metric], scope: { cities: [city] }, depth: "quick" };
      return { ...interp, intent: "mixed", secondary: "knowledge", confidence: 0.85, knowledge: { query, metric }, filters: { city }, reasoning: "a definition plus the city's current figure" };
    }
    // The reasoning names the form only: --debug prints it, and the subject is the user's own words.
    if (!figureNotTerm) {
      return { ...interp, intent: "knowledge", confidence: 0.9, knowledge: { query, ...(metric ? { metric } : {}) }, filters: {}, unknownCity: undefined, reasoning: `asks what a term, field, or method means (form: ${knowledgeQ.form})` };
    }
  }

  if (CITY_DISCOVERY.test(resolvedText) && !MARKET_PATTERN.test(resolvedText) && !COMPS_PATTERN.test(resolvedText) && (hasFilters(filters) || looksLikeSearch(resolvedText))) {
    const { city: _named, ...rest } = filters;
    void _named;
    return { ...interp, intent: "search", confidence: 0.85, discoverCities: true, filters: rest, unknownCity: undefined, reasoning: "asks which cities have matching homes" };
  }

  // "What did homes like #2 sell for?": sales like one home, before "like #2" reads as a recommendation.
  if (SIMILAR_SALES_PATTERN.test(resolvedText)) {
    const target = parseEmbeddedReference(resolvedText) ?? reference ?? { word: "this one", wantsSimilar: false, wantsDetails: false };
    const window = parseWindow(resolvedText);
    return { ...interp, intent: "sold_search", confidence: 0.9, similarTo: target, ...(window ? { soldWindow: window } : {}), reasoning: "asks what homes like one home sold for" };
  }

  if ((reference?.wantsSimilar || RECOMMEND_PATTERN.test(resolvedText)) && !NEGOTIATE_PATTERN.test(resolvedText)) {
    const target = reference?.wantsSimilar ? reference : parseEmbeddedReference(resolvedText);
    const refinement = parseRefinement(resolvedText);
    const description = extractDescription(resolvedText, hasFilters(filters), covered);
    return {
      ...interp,
      intent: "recommend",
      confidence: 0.85,
      ...(target ? { reference: target } : {}),
      ...(refinement ? { refinement } : {}),
      ...(description ? { description } : {}),
      reasoning: target ? "recommend from a referenced listing" : "asked for recommendations",
    };
  }

  // Issues-3 U3: "is it a good price?" with a home in view and no price named is that home's negotiating picture. A city
  // named in the message wins ("is it a good price to buy in Irvine?" is about Irvine, review F1).
  const homePrice = HOME_PRICE_QUESTION.test(resolvedText) && Boolean(session.discourse.lastReferencedId) && !/\$|\d/.test(resolvedText) && !namesCity;
  if (NEGOTIATE_PATTERN.test(resolvedText) || homePrice) {
    const target = reference ?? parseEmbeddedReference(resolvedText);
    return { ...interp, intent: "negotiate", confidence: 0.9, ...(target ? { reference: target } : {}), reasoning: "asks about offering below asking" };
  }

  if (parsed.unclearPrice != null && parsed.transaction !== "rent") {
    return { ...interp, intent: "search", confidence: 0.8, needsConfirmation: { price: parsed.unclearPrice }, reasoning: "a price with a word that is not 'dollar'" };
  }

  const widened = widenComparison(text, focus, knownCities);
  if (widened) {
    interp.market = widened;
    return { ...interp, intent: "market", confidence: 0.9, reasoning: "adds a city to the comparison" };
  }

  const marketish = MARKET_PATTERN.test(resolvedText);
  const compsish = COMPS_PATTERN.test(resolvedText);

  const priceCheck = PRICE_CHECK_PATTERN.test(resolvedText);
  // A sentence naming an unknown place ("homes in Pasenda") is a misspelled city, not a description of a home.
  const description = cityInfo.unknown && descriptiveWordCount(resolvedText, covered) === 0 ? null : extractDescription(resolvedText, hasFilters(filters), covered);
  const searchVerb = looksLikeSearch(resolvedText);
  const conjunction = /\b(?:and|also|plus|as well as)\b|[;,]\s*(?:and\s+)?(?:tell|is|are|how|what)/i.test(resolvedText);
  // "Are houses getting cheaper here?" while the focus is a listing search: confirm the city first.
  const confirmCity = deixis.resolved && focus?.kind === "listings" && rememberedCity ? { city: rememberedCity } : undefined;

  const answered = answers(slot, filters, parsed.noMaxPrice, parsed.monthlyBudget);
  if (answered) interp.answersQuestion = answered;
  // "Which city's sales?" answered with a city: still a sold search.
  if (answered === "sold_city") return { ...interp, intent: "sold_search", confidence: 0.9, reasoning: "names the city for the sold search" };
  // A search verb naming a different city outright starts a new task; the old filters do not follow it.
  const previousCity = session.city ?? focus?.city ?? undefined;
  // ... or a different city with its own constraints ("condos in Irvine with no HOA" after a Hemet search); a bare city still refines.
  const ownConstraints = Object.keys(filters).some((k) => k !== "city" && k !== "maxPriceExclusive");
  // "What are the active listings in Los Angeles?" after a sold list or a market answer: back to homes for sale, without the sold list's filters.
  const switchesToActive = FOR_SALE_NOW.test(resolvedText) && ((focus?.kind === "listings" && focus.mode === "sold") || focus?.kind === "market" || focus?.kind === "comps");
  // The fresh search drops the old filters, so "condos for sale" after one city's market answer keeps that city.
  const marketCities = focus?.kind === "market" && !focus.market?.ranking ? focus.market?.scope.cities ?? (focus.city ? [focus.city] : []) : [];
  if (switchesToActive && !filters.city && !namesCity && marketCities.length === 1) filters.city = marketCities[0];
  // "What are the active listings in Los Angeles?" asks for everything listed: no budget question first.
  if (FOR_SALE_NOW.test(resolvedText) && /\b(?:all|every|what(?:'s| are| is)|which|list|everything)\b/i.test(resolvedText) && !parsed.maxPrice && !parsed.monthlyBudget) {
    interp.noMaxPrice = true;
  }
  const freshSearch = Boolean(((SEARCH_ACTION.test(resolvedText) || ownConstraints) && namesCity && filters.city && previousCity && filters.city !== previousCity) || switchesToActive);

  // Sold homes as homes (D10-B): "3 bed homes that sold in Pasadena", or a recent-sales question with filters.
  // A bare "what sold recently in La Jolla" stays the market agent's recent-sales list; statistics stay market questions;
  // "around 2,000 sqft" is a size band for the recent-sales list, not a minimum.
  const aroundSize = /\b(?:around|about|roughly|approximately|close\s+to|near)\s+[\d,]+\s*(?:sq|square)/i.test(resolvedText);
  const constrained = Object.keys(filters).some((k) => k !== "city" && k !== "maxPriceExclusive" && !(k === "sqft" && aroundSize));
  const soldWords = SOLD_HOMES_PATTERN.test(resolvedText);
  if ((soldWords || (compsish && constrained)) && !FOR_SALE_NOW.test(resolvedText) && !SOLD_STATISTICS_PATTERN.test(resolvedText) && !PRICE_CHECK_PATTERN.test(resolvedText) && !(conjunction && marketish && !soldWords)) {
    const window = parseWindow(resolvedText);
    return { ...interp, intent: "sold_search", confidence: 0.85, ...(window ? { soldWindow: window } : {}), ...(freshSearch ? { freshSearch: true } : {}), reasoning: "asks for homes that sold" };
  }

  // A city-only reply to a market question stays a market question. A message that asks its own
  // recent-sales question ("what sold recently in Pasadena") is not a city reply: it routes below as comps.
  const onlyCity = filters.city && Object.keys(filters).filter((k) => k !== "maxPriceExclusive").length === 1 && !parsed.noMaxPrice;
  if (onlyCity && !compsish && !searchVerb && !description && session.discourse.lastIntent === "market" && (slot === "city" || slot === "confirm_city" || focus?.kind === "market")) {
    interp.market = await parseMarketQuestion(resolvedText, knownCities, filters.city ?? undefined);
    return { ...interp, intent: "market", confidence: 0.85, reasoning: "city reply to a market question" };
  }
  // "What about condos?" right after a market answer asks the same question for that type, in the same cities.
  // Asking for homes ("condos for sale", "show me condos") is still a search.
  const onlyType = filters.type && Object.keys(filters).filter((k) => k !== "maxPriceExclusive").length === 1 && !parsed.noMaxPrice;
  const lastMarket = focus?.kind === "market" ? focus.market : undefined;
  if (onlyType && lastMarket && !lastMarket.ranking && lastMarket.comparison !== "types" && lastMarket.scope.cities.length && !compsish && !SEARCH_ACTION.test(resolvedText) && !description && !FOR_SALE_NOW.test(resolvedText)) {
    const segment = { ...(lastMarket.scope.segment ?? {}), type: filters.type! };
    interp.market = { ...lastMarket, scope: { ...lastMarket.scope, segment } };
    return { ...interp, intent: "market", confidence: 0.85, reasoning: "a property type after a market answer" };
  }
  // "Give me the short version" right after a market answer: the short read of the same market.
  if (lastMarket && BRIEF_PATTERN.test(resolvedText) && !namesCity && !hasFilters(filters) && !marketish && !compsish && !description) {
    interp.market = { ...lastMarket, depth: "brief" };
    return { ...interp, intent: "market", confidence: 0.85, reasoning: "the short version of the market answer" };
  }
  if (answered && !marketish && !compsish && !description) {
    return { ...interp, intent: "search", confidence: 0.9, reasoning: "answers the pending question" };
  }

  if (priceCheck && (filters.city || rememberedCity)) {
    interp.market = await parseMarketQuestion(resolvedText, knownCities, rememberedCity);
    return { ...interp, intent: "price_check", confidence: 0.85, ...(confirmCity && !filters.city ? { needsConfirmation: confirmCity } : {}), reasoning: "asks whether a price is fair" };
  }

  if (marketish || compsish) {
    const market = await parseMarketQuestion(resolvedText, knownCities, rememberedCity);
    interp.market = market;
    const marketIntent = compsish && !/\b(?:median|average|avg|trend|per\s+sq|days on market|market\b)/i.test(resolvedText) ? "comps" : "market";
    const wantsListings = (searchVerb || hasFilters(filters) || description) && /\b(?:find|show|search|looking\s+for|for\s+sale|listings?|available|homes?|houses?|condos?|townhomes?|properties)\b/i.test(resolvedText);
    if (wantsListings && conjunction && (filters.city || market.scope.cities.length) && market.comparison !== "types") {
      const parts = resolvedText.split(/\b(?:and|also|plus|as well as)\b|[;,]\s*(?=(?:tell|is|are|how|what)\b)/i);
      const listingPart = parts[0] ?? resolvedText;
      const marketPart = parts.slice(1).join(" ").trim();
      const listingDescription = extractDescription(listingPart, hasFilters(filters), covered);
      if (listingDescription) interp.description = listingDescription;
      // "show homes that sold in Pasadena and are prices rising?": the listing half is a sold list.
      if (SOLD_HOMES_PATTERN.test(listingPart)) interp.soldListings = true;
      if (!filters.city && market.scope.cities[0]) filters.city = market.scope.cities[0];
      // The market half is read on its own, so "under $1M" stays a listing filter, not a sales segment.
      if (marketPart) interp.market = await parseMarketQuestion(marketPart, knownCities, filters.city ?? market.scope.cities[0]);
      return { ...interp, intent: "mixed", secondary: marketIntent, confidence: 0.8, reasoning: "listing request plus a market question" };
    }
    return {
      ...interp,
      intent: marketIntent,
      confidence: 0.85,
      ...(confirmCity ? { needsConfirmation: confirmCity } : {}),
      reasoning: compsish ? "asks about recent sales" : "asks about market statistics",
    };
  }

  const refinement = focus?.kind === "listings" ? parseRefinement(resolvedText) : null;
  if (refinement && !description) {
    interp.refinement = refinement;
    return { ...interp, intent: "refine", confidence: 0.85, reasoning: "relative change to the shown results" };
  }
  if (refinement && description && focus?.kind === "listings") {
    interp.refinement = refinement;
    interp.description = description;
    interp.filters = { ...(focus.filters ?? {}), ...filters };
    return { ...interp, intent: "hybrid", confidence: 0.75, reasoning: "descriptive refinement of the shown results" };
  }

  if (description) {
    interp.description = description;
    const hard = HARD_FILTERS.some((f) => f !== "view" && f !== "maxPriceExclusive" && filters[f] != null);
    return {
      ...interp,
      intent: hard ? "hybrid" : "describe",
      confidence: hard ? 0.8 : 0.7,
      reasoning: hard ? "description plus hard filters" : "descriptive request",
    };
  }

  if (hasFilters(filters) || parsed.noMaxPrice || parsed.monthlyBudget != null) {
    const action = SEARCH_ACTION.test(resolvedText);
    const newCity = filters.city && focus?.kind === "listings" && focus.city && filters.city !== focus.city;
    // A recommendation list is "homes like one home", not a search to move: a new city there starts a search.
    const leavesRecommendation = newCity && focus?.kind === "listings" && focus.mode === "recommend";
    if (focus?.kind === "listings" && !action && !answered && !leavesRecommendation && !(newCity && Object.keys(filters).length > 1)) {
      return { ...interp, intent: "refine", confidence: 0.8, reasoning: newCity ? "same search in another city" : "new constraint for the shown results" };
    }
    if (focus?.kind === "market" && onlyCity && !action) {
      interp.market = await parseMarketQuestion(resolvedText, knownCities, filters.city ?? undefined);
      return { ...interp, intent: "market", confidence: 0.75, reasoning: "new city for the market snapshot" };
    }
    return {
      ...interp,
      intent: "search",
      confidence: answered ? 0.9 : 0.8,
      ...(freshSearch ? { freshSearch: true } : {}),
      reasoning: answered ? "answers the pending question" : freshSearch ? "new search in another city" : "structured constraints",
    };
  }

  if (interp.unknownCity) {
    // Low enough that a configured model gets a say ("hmm" is not a city); the search agent still asks for one.
    return { ...interp, intent: "search", confidence: 0.5, reasoning: "names a place I do not know" };
  }
  if (searchVerb) {
    return { ...interp, intent: "search", confidence: 0.5, reasoning: "search verb without constraints" };
  }
  return { ...interp, intent: "unknown", confidence: 0.3, reasoning: "no rule matched" };
}

export async function classify(message: string, ctx: RouterContext): Promise<Interpretation> {
  const byRules = await classifyByRules(message, ctx);
  const threshold = ctx.llmThreshold ?? LLM_FALLBACK_THRESHOLD;
  if (!ctx.llm || byRules.confidence >= threshold) return byRules;
  try {
    // The model never sees an email address or a phone number.
    return await classifyWithLlm(redactContacts(message), byRules, ctx);
  } catch (error) {
    console.error("router: LLM fallback failed, keeping the rule result:", error);
    return byRules;
  }
}
