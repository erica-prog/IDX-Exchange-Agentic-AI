import assert from "node:assert/strict";
import test, { describe } from "node:test";

import { extractDescription } from "../../src/nlu/description.js";

describe("extractDescription", () => {
  // "I want to wake up to the sound of waves" was searched as "to wake up to ...": the leftover
  // "to" pulled the oceanfront listing's whole-listing score under the relevance floor.
  test("IDX-NLU-025 an opener ending in 'to' is stripped with the 'to'", () => {
    assert.equal(extractDescription("I want to wake up to the sound of waves", false), "wake up to the sound of waves");
    assert.equal(extractDescription("we need to live near the beach somewhere quiet", false), "live near the beach somewhere quiet");
    assert.equal(extractDescription("I'd like to wake up to ocean views", false), "wake up to ocean views");
    assert.equal(extractDescription("I want to find a cozy cabin in the woods", false), "a cozy cabin in the woods");
    assert.equal(extractDescription("I want a cozy cabin in the woods", false), "a cozy cabin in the woods");
  });
});
