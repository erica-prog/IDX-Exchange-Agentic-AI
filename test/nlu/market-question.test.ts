import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { MarketQuestion } from "../../src/nlu/interpretation.js";
import { parseMarketQuestion, parseTargetPrice, parseWindow } from "../../src/nlu/market-question.js";

const CITIES = ["Pasadena", "Glendale", "San Diego", "Irvine", "La Jolla", "Orange", "Orange Cove"];

interface Fixture {
  id: string;
  text: string;
  expect: (q: MarketQuestion) => void;
}

const fixtures: Fixture[] = [
  { id: "IDX-MQ-001", text: "how's the market in Pasadena?", expect: (q) => { assert.deepEqual(q.scope.cities, ["Pasadena"]); assert.deepEqual(q.metrics, []); assert.equal(q.depth, "quick"); } },
  { id: "IDX-MQ-002", text: "price per square foot in Pasadena", expect: (q) => assert.deepEqual(q.metrics, ["ppsf"]) },
  { id: "IDX-MQ-003", text: "how fast are homes selling in Glendale", expect: (q) => assert.deepEqual(q.metrics, ["dom"]) },
  { id: "IDX-MQ-004", text: "are homes going over asking in Irvine?", expect: (q) => assert.ok(q.metrics.includes("sale_to_list")) },
  { id: "IDX-MQ-005", text: "are prices rising in San Diego", expect: (q) => assert.deepEqual(q.metrics, ["trend"]) },
  { id: "IDX-MQ-006", text: "median price for 3 bedroom condos in San Diego over the last 3 months", expect: (q) => { assert.deepEqual(q.metrics, ["median_price"]); assert.equal(q.scope.segment?.beds, 3); assert.equal(q.scope.segment?.type, "Condominium"); assert.equal(q.scope.windowMonths, 3); } },
  { id: "IDX-MQ-007", text: "Pasadena vs Glendale", expect: (q) => { assert.equal(q.comparison, "cities"); assert.deepEqual(q.scope.cities, ["Glendale", "Pasadena"]); } },
  { id: "IDX-MQ-008", text: "compare Irvine and Pasadena on days on market", expect: (q) => { assert.equal(q.comparison, "cities"); assert.deepEqual(q.metrics, ["dom"]); } },
  { id: "IDX-MQ-009", text: "which cities are selling fastest?", expect: (q) => { assert.equal(q.ranking?.by, "dom"); assert.equal(q.ranking?.order, "asc"); assert.deepEqual(q.scope.cities, []); } },
  { id: "IDX-MQ-010", text: "top 3 most expensive cities", expect: (q) => { assert.equal(q.ranking?.by, "median_price"); assert.equal(q.ranking?.order, "desc"); assert.equal(q.ranking?.limit, 3); } },
  { id: "IDX-MQ-011", text: "where are prices rising the most?", expect: (q) => assert.ok(q.ranking) },
  { id: "IDX-MQ-012", text: "give me the full analysis for San Diego", expect: (q) => assert.equal(q.depth, "analysis") },
  { id: "IDX-MQ-013", text: "is $950k fair for a 3 bed 1800 sqft home in Pasadena?", expect: (q) => { assert.equal(q.targetPrice, 950_000); assert.equal(q.sqft, 1800); assert.equal(q.scope.segment?.beds, 3); assert.equal(q.scope.segment?.maxPrice, undefined); } },
  { id: "IDX-MQ-014", text: "what sold recently in La Jolla around 2000 sqft?", expect: (q) => { assert.deepEqual(q.scope.cities, ["La Jolla"]); assert.equal(q.sqft, 2000); } },
  { id: "IDX-MQ-015", text: "are prices in Irvine up year over year?", expect: (q) => { assert.equal(q.comparison, "periods"); assert.equal(q.scope.windowMonths, undefined); } },
  { id: "IDX-MQ-016", text: "market stats for homes under $800k in Glendale", expect: (q) => assert.equal(q.scope.segment?.maxPrice, 800_000) },
  { id: "IDX-MQ-017", text: "how's the market this summer in Orange", expect: (q) => { assert.deepEqual(q.scope.cities, ["Orange"]); assert.equal(q.scope.windowMonths, 3); } },
  { id: "IDX-MQ-018", text: "how's the market?", expect: (q) => assert.deepEqual(q.scope.cities, []) },
];

describe("market question parsing", () => {
  for (const f of fixtures) {
    test(`${f.id} "${f.text}"`, async () => f.expect(await parseMarketQuestion(f.text, CITIES)));
  }

  test("IDX-MQ-020 a remembered city fills in when none is named", async () => {
    const q = await parseMarketQuestion("how fast are homes selling?", CITIES, "Pasadena");
    assert.deepEqual(q.scope.cities, ["Pasadena"]);
  });

  test("IDX-MQ-021 windows and target prices", () => {
    assert.deepEqual(parseWindow("over the last 6 months"), { months: 6, label: "the last 6 months" });
    assert.deepEqual(parseWindow("in the past quarter"), { months: 3, label: "the last 3 months" });
    assert.equal(parseWindow("how's the market"), null);
    assert.equal(parseTargetPrice("is $1.2M too much"), 1_200_000);
    assert.equal(parseTargetPrice("is 850,000 fair"), null);
    assert.equal(parseTargetPrice("would 900k be reasonable"), 900_000);
  });
});
