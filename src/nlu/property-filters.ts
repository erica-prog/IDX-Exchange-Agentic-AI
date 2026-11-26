export type PropertyType =
  | "Condominium"
  | "Townhouse"
  | "SingleFamilyResidence"
  | "MultiFamily"
  | "Land";

export interface PropertyFilters {
  city: string | null;
  minPrice: number | null;
  maxPrice: number | null;
  beds: number | null;
  /** "1-3 bedrooms": an inclusive upper bound alongside the minimum in `beds`. */
  maxBeds: number | null;
  baths: number | null;
  sqft: number | null;
  type: PropertyType | null;
  pool: "True" | null;
  view: "True" | null;
  maxHoa: number | null;
  garage: "True" | null;
  /** "less than $3M" / "below $3M" exclude the boundary; "under", "up to", "at most" include it. */
  maxPriceExclusive: boolean | null;
  /** The price the user stated (D98): "around $1M" or "costs $1M" searches a band around it, "exactly $1M" that price.
   * The search itself uses minPrice and maxPrice; this only lets the heading say what was asked. */
  priceTarget: number | null;
  /** "listed in the last two weeks" -> 14. */
  maxDaysOnMarket: number | null;
  /** "single story" -> 1. */
  stories: number | null;
  /** "on at least half an acre" -> 21780 (lot size in square feet). */
  minLotSqft: number | null;
  /** "built after 2000" -> 2001; "built since 1990" -> 1990. */
  minYearBuilt: number | null;
  /** "built before 1960" -> 1959. */
  maxYearBuilt: number | null;
  /** "in the Pasadena Unified school district" -> "Pasadena Unified" (matched as a substring). */
  schoolDistrict: string | null;
  fireplace: "True" | null;
  /** Sold homes only: the active feed has no waterfront or basement flag. */
  waterfront: "True" | null;
  basement: "True" | null;
  newConstruction: "True" | null;
}

export interface ParsedPropertyQuery extends PropertyFilters {
  /** The user explicitly removed or declined an upper price limit ("no max"). */
  noMaxPrice: boolean;
  /** "$3,000 a month": a monthly housing budget, not a purchase price. */
  monthlyBudget: number | null;
  /** "I'm buying" / "I'm renting": only sales are covered, so rent is explained, not searched. */
  transaction: "buy" | "rent" | null;
  /** How a stated price was read (D98, D99): "around", "exactly", or a bare statement ("costs $1M") read as around. */
  priceMeaning: "around" | "exact" | "stated" | null;
  /** A price followed by a word that is not "dollar" ("a million door home", D100): asked about, never searched. */
  unclearPrice: number | null;
}

const BED_WORD = String.raw`(?:bd|br|beds?|bedrooms?)`;
const COUNT = String.raw`(\d+|one|two|three|four|five|six)`;
// "1-3 bedrooms", "1–3 beds", "one to three bedrooms", "between 2 and 4 beds", "2 or 3 bedrooms"
const BED_RANGE_PATTERN = new RegExp(
  String.raw`\b(?:between\s+)?${COUNT}\s*(?:-|–|—|to|or|and|through)\s*${COUNT}\s*[- ]?\s*${BED_WORD}\b`,
  "i",
);
const RENT_PATTERN = /\b(?:rent(?:al|ing|als)?|lease|leasing|tenant|to\s+let|for\s+rent)\b/i;
const BUY_PATTERN = /\b(?:buy(?:ing)?|purchas(?:e|ing)|own(?:ing)?|for\s+sale)\b/i;

const MONTHLY_PATTERN = new RegExp(
  String.raw`\$?([\d,.]+)\s*(k|thousand)?\s*(?:(?:a|per|each|\/)\s*(?:month|mo)\b|monthly\b|\/mo\b)`,
  "i",
);
const LISTING_AGE_PATTERN =
  /\b(?:listed|new|came\s+on(?:\s+the\s+market)?|on\s+the\s+market|posted|added)\s+(?:within|in|over|during)?\s*(?:the\s+)?(?:last|past)\s+(?:(\d+|a|an|one|two|three|four)\s+)?(days?|weeks?|months?)\b|\b(?:listed|new)\s+(?:this|in\s+the\s+last)\s+(week|month)\b|\b(?:just\s+listed|new\s+listings?|newly\s+listed|fresh\s+listings?)\b/i;
