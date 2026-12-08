import assert from "node:assert/strict";
import { test } from "node:test";
import type { SoldHomeDetails } from "../../src/data/sold-homes.js";
import { formatListingDetails, formatSoldHomeDetails, SOLD_DETAIL_FOLLOW_UP } from "../../src/presentation/property-cards.js";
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
  // Issues-2 D171 (2026-12-03): an active listing with no agent on the record shows no representation; the price
  // change is now the previous list price plus the change (IDX-SOLD-035 covers both).
  assert.deepEqual(active.representation, []);
  assert.equal(active.timeline.find((r) => r.label === "Previous list price")?.value, "$420,000");
  assert.equal(active.timeline.find((r) => r.label === "Price change")?.value, "Reduced by $20,000 on Apr 1, 2026");
});

const richListing = {
  listingId: "1118353438", displayId: "1118353438", address: "22058 Manarola", city: "Walnut", zip: "91789", type: "SingleFamilyResidence",
  price: 1_995_930, beds: 5, baths: 4, sqft: 2_979, hoa: 415, hasHoa: true, pool: false, view: false, garage: true, stories: 3, daysOnMarket: 80,
  previousPrice: 1_995_100, priceChangedAt: "2025-08-11", onMarketDate: "2025-06-23", updatedAt: "2025-10-09", photoCount: 0, remarks: null, yearBuilt: 2025,
  lotSqft: 3_195, lotAcres: 0.0733, subdivision: null, highSchoolDistrict: "Walnut Valley Unified", mainLevelBedrooms: 1,
  fireplace: true, newConstruction: true, listAgent: "Agent Example", listOffice: "Example Office",
} as unknown as ListingDetails;

const rowsOf = (view: ReturnType<typeof activeDetailView>, title: string) => Object.fromEntries((view.groups.find((g) => g.title === title)?.rows ?? []).map((r) => [r.label, r.value]));

test("IDX-SOLD-035 AC-D1 to AC-D4, D171: an active detail shows the sale's groups wherever the listing has the value, never turns a blank into No, states a previous list price only when it differs, and the details text states the same facts", () => {
  const view = activeDetailView(richListing, null);
  assert.deepEqual(view.groups.map((g) => g.title), ["Structure", "Layout and interior", "Features and fees", "Location and schools"]);
  assert.deepEqual(rowsOf(view, "Structure"), { Type: "Single family", Built: "2025", Levels: "3 stories" });
  assert.deepEqual(rowsOf(view, "Layout and interior"), { Bedrooms: "5 (1 on the main level)", Bathrooms: "4", "Living area": "2,979 sq ft", Fireplace: "Yes" });
  assert.deepEqual(rowsOf(view, "Features and fees"), { Garage: "Yes", Pool: "Not listed", View: "Not listed", "New construction": "Yes", "HOA fee": "$415/mo" });
  assert.deepEqual(rowsOf(view, "Location and schools"), { "ZIP code": "91789", "Lot size": "3,195 sq ft (0.07 acres)", "School district": "Walnut Valley Unified", "MLS number": "1118353438" });
  assert.deepEqual(view.representation, [{ label: "Listing agent", value: "Agent Example (Example Office)" }]);
  assert.deepEqual(view.timeline.map((r) => [r.label, r.value]), [["On market", "Jun 23, 2025"], ["Previous list price", "$1,995,100"], ["Price change", "Raised by $830 on Aug 11, 2025"], ["Feed updated", "Oct 9, 2025"]]);
  assert.doesNotMatch(JSON.stringify(view), /Original list/, "the active feed has no original list price");

  // AC-D2: blanks are left out or "Not listed", never "No".
  const sparse = activeDetailView({ ...richListing, fireplace: false, newConstruction: false, mainLevelBedrooms: null, lotSqft: null, lotAcres: null, highSchoolDistrict: null, listAgent: null, listOffice: null }, null);
  assert.deepEqual(rowsOf(sparse, "Layout and interior"), { Bedrooms: "5", Bathrooms: "4", "Living area": "2,979 sq ft", Fireplace: "Not listed" });
  assert.equal(rowsOf(sparse, "Features and fees")["New construction"], undefined, "a blank new-construction flag is left out");
  assert.deepEqual(rowsOf(sparse, "Location and schools"), { "ZIP code": "91789", "MLS number": "1118353438" });
  assert.equal(rowsOf(sparse, "Layout and interior").Bedrooms, "5");
  assert.deepEqual(sparse.representation, []);
  for (const g of sparse.groups) for (const r of g.rows) if (["Pool", "View", "Fireplace", "New construction"].includes(r.label)) assert.notEqual(r.value, "No", `${r.label} is never No`);
  // A listing built from a search row (no details read) still draws.
  const fromSearch = activeDetailView({ ...richListing, lotSqft: undefined, fireplace: undefined, newConstruction: undefined, listAgent: undefined, listOffice: undefined, highSchoolDistrict: undefined, mainLevelBedrooms: undefined } as ListingDetails, null);
  assert.equal(rowsOf(fromSearch, "Layout and interior").Fireplace, "Not listed");

  // AC-D3: an equal previous price is no change.
  const same = activeDetailView({ ...richListing, previousPrice: richListing.price }, null);
  assert.deepEqual(same.timeline.map((r) => r.label), ["On market", "Feed updated"]);
  const undated = activeDetailView({ ...richListing, previousPrice: 2_100_000, priceChangedAt: null }, null);
  assert.equal(undated.timeline.find((r) => r.label === "Price change")?.value, "Reduced by $104,070");

  // AC-D4: the WhatsApp text states the same new facts; voice never speaks the agent.
  const text = formatListingDetails(richListing);
  for (const fact of ["New construction", "1 of 5 bedrooms on the main level", "Fireplace: yes", "Lot: 3,195 sqft (0.07 acres)", "School district: Walnut Valley Unified", "Price raised from $1,995,100 (up $830) on Aug 11, 2025", "Listed by Agent Example (Example Office)"]) {
    assert.ok(text.includes(fact), `the text says "${fact}"`);
  }
  const plainText = formatListingDetails({ ...richListing, fireplace: false, newConstruction: false, previousPrice: richListing.price });
  assert.doesNotMatch(plainText, /Fireplace|New construction|construction: no|Price raised/);
  assert.match(plainText, /No price change recorded/);
  assert.doesNotMatch(toSpoken(text, { max: 2000 }), /Agent Example|Example Office/);
  assert.doesNotMatch(toSpoken(formatListingDetails(richListing, 2), { max: 2000 }), /Agent Example|Example Office/);
});

