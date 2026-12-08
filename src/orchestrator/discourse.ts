// Resolves follow-up language against what the conversation is focused on.

import type { ExamplesView } from "../presentation/reply-view.js";
import type { ActiveListing } from "../data/listings.js";
import { homeLabel } from "../presentation/property-cards.js";
import type { Discourse, Focus } from "../memory/session.js";
import type { Reference } from "../nlu/interpretation.js";

const TYPE_WORDS: Record<string, string[]> = {
  condo: ["Condominium"],
  condominium: ["Condominium"],
  townhome: ["Townhouse"],
  townhouse: ["Townhouse"],
  house: ["SingleFamilyResidence"],
  home: ["SingleFamilyResidence"],
  "single family": ["SingleFamilyResidence"],
  cabin: ["Cabin"],
  manufactured: ["ManufacturedOnLand"],
  mobile: ["ManufacturedOnLand"],
};

export type ReferenceResolution =
  | { kind: "one"; listing: ActiveListing; position: number }
  | { kind: "ambiguous"; candidates: Array<{ listing: ActiveListing; position: number }> }
  | { kind: "none"; reason: string };

/** Which of the shown listings "#2", "the Topanga one", or "the cheapest" means. */
export function resolveReference(reference: Reference, focus: Focus | undefined, shown: readonly ActiveListing[]): ReferenceResolution {
  if (!focus || (focus.kind !== "listings" && focus.kind !== "comps") || focus.itemIds.length === 0) {
    return { kind: "none", reason: "nothing shown yet" };
  }
  const ordered = focus.itemIds
    .map((id, i) => ({ listing: shown.find((l) => l.listingId === id), position: i + 1 }))
    .filter((x): x is { listing: ActiveListing; position: number } => x.listing != null);

  if (reference.index != null) {
    const position = reference.index === -1 ? ordered.length : reference.index;
    const hit = ordered.find((x) => x.position === position);
    return hit ? { kind: "one", ...hit } : { kind: "none", reason: `I only showed ${ordered.length} ${ordered.length === 1 ? "listing" : "listings"}` };
  }

  const word = reference.word?.toLowerCase();
  if (!word) return { kind: "none", reason: "I couldn't tell which one you meant" };

  if (/^(cheapest|least expensive)$/.test(word)) return pick(ordered, (a, b) => a.listing.price - b.listing.price);
  if (/^(priciest|most expensive)$/.test(word)) return pick(ordered, (a, b) => b.listing.price - a.listing.price);
  if (/^(biggest|largest)$/.test(word)) return pick(ordered, (a, b) => (b.listing.sqft ?? 0) - (a.listing.sqft ?? 0));
  if (/^smallest$/.test(word)) return pick(ordered, (a, b) => (a.listing.sqft ?? Infinity) - (b.listing.sqft ?? Infinity));
  if (/^newest$/.test(word)) return { kind: "none", reason: "I don't have the build year on the cards; say \"#2\" instead" };

  const byCity = ordered.filter((x) => x.listing.city.toLowerCase().includes(word) || word.includes(x.listing.city.toLowerCase()));
  if (byCity.length === 1) return { kind: "one", ...byCity[0]! };
  if (byCity.length > 1) return { kind: "ambiguous", candidates: byCity };

  const types = TYPE_WORDS[word] ?? TYPE_WORDS[word.replace(/s$/, "")];
  if (types) {
    const byType = ordered.filter((x) => x.listing.type && types.includes(x.listing.type));
    if (byType.length === 1) return { kind: "one", ...byType[0]! };
    if (byType.length > 1) return { kind: "ambiguous", candidates: byType };
  }

  const byAddress = ordered.filter((x) => x.listing.address.toLowerCase().includes(word));
  if (byAddress.length === 1) return { kind: "one", ...byAddress[0]! };
  if (byAddress.length > 1) return { kind: "ambiguous", candidates: byAddress };

  return { kind: "none", reason: `none of the listings I showed match "${word}"` };
}

function pick(
  ordered: Array<{ listing: ActiveListing; position: number }>,
  compare: (a: { listing: ActiveListing }, b: { listing: ActiveListing }) => number,
): ReferenceResolution {
  const sorted = [...ordered].sort(compare);
  return sorted[0] ? { kind: "one", ...sorted[0] } : { kind: "none", reason: "nothing shown yet" };
}

