// Written replies in the formats each agent produces (sections A to I of docs/test-prompts.md),
// with fictional addresses, names, and figures. The voice tests speak every one of them.

export interface SpokenFixture {
  section: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I";
  name: string;
  reply: string;
}

const LISTING_SOURCE = "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed).";

function card(n: number, address: string, price: string, extra = ""): string {
  return `#${n} *${address}*\n${price} | 3bd/2ba | 1,${n}40 sqft\nSingle family | 2${n} photos | ${n}2 days on market\nView | Garage | HOA $1${n}0/mo\nMLS# 99000000${n}${extra}`;
}

export const FIXTURES: SpokenFixture[] = [
  {
    section: "A",
    name: "market snapshot",
    reply:
      "*Pasadena market snapshot*\nBased on 441 closed residential sales (sale prices, not asking prices) from Mar 31 to Aug 12, 2026; historical data through Aug 14, 2026.\n\nHomes sold for a median of $1,298,000 (average $1,659,955), or about $831 per sq ft. They took 34 days on average to go under contract. Sellers got 103.2% of list price, meaning homes are selling well above asking, a hot, competitive market. Average sale prices were up 4.2%: Jun-Jul sales averaged $1,673,695 versus Apr-May (complete months only; this is the average of homes that sold, not appreciation of any one home).\n\n*Bottom line:* Pasadena looks like a seller's market. Buyers should be ready to move fast and offer at or above asking.",
  },
  {
    section: "A",
    name: "comparison",
    reply:
      "*Glendale vs Pasadena*\nGlendale: 280 sales from Mar 31 to Aug 13, 2026\nPasadena: 441 sales from Mar 31 to Aug 12, 2026\n\nMedian sale price: Glendale $1,310,000 | Pasadena $1,298,000 (about the same)\nPrice per square foot: Glendale $745/sq ft | Pasadena $831/sq ft (Glendale lower by 10%)\nDays on market: Glendale 27 days | Pasadena 34 days (Glendale lower by 20%)\nPrice trend: Glendale -7.5% | Pasadena +4.2%\n\nGlendale reads as a seller's market; Pasadena reads as a seller's market.\n\nAsk \"why?\" for the basis of these numbers.",
  },
  {
    section: "A",
    name: "ranking",
    reply:
      "*Cities with the lowest days on market*\nAmong cities with at least 30 closed sales from Aug 14, 2025 to Aug 14, 2026\n\n1. Piedmont: 13 days (54 sales)\n2. Burlingame: 13 days (62 sales)\n3. Menlo Park: 15 days (85 sales)\n\ndays on market: Average days from listing to an accepted contract. Shorter means homes are going under contract faster.",
  },
  {
    section: "A",
    name: "recent sales",
    reply:
      "*Recent sales in La Jolla (around 2,000 sq ft)*\n#1 2026-08-13: 1 Sample Paseo sold for $4,350,000 | 2,021 sqft | $2,152/sq ft\n#2 2026-08-11: 2 Sample Court sold for $1,915,000 | 1,868 sqft | $1,025/sq ft\n\nSay \"#2\" for a sale's details, \"more\" for older sales, or \"how's the market there\" for the summary.",
  },
  {
    section: "B",
    name: "semantic matches",
    reply: `Loose matches for "somewhere quiet among tall trees, far from traffic":\n\n${card(1, "11 Sample Drive, Hemet", "$409,900", '\nWhy: "A very quiet and tranquil community away from the bustle of the city."')}\n\n${card(2, "22 Sample Way, Boulder Creek", "$799,000", '\nWhy: "Wonderfully secluded among the redwoods."')}\n\n${card(3, "33 Sample Road, Chico", "$540,000")}\n\n${card(4, "44 Sample Lane, Oroville", "$365,000")}\n\n${card(5, "55 Sample Trail, Topanga", "$1,150,000")}\n\nSay "more" for other matches or "#2" for details.\n\n${LISTING_SOURCE}`,
  },
  {
    section: "C",
    name: "listing search with a relaxed budget",
    reply: `Nothing matched homes in Irvine, up to $1,500,000 exactly. Here's the closest, with the budget raised to $1,950,000 (asking prices):\n\n${card(1, "320 Sample, Irvine", "$1,790,000")}\n\nThat's all of them.\n\n${LISTING_SOURCE}`,
  },
  {
    section: "C",
    name: "recap",
    reply: 'This conversation\n• You: "homes in Irvine under 1.5m" → showed 1 listings for homes in Irvine, up to $1,950,000 (page 1)\n• You: "#2" → I couldn\'t tell which listing you meant\nCurrent search: homes in Irvine, up to $1,500,000.',
  },
  {
    section: "D",
    name: "unknown request",
    reply: 'I\'m not sure how to help with that. I can find homes ("condos in Irvine under $1M"), describe a market ("how\'s the market in Pasadena?"), or show recent sales. Say "help" for more.',
  },
  {
    section: "E",
    name: "negotiating picture",
    reply:
      "*320 Sample, Irvine: the negotiating picture*\n\nAsking $1,790,000. It has been listed for 105 days (since Jun 21, 2025). No price history is recorded for this listing. 5 comparable 3-bed condos around 2,064 sqft in Irvine sold between $1,220,000 and $2,500,000 in the last 12 months (sale prices, data through Aug 14, 2026). Across Irvine, sellers got 98% of list price on average (794 sales).\n\nThose facts could support an offer below asking. Condition, the seller's situation, and competing offers matter, and I can't see those.\n\nWould you like to see those comparable sales?",
  },
  {
    section: "E",
    name: "provenance",
    reply: "*Where that came from*\n• Listing 990000001: asking price, days on market, and price history from the MLS listing feed.\n• Comparables: closed sales for Irvine matching 3-bed condos around 2,064 sqft, newest first, last 12 months (sale prices).",
  },
  {
    section: "F",
    name: "recommendations",
    reply: `Homes like 320 Sample, Irvine within up to $1,500,000, ranked by how closely they match and checked against recent sales:\n\n${card(1, "66 Sample Way, Port Hueneme", "$625,000", "\nMatch 37/100: price differs by $1,165,000, same bed count, reads alike.\nComps: 15 similar sales suggest about $582,543 (estimate); asking $625,000 is above comps (+7.3%).")}\n\n${card(2, "77 Sample Drive, Joshua Tree", "$550,000", "\nMatch 36/100: price differs by $1,240,000, same bed count, reads alike.\nComps: 10 similar sales suggest about $863,826 (estimate); asking $550,000 is well below comps (-36.3%).")}\n\nMatch scores blend price, beds, city and how the description reads (baseline profile).\n\nSay "why #2?", "not #3", "more like #1", "same city only", "more", or "can I offer less on #1?".\n\n${LISTING_SOURCE}`,
  },
  {
    section: "G",
    name: "price check",
    reply:
      "*Is $950,000 fair for 3+ bed around 1,800 sq ft in Pasadena?*\nBased on 120 closed residential 3+ bed around 1,800 sq ft sales (sale prices, not asking prices) from Apr 2 to Aug 12, 2026; historical data through Aug 14, 2026.\n\nAt $843 per sq ft, 1,800 sq ft would typically close around $1,517,400. $950,000 is 37.4% below what similar homes actually sold for, so expect competition if it is listed that low.",
  },
  {
    section: "H",
    name: "sold list",
    reply:
      "Homes that sold: homes in Pasadena, up to $1,500,000, 3+ beds, closed Mar 31, 2026 to Aug 14, 2026 (every sale I have), newest first (sale prices):\n\n#1 *1 Sample Oak Avenue, Pasadena*\nSold Aug 11, 2026 for $1,205,000 (listed at $1,199,000, 100.5% of final list)\n5bd/4ba | 2,298 sqft | Condo | 12 days on market\nGarage | HOA $400/mo | Built 2015\n\n#2 *2 Sample Parkwood, Pasadena*\nSold Aug 7, 2026 for $700,000 (listed at $703,880, 99.4% of final list)\n3bd/3ba | 1,171 sqft | Townhouse | 253 days on market\nGarage | HOA $400/mo | Built 1989\n\nReply \"more\" for older sales.\n\nSource: MLS closed sales (sale prices, not asking prices), closed Mar 31, 2026 to Aug 14, 2026 (every sale I have); data through Aug 14, 2026. These homes sold; they are not for sale.",
  },
  {
    section: "H",
    name: "sold details",
    reply:
      "#2 *2 Sample Parkwood, Pasadena* (sold, not for sale)\n*Sale:* Sold Aug 7, 2026 for $700,000, 99.4% of the $703,880 final list price. Originally listed at $758,800. 253 days on market.\n*Home:* 3 beds, 3 baths, 1,171 sqft on a 16,848 sqft lot (0.39 acres). Townhouse, built 1989. HOA $400/mo.\n*Location:* Pasadena, CA 91107. School district: Pasadena Unified.\nMap: https://www.google.com/maps?q=34.1,-118.1\n*Representation:* Listed by Avery Example (Example Realty). Buyer represented by Jordan Sample (Sample Group).\n\nSay \"more like this\" for homes for sale like it.\n\nSource: MLS closed sale (sale price); data through Aug 14, 2026.",
  },
  {
    section: "I",
    name: "definition with both sources",
    reply:
      "*DOM*\nDOM: Days on Market. Days from listing date to Pending or Close for a single listing period\nFrom the Real Estate Data Analyst Primer, section 8 Days on Market (DOM).\n\n*How this assistant counts it: days on market, as this assistant counts it*\nThis assistant's days on market is the average of the feed's DaysOnMarket column over closed sales, which counts listing to accepted contract.\nHow this assistant computes it (its rule \"Days on market, as this assistant counts it\").\n\nWhere the two definitions differ, the numbers I quote follow my own rule.\n\nSay \"why?\" to see which reference passages I used.",
  },
  {
    section: "I",
    name: "saved summary",
    reply:
      "*Pasadena summary (generated 2026-11-04, sales data through 2026-08-14)*\nSales data through 2026-08-14; the last 12 months (2025-08-14 to 2026-08-14). A historical snapshot, not a live read.\nFrom this assistant's saved market summary: Pasadena summary generated 2026-11-04, sales data through 2026-08-14.\n\nThat is a saved document, not a live read. Ask \"how's the market in Pasadena?\" for the current numbers.",
  },
  {
    section: "I",
    name: "knowledge provenance",
    reply:
      "*Where that came from*\n• Knowledge index: 3 passages retrieved (exact match on 'DOM'; floors abs 0.27, gap 0.12, lexical_min 0.15; sources searched: method, metric, primer).\n• primer:8:row-dom (cosine 0.49, term matched), shown: From the Real Estate Data Analyst Primer, section 8 Days on Market (DOM).\n• method:days-on-market-as-this-assistant-counts-it (cosine 0.35, term matched), shown: How this assistant computes it (its rule \"Days on market, as this assistant counts it\").",
  },
  {
    section: "I",
    name: "cited rewrite",
    reply: "DOM is the days from listing to pending or close [1]. This assistant counts listing to accepted contract [2].\n\n[1] From the Real Estate Data Analyst Primer, section 8 Days on Market (DOM).\n[2] How this assistant computes it (its rule \"Days on market, as this assistant counts it\").\n\nSay \"why?\" to see which reference passages I used.",
  },
  {
    section: "I",
    name: "not covered",
    reply: "I don't have that in my reference material, so I won't guess. I can explain real-estate terms (DOM, sale-to-list, escrow), the data fields and columns, how I compute the market numbers, or my saved market summaries.",
  },
];
