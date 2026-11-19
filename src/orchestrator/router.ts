// Intent classification: rules first (zero cost, testable), an optional LLM
// fallback for low-confidence turns (wired in src/llm, gated by IDX_LLM).

import type { LlmProvider } from "../llm/provider.js";
import { classifyWithLlm } from "../llm/intent.js";
import type { UserSession } from "../memory/session.js";
import {
  AUDIO_NO,
  AUDIO_YES,
  CONTINUE_PATTERN,
  EXPLAIN_PATTERN,
  GREETING_PATTERN,
  HELP_PATTERN,
  isDecline,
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
  YES_PATTERN,
} from "../nlu/commands.js";
import { CITY_DISCOVERY, extractDescription, FOR_SALE_NOW, looksLikeSearch, SEARCH_ACTION } from "../nlu/description.js";
import { emptyInterpretation, hasFilters, type Interpretation, type QuestionSlot } from "../nlu/interpretation.js";
import { NOW_QUESTION, parseKnowledgeQuestion, SAVED_SUMMARY } from "../nlu/knowledge-question.js";
import { findCityMentions, suggestCities } from "../nlu/location.js";
import { isMetricId, METRICS } from "../agents/market-analytics/metrics.js";
import { COMPS_PATTERN, MARKET_PATTERN, parseMarketQuestion, parseWindow, PRICE_CHECK_PATTERN } from "../nlu/market-question.js";
import { parsePropertyQuery, withoutLocationPhrases, type PropertyFilters } from "../nlu/property-filters.js";
import { SIMILAR_SALES_PATTERN, SOLD_HOMES_PATTERN, SOLD_STATISTICS_PATTERN } from "../nlu/sold.js";

export interface RouterContext {
  session: UserSession;
  knownCities: readonly string[];
  llm?: LlmProvider;
  /** Below this confidence the LLM fallback runs when one is configured. */
  llmThreshold?: number;
}

export const LLM_FALLBACK_THRESHOLD = 0.6;

