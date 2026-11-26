// City resolution against the real city list, plus spelling suggestions.

const LOCATION_PREPOSITION = /\b(?:in|for|of|around|near|at)\s+$/i;

// Uppercase-only shorthands, so the word "la" or "sf" in a sentence is untouched.
const CITY_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bLA\b/g, "Los Angeles"],
  [/\bSF\b/g, "San Francisco"],
  [/\bSD\b/g, "San Diego"],
  [/\bSJ\b/g, "San Jose"],
];

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface CityMention {
  city: string;
  index: number;
  afterPreposition: boolean;
}

/** Every known city mentioned in the text, best candidate first. */
export function findCityMentions(message: string, knownCities: readonly string[]): CityMention[] {
  let text = message.replace(/\s+/g, " ").trim();
  for (const [pattern, city] of CITY_ALIASES) {
    if (knownCities.includes(city)) text = text.replace(pattern, city);
  }
  const matches: CityMention[] = [];

  for (const city of knownCities) {
    const pattern = new RegExp(`(^|[^A-Za-z])${escapeRegExp(city)}(?=$|[^A-Za-z])`, "i");
    const match = pattern.exec(text);
    if (!match) continue;
    const index = match.index + match[1]!.length;
    const before = text.slice(0, index);
    matches.push({ city, index, afterPreposition: LOCATION_PREPOSITION.test(before) || before.trim() === "" });
  }

  // Drop cities that are substrings of a longer matched city at the same spot ("Orange" in "Orange Cove").
  const longestFirst = [...matches].sort((a, b) => b.city.length - a.city.length);
  const kept = longestFirst.filter(
    (m) => !longestFirst.some((o) => o !== m && o.city.length > m.city.length && o.index <= m.index && m.index < o.index + o.city.length),
  );

  return kept.sort(
    (a, b) => Number(b.afterPreposition) - Number(a.afterPreposition) || b.city.length - a.city.length || a.index - b.index,
  );
}

/**
 * Finds the known city mentioned in a free-text question. Matching against the
 * real city list (instead of guessing with a regex) keeps "Is now a good time
 * to buy in San Diego?" from becoming the city "Now".
 */
export function resolveCity(message: string, knownCities: readonly string[]): string | null {
  return findCityMentions(message, knownCities)[0]?.city ?? null;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
    }
    previous = current;
  }
  return previous[b.length]!;
}

/**
 * Suggestions for a message that named no known city. Only the words after a
 * location preposition (or a short bare reply) are tried, so filler words like
 * "good" or "time" are never "corrected" into a city.
 */
export function suggestCitiesFromMessage(message: string, knownCities: readonly string[]): string[] {
  const text = message.replace(/[^A-Za-z .'-]/g, " ").replace(/\s+/g, " ").trim();
  const afterPreposition = text.match(/\b(?:in|for|of|around|near|at)\s+(.+)$/i)?.[1];
  const words = (afterPreposition ?? (text.split(" ").length <= 3 ? text : "")).split(" ").filter(Boolean);

  for (let size = Math.min(3, words.length); size >= 1; size--) {
    const suggestions = suggestCities(words.slice(0, size).join(" "), knownCities);
    if (suggestions.length) return suggestions;
  }
  return [];
}

/** Close spellings for a city the user typed, e.g. "Pasedena" -> ["Pasadena"]. */
export function suggestCities(input: string, knownCities: readonly string[], limit = 3): string[] {
  const needle = input.replace(/\s+/g, " ").trim().toLowerCase();
  if (needle.length < 3) return [];
  // Longer names tolerate one more slip ("Pasenda" is three edits from "Pasadena"); this only ever suggests.
  const maxDistance = needle.length <= 5 ? 1 : needle.length <= 6 ? 2 : 3;
  return knownCities
    .map((city) => ({ city, distance: editDistance(needle, city.toLowerCase()) }))
    .filter(({ distance }) => distance <= maxDistance)
    .sort((a, b) => a.distance - b.distance || a.city.localeCompare(b.city))
    .slice(0, limit)
    .map(({ city }) => city);
}
