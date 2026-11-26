// How a stated price is understood (D97-D102). Reported on 2026-11-25: "a home that costs $1 million", "a home that
// is $1m", and "a million door home" each became a description search with no price, so the $1M requirement was
// never applied. These cases failed before the change (the price came back null and the intent was "describe").

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import type { SearchFn } from "../../src/agents/property-search/agent.js";
import type { SemanticFn } from "../../src/agents/semantic-search/agent.js";
import type { ActiveListing } from "../../src/data/listings.js";
import { MemorySessionStore, freshSession, useSessionStore } from "../../src/memory/session.js";
import { normalizeAmounts, parsePropertyQuery, type PropertyFilters } from "../../src/nlu/property-filters.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { classifyByRules } from "../../src/orchestrator/router.js";
import { parseMarketQuestion } from "../../src/nlu/market-question.js";
import { KNOWN_CITIES } from "./router.test.js";

const AROUND_1M = { minPrice: 900_000, maxPrice: 1_100_000, priceTarget: 1_000_000 };

function home(n: number, price: number, city = "Irvine"): ActiveListing {
  return {
    listingId: String(n), displayId: `MLS${n}`, address: `${n} Test Ave`, city, zip: null, type: "SingleFamilyResidence", price, beds: 3, baths: 2,
    sqft: 1_800, hoa: null, pool: false, view: false, daysOnMarket: 5, photoCount: 0, hasHoa: null, garage: null, stories: null,
    previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
  };
}

function harness(inventory: ActiveListing[] = [home(1, 950_000), home(2, 1_050_000)]) {
  const searches: Array<Partial<PropertyFilters>> = [];
  const semantics: string[] = [];
  const search: SearchFn = async (filters, opts) => {
    searches.push(filters);
    const listings = inventory.filter(
      (l) => (!filters.city || l.city === filters.city) && (filters.minPrice == null || l.price >= filters.minPrice) && (filters.maxPrice == null || l.price <= filters.maxPrice),
    );
    return { listings, page: opts.page ?? 1, limit: opts.limit ?? 5 };
  };
  const semantic: SemanticFn = async (query) => {
    semantics.push(query);
    return { listings: [], matches: [], filtered: false };
  };
  const deps: OrchestratorDeps = {
    search,
    semantic,
    knownCities: async () => KNOWN_CITIES,
    asOf: async () => "2026-04-28",
    coverage: async (city) => ({ city, inCity: 3, statewide: 100 }),
    lastSales: async () => new Map(),
    // No database in these tests: active listings by id and the sold-homes data are stand-ins too.
    byIds: async (ids) => inventory.filter((l) => ids.includes(l.listingId)),
    sold: { search: async (_f, _w, o) => ({ homes: [], page: o.page ?? 1, limit: o.limit ?? 5 }), byIds: async () => [], details: async () => null, dataThrough: async () => "2026-08-14", dataFrom: async () => "2026-03-31" },
  };
  return { deps, searches, semantics };
}

const parse = async (text: string) => {
  const p = await parsePropertyQuery(text);
  return { minPrice: p.minPrice, maxPrice: p.maxPrice, priceTarget: p.priceTarget, priceMeaning: p.priceMeaning, unclearPrice: p.unclearPrice };
};

beforeEach(() => useSessionStore(new MemorySessionStore()));

