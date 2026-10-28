import assert from "node:assert/strict";
import test, { describe } from "node:test";

import {
  parsePropertyQuery,
  withoutLocationPhrases,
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

describe("debug brief 2026-10-23: bedroom ranges and buy vs rent", () => {
  test("IDX-NLU-010 '1-3 bedrooms' and '1–3 bedrooms' are an inclusive range, not a minimum of 3", async () => {
    for (const text of ["1-3 bedrooms", "1–3 bedrooms", "I am buying and would like 1–3 bedrooms.", "1 - 3 beds"]) {
      const parsed = await parsePropertyQuery(text);
      assert.equal(parsed.beds, 1, text);
      assert.equal(parsed.maxBeds, 3, text);
      assert.equal(parsed.city, null, text);
    }
  });

  test("IDX-NLU-011 word-number and 'between … and' ranges keep the other fields and never invent a city", async () => {
    const words = await parsePropertyQuery("one to three bedrooms");
    assert.deepEqual([words.beds, words.maxBeds, words.city], [1, 3, null]);
    const between = await parsePropertyQuery("between 2 and 4 beds in Irvine under $1.5M");
    assert.deepEqual([between.beds, between.maxBeds, between.city, between.maxPrice], [2, 4, "Irvine", 1_500_000]);
    const either = await parsePropertyQuery("2 or 3 bedroom condos in San Diego");
    assert.deepEqual([either.beds, either.maxBeds, either.city, either.type], [2, 3, "San Diego", "Condominium"]);
  });

  test("IDX-NLU-012 a price range is not a bedroom range, and a single count has no maximum", async () => {
    const prices = await parsePropertyQuery("homes between $1M and $2M in Irvine");
    assert.deepEqual([prices.beds, prices.maxBeds, prices.minPrice, prices.maxPrice], [null, null, 1_000_000, 2_000_000]);
    const single = await parsePropertyQuery("3 bedroom homes in Irvine under $1.2M");
    assert.deepEqual([single.beds, single.maxBeds], [3, null]);
  });

  test("IDX-NLU-013 'buying' and 'renting' are read as the transaction; a rental budget is still a monthly figure", async () => {
    assert.equal((await parsePropertyQuery("I am buying and would like 1–3 bedrooms.")).transaction, "buy");
    const rent = await parsePropertyQuery("I'm renting, under $3,000 a month in Los Angeles");
    assert.equal(rent.transaction, "rent");
    assert.equal(rent.monthlyBudget, 3000);
    assert.equal(rent.maxPrice, null);
    assert.equal((await parsePropertyQuery("homes in Irvine")).transaction, null);
    assert.equal((await parsePropertyQuery("for rent or for sale in Irvine")).transaction, null);
  });
});

describe("sold-homes plan D14-A: lot size, year built, school district, amenity flags", () => {
  test("IDX-NLU-020 lot size in acres or square feet is a lot minimum, never the living area", async () => {
    assert.equal((await parsePropertyQuery("3 bed homes in Irvine on at least half an acre")).minLotSqft, 21_780);
    assert.equal((await parsePropertyQuery("a 2-acre lot in Hemet")).minLotSqft, 87_120);
    const both = await parsePropertyQuery("homes with a 10,000 sq ft lot and 2000 sqft");
    assert.deepEqual([both.minLotSqft, both.sqft], [10_000, 2_000]);
    assert.equal((await parsePropertyQuery("lot over 8000 sqft in Chico")).minLotSqft, 8_000);
    assert.equal((await parsePropertyQuery("3 bed homes in Irvine on at least half an acre")).city, "Irvine");
    assert.equal((await parsePropertyQuery("2000 sqft homes in Irvine")).minLotSqft, null);
  });

  test("IDX-NLU-021 year built: after, since, before, a decade, an exact year, and 'in the last N years'", async () => {
    const year = async (text: string) => {
      const p = await parsePropertyQuery(text);
      return [p.minYearBuilt, p.maxYearBuilt];
    };
    assert.deepEqual(await year("built after 2000 in Irvine"), [2001, null]);
    assert.deepEqual(await year("built since 1990"), [1990, null]);
    assert.deepEqual(await year("built before 1960"), [null, 1959]);
    assert.deepEqual(await year("built in the 1920s"), [1920, 1929]);
    assert.deepEqual(await year("built in 2015"), [2015, 2015]);
    assert.deepEqual(await year("built in the last 10 years"), [new Date().getFullYear() - 10, null]);
    assert.deepEqual(await year("homes in Irvine under 900k"), [null, null]);
  });

  test("IDX-NLU-022 a school district is a filter and never becomes the city", async () => {
    const pasadena = await parsePropertyQuery("homes in the Pasadena Unified school district");
    assert.deepEqual([pasadena.schoolDistrict, pasadena.city], ["Pasadena Unified", null]);
    assert.equal((await parsePropertyQuery("zoned for walnut valley unified")).schoolDistrict, "Walnut Valley Unified");
    const usd = await parsePropertyQuery("condos in irvine usd");
    assert.deepEqual([usd.schoolDistrict, usd.city, usd.type], ["Irvine Unified", null, "Condominium"]);
    assert.equal((await parsePropertyQuery("homes near good schools in Irvine")).schoolDistrict, null);
    assert.equal(withoutLocationPhrases("homes in the Walnut Valley Unified school district").includes("Walnut"), false);
  });

  test("IDX-NLU-023 fireplace, waterfront, basement, and new construction respect negation; 'new listings' is listing age", async () => {
    const flags = await parsePropertyQuery("with a fireplace and no basement");
    assert.deepEqual([flags.fireplace, flags.basement], ["True", null]);
    assert.equal((await parsePropertyQuery("waterfront homes in Long Beach")).waterfront, "True");
    assert.equal((await parsePropertyQuery("lakefront cabin")).waterfront, "True");
    assert.equal((await parsePropertyQuery("new construction in Irvine")).newConstruction, "True");
    assert.equal((await parsePropertyQuery("brand new homes in Irvine")).newConstruction, "True");
    const fresh = await parsePropertyQuery("new listings in Irvine");
    assert.deepEqual([fresh.newConstruction, fresh.maxDaysOnMarket], [null, 7]);
    assert.equal((await parsePropertyQuery("no fireplace please")).fireplace, null);
  });
});

describe("sold-homes review fixes", () => {
  test("IDX-NLU-024 'without the fireplace' and 'not a basement' are negations, not requests", async () => {
    assert.equal((await parsePropertyQuery("homes in Irvine without the fireplace")).fireplace, null);
    assert.equal((await parsePropertyQuery("not a basement please")).basement, null);
    assert.equal((await parsePropertyQuery("with the fireplace")).fireplace, "True");
  });
});