test("IDX-SOLD-036 D171: a lot over one square mile is a feed entry error (acreage keyed as square feet) and is left out of both statuses' views and texts; a large real lot stays", () => {
  const huge = { lotSqft: 805_424_400, lotAcres: 18_490 };
  const active = activeDetailView({ ...richListing, ...huge }, null);
  assert.equal(rowsOf(active, "Location and schools")["Lot size"], undefined);
  assert.doesNotMatch(formatListingDetails({ ...richListing, ...huge }), /Lot:|18490|805,424,400/);
  const sale = { ...home, listingId: "sold:7", ...huge } as unknown as SoldHomeDetails;
  assert.equal(rowsOf(soldDetailView(sale) as ReturnType<typeof activeDetailView>, "Location and schools")["Lot size"], undefined);
  assert.doesNotMatch(formatSoldHomeDetails(sale), /lot|18490/);
  const ranch = { lotSqft: 1_253_221, lotAcres: 28.77 };
  assert.equal(rowsOf(activeDetailView({ ...richListing, ...ranch }, null), "Location and schools")["Lot size"], "1,253,221 sq ft (29 acres)");
  assert.match(formatSoldHomeDetails({ ...sale, ...ranch } as SoldHomeDetails), /on a 1,253,221 sqft lot \(29 acres\)/);
});


test("IDX-UI-083 F7, Intent E: the active and sold detail views share the spec's groups (Structure, Layout and interior, Features and fees, Location and schools) between a timeline card and Representation, with no separate Layout, Interior or Parking card; parking rows sit under Features and fees", () => {
  const sold = soldDetailView({ ...home, garageSpaces: 2, parkingTotal: 3 } as unknown as SoldHomeDetails);
  const active = activeDetailView(richListing, null);
  const titles = (v: ReturnType<typeof activeDetailView>) => v.groups.map((g) => g.title);
  assert.deepEqual(titles(active), ["Structure", "Layout and interior", "Features and fees", "Location and schools"]);
  assert.deepEqual(titles(sold).filter((t) => t !== "Structure"), ["Layout and interior", "Features and fees", "Location and schools"].filter((t) => titles(sold).includes(t)));
  for (const v of [sold, active]) {
    assert.ok(!titles(v).some((t) => ["Layout", "Interior", "Parking"].includes(t)), titles(v).join(", "));
    assert.ok(v.timeline.length > 0, "a timeline card");
  }
  const soldFeatures = Object.fromEntries((sold.groups.find((g) => g.title === "Features and fees")?.rows ?? []).map((r) => [r.label, r.value]));
  assert.equal(soldFeatures["Parking spaces"], "3");
  assert.ok("Garage" in soldFeatures, "the garage sits with the features");
  assert.equal(Object.fromEntries(active.groups.find((g) => g.title === "Features and fees")!.rows.map((r) => [r.label, r.value])).Garage, "Yes");
  assert.ok(active.representation.length > 0 && sold.representation.length > 0, "Representation on both");
});
