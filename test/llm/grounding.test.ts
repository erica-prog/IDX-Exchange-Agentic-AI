import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { checkGrounding, extractNumbers, isGrounded } from "../../src/llm/grounding.js";

describe("narrative grounding", () => {
  test("IDX-LLM-001 numbers are extracted and normalized from WhatsApp-style text", () => {
    assert.deepEqual(extractNumbers("Homes sold for a median of $950,000 (about $726 per sq ft) in 27 days; prices are up 2.8%."), [950_000, 726, 27, 2.8]);
    assert.deepEqual(extractNumbers("Around $1.2M, or 950k, with 3,517 sales"), [1_200_000, 950_000, 3_517]);
    assert.deepEqual(extractNumbers("over the last 12 months, 5 minutes from town"), [12, 5]);
    assert.deepEqual(extractNumbers("No numbers here."), []);
  });

  test("IDX-LLM-002 a number is grounded when a fact matches within rounding; small integers and years always pass", () => {
    const facts = [950_000, 726.4, 27.1, 2.8, 3_517];
    assert.equal(isGrounded(950_000, facts), true);
    assert.equal(isGrounded(726, facts), true);
    assert.equal(isGrounded(27, facts), true);
    assert.equal(isGrounded(2026, facts), true);
    assert.equal(isGrounded(3, facts), true);
    assert.equal(isGrounded(1_100_000, facts), false);
    assert.equal(isGrounded(45, facts), false);
  });

  test("IDX-LLM-003 checkGrounding reports every foreign number", () => {
    const facts = [950_000, 726, 27, 2.8];
    assert.deepEqual(checkGrounding("Median $950,000, 27 days, up 2.8%.", facts), { ok: true, ungrounded: [] });
    assert.deepEqual(checkGrounding("Median $950,000 and climbing 12.5% with 60 days on market.", facts), { ok: false, ungrounded: [12.5, 60] });
  });
});
