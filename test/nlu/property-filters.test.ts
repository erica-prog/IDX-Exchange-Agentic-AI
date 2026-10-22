import assert from "node:assert/strict";
import test, { describe } from "node:test";

import {
  parsePropertyQuery,
  type ParsedPropertyQuery,
} from "../../src/nlu/property-filters.js";

const cases: Array<{
  name: string;
  query: string;
  expected: Partial<ParsedPropertyQuery>;
}> = [
  {
    name: "clean condo request",
    query: "3 bedroom condo in Irvine under $1.5M with a pool",
    expected: {
      city: "Irvine",
      maxPrice: 1_500_000,
      beds: 3,
      type: "Condominium",
      pool: "True",
    },
  },
  {
    name: "messy shorthand request",
    query: "need something w a pool, maybe 3bd, irvine, under 1.5m",
    expected: {
      city: "Irvine",
      maxPrice: 1_500_000,
      beds: 3,
      pool: "True",
    },
  },
  {
    name: "decimal baths, comma sqft, townhome, and view",
    query:
      "2.5 bathrooms and 1,800 sq ft townhome in Newport Beach below $2,000,000 with a view",
    expected: {
      city: "Newport Beach",
      maxPrice: 2_000_000,
      baths: 2.5,
      sqft: 1_800,
      type: "Townhouse",
      view: "True",
    },
  },
  {
    name: "price and HOA values remain distinct",
    query: "single-family home in Pasadena up to 950k, HOA under $400",
    expected: {
      city: "Pasadena",
      maxPrice: 950_000,
      maxHoa: 400,
      type: "SingleFamilyResidence",
    },
  },
  {
    name: "detached alias and plural amenities",
    query:
      "4 bed 3 bath detached house in San Diego max price $1.25m with pool and views",
    expected: {
      city: "San Diego",
      maxPrice: 1_250_000,
      beds: 4,
      baths: 3,
      type: "SingleFamilyResidence",
      pool: "True",
      view: "True",
    },
  },
  {
    name: "land request",
    query: "land in Joshua Tree under 500k",
    expected: {
      city: "Joshua Tree",
      maxPrice: 500_000,
      type: "Land",
    },
  },
  {
    name: "multifamily alias and unformatted price",
    query: "duplex in Long Beach below 900000",
    expected: {
      city: "Long Beach",
      maxPrice: 900_000,
      type: "MultiFamily",
    },
  },
  {
    name: "negative pool preference is not treated as required pool",
    query: "2bd 2ba condo in Los Angeles with no pool under 750k",
    expected: {
      city: "Los Angeles",
      maxPrice: 750_000,
      beds: 2,
      baths: 2,
      type: "Condominium",
      pool: null,
    },
  },
  {
    name: "square feet and budget wording",
    query: "Need 2200 square feet in Sacramento, budget under $800k",
    expected: {
      city: "Sacramento",
      maxPrice: 800_000,
      sqft: 2_200,
    },
  },
  {
    name: "HOA without a property price",
    query: "townhouse in Oakland with HOA dues up to $350 and a view",
    expected: {
      city: "Oakland",
      maxPrice: null,
      maxHoa: 350,
      type: "Townhouse",
      view: "True",
    },
  },
  {
    name: "all omitted filters return null",
    query: "show me properties",
    expected: {
      city: null,
      maxPrice: null,
      beds: null,
      baths: null,
      sqft: null,
      type: null,
      pool: null,
      view: null,
      maxHoa: null,
    },
  },
  {
    name: "spelled-out million is a million, not one dollar",
    query: "homes in San Diego under $1 million",
    expected: { city: "San Diego", maxPrice: 1_000_000, minPrice: null },
  },
  {
    name: "minimum price with 'above' still finds the city",
    query: "homes in San Diego above $1 million",
    expected: { city: "San Diego", minPrice: 1_000_000, maxPrice: null },
  },
  {
    name: "price range",
    query: "condos in Irvine between $800k and $1.2m",
    expected: { city: "Irvine", minPrice: 800_000, maxPrice: 1_200_000, type: "Condominium" },
  },
  {
    name: "dash range borrows the unit",
    query: "Pasadena, $800-900k",
    expected: { city: "Pasadena", minPrice: 800_000, maxPrice: 900_000 },
  },
  {
    name: "'at least 3 beds' is not a minimum price",
    query: "at least 3 beds in Fresno",
    expected: { city: "Fresno", beds: 3, minPrice: null },
  },
  {
    name: "'no maximum price' declines a cap",
    query: "no maximum price",
    expected: { noMaxPrice: true, maxPrice: null, city: null },
  },
  {
    name: "'remove the upper limit' is not a city",
    query: "remove the upper limit",
    expected: { noMaxPrice: true, city: null },
  },
  {
    name: "mixed ordering and sq ft punctuation",
    query:
      "3 bedrooms in Palm Springs under 1,250,000 with 2 baths and 2,000 sq. ft.",
    expected: {
      city: "Palm Springs",
      maxPrice: 1_250_000,
      beds: 3,
      baths: 2,
      sqft: 2_000,
    },
  },
];

for (const { name, query, expected } of cases) {
  test(name, async () => {
    const actual = await parsePropertyQuery(query);

    for (const [field, value] of Object.entries(expected)) {
      assert.deepEqual(actual[field as keyof typeof actual], value, field);
    }
  });
}

describe("standards: listing age, garage, stories, HOA, monthly budget", () => {
  test("IDX-NLU-001 'listed within the last two weeks' is a 14-day listing-age cap", async () => {
    assert.equal((await parsePropertyQuery("homes listed within the last two weeks in Glendale")).maxDaysOnMarket, 14);
    assert.equal((await parsePropertyQuery("new listings in Irvine")).maxDaysOnMarket, 7);
    assert.equal((await parsePropertyQuery("listed in the past month")).maxDaysOnMarket, 30);
    assert.equal((await parsePropertyQuery("homes in Irvine")).maxDaysOnMarket, null);
  });

  test("IDX-NLU-002 garage, single story, and 'no HOA' map to real filters; 'no garage' does not require one", async () => {
    const parsed = await parsePropertyQuery("single-story house with a 2 car garage and no HOA in Hemet");
    assert.equal(parsed.garage, "True");
    assert.equal(parsed.stories, 1);
    assert.equal(parsed.maxHoa, 0);
    assert.equal((await parsePropertyQuery("condo with no garage")).garage, null);
  });

  test("IDX-NLU-003 a monthly figure is a monthly budget, never a purchase-price cap", async () => {
    const parsed = await parsePropertyQuery("under $3,000 a month in Irvine");
    assert.equal(parsed.monthlyBudget, 3000);
    assert.equal(parsed.maxPrice, null);
    assert.equal((await parsePropertyQuery("3k monthly")).monthlyBudget, 3000);
    assert.equal((await parsePropertyQuery("under $900k")).monthlyBudget, null);
  });
});