const HARD_FILTERS = [
  "city", "minPrice", "maxPrice", "maxPriceExclusive", "beds", "maxBeds", "baths", "sqft", "type", "pool", "view", "maxHoa", "garage", "maxDaysOnMarket", "stories",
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
  const text = normalize(message);
  const { session, knownCities } = ctx;
  const focus = session.discourse.focus;
  const base = emptyInterpretation(text);

  if (!text) return { ...base, intent: "unknown", confidence: 1, reasoning: "empty message" };
  if (RESET_PATTERN.test(text)) return { ...base, intent: "reset", confidence: 1, reasoning: "reset command" };
  if (HELP_PATTERN.test(text)) return { ...base, intent: "help", confidence: 1, reasoning: "help request" };
  // Voice notes are the user's choice, whatever is in focus: "audio on", "audio off", "read that to me".
  const audio = parseAudioCommand(text);
  if (audio) return { ...base, intent: "audio", confidence: 0.95, audio, reasoning: `voice notes: ${audio}` };

  // "Do you mean Pasadena?" / "Would you like to see those sales?" answered with yes or no.
  const pendingConfirmation = session.discourse.pendingConfirmation;
  if (pendingConfirmation && YES_PATTERN.test(text)) {
    return { ...pendingConfirmation.interpretation, needsConfirmation: undefined, confirmation: "yes", confidence: 0.95, source: "rules", reasoning: "confirmed the pending question" };
  }
  if (pendingConfirmation && NO_PATTERN.test(text)) {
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

  // A bare yes or no right after the audio offer answers it, unless a real question is open.
  if (session.discourse.audioOffered && !pendingConfirmation && !session.discourse.pendingQuestion) {
    if (AUDIO_YES.test(text)) return { ...base, intent: "audio", confidence: 0.9, audio: "on", reasoning: "accepted the audio offer" };
    if (AUDIO_NO.test(text)) return { ...base, intent: "audio", confidence: 0.9, audio: "off", reasoning: "declined the audio offer" };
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
    transaction: parsed.transaction,
    resolvedText,
    pivot: deixis.resolved || undefined,
    ...(unsupported.length ? { unsupported } : {}),
  };
  if (cityInfo.unknown) interp.unknownCity = { raw: cityInfo.unknown, suggestions: suggestCities(cityInfo.unknown, knownCities) };

  // Definitional questions (ADR-0008) come before the market rules: "what does days on market mean?" is not a snapshot.
  // A hard filter other than the city or a type word ("what is a 3 bed condo in Irvine") is still a search.
  const knowledgeQ = parseKnowledgeQuestion(resolvedText);
  const constrainedBeyondCity = Object.keys(filters).some((k) => k !== "city" && k !== "maxPriceExclusive" && k !== "type");
  if (knowledgeQ && !constrainedBeyondCity && !reference && !SIMILAR_SALES_PATTERN.test(resolvedText)) {
    if (knowledgeQ.form === "deictic") {
      const metric = focus?.kind === "market" ? focus.market?.metrics.find(isMetricId) : undefined;
      const knowledge = metric ? { query: `what does ${METRICS[metric].label} mean`, metric, deictic: true } : { query: "", deictic: true };
      return { ...interp, intent: "knowledge", confidence: 0.85, knowledge, filters: {}, unknownCity: undefined, reasoning: metric ? `asks what the last metric (${metric}) means` : "asks what that means with no term in focus" };
    }
    const market = await parseMarketQuestion(resolvedText, knownCities, undefined);
    const metric = market.metrics.find(isMetricId);
    // The whole question goes to the retriever (a bare "DOM" embeds poorly); a city phrase is removed when the figure is asked too.
    const city = filters.city ?? market.scope.cities[0] ?? (metric && focus?.kind === "market" ? focus.city : undefined);
    const query = city ? resolvedText.replace(new RegExp(`\\s+(?:in|for|at|around)\\s+${city}(?=\\s*[?.!]*\\s*$)`, "i"), "") : resolvedText;
    // "What's a good price in Pasadena?": a city with no metric word is a figure or a listing, not a term; the later rules decide.
    const figureNotTerm = knowledgeQ.form === "what_is" && Boolean(city) && !metric;
    if (metric && city) {
      // "What is sale-to-list in Pasadena?", or "what does DOM mean?" after a Pasadena snapshot: the definition plus the city's current figure.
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

  if (NEGOTIATE_PATTERN.test(resolvedText)) {
    const target = reference ?? parseEmbeddedReference(resolvedText);
    return { ...interp, intent: "negotiate", confidence: 0.9, ...(target ? { reference: target } : {}), reasoning: "asks about offering below asking" };
  }

  const marketish = MARKET_PATTERN.test(resolvedText);
  const compsish = COMPS_PATTERN.test(resolvedText);

  const priceCheck = PRICE_CHECK_PATTERN.test(resolvedText);
  const description = extractDescription(resolvedText, hasFilters(filters), covered);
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

  // A city-only reply to a market question stays a market question.
  const onlyCity = filters.city && Object.keys(filters).filter((k) => k !== "maxPriceExclusive").length === 1 && !parsed.noMaxPrice;
  if (onlyCity && !searchVerb && !description && session.discourse.lastIntent === "market" && (slot === "city" || slot === "confirm_city" || focus?.kind === "market")) {
    interp.market = await parseMarketQuestion(resolvedText, knownCities, filters.city ?? undefined);
    return { ...interp, intent: "market", confidence: 0.85, reasoning: "city reply to a market question" };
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
    if (focus?.kind === "listings" && !action && !answered && !(newCity && Object.keys(filters).length > 1)) {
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
    return await classifyWithLlm(message, byRules, ctx);
  } catch (error) {
    console.error("router: LLM fallback failed, keeping the rule result:", error);
    return byRules;
  }
}
