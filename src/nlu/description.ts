// Decides whether a message describes the feel of a home (worth embedding)
// and extracts the descriptive part.

const DESCRIPTIVE_WORDS = [
  "cozy", "charming", "craftsman", "modern", "contemporary", "mid-century", "midcentury", "victorian", "spanish",
  "mediterranean", "tudor", "colonial", "bungalow", "cottage", "cabin", "a-frame", "farmhouse", "ranch", "rustic",
  "retreat", "getaway", "escape", "vacation", "airbnb", "quiet", "peaceful", "serene", "tranquil", "secluded",
  "private", "privacy", "trees", "pines", "oaks", "evergreens", "forest", "woods", "mountain", "mountains", "hills",
  "hillside", "canyon", "lake", "lakefront", "river", "creek", "ocean", "beach", "coastal", "sunset", "sunsets",
  "sunrise", "views", "panoramic", "walkable", "downtown", "urban", "loft", "high-rise", "highrise", "skyline",
  "horse", "horses", "equestrian", "acreage", "orchard", "vineyard", "garden", "gardens", "backyard", "yard",
  "entertain", "entertaining", "entertainer", "chef", "kitchen", "open", "floor", "plan", "light", "bright", "airy",
  "natural", "character", "vintage", "historic", "original", "details", "fixer", "potential", "turnkey", "renovated",
  "remodeled", "updated", "upgraded", "move-in", "multigenerational", "in-law", "adu", "guest", "office",
  "workshop", "studio", "rv", "boat", "spa", "hot", "tub", "fireplace", "hardwood", "ceilings", "vaulted", "beams",
  "gated", "golf", "country", "club", "cul-de-sac", "corner", "quaint", "elegant", "luxury", "luxurious",
  "glamorous", "mansion", "starter", "solar", "energy", "eco", "desert", "palm", "snow", "ski", "wine", "unplug",
  "nature", "hiking", "trails", "wildlife", "stars", "dark", "sky", "resort", "pool-side", "poolside", "waterfront",
  "dock", "marina", "sailing", "surf", "retire", "retirement", "senior", "55+", "low-maintenance", "feel", "feels",
  "vibe", "style", "aesthetic",
];

const DESCRIPTIVE = new Set(DESCRIPTIVE_WORDS);

const SEARCH_VERBS =
  /\b(?:find|show|search|looking\s+for|look\s+for|need|want|any|browse|homes?|houses?|condos?|listings?|properties|property|place|for\s+sale|something|somewhere|anywhere)\b/i;

const PREFIX =
  /^\s*(?:(?:hi|hello|hey)[,!.\s]+)?(?:(?:i|we)(?:'m|'re| am| are| would| 'd)?\s+(?:looking|searching|hoping|trying)\s+(?:for|to(?:\s+find)?)|(?:can|could)\s+you\s+(?:find|show)(?:\s+me)?|(?:please\s+)?(?:find|show|get|give)\s+(?:me|us)?|(?:i|we)(?:'d|\s+would)?\s+(?:want|need|like)(?:\s+to(?:\s+(?:find|see))?)?|any)\s+/i;
// An opener ending in "to" ("I want to", "we'd like to") is stripped with the "to": a leftover
// "to wake up ..." lowers the whole-listing cosine enough to drop a real match under the floor.

const NOT_A_DESCRIPTION = /#\s?\d|\b(?:e-?mail|phone|contact|agent|realtor|broker|seller|weather|forecast|buy|purchase|offer|tour|showing|schedule)\b/i;

export function descriptiveWordCount(text: string, covered: ReadonlySet<string> = new Set()): number {
  const words = text.toLowerCase().match(/[a-z][a-z'+-]*/g) ?? [];
  return words.filter((w) => DESCRIPTIVE.has(w) && !covered.has(w)).length;
}

export function looksLikeSearch(text: string): boolean {
  return SEARCH_VERBS.test(text);
}

/** Verbs only: "find", "show me", "looking for". Nouns such as "condos" do not count. */
export const SEARCH_ACTION = /\b(?:find|show|search|looking\s+for|look\s+for|browse|for\s+sale|get\s+me|list|pull\s+up|check|try|switch\s+to|instead|active\s+listings?|on\s+the\s+market|currently\s+(?:listed|available|for\s+sale)|available\s+(?:homes?|houses?|listings?|now))\b/i;

/** Words that ask for homes for sale now: after a sold list or a market answer they switch back to listings. */
export const FOR_SALE_NOW = /\b(?:active\s+listings?|for\s+sale(?:\s+now)?|on\s+the\s+market|currently\s+(?:listed|available|for\s+sale)|available\s+(?:homes?|houses?|listings?|now)|still\s+available|listed\s+now)\b/i;

/** "which cities have homes under $3M": discovery across cities rather than a search in one. */
export const CITY_DISCOVERY = /\b(?:which|what)\s+(?:california\s+)?(?:cities|towns|areas|places)\b|\bwhere\s+(?:can|could)\s+i\s+(?:find|get|buy|afford)\b|\bwhere\s+(?:are|is)\s+there\b/i;

/** Feature words a user asks for that a listing's description can confirm or fail to confirm. */
export const FEATURE_TERMS = ["backyard", "yard", "pool", "garage", "view", "views", "garden", "office", "adu", "fireplace", "trees", "pines", "ocean", "lake", "mountain", "mountains", "quiet", "acre", "acres", "workshop", "rv", "spa", "patio", "deck", "basement", "loft", "kitchen", "solar", "gated", "guest", "studio", "beach", "creek", "river", "cul-de-sac", "corner"];

export function requestedFeatures(description: string): string[] {
  const words: string[] = description.toLowerCase().match(/[a-z][a-z-]*/g) ?? [];
  return FEATURE_TERMS.filter((t) => words.includes(t));
}

/**
 * The part of the message worth embedding: the request minus the opener.
 * Returns null when the message has no descriptive content.
 */
/** A money amount in digits or words ("$1m", "900k", "a million"): a price, never a description (D101). */
const MONEY_MENTION = /\$\s*\d|\b\d[\d,.]*\s*(?:k|thousand|m|mm|mil|million)\b|\b(?:a|one|two|three|four|five|half\s+a)\s+million\b/i;

export function extractDescription(text: string, hasStructuredFilters: boolean, covered: ReadonlySet<string> = new Set()): string | null {
  const trimmed = text.replace(/\s+/g, " ").trim();
  // Words a structured filter already enforces ("fireplace", "waterfront") do not make a request descriptive.
  const descriptive = descriptiveWordCount(trimmed, covered);
  const words = trimmed.split(" ").length;
  const quoted = /["“”]/.test(trimmed) && /\b(?:like|feels?|vibe)\b/i.test(trimmed);

  if (descriptive === 0 && !quoted) {
    // Long, filter-free requests ("a place where I can hear the ocean") still deserve a semantic try.
    // A sentence about one shown home, a person, an email, or buying is a request, not a description.
    if (!hasStructuredFilters && words >= 5 && looksLikeSearch(trimmed) && !NOT_A_DESCRIPTION.test(trimmed) && !MONEY_MENTION.test(trimmed)) return trimmed.replace(PREFIX, "");
    return null;
  }
  if (descriptive === 1 && hasStructuredFilters && words <= 6) return null; // "3bd condo with open floor plan" is close enough to a filter search
  return trimmed.replace(PREFIX, "");
}
