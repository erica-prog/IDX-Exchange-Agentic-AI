import assert from "node:assert/strict";
import { test } from "node:test";
import type { SoldHomeDetails } from "../../src/data/sold-homes.js";
import { formatSoldHomeDetails } from "../../src/presentation/property-cards.js";
import { toSpoken } from "../../src/presentation/spoken.js";

const home = {
  address: "2080 Marich Way 15", city: "Mountain View", state: "CA", zip: "94040",
  closeDate: "2026-07-24", closePrice: 1_000_000, listPrice: 1_000_000, originalListPrice: 1_000_000,
  listingContractDate: null, purchaseContractDate: null, daysOnMarket: 31,
  beds: 3, baths: 2, sqft: 1400, lotSqft: null, lotAcres: null, type: "SingleFamilyResidence", yearBuilt: 1950,
  levels: null, stories: 1, garageSpaces: null, parkingTotal: null, hoa: null,
  flags: { pool: null, view: true, attachedGarage: null, fireplace: null, newConstruction: null, basement: null, waterfront: null },
  latitude: 37.393283, longitude: -122.102130, subdivision: null, highSchoolDistrict: null, highSchool: null, middleSchool: null,
  listAgent: "Agent Example", listOffice: "Example Office", buyerAgent: "Buyer Example", buyerOffice: "Buyer Office",
} as unknown as SoldHomeDetails;

test("IDX-SOLD-026 sold-home detail formatting preserves wording while adding the requested Markdown structure", () => {
  assert.equal(formatSoldHomeDetails(home, 4), [
    "**#4 2080 Marich Way 15, Mountain View** (sold, not for sale)",
    "",
    "* **Sale:** Sold Jul 24, 2026 for $1,000,000, 100% of the $1,000,000 final list price. 31 days on market.",
    // The labels inside a line are bold too (kept 2026-11-25); the wording is unchanged.
    "* **Home:** 3 beds, 2 baths, 1,400 sqft. Single family, built 1950, 1 story. **Pool:** not reported. **View:** yes. **HOA fee:** not reported.",
    "* **Location:** Mountain View, CA 94040.",
    "* **Map:** [View on Google Maps](https://www.google.com/maps?q=37.393283,-122.102130)",
    "* **Representation:** Listed by Agent Example (Example Office). Buyer represented by Buyer Example (Buyer Office).",
    "", "---", "",
    'Say **"more like this"** for homes for sale like it, **"similar sales"** for what homes like it sold for, or **"how\'s the market there"** for the numbers.',
  ].join("\n"));
  const sparse = formatSoldHomeDetails({ ...home, latitude: null, longitude: null, listAgent: null, listOffice: null, buyerAgent: null, buyerOffice: null });
  assert.ok(sparse.startsWith("**2080 Marich Way 15, Mountain View** (sold, not for sale)\n\n"));
  assert.doesNotMatch(sparse, /\* \*\*Map:|\* \*\*Representation:/);
});

test("IDX-VOICE-018 Markdown sold cards retain speech figures and omit map and representation details", () => {
  const spoken = toSpoken(formatSoldHomeDetails(home, 4), { max: 2000 });
  assert.match(spoken, /Number 4: 2080 Marich Way 15, Mountain View/);
  assert.match(spoken, /Sold Jul 24, 2026 for \$1,000,000/);
  assert.doesNotMatch(spoken, /Agent Example|Buyer Example|Example Office|Buyer Office|Map|https|[*#\[\]]|---/);
});