const WORD_NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };

function parseListingAge(query: string): number | null {
  const match = query.match(LISTING_AGE_PATTERN);
  if (!match) return null;
  if (match[3]) return match[3].toLowerCase() === "week" ? 7 : 30;
  if (!match[2]) return 7; // "just listed", "new listings"
  const count = match[1] ? WORD_NUMBERS[match[1].toLowerCase()] ?? Number(match[1]) : 1;
  const unit = match[2].toLowerCase();
  const days = unit.startsWith("week") ? count * 7 : unit.startsWith("month") ? count * 30 : count;
  return Number.isFinite(days) && days > 0 ? Math.min(365, days) : null;
}

// "$1.2m", "1 million", "900k", "750 thousand"
const MONEY = String.raw`\$?([\d,.]+)\s*(k|thousand|m|mm|mil|million)?\b`;
// Keeps "at least 3 beds" or "over 2000 sqft" from being read as a price.
const NOT_SIZE = String.raw`(?!\s*(?:bd|beds?|bedrooms?|ba|baths?|bathrooms?|sq|square))`;

const STRICT_MAX_PATTERN = new RegExp(String.raw`\b(?:less\s+than|below|lower\s+than|cheaper\s+than|strictly\s+under)\s*` + MONEY + NOT_SIZE, "i");
const MAX_PRICE_PATTERN = new RegExp(
  String.raw`\b(?:under|below|up\s+to|less\s+than|no\s+more\s+than|max(?:imum)?(?:\s+price)?(?:\s+of)?|budget(?:\s+of|\s+is)?(?:\s+under|\s+below|\s+up\s+to)?)\s*` +
    MONEY +
    NOT_SIZE,
  "i",
);
const MIN_PRICE_PATTERN = new RegExp(
  String.raw`\b(?:above|over|(?<!\b(?:no|not)\s+)more\s+than|at\s+least|min(?:imum)?(?:\s+price)?(?:\s+of)?|from|starting\s+(?:at|from))\s*` +
    MONEY +
    NOT_SIZE,
  "i",
);
const MIN_PRICE_PLUS_PATTERN = new RegExp(String.raw`\$([\d,.]+)\s*(k|thousand|m|mm|mil|million)?\s*\+`, "i");
const PRICE_RANGE_PATTERN = new RegExp(
  String.raw`(?:\bbetween\s*` + MONEY + String.raw`|\$([\d,.]+)\s*(k|thousand|m|mm|mil|million)?)\s*(?:and|to|-)\s*` + MONEY + NOT_SIZE,
  "i",
);
// A price, never a bare number (D97): "$1m", "$950,000", "1.2 million", "900k". A year or a count has no "$" and no
// magnitude, so "built around 1990" and "about 3 beds" stay what they are.
const MAGNITUDE = String.raw`(?:k|thousand|m|mm|mil|million)`;
const PRICE = String.raw`(?:\$\s*([\d,.]+)\s*(${MAGNITUDE})?|([\d,.]+)\s*(${MAGNITUDE}))(?![\w])`;
const HOME_NOUN = String.raw`(?:homes?|houses?|condos?|townhomes?|townhouses?|propert(?:y|ies)|places?|listings?)`;
/** More ways to say a ceiling: "at most $1m", "can afford $1m", "$1m or less", "$1m max". */
const MAX_PRICE_EXTRA_PATTERN = new RegExp(
  String.raw`\b(?:at\s+most|not\s+more\s+than|no\s+higher\s+than|capped\s+at|(?:can|could)\s+(?:afford|spend)(?:\s+(?:up\s+to|at|for))?|afford(?:\s+(?:up\s+to|at|for))?|spend(?:\s+(?:up\s+to|at|for))?)\s*` + PRICE + NOT_SIZE,
  "i",
);
/** "I have $1m", "I've got 900k to spend": a ceiling when the amount ends the thought, not "I have a million questions". */
const MAX_PRICE_HAVE_PATTERN = new RegExp(
  String.raw`\b(?:i\s+have|i've\s+got|i\s+got|i\s+can\s+do)\s+` + PRICE + String.raw`(?=\s*(?:$|[,.;!?]|to\s+spend\b|budget\b|cash\b|for\s+(?:a|the)\b|in\s+[A-Z]))`,
  "i",
);
const MAX_PRICE_POSTFIX_PATTERN = new RegExp(PRICE + String.raw`\s*(?:or\s+(?:less|under|below|lower|cheaper)|max(?:imum)?\b|tops\b|at\s+(?:the\s+)?most|to\s+spend\b)`, "i");
/** Money that is not a home's price (review F2): a down payment, income, or savings. Removed before prices are read. */
const NOT_A_HOME_PRICE_PATTERN = new RegExp(
  String.raw`\b(?:make|making|earn|earning|income\s+(?:of|is)|salary\s+(?:of|is)|saved|savings\s+of|down\s+payment\s+of|put\s+down)\s+` + PRICE +
    String.raw`|` + PRICE + String.raw`\s*(?:down(?:\s+payment)?|deposit|(?:a|per)\s+(?:year|yr)|annually|yearly|salary|income|in\s+savings|saved)\b`,
  "gi",
);
/** "around $1m", "about a million", "roughly 1.2m", "~$900k", "$1m-ish", "$1m give or take". */
const AROUND_PRICE_PATTERN = new RegExp(
  String.raw`(?:\b(?:around|about|approximately|approx\.?|roughly|close\s+to|near|nearly|in\s+the\s+(?:range|ballpark|neighbou?rhood|region)\s+of|ballpark(?:\s+of)?)\s*|~\s*)` + PRICE + NOT_SIZE +
    String.raw`|` + PRICE + String.raw`\s*(?:-?ish\b|give\s+or\s+take|or\s+so\b)`,
  "i",
);
/** "exactly $1m", "precisely 950k", "right at $1.2m". */
const EXACT_PRICE_PATTERN = new RegExp(String.raw`\b(?:exactly|precisely|right\s+at)\s*(?:at\s+|for\s+)?` + PRICE + NOT_SIZE, "i");
/** A price stated without a ceiling or "around" (D99): "costs $1m", "a home that is $1m", "priced at 900k", "a $1m home",
 * "a million-dollar home", or any amount written with "$". */