export function describeCandidates(candidates: Array<{ listing: ActiveListing; position: number }>): string {
  return candidates.map((c) => `#${c.position} ${homeLabel(c.listing)} ($${c.listing.price.toLocaleString("en-US")})`).join("\n");
}

export function nothingToContinue(discourse: Discourse): string {
  if (discourse.lastIntent === "help" || !discourse.turns.length) {
    return 'I haven\'t shown you anything yet. Tell me a city ("homes in Pasadena under $1M"), describe the home you want, or ask about a market ("how\'s the market in San Diego?").';
  }
  return 'There\'s nothing to page through yet. Tell me a city, describe the home you want, or ask about a market.';
}

/**
 * UI formatting F5 (D179): Help on the web, as example buttons grouped like the text. The numbered asks ("#2", "more
 * like #2", "email me listings #1 and #3") are each card's own buttons there, so the note names them instead.
 */
export const HELP_VIEW: ExamplesView = {
  kind: "examples",
  title: "What I can do",
  lead: "Ask in your own words, or start with one of these.",
  groups: [
    { title: "Find homes", examples: [
      { label: "3 bed condo in Irvine under $1.2M", message: "3 bed condo in Irvine under $1.2M" },
      { label: "A quiet cabin among pines", message: "a quiet cabin among pines" },
      { label: "Homes built after 2000 in Pasadena", message: "homes built after 2000 in Pasadena" },
    ] },
    { title: "Market numbers", examples: [
      { label: "How's the market in Pasadena?", message: "how's the market in Pasadena?" },
      { label: "Price per sq ft in San Diego", message: "price per sq ft in San Diego" },
      { label: "Pasadena vs Glendale", message: "Pasadena vs Glendale" },
      { label: "Which cities are selling fastest?", message: "which cities are selling fastest?" },
    ] },
    { title: "Recent sales", examples: [
      { label: "What sold recently in La Jolla?", message: "what sold recently in La Jolla?" },
      { label: "3 bed homes that sold in Pasadena under $1.5M", message: "3 bed homes that sold in Pasadena under $1.5M" },
    ] },
    { title: "Definitions", examples: [
      { label: "What does DOM mean?", message: "what does DOM mean?" },
      { label: "Which column holds the HOA fee?", message: "which column holds the HOA fee?" },
      { label: "How do you compute the trend?", message: "how do you compute the trend?" },
    ] },
    { title: "Memory", examples: [
      { label: "What did we talk about?", message: "what did we talk about?" },
      { label: "Pick up where we left off", message: "pick up where we left off" },
    ] },
  ],
  note: "On a home's card: open it, or More like this. A home's details add Can I offer less?, Market summary and Email me this listing. Email is sent only after you approve the preview.",
};

export const HELP_TEXT = [
  "*What I can do*",
  "• Find homes: \"3 bed condo in Irvine under $1.2M\", then refine with \"cheaper\", \"with a pool\", \"what about Glendale\".",
  "• Describe the feel: \"a quiet cabin among pines\", \"a walkable loft downtown\".",
  "• Market numbers: \"how's the market in Pasadena?\", \"price per sq ft in San Diego\", \"Pasadena vs Glendale\", \"which cities are selling fastest?\".",
  "• Recent sales: \"what sold recently in La Jolla?\", or with filters: \"3 bed homes that sold in Pasadena under $1.5M\". Then \"#2\" for the sale, \"similar sales\", or \"more like #2\" for homes for sale like it.",
  "• More filters: lot size (\"on half an acre\"), year built (\"built after 2000\"), school district (\"in the Pasadena Unified school district\"), fireplace.",
  "• Negotiating: after \"#2\", ask \"can I offer less than asking?\" for the evidence.",
  "• Definitions: \"what does DOM mean?\", \"which column holds the HOA fee?\", \"how do you compute the trend?\", \"what did your Pasadena summary say?\".",
  "• Email: \"email me listings #1 and #3\" or \"email me a market report for Pasadena\". I show a preview and send only when you say \"send\".",
  "• Follow-ups: \"more\", \"#2\", \"more like that\", \"why?\", \"never mind the pool\", \"reset\".",
  "• Memory: \"what did we talk about?\" for a recap, \"pick up where we left off\" to resume an earlier search.",
].join("\n");
