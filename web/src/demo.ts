import type { ResultAction, ResultType } from "../../src/presentation/result-page.js";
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

function sampleHome(selected: Home): Omit<ChatMessage, "id" | "role"> {
  return {
    text: `${selected.name}\n\n${selected.description}\n\nThe sample asking price is $${selected.askingPrice.toLocaleString("en-US")}. It has ${selected.beds} bedrooms, ${selected.baths} bathrooms, and ${(selected.sqft ?? 0).toLocaleString("en-US")} square feet.\n\nThis is a fictional home. A verified address, photos, sale history, and viewing arrangements are unavailable.`,
    sources: [listingSource],
    homes: [selected],
    suggestions: ["How is the market in Pasadena?", "What does days on market mean?"],
  };
}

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
  if (/market|median|sales|sold|analysis/.test(text))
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
        ? [`Tell me about ${result[0]!.name.toLowerCase()}`, "How is the market in Pasadena?"]
        : [scenarios[0]!.prompt],
    };
  }
  // A home by name ("tell me about the garden bungalow") or, as a typed shortcut, by its number in the latest list.
  const byName = homes.find((h) => text.includes(h.name.toLowerCase()));
  const number = text.match(/#(\d+)|(?:about|home|number)\s+(\d+)/);
  if (byName || number) {
    const selected = byName ?? previous?.[Number(number![1] ?? number![2]) - 1];
    return selected
      ? sampleHome(selected)
      : {
          text: "I don’t have that home in the current sample results. Start a search, then open a card from the latest list.",
          suggestions: [scenarios[0]!.prompt],
        };
  }
  if (
    /pasadena/.test(text) &&
    /home|house|find|property|properties|under/.test(text)
  )
    return {
      text: "A few places to start in Pasadena\n\nHere are three sample homes with asking prices below $1M. These are fictional examples, not verified listings.\n\nYou can open a home's card, narrow the budget, or explore the local market.",
      homes,
      sources: [listingSource],
      suggestions: [
        "Tell me about the garden bungalow",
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
const DEMO_PAGE_PREFIX = "11111111-1111-4111-8111-1111111111";
const DEMO_TYPES: Array<Exclude<ResultType, null>> = ["SingleFamilyResidence", "Condominium", "Townhouse"];
const DEMO_CATALOG = Array.from({ length: 9 }, (_, i) => {
  const n = i + 1;
  const type = DEMO_TYPES[i % DEMO_TYPES.length]!;
  return {
    type,
    home: {
      id: `demo-${n}`,
      name: `${100 + n} Olive Walk`,
      city: "Pasadena",
      askingPrice: 750_000 + n * 25_000,
      beds: 2 + (n % 2),
      baths: 2,
      sqft: 1_100 + n * 40,
      description: `A sample ${type} home on Olive Walk.`,
      priceLabel: "asking price",
      kind: type === "Condominium" ? ("condo" as const) : type === "Townhouse" ? ("townhouse" as const) : ("house" as const),
      lat: 34.14 + n * 0.001,
      lng: -118.15,
    } satisfies Home,
  };
});

function demoPageId(type: ResultType, page: number): string {
  const code = type === "Condominium" ? "1" : type === "Townhouse" ? "2" : type === "SingleFamilyResidence" ? "3" : "0";
  return `${DEMO_PAGE_PREFIX}${code}${page}`;
}

function parseDemoPage(id: string): { type: ResultType; page: number } | null {
  if (!id.startsWith(DEMO_PAGE_PREFIX) || id.length !== 36) return null;
  const code = id[34];
  const page = Number(id[35]);
  if (!Number.isInteger(page) || page < 1) return null;
  const type: ResultType = code === "1" ? "Condominium" : code === "2" ? "Townhouse" : code === "3" ? "SingleFamilyResidence" : code === "0" ? null : undefined as never;
  return type === undefined ? null : { type, page };
}

function demoResultAction(action: ResultAction): Omit<ChatMessage, "id" | "role"> {
  if (action.kind === "openHome") {
    // A Saved Homes button (D170), or a sample card opened by its ID (D173). The sample has no email service: it says
    // what the live chat does instead.
    const sample = homes.find((h) => h.id === action.home);
    if (sample && !action.email) return sampleHome(sample);
    const entry = DEMO_CATALOG.find((item) => item.home.id === action.home);
    if (!entry) return { text: "That home is no longer in the active listings. It may have sold or been taken off the market.", live: true };
    if (action.email) return { text: `To email the listing for ${entry.home.name}, ${entry.home.city}, the live chat asks for your email address and shows a preview first. Nothing is sent until you say "send".`, live: true };
    return { text: `*${entry.home.name}, ${entry.home.city}*\n\n${entry.home.description}`, live: true };
  }
  if (action.kind === "homeAsk") {
    // Issues-3 D198: a details button names its home. The sample has no sales data: it says what the live chat does.
    const entry = DEMO_CATALOG.find((item) => item.home.id === action.home) ?? null;
    const sample = entry?.home ?? homes.find((h) => h.id === action.home);
    if (!sample) return { text: "That home is no longer in the active listings. It may have sold or been taken off the market.", live: true };
    const does = action.ask === "similar" ? "finds homes for sale like it" : action.ask === "negotiate" ? "compares its asking price with recent sales" : action.ask === "sales" ? "finds recent sales like it" : `summarizes the ${sample.city} market from closed sales`;
    return { text: `${sample.name}, ${sample.city}: the live chat ${does}. This sample has no sales data.`, live: true };
  }
  const parsed = parseDemoPage(action.page);
  if (!parsed) return { text: "This set of results has expired. Run the search again to refresh it.", live: true };
  if (action.kind === "open") {
    const entry = DEMO_CATALOG.find((item) => item.home.id === action.home);
    if (!entry) return { text: "This set of results has expired. Run the search again to refresh it.", live: true };
    return { text: `*${entry.home.name}, ${entry.home.city}*\n\n${entry.home.description}`, live: true };
  }
  if (action.kind === "hide" || action.kind === "why" || action.kind === "negotiate") {
    // The sample ranks nothing, so it names the home it was given and says what the live chat does with it (D173).
    const entry = DEMO_CATALOG.find((item) => item.home.id === action.home);
    if (!entry) return { text: "This set of results has expired. Run the search again to refresh it.", live: true };
    const does = action.kind === "hide" ? "drops it from the recommendations and re-ranks the rest" : action.kind === "why" ? "explains its match score and comp check" : "compares its asking price with recent sales";
    return { text: `${entry.home.name}, ${entry.home.city}: the live chat ${does}. This sample has no recommendation engine.`, live: true };
  }
  if (action.kind === "similar") {
    const entry = DEMO_CATALOG.find((item) => item.home.id === action.home);
    if (!entry) return { text: "This set of results has expired. Run the search again to refresh it.", live: true };
    const others = DEMO_CATALOG.filter((item) => item.home.id !== action.home).slice(0, 2).map((item) => item.home);
    return { text: `Homes like ${entry.home.name}, ${entry.home.city}:`, homes: others, after: "Source: sample listing feed, asking prices.", live: true };
  }
  const type = action.kind === "filter" ? action.type : parsed.type;
  const page = action.kind === "next" ? parsed.page + 1 : 1;
  const pool = DEMO_CATALOG.filter((item) => !type || item.type === type).map((item) => item.home);
  const slice = pool.slice((page - 1) * 4, page * 4);
  const id = demoPageId(type, page);
  const more = slice.length === 4;
  return {
    text: `Here's what I found for ${type ?? "homes"} in Pasadena (asking prices):`,
    live: true,
    resultPage: { id, type, more },
    homes: slice.map((h) => ({ ...h, pageId: id })),
    after: `${more ? "" : "That's all of them.\n\n"}Source: sample listing feed, asking prices.`,
  };
}

export const demoClient: ChatClient = {
  live: false,
  async reply(message, history, _conversationId, options) {
    if (options?.resultAction) return demoResultAction(options.resultAction);
    await new Promise((resolve) => setTimeout(resolve, 900));
    return createDemoReply(message, history);
  },
};
