// Dated market summaries for the knowledge index (ADR-0008, D22-A, slice S2).
import assert from "node:assert/strict";
import { test } from "node:test";

import { citySlug, isStaleSummary, parseSummaryHeader, renderSummaryDocument, summaryFileName } from "../../src/knowledge/summaries.js";

test("IDX-KB-005 a summary document carries its city, generation date, and data-through date in a header the chunker reads back", () => {
  const doc = renderSummaryDocument(
    { city: "La Jolla", generated: "2026-11-04", data_through: "2026-08-14", window: "the last 12 months (2025-08-14 to 2026-08-14)", source: "california_sold closed residential sales" },
    [
      { title: "Snapshot", body: "*La Jolla market snapshot*\nMedian $2,500,000." },
      { title: "Provenance", body: "Closed residential sales for La Jolla." },
    ],
  );
  assert.ok(doc.startsWith("---\ncity: La Jolla\ngenerated: 2026-11-04\ndata_through: 2026-08-14\n"));
  assert.match(doc, /# La Jolla market summary \(2026-11-04\)/);
  assert.match(doc, /Sales data through 2026-08-14; the last 12 months/);
  assert.match(doc, /a historical snapshot, not a live read/);
  assert.match(doc, /## Snapshot\n\n\*La Jolla market snapshot\*/);
  const header = parseSummaryHeader(doc);
  assert.deepEqual(header, { city: "La Jolla", generated: "2026-11-04", data_through: "2026-08-14", window: "the last 12 months (2025-08-14 to 2026-08-14)", source: "california_sold closed residential sales" });
  assert.equal(parseSummaryHeader("# no front matter"), null);
  assert.equal(parseSummaryHeader("---\ncity: X\n---\n"), null);
});

test("IDX-KB-006 file names are one per city and a summary is stale once the sales data moves past its date", () => {
  assert.equal(citySlug("La Jolla"), "la-jolla");
  assert.equal(citySlug("San Luis Obispo"), "san-luis-obispo");
  assert.equal(citySlug("Cañada Flintridge"), "canada-flintridge");
  assert.equal(summaryFileName("San Diego", "2026-11-04"), "san-diego-2026-11-04.md");
  assert.equal(isStaleSummary({ data_through: "2026-08-14" }, "2026-08-14"), false);
  assert.equal(isStaleSummary({ data_through: "2026-08-14" }, "2026-09-30"), true);
  assert.equal(isStaleSummary({ data_through: "2026-09-30" }, "2026-08-14"), false);
});
