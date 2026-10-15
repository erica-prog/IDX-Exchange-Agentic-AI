import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";

import { closePool, getPool } from "../src/week3/db.js";
import { buildActiveListingsByIdsQuery, getActiveListingsByIds, type ActiveListing } from "../src/week3/listings.js";
import {
  formatSemanticReply,
  MIN_RELEVANCE_SCORE,
  parseSearchJson,
  semanticSearch,
} from "../src/week6/semantic-search.js";

const LISTING: ActiveListing = {
  listingId: "1118353294",
  displayId: "1118353294",
  address: "350 S. Fairway Dr",
  city: "Lake Arrowhead",
  zip: "92352",
  type: "SingleFamilyResidence",
  price: 599000,
  beds: 4,
  baths: 2,
  sqft: 1732,
  hoa: null,
  pool: false,
  view: true,
  daysOnMarket: 303,
  photoCount: 33,
};

describe("semantic search plumbing", () => {
  test("parses the Python JSON and ignores malformed rows", () => {
    const matches = parseSearchJson(
      '{"model":"text-embedding-3-small","results":[{"listing_id":"1","score":0.5},{"listing_id":2,"score":0.4},{"score":0.3}]}',
    );
    assert.deepEqual(matches, [{ listingId: "1", score: 0.5 }]);
  });

  test("ID lookup is parameterized, Active-only, and capped", () => {
    const { sql, params } = buildActiveListingsByIdsQuery(["1", "2'; DROP TABLE x; --"]);
    assert.match(sql, /L_Status = 'Active'/);
    assert.equal(sql.split("?").length - 1, params.length);
    assert.ok(!sql.includes("DROP"));
    assert.equal(buildActiveListingsByIdsQuery(Array.from({ length: 80 }, (_, i) => String(i))).params.length, 50);
  });

  test("reply shows cards and a no-match message", () => {
    const reply = formatSemanticReply("charming craftsman with mountain views", [LISTING]);
    assert.match(reply, /Closest matches for "charming craftsman with mountain views"/);
    assert.match(reply, /\*350 S\. Fairway Dr, Lake Arrowhead\*/);
    assert.match(formatSemanticReply("x", []), /couldn't find active listings/);
  });

  test("relevance floor sits between off-topic and real matches", () => {
    assert.ok(MIN_RELEVANCE_SCORE > 0.2 && MIN_RELEVANCE_SCORE < 0.35);
  });
});

const indexPath = fileURLToPath(new URL("../data/embeddings/listings.jsonl", import.meta.url));

describe("live MySQL + embeddings index (skipped when unavailable)", async () => {
  let available = false;
  before(async () => {
    try {
      await getPool().query("SELECT 1");
      available = existsSync(indexPath) && Boolean(process.env.OPENAI_API_KEY);
    } catch {
      available = false;
    }
  });
  after(closePool);

  test("ID lookup keeps the requested order and drops unknown IDs", async (t) => {
    if (!available) return t.skip("MySQL or index unavailable");
    const listings = await getActiveListingsByIds(["1117747729", "does-not-exist", "1118353294"]);
    assert.deepEqual(
      listings.map((l) => l.listingId),
      ["1117747729", "1118353294"],
    );
  });

  test("a descriptive query returns up to 5 relevant active listings", async (t) => {
    if (!available) return t.skip("MySQL or index unavailable");
    const { matches, listings } = await semanticSearch("charming craftsman with mountain views and character");
    assert.ok(listings.length > 0 && listings.length <= 5);
    assert.ok(matches.every((m) => m.score >= MIN_RELEVANCE_SCORE));
    for (let i = 1; i < matches.length; i++) assert.ok(matches[i - 1]!.score >= matches[i]!.score);
  });

  test("an off-topic query returns no listings", async (t) => {
    if (!available) return t.skip("MySQL or index unavailable");
    const { listings } = await semanticSearch("what is the weather tomorrow");
    assert.equal(listings.length, 0);
  });
});