describe("stated prices (D97-D102)", () => {
  test("IDX-NLU-026 D97: amounts in words become numbers", () => {
    assert.equal(normalizeAmounts("homes under a million"), "homes under 1 million");
    assert.equal(normalizeAmounts("two million dollar house"), "2 million dollar house");
    assert.equal(normalizeAmounts("half a million"), "500 thousand");
    assert.equal(normalizeAmounts("a million and a half"), "1.5 million");
    assert.equal(normalizeAmounts("two hundred thousand"), "200 thousand");
  });

  test("IDX-NLU-027 D98: a ceiling, around, and exactly are three different searches", async () => {
    for (const text of ["homes under a million", "homes no more than a million", "homes at most $1m", "homes I can afford at 1m", "homes $1m or less", "homes in Hemet $1m max"]) {
      const p = await parse(text);
      assert.deepEqual([p.minPrice, p.maxPrice, p.priceTarget], [null, 1_000_000, null], `${text}: a ceiling`);
    }
    for (const text of ["homes around $1 million", "homes about a million", "roughly 1m", "homes ~$1m", "homes $1m-ish", "in the ballpark of $1m"]) {
      const p = await parse(text);
      assert.deepEqual({ ...p, unclearPrice: undefined }, { ...AROUND_1M, priceMeaning: "around", unclearPrice: undefined }, `${text}: around`);
    }
    const exact = await parse("homes in Irvine for exactly $1 million");
    assert.deepEqual([exact.minPrice, exact.maxPrice, exact.priceTarget, exact.priceMeaning], [1_000_000, 1_000_000, 1_000_000, "exact"]);
    // "no more than" was read as a floor of $1M as well before this change.
    assert.equal((await parse("homes in Irvine no more than $1m")).minPrice, null);
  });

  test("IDX-NLU-028 D99: a bare statement of a price is read as around it, and says so", async () => {
    for (const text of [
      "I am looking for a home that costs $1 million",
      "Find me a home that is $1m",
      "a million dollar home in Pasadena",
      "a million-dollar home",
      "homes priced at 1m",
      "homes listed at 1 million",
      "homes in Irvine $1m",
      "a home that costs 1,000,000 dollars",
    ]) {
      const p = await parse(text);
      assert.deepEqual({ ...p, unclearPrice: undefined }, { ...AROUND_1M, priceMeaning: "stated", unclearPrice: undefined }, text);
    }
  });

  test("IDX-NLU-029 D97/D100: numbers that are not prices stay what they are; an unclear word next to a price is flagged", async () => {
    for (const text of ["built around 1990 in Pasadena", "about 3 beds in Irvine", "homes over 2000 sqft", "I have a million questions about homes", "a 2 story home in Irvine", "homes on 2 acres", "a 3 car garage home"]) {
      const p = await parse(text);
      assert.deepEqual([p.minPrice, p.maxPrice, p.priceTarget, p.unclearPrice], [null, null, null, null], text);
    }
    const hoa = await parsePropertyQuery("homes in Irvine with HOA under $300");
    assert.deepEqual([hoa.maxHoa, hoa.maxPrice], [300, null]);
    const monthly = await parsePropertyQuery("homes for $3,000 a month");
    assert.deepEqual([monthly.monthlyBudget, monthly.priceTarget], [3_000, null]);
    for (const text of ["I am looking for a million door home", "a $1m doller house in Irvine"]) {
      const p = await parse(text);
      assert.deepEqual([p.unclearPrice, p.priceTarget, p.maxPrice], [1_000_000, null, null], text);
    }
    assert.equal((await parse("a million bucks home")).priceTarget, 1_000_000, "'bucks' is a dollar word");
  });

  test("IDX-RTR-261 D101: a home request that states a price is a filtered search, never a description search", async () => {
    for (const text of [
      "I am looking for a home that costs $1 million",
      "Find me a home that is $1m",
      "show me homes around a million",
      "find homes under a million",
      "I want a home that costs $1 million in Irvine",
      "homes in Irvine for exactly $1 million",
    ]) {
      const r = await classifyByRules(text, { session: freshSession(), knownCities: KNOWN_CITIES });
      assert.equal(r.intent, "search", text);
      assert.ok(r.filters.maxPrice != null, `${text}: the price is applied`);
    }
  });

  test("IDX-RTR-262 D100: 'a million door home' asks what the price meant instead of searching descriptions", async () => {
    const r = await classifyByRules("I am looking for a million door home", { session: freshSession(), knownCities: KNOWN_CITIES });
    assert.deepEqual(r.needsConfirmation, { price: 1_000_000 });
    assert.notEqual(r.intent, "describe");
  });

  test("IDX-RTR-263 D98: a description with a price keeps the price as a hard filter (hybrid)", async () => {
    const r = await classifyByRules("a quiet home with a big backyard around $1 million", { session: freshSession(), knownCities: KNOWN_CITIES });
    assert.equal(r.intent, "hybrid");
    assert.deepEqual([r.filters.minPrice, r.filters.maxPrice], [900_000, 1_100_000]);
  });

  test("IDX-CNV-032 D99: 'a home that costs $1 million in Irvine' searches around $1M and says how it read the price", async () => {
    const h = harness();
    const turn = await orchestrate("u", "I want a home that costs $1 million in Irvine", h.deps);
    assert.equal(h.searches[0]?.minPrice, 900_000);
    assert.equal(h.searches[0]?.maxPrice, 1_100_000);
    assert.match(turn.reply, /Reading \$1,000,000 as around \$1,000,000 \(\$900,000-\$1,100,000\); say "up to \$1M" for a ceiling or "exactly \$1M"/);
    assert.match(turn.reply, /homes in Irvine, around \$1,000,000 \(\$900,000-\$1,100,000\)/);
    assert.equal(h.semantics.length, 0, "no description search");
    // A new kind of price replaces the stated one: the heading no longer says "around".
    const capped = await orchestrate("u", "under $1m", h.deps);
    assert.equal(h.searches.at(-1)?.maxPrice, 1_000_000);
    assert.doesNotMatch(capped.reply, /around \$1,000,000/);
  });

  test("IDX-CNV-033 D98: 'exactly $1 million' searches that price, then loosens to the band around it and says so", async () => {
    const h = harness();
    const turn = await orchestrate("u", "homes in Irvine for exactly $1 million", h.deps);
    assert.deepEqual([h.searches[0]?.minPrice, h.searches[0]?.maxPrice], [1_000_000, 1_000_000]);
    assert.deepEqual([h.searches[1]?.minPrice, h.searches[1]?.maxPrice], [900_000, 1_100_000]);
    assert.match(turn.reply, /Nothing matched homes in Irvine, priced at exactly \$1,000,000\. Here's the closest, with nothing listed at exactly \$1,000,000, around it \(\$900,000-\$1,100,000\)/);
  });

  test("IDX-CNV-034 D100: 'a million door home' asks first; yes searches around $1M, no asks for a budget", async () => {
    const h = harness();
    const ask = await orchestrate("u", "Show me a million door home in Irvine", h.deps);
    assert.match(ask.reply, /^Did you mean a \$1,000,000 home\? Say "yes" to search around \$1,000,000 \(\$900,000-\$1,100,000\)/);
    assert.equal(h.searches.length + h.semantics.length, 0, "nothing searched before the answer");
    const yes = await orchestrate("u", "yes", h.deps);
    assert.deepEqual([h.searches[0]?.city, h.searches[0]?.minPrice, h.searches[0]?.maxPrice], ["Irvine", 900_000, 1_100_000]);
    assert.match(yes.reply, /around \$1,000,000/);

    useSessionStore(new MemorySessionStore());
    const h2 = harness();
    await orchestrate("u", "Show me a million door home in Irvine", h2.deps);
    const no = await orchestrate("u", "no", h2.deps);
    assert.equal(h2.searches[0]?.maxPrice, undefined);
    assert.match(no.reply, /What price range should I search in Irvine\?/);
  });
});

// Review of D97-D102 (same day). Each case failed before its fix.
describe("stated prices: review fixes", () => {
  test("IDX-MQ-022 review F1: a price check or market question keeps a stated price out of the comparison set", async () => {
    const fair = await parseMarketQuestion("is $950k fair for a 3 bed in Pasadena?", KNOWN_CITIES);
    assert.equal(fair.scope.segment?.minPrice, undefined, "no floor from the price being checked");
    assert.equal(fair.scope.segment?.maxPrice, undefined);
    const sold = await parseMarketQuestion("what did homes sell for in Irvine at $1.2m", KNOWN_CITIES);
    assert.equal(sold.scope.segment?.minPrice, undefined);
    const explicit = await parseMarketQuestion("median price for homes under $1m in Irvine", KNOWN_CITIES);
    assert.equal(explicit.scope.segment?.maxPrice, 1_000_000, "an explicit cap still narrows the segment");
  });

  test("IDX-NLU-030 review F2: a down payment, income or savings is not a home price; 'I have $1m' is a ceiling", async () => {
    for (const text of ["I have $100k down, looking in Irvine", "I make $150k a year, homes in Irvine", "homes in Irvine with a $200,000 down payment", "I earn $250k, show me homes in Irvine"]) {
      const p = await parse(text);
      assert.deepEqual([p.minPrice, p.maxPrice, p.priceTarget], [null, null, null], text);
    }
    for (const text of ["I have $1m to spend in Irvine", "I have $1m, homes in Irvine", "homes in Irvine, $1m to spend"]) {
      const p = await parse(text);
      assert.deepEqual([p.minPrice, p.maxPrice, p.priceTarget], [null, 1_000_000, null], text);
    }
  });

  test("IDX-NLU-031 review F4: an adjective between the price and the home is not a typo; only a word close to 'dollar' is asked about", async () => {
    for (const text of ["a $1m luxury home in Irvine", "$1m family home in Irvine", "a $1m modern house in Pasadena", "a $1m dream home"]) {
      const p = await parse(text);
      assert.deepEqual([p.unclearPrice, p.priceTarget, p.priceMeaning], [null, 1_000_000, "stated"], text);
    }
    for (const text of ["a million door home", "a million doller home", "a $1m dolar house", "a million dollr home"]) {
      assert.equal((await parse(text)).unclearPrice, 1_000_000, text);
    }
  });

  test("IDX-CNV-035 review F3: a bare amount answering the budget question is the maximum it asked for", async () => {
    for (const answer of ["$800k", "800k", "$1.2M"]) {
      useSessionStore(new MemorySessionStore());
      const h = harness();
      await orchestrate("u", "homes in Irvine", h.deps);
      const before = h.searches.length;
      const turn = await orchestrate("u", answer, h.deps);
      const last = h.searches[before]!;
      assert.equal(last.minPrice, undefined, `${answer}: no floor`);
      assert.ok(last.maxPrice === 800_000 || last.maxPrice === 1_200_000, `${answer}: a ceiling`);
      assert.doesNotMatch(turn.reply, /Reading .* as around/);
    }
  });

  test("IDX-CNV-036 review F5: at the price question, 'no, under $900k' is used and 'skip' searches without the price", async () => {
    const h = harness();
    await orchestrate("u", "Show me a million door home in Irvine", h.deps);
    const no = await orchestrate("u", "no, under $900k", h.deps);
    assert.deepEqual([h.searches[0]?.city, h.searches[0]?.minPrice, h.searches[0]?.maxPrice], ["Irvine", undefined, 900_000]);
    assert.doesNotMatch(no.reply, /What price range/);

    useSessionStore(new MemorySessionStore());
    const h2 = harness();
    await orchestrate("u", "Show me a million door home in Irvine", h2.deps);
    // "skip" is a no: the city stays, the price goes, and the one budget question follows (no city question).
    const skip = await orchestrate("u", "skip", h2.deps);
    assert.deepEqual(skip.interpretation.filters, { city: "Irvine" });
    assert.match(skip.reply, /What price range should I search in Irvine\?/);
    assert.doesNotMatch(skip.reply, /Which California city/);
  });

  test("IDX-RTR-264 review F6: a question about a numbered home with a price does not re-filter the list", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine under 2m", h.deps);
    const turn = await orchestrate("u", "#2 is $1m?", h.deps);
    assert.notEqual(turn.interpretation.intent, "refine");
    assert.equal(turn.interpretation.filters.priceTarget, undefined);
  });

  test("IDX-CNV-037 review F7: a sold search and a description search say how they read a bare price", async () => {
    const h = harness();
    const sold = await orchestrate("u", "homes that sold in Irvine for $1.2m", h.deps);
    assert.match(sold.reply, /Reading \$1,200,000 as around \$1,200,000/);
    const described = await orchestrate("u", "a quiet home with a big backyard that costs $1m", h.deps);
    assert.match(described.reply, /Reading \$1,000,000 as around \$1,000,000/);
  });

  test("IDX-CNV-038 review F8: removing the price after a stated price removes the whole band", async () => {
    const h = harness();
    await orchestrate("u", "homes in Irvine that cost $1m", h.deps);
    await orchestrate("u", "no max", h.deps);
    assert.deepEqual([h.searches.at(-1)?.minPrice, h.searches.at(-1)?.maxPrice], [undefined, undefined]);
    useSessionStore(new MemorySessionStore());
    const h2 = harness();
    await orchestrate("u", "homes in Irvine that cost $1m", h2.deps);
    await orchestrate("u", "forget the budget", h2.deps);
    assert.deepEqual([h2.searches.at(-1)?.minPrice, h2.searches.at(-1)?.maxPrice], [undefined, undefined]);
  });
});
