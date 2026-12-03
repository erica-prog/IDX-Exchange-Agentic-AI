import assert from "node:assert/strict";
import { test } from "node:test";
import type { SoldHomeDetails } from "../../src/data/sold-homes.js";
import { formatSoldHomeDetails, SOLD_DETAIL_FOLLOW_UP } from "../../src/presentation/property-cards.js";
import { toSpoken } from "../../src/presentation/spoken.js";
import { activeDetailView, soldDetailView } from "../../src/presentation/home-detail.js";
import type { ListingDetails } from "../../src/data/listings.js";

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
  ].join("\n"));
  // D139: the invitation is now the reply's closing follow-up (a line on WhatsApp, buttons on the web), same words.
  assert.equal(SOLD_DETAIL_FOLLOW_UP.text, 'Say **"more like this"** for homes for sale like it, **"similar sales"** for what homes like it sold for, or **"how\'s the market there"** for the numbers.');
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

test("IDX-SOLD-034 D156: the sold detail view states the same facts as the details text, names agents without contact details, and keeps unknown apart from no; the active view keeps the HOA states", () => {
  const sale = { ...home, listingId: "sold:7", listingKey: 7, closePrice: 910_000, listPrice: 880_000, sqft: 1_180, daysOnMarket: 9, listingContractDate: "2026-07-16", purchaseContractDate: "2026-07-25", closeDate: "2026-08-12", hoa: 908 } as unknown as SoldHomeDetails;
  const view = soldDetailView(sale);
  const text = formatSoldHomeDetails(sale);
  assert.deepEqual(view.kpis.map((k) => [k.label, k.value]), [["Sale price", "$910,000"], ["Final list price", "$880,000"], ["Days on market", "9 days"], ["Price / sq ft", "$771"]]);
  for (const figure of ["$910,000", "103.4%", "$880,000", "9 days", "Jul 16, 2026", "Jul 25, 2026", "Aug 12, 2026", "$908/mo"]) assert.ok(text.includes(figure), `${figure} is in the text too`);
  assert.equal(view.kpis[1]!.detail, "Sold for 103.4% of final list price (+$30,000)");
  assert.equal(soldDetailView({ ...sale, closePrice: 792_000 }).kpis[1]?.detail, "Sold for 90% of final list price (−$88,000)");
  assert.equal(soldDetailView({ ...sale, closePrice: 880_000 }).kpis[1]?.detail, "Sold for 100% of final list price ($0)");
  assert.equal(soldDetailView({ ...sale, listPrice: null }).kpis.some(k => k.label === "Final list price"), false);
  assert.deepEqual(view.timeline.map((r) => [r.label, r.value]), [["Listed", "Jul 16, 2026"], ["In contract", "Jul 25, 2026"], ["Sold", "Aug 12, 2026"], ["Original list price", "$1,000,000"]]);
  assert.match(text, /Originally listed at \$1,000,000\./);
  assert.deepEqual(view.representation, [{ label: "Listing agent", value: "Agent Example (Example Office)" }, { label: "Buyer's agent", value: "Buyer Example (Buyer Office)" }]);
  assert.doesNotMatch(JSON.stringify(view), /@|\(\d{3}\)|\d{3}-\d{4}/, "no email address or phone number");
  const features = view.groups.find((g) => g.title === "Features and fees")!.rows;
  assert.deepEqual(features.find((r) => r.label === "Pool")?.value, "Not reported", "unknown is not no");
  const poolNo = soldDetailView({ ...sale, flags: { ...sale.flags, pool: false } }).groups.find((g) => g.title === "Features and fees")!.rows;
  assert.equal(poolNo.find((r) => r.label === "Pool")?.value, "No", "a recorded false stays No");
  assert.deepEqual(view.location, { lat: 37.393283, lng: -122.10213 });
  assert.equal(soldDetailView({ ...sale, latitude: null, longitude: null } as SoldHomeDetails).location, undefined);
  const listing = { listingId: "1", displayId: "MLS1", address: "1 Sample Ave", city: "Hemet", zip: "92543", type: "Condominium", price: 400_000, beds: 2, baths: 2, sqft: 1_000, hoa: null, hasHoa: true, pool: false, view: false, garage: null, stories: 1, daysOnMarket: 5, previousPrice: 420_000, priceChangedAt: "2026-04-01", onMarketDate: "2026-03-01", updatedAt: "2026-04-28", photoCount: 0, remarks: null, yearBuilt: 1999 } as unknown as ListingDetails;
  const active = activeDetailView(listing, null);
  assert.equal(active.kpis.find((k) => k.label === "HOA fee")?.value, "Fee not reported");
  assert.equal(active.homeKind, "condo");
  assert.equal(active.hasPhoto, false);
  assert.deepEqual(active.representation, []);
  assert.match(active.timeline.find((r) => r.label === "Price change")!.value, /^Reduced from \$420,000 on Apr 1, 2026$/);
});

