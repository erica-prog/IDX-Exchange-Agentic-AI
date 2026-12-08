// Reads a market question into metrics, scope, window, comparison, and ranking.

import type { MarketQuestion, MarketScope } from "./interpretation.js";
import { findCityMentions } from "./location.js";
import { parsePropertyQuery } from "./property-filters.js";

// F8 (Issues-3 R1): "how have prices changed", "have home values gone up", and "which cities are the most expensive".
const PRICE_CHANGE = String.raw`(?:prices?|values?)\s+(?:have\s+|has\s+|did\s+)?(?:changed?|changing|moved|gone\s+(?:up|down))`;
const CITY_SUPERLATIVE = String.raw`(?:which|what)\s+(?:cities|towns|areas|places|markets)\s+(?:are|is)\s+(?:the\s+)?(?:most\s+(?:expensive|affordable|competitive|active)|least\s+expensive|cheapest|priciest|hottest|fastest|slowest|busiest)`;

const MARKET_WORDS =
  /\b(?:market|median|average|avg|typical\s+price|price\s+per\s+(?:square|sq)|per\s+sq\s*\.?\s*ft|ppsf|\$\s*\/\s*sq\s*ft|days?\s+on\s+(?:the\s+)?market|\bdom\b|sale[- ]to[- ]list|list[- ]to[- ](?:close|sale)|over\s+asking|above\s+asking|below\s+asking|trend(?:s|ing)?|rising|falling|dropping|climbing|going\s+(?:up|down)|appreciat|good\s+time\s+to\s+(?:buy|sell)|buyer'?s\s+market|seller'?s\s+market|how(?:'s| is)\s+the\s+market|what\s+(?:do|are)\s+(?:homes|houses|places)\s+(?:sell|go|going)\s+for|what\s+(?:did|do)\s+.*\s+sell\s+for|(?:recently|just|recent)\s+sold|sold\s+(?:for|recently|lately|near|in|around)|sales|closed|closings|comps?\b|comparables?|worth|fair\s+price|overpriced|underpriced|reasonable|inventory|supply|hottest|fastest|slowest|quickest|cheapest\s+cit|most\s+expensive\s+cit|priciest|statistics|stats|analysis|analy[sz]e|breakdown|break\s+it\s+down|compare|\bvs\.?\b|versus|how\s+(?:fast|quickly|long)\s+(?:do|are)\s+(?:homes|houses)|competitive|negotiat|price\s+(?:drop|cut|reduction)s?|heating\s+up|cooling|slowing|momentum|selling\s+(?:fast|quickly|slowly|over|above|below)|getting\s+(?:cheaper|pricier|more\s+expensive)|(?:houses?|homes?|prices?)\s+(?:are\s+)?(?:cheaper|pricier)|good\s+for\s+(?:buyers|sellers)|buyers?\s+or\s+sellers?|buyer'?s\s+or\s+seller'?s|hiding\s+anything|by\s+property\s+type|condos?\s+(?:vs\.?|versus|and|or)\s+(?:detached|single|houses?))/i;

export const MARKET_PATTERN = new RegExp(String.raw`\b(?:${PRICE_CHANGE}|${CITY_SUPERLATIVE})|${MARKET_WORDS.source}`, "i");

export const COMPS_PATTERN =
  /\b(?:what(?:'s| has| have| is)?\s+(?:been\s+)?(?:recently\s+)?sold|(?:recently|recent|just|latest|last)\s+(?:sold|sales|closings)|sold\s+(?:recently|lately|near|around|in\s+the\s+last)|recent\s+(?:sales|closings|transactions)|comps?\b|comparables?|closed\s+sales|what\s+(?:did|have)\s+.*\s+(?:sell|sold|go)\s+for)\b/i;

export const PRICE_CHECK_PATTERN =
  /\b(?:is\s+\$?\s?[\d.,]+\s?(?:k|m|mm|million|thousand)?\s+(?:a\s+)?(?:fair|reasonable|good|ok|okay|too\s+much|too\s+high|high|low|overpriced|about\s+right|realistic)|fair\s+price|worth\s+(?:it|\$)|overpriced|underpriced|reasonable\s+(?:price|ask)|good\s+deal|asking\s+too\s+much|should\s+i\s+(?:pay|offer)|what\s+should\s+i\s+offer|priced\s+right|over\s*priced|under\s*priced)\b/i;

export const BRIEF_PATTERN =
  /\b(?:too\s+much(?:\s+info(?:rmation)?)?|tl;?dr|short\s+version|just\s+tell\s+me|in\s+(?:a|one)\s+(?:sentence|line|word)|quick\s+(?:summary|take|answer|version)|keep\s+it\s+(?:short|simple|brief)|simpl(?:e|y)\s+put|bottom\s+line|in\s+short|briefly|(?:good|better)\s+for\s+buyers\s+or\s+sellers|buyers?\s+or\s+sellers?\s+market)\b/i;

const TYPE_MENTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bcondo(?:minium)?s?\b/i, "Condominium"],
  [/\b(?:detached|single[\s-]*family|houses?)\b/i, "SingleFamilyResidence"],
  [/\btown(?:home|house)s?\b/i, "Townhouse"],
];

const ANALYSIS_PATTERN =
  /\b(?:full\s+(?:analysis|picture|breakdown|report)|deep\s+dive|in\s+depth|detailed|details|break\s+(?:it|this|that)\s+down|breakdown|analy[sz]e|analysis|everything\s+you\s+(?:have|know)|all\s+the\s+(?:numbers|stats|data)|more\s+detail|thorough)\b/i;

const METRIC_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:median|typical)\b/i, "median_price"],
  [/\b(?:average|avg|mean)\s+(?:sale|sold|close|closing|home)?\s*price|\bhow\s+much\s+(?:do|are)\s+(?:homes|houses)/i, "avg_price"],
  [/\b(?:price\s+per\s+(?:square|sq)|per\s+sq\s*\.?\s*ft|ppsf|\$\s*\/\s*sq\s*ft|square\s+foot\s+price)\b/i, "ppsf"],
  [/\b(?:days?\s+on\s+(?:the\s+)?market|\bdom\b|how\s+(?:fast|quickly|long)|selling\s+(?:fast|quickly|slowly)|speed|time\s+to\s+sell|sit(?:ting)?\s+on\s+the\s+market)\b/i, "dom"],
  [/\b(?:sale[- ]to[- ]list|list[- ]to[- ](?:close|sale)|over\s+asking|above\s+asking|below\s+asking|of\s+(?:list|asking)|asking\s+price|negotiat|competitive|bidding)\b/i, "sale_to_list"],
  [/\b(?:trend(?:s|ing)?|rising|falling|dropping|climbing|going\s+(?:up|down)|appreciat|direction|momentum|heating\s+up|cooling|slowing|month\s+(?:over|to)\s+month|price\s+(?:change|movement|growth)|getting\s+(?:cheaper|pricier|more\s+expensive)|cheaper|pricier|hiding\s+anything|(?:prices?|values?)\s+(?:have\s+|has\s+|did\s+)?(?:changed?|changing|moved|gone\s+(?:up|down)))\b/i, "trend"],
  [/\b(?:how\s+many\s+(?:sold|sales|homes\s+sold)|sales\s+volume|number\s+of\s+sales|sold\s+count|volume|activity|how\s+active)\b/i, "sold_count"],
  [/\b(?:inventory|supply|how\s+many\s+(?:are\s+)?(?:for\s+sale|listed|on\s+the\s+market|available)|active\s+listings|pending\s+sales|new\s+listings)\b/i, "inventory"],
  [/\b(?:price\s+(?:range|distribution|bands?|spread)|what\s+range|how\s+(?:spread|varied)|percentiles?|quartiles?)\b/i, "price_bands"],
  [/\b(?:over\s+asking|above\s+asking|bidding\s+wars?|share\s+(?:sold|selling)\s+over)\b/i, "over_asking_share"],
];

