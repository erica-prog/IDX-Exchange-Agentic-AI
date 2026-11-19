// The spoken version of a reply (plan D31-A): every agent's written reply can be spoken, with the same
// figures, no markup or internal ids, no agent names or links, and a bounded length.
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { extractNumbers } from "../../src/llm/grounding.js";
import { cleanForSpeech, DEFAULT_SPOKEN_MAX, SPOKEN_CLOSING, SPOKEN_HELP, spokenMax, toSpoken } from "../../src/presentation/spoken.js";
import { FIXTURES } from "./spoken-fixtures.js";

const MARKUP = /[*_#|•→\[\]`]|https?:|MLS#|\bcosine\b|\bsqft\b|\bbd\/|\/mo\b/;

/** What must hold for any reply before it may be spoken. */
export function assertSpeakable(written: string, spoken: string, max = DEFAULT_SPOKEN_MAX): void {
  assert.ok(spoken.length >= 10, "something is spoken");
  assert.ok(spoken.length <= max, `at most ${max} characters, got ${spoken.length}`);
  assert.ok(!MARKUP.test(spoken), `no markup, links, or internal ids: ${spoken.match(MARKUP)?.[0]} in "${spoken}"`);
  const writtenNumbers = new Set(extractNumbers(written));
  const foreign = extractNumbers(spoken).filter((n) => !writtenNumbers.has(n));
  assert.deepEqual(foreign, [], "every spoken figure is a written one");
  assert.ok(!/Listed by|represented by/i.test(spoken), "agent names are never spoken");
  assert.ok(/[.!?]["”']?$/.test(spoken), "ends on a sentence");
}

describe("spoken replies", () => {
  test("IDX-VOICE-001 every agent's reply format (sections A to I) can be spoken", () => {
    assert.deepEqual([...new Set(FIXTURES.map((f) => f.section))].sort(), ["A", "B", "C", "D", "E", "F", "G", "H", "I"]);
    for (const fixture of FIXTURES) {
      const spoken = toSpoken(fixture.reply);
      try {
        assertSpeakable(fixture.reply, spoken);
      } catch (error) {
        throw new Error(`section ${fixture.section} (${fixture.name}): ${(error as Error).message}`);
      }
    }
  });

  test("IDX-VOICE-002 listing cards are spoken as an address and its first facts, with the count left over and the asking-price source", () => {
    const semantic = FIXTURES.find((f) => f.name === "semantic matches")!;
    const spoken = toSpoken(semantic.reply);
    assert.match(spoken, /^Loose matches for "somewhere quiet among tall trees, far from traffic"\./);
    assert.match(spoken, /Number 1: 11 Sample Drive, Hemet\. \$409,900, 3 bedrooms, 2 bathrooms, 1,140 square feet\./);
    assert.match(spoken, /And \d more in the text\./);
    assert.match(spoken, /Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026\./);
    assert.ok(spoken.endsWith(SPOKEN_CLOSING));
    assert.ok(!spoken.includes("photos") && !spoken.includes("Why:"), "only the first facts line of a card is spoken");
    const relaxed = toSpoken(FIXTURES.find((f) => f.name === "listing search with a relaxed budget")!.reply);
    assert.match(relaxed, /with the budget raised to \$1,950,000 \(asking prices\)\. Number 1: 320 Sample, Irvine\. \$1,790,000/);
    assert.ok(!/And \d+ more/.test(relaxed), "nothing is left over when every card fits");
    const recommended = toSpoken(FIXTURES.find((f) => f.name === "recommendations")!.reply);
    assert.match(recommended, /Number 2: 77 Sample Drive, Joshua Tree\. \$550,000/);
  });

  test("IDX-VOICE-003 a sold home's details are spoken without the agents, the offices, or the map link", () => {
    const details = FIXTURES.find((f) => f.name === "sold details")!;
    const spoken = toSpoken(details.reply);
    assert.match(spoken, /^Number 2: 2 Sample Parkwood, Pasadena \(sold, not for sale\)\. Sale: Sold Aug 7, 2026 for \$700,000, 99\.4% of the \$703,880 final list price\./);
    for (const absent of ["Avery Example", "Example Realty", "Jordan Sample", "Sample Group", "Representation", "google", "Map"]) assert.ok(!spoken.includes(absent), absent);
    assert.match(spoken, /Source: MLS closed sale; data through Aug 14, 2026\./);
    const list = toSpoken(FIXTURES.find((f) => f.name === "sold list")!.reply);
    assert.match(list, /Number 1: 1 Sample Oak Avenue, Pasadena\. Sold Aug 11, 2026 for \$1,205,000\./);
    assert.match(list, /These homes sold; they are not for sale\./);
  });

  test("IDX-VOICE-004 definitions lose citation marks, chunk ids, and retrieval diagnostics; ISO dates are spoken as dates", () => {
    const why = toSpoken(FIXTURES.find((f) => f.name === "knowledge provenance")!.reply);
    assert.equal(why, "Where that came from. Knowledge index: 3 passages retrieved. From the Real Estate Data Analyst Primer, section 8 Days on Market (DOM). How this assistant computes it (its rule \"Days on market, as this assistant counts it\").");
    const rewrite = toSpoken(FIXTURES.find((f) => f.name === "cited rewrite")!.reply);
    assert.match(rewrite, /^DOM is the days from listing to pending or close\. This assistant counts listing to accepted contract\./);
    const summary = toSpoken(FIXTURES.find((f) => f.name === "saved summary")!.reply);
    assert.match(summary, /^Pasadena summary \(generated Nov 4, 2026, sales data through Aug 14, 2026\)\./);
    assert.match(summary, /That is a saved document, not a live read\./);
  });

  test("IDX-VOICE-005 units and shorthand are spelled out, digits never change, and the length is bounded", () => {
    assert.equal(cleanForSpeech("*#2* $1,790,000 | 3bd/2.5ba | 2,064 sqft | HOA $134/mo"), "number 2 $1,790,000, 3 bedrooms, 2.5 bathrooms, 2,064 square feet, HOA $134 a month");
    assert.equal(cleanForSpeech("about $831 per sq ft. They took 34 days"), "about $831 per square foot. They took 34 days");
    assert.equal(cleanForSpeech("AssociationFee in rets_property; L_Keyword2 in california_sold"), "AssociationFee in rets property; L Keyword2 in california sold");
    assert.equal(cleanForSpeech("under $1.2M or $950k, 3+ beds, Pasadena vs Glendale"), "under 1.2 million dollars or 950 thousand dollars, 3 or more beds, Pasadena versus Glendale");
    assert.equal(cleanForSpeech("see [[tts:text]]hi[[/tts:text]] https://example.com/x MLS# 123"), "see tts:texthi/tts:text");
    assert.equal(toSpoken("x", { override: SPOKEN_HELP }), SPOKEN_HELP);
    assert.deepEqual(extractNumbers(SPOKEN_HELP), [], "the spoken help quotes no figure");
    const long = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} about the market is here.`).join(" ");
    const cut = toSpoken(long, { max: 200 });
    assert.ok(cut.length <= 200 && cut.endsWith(SPOKEN_CLOSING));
    assert.match(cut, /^Sentence 1 about the market is here\. Sentence 2/);
    assert.equal(toSpoken("Short and complete."), "Short and complete.");
    const previous = process.env.IDX_SPOKEN_MAX;
    try {
      process.env.IDX_SPOKEN_MAX = "300";
      assert.equal(spokenMax(), 300);
      process.env.IDX_SPOKEN_MAX = "5";
      assert.equal(spokenMax(), DEFAULT_SPOKEN_MAX, "an unusable value falls back to the default");
    } finally {
      if (previous === undefined) delete process.env.IDX_SPOKEN_MAX;
      else process.env.IDX_SPOKEN_MAX = previous;
    }
  });
});
