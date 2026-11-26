import type {
  ChatClient,
  ChatMessage,
  DemoScenario,
  Home,
  SourceCard,
} from "./types.js";

export const scenarios: DemoScenario[] = [
  {
    id: "search",
    title: "Find a place to call home",
    prompt: "Find homes in Pasadena under $1M",
  },
  {
    id: "market",
    title: "Get to know the market",
    prompt: "How is the market in Pasadena?",
  },
  {
    id: "term",
    title: "Make sense of the details",
    prompt: "What does days on market mean?",
  },
];
export const homes: Home[] = [
  {
    id: "sample-1",
    name: "The courtyard home",
    city: "Pasadena",
    askingPrice: 925000,
    beds: 3,
    baths: 2,
    sqft: 1640,
    description:
      "An illustrative single-family home with a sheltered courtyard, an open living area, and space for a home office. HOA information unavailable.",
  },
  {
    id: "sample-2",
    name: "The garden bungalow",
    city: "Pasadena",
    askingPrice: 849000,
    beds: 2,
    baths: 2,
    sqft: 1320,
    description:
      "An illustrative bungalow with a garden patio, a separate dining room, and a detached garage. Pool information unavailable.",
  },
  {
    id: "sample-3",
    name: "The light-filled townhouse",
    city: "Pasadena",
    askingPrice: 765000,
    beds: 2,
    baths: 2,
    sqft: 1180,
    description:
      "An illustrative townhouse with tall windows and an upstairs study. HOA fees and current availability are unavailable.",
  },
];
const common = {
  geography: "Pasadena, California",
  freshness:
    "Illustrative snapshot dated Nov 1, 2026. Not connected to a live feed.",
};
export const listingSource: SourceCard = {
  ...common,
  id: "sample-listings",
  title: "Pasadena · sample listing collection",
  kind: "listings",
  period: "Illustrative listings for November 2026",
  priceType: "Asking prices; not verified sale prices",
  detail:
    "Fictional homes and prices created only to demonstrate the interface. These are not MLS records, verified listings, or offers of property. Availability and unreported features are unavailable.",
};
export const marketSource: SourceCard = {
  ...common,
  id: "sample-sales",
  title: "Pasadena · sample closed-sales summary",
  kind: "sales",
  period: "Illustrative period: Aug 1–Oct 31, 2026",
  priceType: "Sample sale prices; not asking prices or verified valuations",
  detail:
    "The 124 sales, $1.08M median, 32-day median, and 98.2% sale-to-list ratio are invented example figures. No real sales were queried. They must not be used to make buying or selling decisions.",
};
const termSource: SourceCard = {
  id: "sample-glossary",
  title: "Real estate glossary · reference explanation",
  kind: "reference",
  geography: "California; terminology varies by MLS",
  period: "General terminology; no measurement period",
  freshness:
    "Example explanation prepared Nov 1, 2026; not verified against your MLS rules.",
  priceType: "No price estimate or transaction data",
  detail:
    "Days on market generally describes how long a home is marketed before a defined status change. MLS rules differ on when the clock starts, stops, or resets. This sample is not a retrieved quotation from the project’s indexed documents.",
};

