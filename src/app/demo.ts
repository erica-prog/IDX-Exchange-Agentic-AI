// Scripted demonstrations against the live database.
//
//   npm run demo                      all scenarios
//   npm run demo -- parser            the filter parser on ten sentences
//   npm run demo -- search            parameterized listing queries and sold comps
//   npm run demo -- conversation      the handbook's multi-turn conversation

import { closePool } from "../data/db.js";
import { searchActiveListings } from "../data/listings.js";
import { getSoldComps } from "../data/sold.js";
import { currentFilters } from "../agents/property-search/agent.js";
import { orchestrate } from "../orchestrator/orchestrate.js";
import { parsePropertyQuery } from "../nlu/property-filters.js";
import { formatPropertyCard, formatSoldComp } from "../presentation/property-cards.js";

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

async function parserDemo(): Promise<void> {
  const queries = [
    "3 bedroom condo in Irvine under $1.5M with a pool",
    "need something w a pool, maybe 3bd, irvine, under 1.5m",
    "2.5 bathrooms and 1,800 sq ft townhome in Newport Beach below $2,000,000 with a view",
    "single-family home in Pasadena up to 950k, HOA under $400",
    "4 bed 3 bath detached house in San Diego max price $1.25m with pool and views",
    "land in Joshua Tree under 500k",
    "duplex in Long Beach below 900000",
    "2bd 2ba condo in Los Angeles with no pool under 750k",
    "Need 2200 square feet in Sacramento, budget under $800k",
    "townhouse in Oakland with HOA dues up to $350 and a view",
  ];
  for (const query of queries) {
    console.log(`\nQuery: ${query}`);
    console.log(await parsePropertyQuery(query));
  }
}

async function searchDemo(): Promise<void> {
  section("Parser -> query: 'single family homes in Los Angeles under $1.2M with 3 beds'");
  const parsed = await parsePropertyQuery("single family homes in Los Angeles under $1.2M with 3 beds");
  console.log("Filters:", parsed);
  const parsedResult = await searchActiveListings(parsed);
  console.log(parsedResult.listings.map(formatPropertyCard).join("\n\n") || "No matches.");

  section("City only: { city: 'Los Angeles' }");
  const cityOnly = await searchActiveListings({ city: "Los Angeles" });
  console.log(`${cityOnly.listings.length} listings, cheapest first:`);
  console.log(cityOnly.listings.map((l) => `- $${l.price.toLocaleString()} ${l.address}`).join("\n"));

  section("Every field filled in");
  const everyField = {
    city: "Indio",
    maxPrice: 750_000,
    beds: 4,
    baths: 3,
    sqft: 2_000,
    type: "SingleFamilyResidence" as const,
    pool: "True" as const,
    view: "True" as const,
    maxHoa: 500,
  };
  const full = await searchActiveListings(everyField);
  console.log(full.listings.map(formatPropertyCard).join("\n\n") || "No matches.");

  section("No filters: cheapest 10 active listings");
  const unfiltered = await searchActiveListings({});
  console.log(unfiltered.listings.map((l) => `- $${l.price.toLocaleString()} ${l.address}, ${l.city}`).join("\n"));

  section("Pagination: page 1 vs page 2 (limit 5)");
  const page1 = await searchActiveListings({}, { page: 1, limit: 5 });
  const page2 = await searchActiveListings({}, { page: 2, limit: 5 });
  const ids1 = page1.listings.map((l) => l.listingId);
  const ids2 = page2.listings.map((l) => l.listingId);
  console.log("Page 1:", ids1.join(", "));
  console.log("Page 2:", ids2.join(", "));
  console.log("Overlap:", ids1.filter((id) => ids2.includes(id)).length === 0 ? "none" : "FOUND");

  section("getSoldComps('Los Angeles', 6)");
  const comps = await getSoldComps("Los Angeles", 6, 5);
  console.log(comps.map(formatSoldComp).join("\n"));
}

async function conversationDemo(): Promise<void> {
  const conversations = [
    {
      title: "Handbook conversation (Irvine)",
      userId: "whatsapp:+15550000001",
      messages: ["Find homes in Irvine", "Under $1.2M", "Single family with at least 3 beds"],
    },
    {
      title: "Same flow where the sample data has matches (Los Angeles)",
      userId: "whatsapp:+15550000002",
      messages: ["Find homes in Los Angeles", "Under $1.2M", "Single family with at least 3 beds"],
    },
    {
      title: "Two users at once stay isolated, then one refines, pivots, and resets",
      userId: "whatsapp:+15550000001",
      messages: ["Actually make it under $3.5M", "how's the market there?", "why?", "reset"],
    },
    {
      title: "Describe, then follow up",
      userId: "whatsapp:+15550000003",
      messages: ["somewhere quiet among tall trees, far from traffic", "#1", "more like that", "what sold recently there?"],
    },
  ];
  for (const { title, userId, messages } of conversations) {
    console.log(`\n==================== ${title} — ${userId} ====================`);
    for (const message of messages) {
      const { reply, session, interpretation } = await orchestrate(userId, message);
      console.log(`\n👤 User: ${message}`);
      console.log(`🤖 Agent (${interpretation.intent}): ${reply}`);
      console.log(`   [session filters: ${JSON.stringify(currentFilters(session))}]`);
    }
  }
}

const scenarios: Record<string, () => Promise<void>> = {
  parser: parserDemo,
  search: searchDemo,
  conversation: conversationDemo,
};

const requested = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
const names = requested.length ? requested : Object.keys(scenarios);

try {
  for (const name of names) {
    const run = scenarios[name];
    if (!run) {
      console.error(`Unknown scenario "${name}". Choose from: ${Object.keys(scenarios).join(", ")}`);
      process.exitCode = 2;
      continue;
    }
    section(`Scenario: ${name}`);
    await run();
  }
} finally {
  await closePool();
}