const RANKING_PATTERN =
  /\b(?:which|what)\s+(?:cities|towns|areas|places|markets)\b|\b(?:hottest|fastest|slowest|quickest|cheapest|most\s+(?:expensive|affordable|active|competitive)|least\s+expensive|priciest|best|top|busiest)\s+(?:\d+\s+)?(?:cities|towns|areas|places|markets)\b|\bcities\s+(?:where|with|that)\b|\brank(?:ing)?\b|\btop\s+(\d+)\b|\bwhere\s+(?:are|is)\s+(?:prices|it|the\s+market|homes)\s+(?:rising|falling|hottest|cheapest|moving|selling)\b/i;

const WINDOW_PATTERNS: ReadonlyArray<readonly [RegExp, (m: RegExpMatchArray) => { months: number; label: string }]> = [
  [/\b(?:last|past|previous|trailing|recent)\s+(\d{1,2})\s+months?\b/i, (m) => ({ months: Number(m[1]), label: `the last ${m[1]} months` })],
  [/\b(?:last|past|previous)\s+(?:month|30\s+days)\b/i, () => ({ months: 1, label: "the last month" })],
  [/\b(?:last|past|previous)\s+(?:quarter|3\s+months|three\s+months|90\s+days)\b/i, () => ({ months: 3, label: "the last 3 months" })],
  [/\b(?:last|past|previous)\s+(?:six|6)\s+months\b/i, () => ({ months: 6, label: "the last 6 months" })],
  [/\b(?:last|past|previous|this|trailing)\s+(?:year|12\s+months|twelve\s+months)\b|\byear\s+to\s+date\b|\bytd\b/i, () => ({ months: 12, label: "the last 12 months" })],
  [/\bthis\s+summer\b|\bover\s+the\s+summer\b/i, () => ({ months: 3, label: "this summer (Jun-Aug)" })],
  [/\bthis\s+spring\b/i, () => ({ months: 3, label: "this spring (Mar-May)" })],
  [/\bsince\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\b/i, (m) => ({ months: monthsSince(m[1]!), label: `since ${capitalize(m[1]!)}` })],
  [/\bin\s+(january|february|march|april|may|june|july|august|september|october|november|december)\b/i, (m) => ({ months: 1, label: `in ${capitalize(m[1]!)}` })],
];

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function monthsSince(name: string): number {
  const index = MONTHS.indexOf(name.slice(0, 3).toLowerCase());
  const now = new Date();
  const diff = now.getMonth() - index;
  return Math.max(1, Math.min(24, (diff < 0 ? diff + 12 : diff) + 1));
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

export function parseWindow(text: string): { months: number; label: string } | null {
  for (const [pattern, read] of WINDOW_PATTERNS) {
    const match = text.match(pattern);
    if (match) return read(match);
  }
  return null;
}

export function parseMetrics(text: string): string[] {
  const metrics: string[] = [];
  for (const [pattern, id] of METRIC_ALIASES) {
    if (pattern.test(text) && !metrics.includes(id)) metrics.push(id);
  }
  return metrics;
}

/** Target price in a price check: "is $950k fair", "worth $1.2M", "asking 850,000". */
export function parseTargetPrice(text: string): number | null {
  const match = text.match(/\$\s?([\d,.]+)\s*(k|m|mm|million|thousand)?\b|\b([\d,.]+)\s*(k|m|mm|million|thousand)\b/i);
  if (!match) return null;
  const raw = match[1] ?? match[3];
  const unit = (match[2] ?? match[4])?.toLowerCase();
  let amount = Number((raw ?? "").replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unit === "k" || unit === "thousand") amount *= 1_000;
  if (unit === "m" || unit === "mm" || unit === "million") amount *= 1_000_000;
  return amount;
}

/** D192: the most cities one comparison holds (the web brief draws at most five city cards). */
export const MAX_COMPARED_CITIES = 5;

export async function parseMarketQuestion(
  text: string,
  knownCities: readonly string[],
  fallbackCity?: string,
): Promise<MarketQuestion> {
  const mentions = findCityMentions(text, knownCities);
  const comparison = /\b(?:vs\.?|versus|compared?\s+(?:to|with)?|comparison|against|or|and)\b/i.test(text) && mentions.length >= 2 ? "cities" : undefined;
  // D192: a comparison keeps the cities in the order they were named (not the longest names first), up to the limit,
  // and remembers the rest so the reply can say so; the kept cities are listed alphabetically as before.
  const named = comparison ? [...mentions].sort((a, b) => a.index - b.index).map((m) => m.city) : [];
  const cities = comparison ? named.slice(0, MAX_COMPARED_CITIES).sort((a, b) => a.localeCompare(b)) : mentions.slice(0, 1).map((m) => m.city);
  const leftOutCities = named.slice(MAX_COMPARED_CITIES);
  if (cities.length === 0 && fallbackCity) cities.push(fallbackCity);

  const filters = await parsePropertyQuery(text);
  const typesMentioned = TYPE_MENTIONS.filter(([pattern]) => pattern.test(text)).map(([, type]) => type);
  const byType = typesMentioned.length >= 2 || /\bby\s+property\s+type\b/i.test(text);
  const segment: MarketScope["segment"] = {};
  if (filters.beds) segment.beds = filters.beds;
  if (filters.type && !byType) segment.type = filters.type;
  // Only a bound the user set ("under $1M", "over $800k") narrows the sales; a price being checked ("is $950k fair")
  // or merely stated ("homes at $1.2m") is not a segment (review of D97-D102, F1).
  const explicitBound = filters.priceMeaning == null && !PRICE_CHECK_PATTERN.test(text);
  if (filters.maxPrice && explicitBound) segment.maxPrice = filters.maxPrice;
  if (filters.minPrice && explicitBound) segment.minPrice = filters.minPrice;

  const window = parseWindow(text);
  const scope: MarketScope = { cities };
  if (window) {
    scope.windowMonths = window.months;
    scope.windowLabel = window.label;
  }
  if (Object.keys(segment).length) scope.segment = segment;

  const question: MarketQuestion = {
    metrics: parseMetrics(text),
    scope,
    depth: BRIEF_PATTERN.test(text) ? "brief" : ANALYSIS_PATTERN.test(text) ? "analysis" : "quick",
  };
  if (comparison) question.comparison = comparison;
  if (comparison && leftOutCities.length) question.leftOutCities = leftOutCities;
  if (byType) {
    question.comparison = "types";
    question.types = typesMentioned.length >= 2 ? typesMentioned : ["Condominium", "SingleFamilyResidence"];
  }
  if (/\b(?:year\s+over\s+year|yoy|vs\.?\s+last\s+year|compared\s+to\s+last\s+year|a\s+year\s+ago)\b/i.test(text)) question.comparison = "periods";

  const ranking = text.match(RANKING_PATTERN);
  if (ranking && cities.length <= 1 && !/\bin\s+[A-Z]/.test(text.replace(/^which\s+/i, ""))) {
    const by = question.metrics[0] ?? (/\b(?:cheap|affordable|expensive|pric)/i.test(text) ? "median_price" : /\b(?:fast|quick|slow|hot|busy|active)/i.test(text) ? "dom" : "sold_count");
    // The words say which end: "lowest", "fewest", "shortest" rank from the bottom. For days on market the fastest
    // markets have the fewest days and the slowest the most (IDX-MQ-024).
    // The busiest and most active markets are the fast ones, the least active the slow ones (review F3).
    const low = /\b(?:lowest|least|fewest|smallest|shortest|cheapest|most\s+affordable)\b/i.test(text);
    const asc = by === "dom"
      ? (low || /\b(?:fastest|quickest|hottest|busiest|most\s+active)\b/i.test(text)) && !/\b(?:slowest|longest|highest|least\s+active|quietest)\b/i.test(text)
      : low || (by !== "median_price" && by !== "ppsf" && /\bslowest\b/i.test(text));
    const limit = Number(ranking[1] ?? text.match(/\btop\s+(\d+)\b/i)?.[1] ?? 5);
    question.ranking = { by, order: asc ? "asc" : "desc", limit: Math.min(10, Math.max(3, limit)) };
    question.scope.cities = [];
  }

  if (filters.sqft) question.sqft = filters.sqft;
  if (PRICE_CHECK_PATTERN.test(text)) {
    const price = parseTargetPrice(text);
    if (price) question.targetPrice = price;
  }

  return question;
}