const STATED_PRICE_PATTERNS = [
  new RegExp(String.raw`^\s*(?:it'?s\s+|about\s+)?` + PRICE + String.raw`\s*[.!]?\s*$`, "i"),
  new RegExp(PRICE + String.raw`\s+[a-z]+\s+` + HOME_NOUN + String.raw`\b`, "i"),
  new RegExp(String.raw`\b(?:costs?|costing|priced(?:\s+at)?|price\s+(?:of|is)|listed\s+(?:at|for)|asking(?:\s+price)?(?:\s+of|\s+is)?|that\s+is|that's|which\s+is|is|are|for|at|worth|of)\s+` + PRICE + NOT_SIZE, "i"),
  new RegExp(PRICE + String.raw`[\s-]*(?:dollars?|bucks)?[\s-]*` + HOME_NOUN + String.raw`\b`, "i"),
  new RegExp(String.raw`\$\s*([\d,.]+)\s*(${MAGNITUDE})?(?![\w])` + NOT_SIZE, "i"),
  new RegExp(String.raw`\b(\d{1,3}(?:,\d{3})+|\d{5,})\s*(?:dollars?|bucks|usd)\b`, "i"),
];
/** "a million door home": an amount, then one word that is not "dollar", then a home. */
const UNCLEAR_PRICE_PATTERN = new RegExp(String.raw`(?:\$\s*([\d,.]+)\s*(${MAGNITUDE})?|([\d,.]+)\s*(${MAGNITUDE}))\s+([a-z]+)\s+` + HOME_NOUN + String.raw`\b`, "i");
const NOT_A_PRICE_WORD = /^(?:dollars?|bucks|usd|sq|sqft|square|acres?|beds?|bedrooms?|baths?|bathrooms?|bd|ba|story|storey|car|unit|units|year|years|plus|or|and|to|in|for|with)$/i;
/** "door", "doller", "dolar", "dollr": close to "dollar" (review F4); "luxury", "family", "dream" are not. */
function nearDollar(word: string): boolean {
  const w = word.toLowerCase();
  return w.startsWith("d") && Math.min(editDistance(w, "dollar"), editDistance(w, "dollars")) <= 3;
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

/** Below this a "price" is something else (a fee, a deposit): home prices in the data start well above it. */
const MIN_HOME_PRICE = 10_000;
/** "around $1M" searches $900,000 to $1,100,000 (D102). */
export const AROUND_BAND = 0.1;

/** A price match from PRICE, whichever of its two forms matched. */
function priceOf(match: RegExpMatchArray | null, offset = 0): number | null {
  if (!match) return null;
  const value = match[offset + 1] != null ? moneyValue(match[offset + 1], match[offset + 2]) : moneyValue(match[offset + 3], match[offset + 4]);
  return value != null && value >= MIN_HOME_PRICE ? value : null;
}

function aroundPrice(query: string): number | null {
  const match = query.match(AROUND_PRICE_PATTERN);
  if (!match) return null;
  return priceOf(match) ?? priceOf(match, 4);
}

function statedPrice(query: string): number | null {
  for (const pattern of STATED_PRICE_PATTERNS) {
    const match = query.match(pattern);
    const value = match && (match.length > 3 ? priceOf(match) : moneyValue(match[1], match[2]));
    if (value != null && value >= MIN_HOME_PRICE) return value;
  }
  return null;
}

export function priceBand(target: number): { minPrice: number; maxPrice: number } {
  return { minPrice: Math.round(target * (1 - AROUND_BAND)), maxPrice: Math.round(target * (1 + AROUND_BAND)) };
}

const WORD_COUNTS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
/** Amounts in words become digits (D97): "a million" -> "1 million", "half a million" -> "500 thousand",
 * "a million and a half" -> "1.5 million", "two hundred thousand" -> "200 thousand". */
export function normalizeAmounts(text: string): string {
  return text
    .replace(/\b(?:a|one)\s+(?:million\s+and\s+a\s+half|and\s+a\s+half\s+million)\b/gi, "1.5 million")
    .replace(/\bhalf\s+(?:a\s+)?million\b/gi, "500 thousand")
    .replace(/\ba\s+quarter(?:\s+of\s+a)?\s+million\b/gi, "250 thousand")
    .replace(/\b(a|one|two|three|four|five|six|seven|eight|nine|ten)\s+hundred\s+thousand\b/gi, (_m, n: string) => `${WORD_COUNTS[n.toLowerCase()]! * 100} thousand`)
    .replace(/\b(a|one|two|three|four|five|six|seven|eight|nine|ten)\s+million\b/gi, (_m, n: string) => `${WORD_COUNTS[n.toLowerCase()]} million`);
}

const NO_MAX_PRICE_PATTERN =
  /\b(?:no|without|remove(?:\s+the)?|drop(?:\s+the)?|forget(?:\s+the)?|any)\s+(?:upper\s+|price\s+)?(?:max(?:imum)?|limit|cap|ceiling|budget)\b|\bno\s+(?:upper\s+)?(?:price\s+)?(?:limit|cap)\b|\bany\s+price\b|\bunlimited\s+budget\b|\b(?:price|budget)\s+(?:doesn'?t|does\s+not)\s+matter\b/i;

const PROPERTY_TYPES: ReadonlyArray<{
  pattern: RegExp;
  value: PropertyType;
}> = [
  { pattern: /\b(?:condo|condominium)s?\b/i, value: "Condominium" },
  { pattern: /\b(?:townhome|townhouse)s?\b/i, value: "Townhouse" },
  {
    pattern: /\b(?:single[\s-]*family|detached)(?:\s+(?:home|house))?s?\b/i,
    value: "SingleFamilyResidence",
  },
  {
    pattern: /\b(?:multi[\s-]*family|duplex|triplex|fourplex)\b/i,
    value: "MultiFamily",
  },
  { pattern: /\b(?:land|vacant\s+lots?|buildable\s+lots?|empty\s+lots?|lots?\s+(?:for\s+sale|to\s+build\s+on|only))\b/i, value: "Land" },
];

const COUNT_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

const SQFT_PER_ACRE = 43_560;
// "on half an acre", "at least 1 acre", "a 2-acre lot", "an acre lot"
const LOT_ACRES_PATTERN = /\b(?:on\s+(?:a\s+)?)?(?:at\s+least\s+|over\s+|more\s+than\s+|min(?:imum)?\s+(?:of\s+)?)?(\d+(?:\.\d+)?|half\s+an?|a\s+quarter|an?|one|two|three|five|ten)\s*[- ]?\s*acres?\b(?:\s+lot)?/i;
// "a 10,000 sq ft lot", "lot over 8000 sqft", "lot size of 7,500 square feet"
const LOT_SQFT_PATTERN =
  /\b(\d[\d,]*)\s*(?:sq\.?\s*ft\.?|sqft|square\s+(?:feet|foot))\s+lot\b|\blot(?:\s+size)?\s+(?:of\s+|over\s+|above\s+|at\s+least\s+|bigger\s+than\s+|larger\s+than\s+)?(\d[\d,]*)\s*(?:sq\.?\s*ft\.?|sqft|square\s+(?:feet|foot))/i;
const YEAR_AFTER_PATTERN = /\b(?:built\s+(?:after|in\s+or\s+after)|newer\s+than|constructed\s+after)\s+((?:19|20)\d{2})\b/i;
const YEAR_SINCE_PATTERN = /\b(?:built|constructed)\s+(?:since|from)\s+((?:19|20)\d{2})\b/i;
const YEAR_BEFORE_PATTERN = /\b(?:built\s+(?:before|prior\s+to)|older\s+than|constructed\s+before)\s+((?:19|20)\d{2})\b/i;
const YEAR_DECADE_PATTERN = /\bbuilt\s+in\s+the\s+((?:19|20)\d0)s\b/i;
const YEAR_EXACT_PATTERN = /\bbuilt\s+in\s+((?:19|20)\d{2})\b(?!s)/i;
const YEAR_RECENT_PATTERN = /\b(?:built|constructed)\s+(?:in\s+)?(?:the\s+)?(?:last|past)\s+(\d{1,2}|five|ten|twenty)\s+years\b/i;
/** "in the Pasadena Unified school district", "zoned for Walnut Valley Unified", "in Irvine USD". */
export const SCHOOL_DISTRICT_PATTERN =
  /\b(?:in|for|within|zoned\s+for)\s+(?:the\s+)?([a-z][a-z.'-]*(?:\s+[a-z][a-z.'-]*){0,2}?)\s+(unified|usd|school\s+district)\b(?:\s+school\s+district)?/i;
const YEAR_WORDS: Record<string, number> = { five: 5, ten: 10, twenty: 20 };

function titleCase(text: string): string {
  return text.trim().replace(/\s+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function parseLot(query: string): { minLotSqft: number | null; rest: string } {
  const sqft = query.match(LOT_SQFT_PATTERN);
  if (sqft) {
    const value = Number((sqft[1] ?? sqft[2] ?? "").replace(/,/g, ""));
    return { minLotSqft: Number.isFinite(value) && value > 0 ? value : null, rest: query.replace(sqft[0], " ") };
  }
  const acres = query.match(LOT_ACRES_PATTERN);
  if (acres) {
    const raw = acres[1]!.toLowerCase().replace(/\s+/g, " ");
    const amount = raw.startsWith("half") ? 0.5 : raw === "a quarter" ? 0.25 : raw === "a" || raw === "an" ? 1 : COUNT_WORDS[raw] ?? (raw === "ten" ? 10 : Number(raw));
    if (Number.isFinite(amount) && amount > 0) return { minLotSqft: Math.round(amount * SQFT_PER_ACRE), rest: query.replace(acres[0], " ") };
  }
  return { minLotSqft: null, rest: query };
}

function parseYearBuilt(query: string): { minYearBuilt: number | null; maxYearBuilt: number | null } {
  const thisYear = new Date().getFullYear();
  const decade = query.match(YEAR_DECADE_PATTERN);
  if (decade) return { minYearBuilt: Number(decade[1]), maxYearBuilt: Number(decade[1]) + 9 };
  const exact = query.match(YEAR_EXACT_PATTERN);
  if (exact) return { minYearBuilt: Number(exact[1]), maxYearBuilt: Number(exact[1]) };
  const recent = query.match(YEAR_RECENT_PATTERN);
  const after = query.match(YEAR_AFTER_PATTERN);
  const since = query.match(YEAR_SINCE_PATTERN);
  const before = query.match(YEAR_BEFORE_PATTERN);
  const recentYears = recent ? YEAR_WORDS[recent[1]!.toLowerCase()] ?? Number(recent[1]) : null;
  const min = after ? Number(after[1]) + 1 : since ? Number(since[1]) : recentYears ? thisYear - recentYears : null;
  const max = before ? Number(before[1]) - 1 : null;
  return { minYearBuilt: min, maxYearBuilt: max };
}

function parseSchoolDistrict(query: string): string | null {
  const match = query.match(SCHOOL_DISTRICT_PATTERN);
  if (!match) return null;
  const name = titleCase(match[1]!.replace(/^the\s+/i, ""));
  return /unified|usd/i.test(match[2]!) ? `${name} Unified` : name;
}

/** The text with lot-size and school-district phrases removed, for finding the city ("Walnut Valley Unified" is not Walnut). */
export function withoutLocationPhrases(text: string): string {
  return parseLot(text).rest.replace(SCHOOL_DISTRICT_PATTERN, " ");
}

function hasFlag(query: string, pattern: RegExp, negation: RegExp): boolean {
  return pattern.test(query) && !negation.test(query);
}

function parseNumber(value: string | undefined): number | null {
  if (!value) return null;
  const word = COUNT_WORDS[value.toLowerCase()];
  if (word) return word;

  const parsed = Number(value.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseMoney(
  match: RegExpMatchArray | null,
  amountGroup = 1,
  unitGroup = 2,
): number | null {
  if (!match) return null;
  return moneyValue(match[amountGroup], match[unitGroup]);
}

function moneyValue(rawAmount: string | undefined, rawUnit: string | undefined): number | null {
  let amount = parseNumber(rawAmount);
  if (amount === null) return null;

  const unit = rawUnit?.toLowerCase();
  if (unit === "k" || unit === "thousand") amount *= 1_000;
  if (unit === "m" || unit === "mm" || unit === "mil" || unit === "million") amount *= 1_000_000;

  return amount;
}

function parsePriceRange(query: string): { minPrice: number; maxPrice: number } | null {
  const match = query.match(PRICE_RANGE_PATTERN);
  if (!match) return null;
  const [amountGroup, unitGroup] = match[1] ? [1, 2] : [3, 4];
  // "800-900k": the second amount's unit applies to the first.
  const low = moneyValue(match[amountGroup], match[unitGroup] ?? match[6]);
  const high = moneyValue(match[5], match[6]);
  if (low == null || high == null || low >= high) return null;
  return { minPrice: low, maxPrice: high };
}

function titleCaseCity(city: string): string {
  return city
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\b[A-Za-z]/g, (letter) => letter.toUpperCase());
}

function parseCity(query: string): string | null {
  const cityAfterIn = query.match(
    /\bin\s+([A-Za-z][A-Za-z\s.'-]*?)(?=\s+(?:under|below|above|over|from|between|starting|more\s+than|less\s+than|with|without|at\s+least|up\s+to|max(?:imum)?|min(?:imum)?|budget|no|any|around|near|for|hoa|\d[\d,.]*\s*(?:bd|bed|ba|bath|sq)|condo|townhome|townhouse|single[\s-]*family|pool|view)\b|\s*\$|[,;.!?]|$)/i,
  );
  if (cityAfterIn?.[1]) return titleCaseCity(cityAfterIn[1]);

  // Supports shorthand such as "3bd, irvine, under 1.5m" without requiring
  // a hard-coded city list. Only a plain alphabetic comma-delimited segment
  // is considered, so constraint phrases are not mistaken for locations.
  const ignoredSegment =
    /\b(?:need|want|show|find|looking|maybe|something|homes?|houses?|property|properties|beds?|bedrooms?|bd|br|baths?|bathrooms?|ba|pool|view|hoa|under|below|above|over|budget|price|prices|max|maximum|min|minimum|limit|limits|upper|lower|cap|range|remove|drop|change|make|actually|instead|cheaper|expensive|million|thousand|condos?|townhomes?|townhouses?|family|sqft|any|anything|no|none|preferences?|whatever|either|yes|yeah|ok|okay|sure|thanks|thank|hi|hello|hey|more|next|reset|help|please|one|two|three|four|five|six|buying|renting|buy|rent|i|am|would|like)\b/i;
  const candidate = query
    .split(/[,;]/)
    .map((segment) => segment.trim())
    .find(
      (segment) =>
        /^[A-Za-z][A-Za-z .'-]*$/.test(segment) &&
        !ignoredSegment.test(segment),
    );

  return candidate ? titleCaseCity(candidate) : null;
}

function hasPositiveAmenity(query: string, amenity: "pool" | "view"): boolean {
  const mention = new RegExp(`\\b${amenity}s?\\b`, "i");
  const negativeMention = new RegExp(
    `\\b(?:no|without|not)\\s+(?:a\\s+)?${amenity}s?\\b`,
    "i",
  );
  return mention.test(query) && !negativeMention.test(query);
}

export async function parsePropertyQuery(
  input: string,
): Promise<ParsedPropertyQuery> {
  let query = normalizeAmounts(input);
  const monthlyMatch = query.match(MONTHLY_PATTERN);
  const monthlyBudget = monthlyMatch ? moneyValue(monthlyMatch[1], monthlyMatch[2]) : null;
  // A monthly figure must not be read as a purchase-price cap.
  if (monthlyMatch) query = `${query.slice(0, monthlyMatch.index)} ${query.slice((monthlyMatch.index ?? 0) + monthlyMatch[0].length)}`;
  const noHoa = /\b(?:no|zero|without(?:\s+an?)?)\s+hoa\b(?!\s+(?:limit|cap))/i.test(query);
  const hoaMatch = query.match(
    new RegExp(
      String.raw`\bhoa(?:\s+(?:fee|dues))?\s*(?:under|below|up\s+to|max(?:imum)?(?:\s+of)?|less\s+than)?\s*` + MONEY,
      "i",
    ),
  );
  let queryWithoutHoa = hoaMatch
    ? `${query.slice(0, hoaMatch.index)} ${query.slice(
        (hoaMatch.index ?? 0) + hoaMatch[0].length,
      )}`
    : query;
  queryWithoutHoa = queryWithoutHoa.replace(NOT_A_HOME_PRICE_PATTERN, " ");
  const noMaxPrice = NO_MAX_PRICE_PATTERN.test(queryWithoutHoa);
  const range = parsePriceRange(queryWithoutHoa);
  const minPrice =
    range?.minPrice ??
    parseMoney(queryWithoutHoa.match(MIN_PRICE_PATTERN)) ??
    parseMoney(queryWithoutHoa.match(MIN_PRICE_PLUS_PATTERN));
  const ceiling = noMaxPrice
    ? null
    : range?.maxPrice ??
      parseMoney(queryWithoutHoa.match(MAX_PRICE_PATTERN)) ??
      priceOf(queryWithoutHoa.match(MAX_PRICE_EXTRA_PATTERN)) ??
      priceOf(queryWithoutHoa.match(MAX_PRICE_HAVE_PATTERN)) ??
      priceOf(queryWithoutHoa.match(MAX_PRICE_POSTFIX_PATTERN));
  // D98: a ceiling, a range, or a floor decides the price on its own. Otherwise "exactly" searches that price,
  // "around" a band, and a bare statement ("costs $1M") the same band, said out loud by the search reply (D99).
  const explicit = range != null || ceiling != null || minPrice != null || noMaxPrice;
  const exact = explicit ? null : priceOf(queryWithoutHoa.match(EXACT_PRICE_PATTERN));
  const around = explicit || exact != null ? null : aroundPrice(queryWithoutHoa);
  // D100: "a million door home" has an amount nobody can place; it is asked about, not guessed.
  const unclearMatch = explicit || exact != null || around != null ? null : queryWithoutHoa.match(UNCLEAR_PRICE_PATTERN);
  const unclearPrice = unclearMatch && !NOT_A_PRICE_WORD.test(unclearMatch[5]!) && nearDollar(unclearMatch[5]!) ? priceOf(unclearMatch) : null;
  const stated = explicit || exact != null || around != null || unclearPrice != null ? null : statedPrice(queryWithoutHoa);
  const priceTarget = exact ?? around ?? stated;
  const priceMeaning = exact != null ? "exact" : around != null ? "around" : stated != null ? "stated" : null;
  const band = exact != null ? { minPrice: exact, maxPrice: exact } : priceTarget != null ? priceBand(priceTarget) : null;
  const maxPrice = band?.maxPrice ?? ceiling;
  const maxPriceExclusive = maxPrice != null && !range && !band ? STRICT_MAX_PATTERN.test(queryWithoutHoa) : null;
  const bedRange = query.match(BED_RANGE_PATTERN);
  const bedsMatch = bedRange
    ? null
    : query.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six)\s*[- ]?\s*(?:bd|br|beds?|bedrooms?)\b/i);
  const rangeLow = bedRange ? parseNumber(bedRange[1]) : null;
  const rangeHigh = bedRange ? parseNumber(bedRange[2]) : null;
  const bathsMatch = query.match(
    /\b(\d+(?:\.\d+)?|one|two|three|four|five)\s*[- ]?\s*(?:ba|baths?|bathrooms?)\b/i,
  );
  // The lot is parsed first and removed, so "a 10,000 sq ft lot" is not read as living area.
  const lot = parseLot(query);
  const year = parseYearBuilt(query);
  const sqftMatch = lot.rest.match(
    /\b([\d,.]+)\s*(?:sq\.?\s*ft\.?|sqft|square\s+(?:feet|foot))\b/i,
  );
  const propertyType = PROPERTY_TYPES.find(({ pattern }) =>
    pattern.test(query),
  );

  return {
    city: parseCity(withoutLocationPhrases(query)),
    minPrice: band?.minPrice ?? minPrice,
    maxPrice,
    priceTarget,
    priceMeaning,
    unclearPrice,
    noMaxPrice,
    beds: bedRange ? (rangeLow != null && rangeHigh != null ? Math.min(rangeLow, rangeHigh) : rangeLow) : parseNumber(bedsMatch?.[1]),
    maxBeds: bedRange && rangeLow != null && rangeHigh != null ? Math.max(rangeLow, rangeHigh) : null,
    baths: parseNumber(bathsMatch?.[1]),
    sqft: parseNumber(sqftMatch?.[1]),
    type: propertyType?.value ?? null,
    pool: hasPositiveAmenity(query, "pool") ? "True" : null,
    view: hasPositiveAmenity(query, "view") ? "True" : null,
    maxHoa: noHoa ? 0 : parseMoney(hoaMatch),
    maxPriceExclusive: maxPriceExclusive || null,
    garage: /\b(?:\d+[- ]car\s+)?garage\b/i.test(query) && !/\b(?:no|without)\s+(?:a\s+)?garage\b/i.test(query) ? "True" : null,
    maxDaysOnMarket: parseListingAge(query),
    stories: /\b(?:single[\s-]?(?:story|storey|level|floor)|one[\s-]?(?:story|storey|level)|no\s+stairs|ranch[\s-]?style)\b/i.test(query) ? 1 : null,
    minLotSqft: lot.minLotSqft,
    minYearBuilt: year.minYearBuilt,
    maxYearBuilt: year.maxYearBuilt,
    schoolDistrict: parseSchoolDistrict(query),
    fireplace: hasFlag(query, /\bfireplaces?\b/i, /\b(?:no|without|not)\s+(?:a\s+|an\s+|the\s+)?fireplaces?\b/i) ? "True" : null,
    waterfront: hasFlag(query, /\b(?:waterfront|lakefront|oceanfront|beachfront|bayfront|riverfront|on\s+the\s+water)\b/i, /\b(?:no|not)\s+(?:on\s+the\s+)?water/i) ? "True" : null,
    basement: hasFlag(query, /\bbasements?\b/i, /\b(?:no|without|not)\s+(?:a\s+|an\s+|the\s+)?basements?\b/i) ? "True" : null,
    newConstruction: hasFlag(query, /\b(?:new(?:ly)?[\s-](?:construction|builds?|built)|brand[\s-]new\s+(?:homes?|houses?|builds?|construction|condos?|townhomes?))\b/i, /\b(?:no|not)\s+new\s+construction\b/i) ? "True" : null,
    monthlyBudget,
    transaction: RENT_PATTERN.test(query) && !BUY_PATTERN.test(query) ? "rent" : BUY_PATTERN.test(query) && !RENT_PATTERN.test(query) ? "buy" : null,
  };
}

export async function propertySearchSkill(query: string): Promise<{
  filters: PropertyFilters;
}> {
  return { filters: await parsePropertyQuery(query) };
}
