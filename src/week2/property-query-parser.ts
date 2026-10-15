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
  baths: number | null;
  sqft: number | null;
  type: PropertyType | null;
  pool: "True" | null;
  view: "True" | null;
  maxHoa: number | null;
}

export interface ParsedPropertyQuery extends PropertyFilters {
  /** The user explicitly removed or declined an upper price limit ("no max"). */
  noMaxPrice: boolean;
}

// "$1.2m", "1 million", "900k", "750 thousand"
const MONEY = String.raw`\$?([\d,.]+)\s*(k|thousand|m|mm|mil|million)?\b`;
// Keeps "at least 3 beds" or "over 2000 sqft" from being read as a price.
const NOT_SIZE = String.raw`(?!\s*(?:bd|beds?|bedrooms?|ba|baths?|bathrooms?|sq|square))`;

const MAX_PRICE_PATTERN = new RegExp(
  String.raw`\b(?:under|below|up\s+to|less\s+than|no\s+more\s+than|max(?:imum)?(?:\s+price)?(?:\s+of)?|budget(?:\s+of|\s+is)?(?:\s+under|\s+below|\s+up\s+to)?)\s*` +
    MONEY +
    NOT_SIZE,
  "i",
);
const MIN_PRICE_PATTERN = new RegExp(
  String.raw`\b(?:above|over|more\s+than|at\s+least|min(?:imum)?(?:\s+price)?(?:\s+of)?|from|starting\s+(?:at|from))\s*` +
    MONEY +
    NOT_SIZE,
  "i",
);
const MIN_PRICE_PLUS_PATTERN = new RegExp(String.raw`\$([\d,.]+)\s*(k|thousand|m|mm|mil|million)?\s*\+`, "i");
const PRICE_RANGE_PATTERN = new RegExp(
  String.raw`(?:\bbetween\s*` + MONEY + String.raw`|\$([\d,.]+)\s*(k|thousand|m|mm|mil|million)?)\s*(?:and|to|-)\s*` + MONEY + NOT_SIZE,
  "i",
);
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
  { pattern: /\b(?:land|lot)s?\b/i, value: "Land" },
];

function parseNumber(value: string | undefined): number | null {
  if (!value) return null;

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
    /\b(?:need|want|show|find|looking|maybe|something|homes?|houses?|property|properties|bed|bath|pool|view|hoa|under|below|above|over|budget|price|prices|max|maximum|min|minimum|limit|limits|upper|lower|cap|range|remove|drop|change|make|actually|instead|cheaper|expensive|million|condo|townhome|townhouse|family|sqft|any|anything|no|none|preferences?|whatever|either|yes|yeah|ok|okay|sure|thanks|thank|hi|hello|hey|more|next|reset|help|please)\b/i;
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
  query: string,
): Promise<ParsedPropertyQuery> {
  const hoaMatch = query.match(
    new RegExp(
      String.raw`\bhoa(?:\s+(?:fee|dues))?\s*(?:under|below|up\s+to|max(?:imum)?(?:\s+of)?|less\s+than)?\s*` + MONEY,
      "i",
    ),
  );
  const queryWithoutHoa = hoaMatch
    ? `${query.slice(0, hoaMatch.index)} ${query.slice(
        (hoaMatch.index ?? 0) + hoaMatch[0].length,
      )}`
    : query;
  const noMaxPrice = NO_MAX_PRICE_PATTERN.test(queryWithoutHoa);
  const range = parsePriceRange(queryWithoutHoa);
  const minPrice =
    range?.minPrice ??
    parseMoney(queryWithoutHoa.match(MIN_PRICE_PATTERN)) ??
    parseMoney(queryWithoutHoa.match(MIN_PRICE_PLUS_PATTERN));
  const maxPrice = noMaxPrice ? null : range?.maxPrice ?? parseMoney(queryWithoutHoa.match(MAX_PRICE_PATTERN));
  const bedsMatch = query.match(
    /\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:bd|beds?|bedrooms?)\b/i,
  );
  const bathsMatch = query.match(
    /\b(\d+(?:\.\d+)?)\s*[- ]?\s*(?:ba|baths?|bathrooms?)\b/i,
  );
  const sqftMatch = query.match(
    /\b([\d,.]+)\s*(?:sq\.?\s*ft\.?|sqft|square\s+(?:feet|foot))\b/i,
  );
  const propertyType = PROPERTY_TYPES.find(({ pattern }) =>
    pattern.test(query),
  );

  return {
    city: parseCity(query),
    minPrice,
    maxPrice,
    noMaxPrice,
    beds: parseNumber(bedsMatch?.[1]),
    baths: parseNumber(bathsMatch?.[1]),
    sqft: parseNumber(sqftMatch?.[1]),
    type: propertyType?.value ?? null,
    pool: hasPositiveAmenity(query, "pool") ? "True" : null,
    view: hasPositiveAmenity(query, "view") ? "True" : null,
    maxHoa: parseMoney(hoaMatch),
  };
}

export async function propertySearchSkill(query: string): Promise<{
  filters: PropertyFilters;
}> {
  return { filters: await parsePropertyQuery(query) };
}