export function createDemoReply(
  message: string,
  history: readonly ChatMessage[],
): Omit<ChatMessage, "id" | "role"> {
  const text = message.toLowerCase().trim();
  const previous = [...history]
    .reverse()
    .find((m) => m.role === "assistant" && m.homes?.length)?.homes;
  if (/days? on market|\bdom\b/.test(text))
    return {
      text: "What does “days on market” mean?\n\nDays on market (DOM) generally counts the time a home is marketed before a defined status change, such as going under contract.\n\nA longer time on market can be a reason to ask more questions about price, condition, or demand. It does not, on its own, tell you that a seller will accept less.\n\nThe exact counting rules vary by MLS. For a real listing, check which dates and status changes the feed uses.",
      sources: [termSource],
      suggestions: ["Find homes in Pasadena under $1M"],
      activity: [
        "Example glossary entry selected",
        "Illustrative reference attached",
      ],
    };
  if (/market|median|sales|sold/.test(text))
    return {
      text: "A closer look at Pasadena\n\nIn this illustrative three-month snapshot, the median sale price is $1.08M across 124 closed sales. Homes spent a median of 32 days on market and sold for 98.2% of their final asking price.\n\nFor a buyer, the useful next step would be to compare recent sales for homes with a similar size, location, and condition. A citywide median is context, not an estimate of an individual home’s value.\n\nThese figures are invented examples. Actual market conditions and current data are unavailable.",
      sources: [marketSource],
      suggestions: [
        "Find homes in Pasadena under $1M",
        "What does days on market mean?",
      ],
      activity: [
        "Example market summary selected",
        "Sample closed-sales summary attached",
      ],
    };
  if (/cheaper|less expensive/.test(text)) {
    if (!previous)
      return {
        text: "Let’s start with a sample search, then narrow the budget. Try “Find homes in Pasadena under $1M.” This collection contains fictional Pasadena homes only.",
        suggestions: [scenarios[0]!.prompt],
      };
    const ceiling = Math.min(...previous.map((h) => h.askingPrice));
    const lower = homes.filter(
      (h) => h.askingPrice < Math.max(...previous.map((h) => h.askingPrice)),
    );
    const result = lower.filter(
      (h) => previous.length > 1 || h.askingPrice < ceiling,
    );
    return {
      text: result.length
        ? "A little more room in the budget\n\nHere are lower-priced options from the fictional Pasadena collection. These are asking prices, and availability is unverified."
        : "You’re at the lowest asking price in this sample collection. More affordable real listings are unavailable in this collection.",
      homes: result,
      sources: [listingSource],
      suggestions: result.length
        ? ["Tell me about #1", "How is the market in Pasadena?"]
        : [scenarios[0]!.prompt],
    };
  }
  const number = text.match(/#(\d+)|(?:about|home|number)\s+(\d+)/);
  if (number) {
    const selected = previous?.[Number(number[1] ?? number[2]) - 1];
    return selected
      ? {
          text: `${selected.name}\n\n${selected.description}\n\nThe sample asking price is $${selected.askingPrice.toLocaleString("en-US")}. It has ${selected.beds} bedrooms, ${selected.baths} bathrooms, and ${(selected.sqft ?? 0).toLocaleString("en-US")} square feet.\n\nThis is a fictional home. A verified address, photos, sale history, and viewing arrangements are unavailable.`,
          sources: [listingSource],
          homes: [selected],
          suggestions: [
            "How is the market in Pasadena?",
            "What does days on market mean?",
          ],
        }
      : {
          text: "I don’t have that home in the current sample results. Start a search, then choose a number from the latest list.",
          suggestions: [scenarios[0]!.prompt],
        };
  }
  if (
    /pasadena/.test(text) &&
    /home|house|find|property|properties|under/.test(text)
  )
    return {
      text: "A few places to start in Pasadena\n\nHere are three sample homes with asking prices below $1M. These are fictional examples, not verified listings.\n\nYou can ask about a home by number, narrow the budget, or explore the local market.",
      homes,
      sources: [listingSource],
      suggestions: [
        "Tell me about #2",
        "Show me cheaper options",
        "How is the market in Pasadena?",
      ],
      activity: [
        "Example property collection selected",
        "Three fictional homes matched",
        "Sample listing source attached",
      ],
    };
  return {
    text: "I can help you get started\n\nI can show example Pasadena homes, explain a sample market summary, or help with days on market. Live property search isn’t connected yet, so verified listings and other locations are currently unavailable.",
    suggestions: scenarios.map((s) => s.prompt),
  };
}
export const demoClient: ChatClient = {
  live: false,
  async reply(message, history) {
    await new Promise((resolve) => setTimeout(resolve, 900));
    return createDemoReply(message, history);
  },
};
