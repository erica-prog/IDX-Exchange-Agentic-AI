import assert from "node:assert/strict";
import { bathsFromFeed } from "../../src/data/listings.js";
import { after, before, describe, test } from "node:test";

import { closePool, getPool } from "../../src/data/db.js";
import {
  firstPhotoUrl,
  listingPhotoUrls,
  buildActiveListingsQuery,
  buildActiveListingByMlsQuery,
  MAX_PAGE_SIZE,
  searchActiveListings,
  type ActiveListing,
} from "../../src/data/listings.js";
import { buildSoldCompsQuery, getSoldComps } from "../../src/data/sold.js";
import { formatListingDetails, listingDescription, formatPropertyCard } from "../../src/presentation/property-cards.js";

function placeholderCount(sql: string): number {
  return sql.split("?").length - 1;
}

describe("buildActiveListingsQuery", () => {
  test("no filters only restricts to Active and pages the cheapest 10", () => {
    const { sql, params } = buildActiveListingsQuery({});

    assert.match(sql, /WHERE L_Status = 'Active' ORDER BY L_SystemPrice ASC/);
    assert.deepEqual(params, [10, 0]);
  });

  test("every filter adds one condition with matching placeholders", () => {
    const { sql, params } = buildActiveListingsQuery(
      {
        city: "Irvine",
        maxPrice: 1_500_000,
        beds: 3,
        maxBeds: 4,
        baths: 2.5,
        sqft: 1_800,
        type: "Condominium",
        pool: "True",
        view: "True",
        maxHoa: 500,
        garage: "True",
        maxDaysOnMarket: 14,
        stories: 1,
      },
      { page: 3, limit: 5 },
    );

    for (const column of [
      "L_City = ?",
      "L_SystemPrice <= ?",
      "L_Keyword2 >= ?",
      "L_Keyword2 <= ?",
      "(LM_Dec_3 - 0.5 * LEAST(COALESCE(BathroomsHalf, 0), LM_Dec_3)) >= ?",
      "LM_Int2_3 >= ?",
      "L_Type_ = ?",
      "PoolPrivateYN IN (?, ?)",
      "ViewYN IN (?, ?)",
      "(AssociationYN = 0 OR AssociationFee IS NULL OR AssociationFee <= ?)",
      "GarageYN = 1",
      "DaysOnMarket <= ?",
      "StoriesTotal = ?",
    ]) {
      assert.ok(sql.includes(column), column);
    }
    assert.equal(placeholderCount(sql), params.length);
    assert.deepEqual(params, [
      "Irvine", 1_500_000, 3, 4, 2.5, 1_800, "Condominium",
      "True", "1", "True", "1", 500, 14, 1, 5, 10,
    ]);
  });

  test("user text is passed as a parameter, never glued into SQL", () => {
    const malicious = `Irvine"; DROP TABLE rets_property; --`;
    const { sql, params } = buildActiveListingsQuery({ city: malicious });

    assert.ok(!sql.includes("DROP TABLE"));
    assert.equal(params[0], malicious);
  });

  test("page size is capped and page numbers are clamped", () => {
    assert.deepEqual(buildActiveListingsQuery({}, { page: 0, limit: 500 }).params, [MAX_PAGE_SIZE, 0]);
    assert.deepEqual(buildActiveListingsQuery({}, { page: 2, limit: 10 }).params, [10, 10]);
  });
});

test("buildSoldCompsQuery parameterizes city, window, and limit", () => {
  const { sql, params } = buildSoldCompsQuery("Pasadena", 6, 200);

  assert.match(sql, /FROM california_sold/);
  assert.equal(placeholderCount(sql), params.length);
  assert.deepEqual(params, ["Pasadena", 6, MAX_PAGE_SIZE]);
});

test("formatPropertyCard shows address, price, beds/baths, and photo count", () => {
  const listing: ActiveListing = {
    listingId: "1",
    displayId: "OC123",
    address: "1 Main St",
    city: "Irvine",
    zip: "92618",
    type: "Condominium",
    price: 850_000,
    beds: 3,
    baths: 2.5,
    sqft: 1_650,
    hoa: 300,
    pool: true,
    view: false,
    daysOnMarket: 12,
    photoCount: 1, hasHoa: null, garage: null, stories: null, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
  };

  assert.equal(
    formatPropertyCard(listing),
    [
      "*1 Main St, Irvine*",
      "$850,000 | 3bd/2.5ba | 1,650 sqft",
      "Condo | 1 photo | 12 days on market",
      "Pool | HOA $300/mo",
      "MLS# OC123",
    ].join("\n"),
  );
});

describe("live MySQL (skipped when the database is unreachable)", async () => {
  let available = false;
  before(async () => {
    try {
      await getPool().query("SELECT 1");
      available = true;
    } catch {
      available = false;
    }
  });
  after(closePool);

  test("city-only filter returns only that city, cheapest first", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const { listings } = await searchActiveListings({ city: "Los Angeles" });

    assert.ok(listings.length > 0);
    assert.ok(listings.every((l) => l.city === "Los Angeles"));
    assert.deepEqual(listings.map((l) => l.price), [...listings.map((l) => l.price)].sort((a, b) => a - b));
  });

  test("every field filled in returns matching listings", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const filters = {
      city: "Indio", maxPrice: 750_000, beds: 4, baths: 3, sqft: 2_000,
      type: "SingleFamilyResidence" as const, pool: "True" as const, view: "True" as const, maxHoa: 500,
    };
    const { listings } = await searchActiveListings(filters);

    assert.ok(listings.length > 0);
    for (const l of listings) {
      assert.equal(l.city, "Indio");
      assert.ok(l.price <= filters.maxPrice && (l.beds ?? 0) >= 4 && (l.baths ?? 0) >= 3);
      assert.ok(l.pool && l.view && (l.hoa ?? 0) <= 500);
    }
  });

  test("no filters returns the cheapest 10 active listings", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const { listings } = await searchActiveListings({});
    const [rows] = await getPool().query("SELECT MIN(L_SystemPrice) AS p FROM rets_property WHERE L_Status = 'Active'");

    assert.equal(listings.length, 10);
    assert.equal(listings[0]?.price, Number((rows as Array<{ p: number }>)[0]?.p));
  });

  test("page 1 and page 2 do not overlap", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const page1 = await searchActiveListings({}, { page: 1, limit: 5 });
    const page2 = await searchActiveListings({}, { page: 2, limit: 5 });
    const ids = new Set(page1.listings.map((l) => l.listingId));

    assert.equal(page2.listings.length, 5);
    assert.ok(page2.listings.every((l) => !ids.has(l.listingId)));
  });

  test("getSoldComps returns recent sales in the requested city", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const comps = await getSoldComps("Los Angeles", 12, 20);
    const today = new Date().toISOString().slice(0, 10);

    assert.ok(comps.length > 0);
    assert.ok(comps.every((c) => c.city === "Los Angeles" && c.closeDate <= today));
  });

  test("IDX-DATA-025 AC-D1/D2, D171: an active listing's details read the new facts from its row: a recorded yes is true, the feed's blank is not a no, a placeholder district is no value, and agents are names only", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const { getListingDetails } = await import("../../src/data/listings.js");
    const [[raw]] = await getPool().query<any[]>(
      "SELECT L_ListingID, NewConstructionYN, FireplaceYN, HighSchoolDistrict, LotSizeSquareFeet, MainLevelBedrooms, LO1_OrganizationName FROM rets_property WHERE L_Status = 'Active' AND NewConstructionYN = ? AND HighSchoolDistrict IS NOT NULL AND HighSchoolDistrict <> ? LIMIT 1",
      ["1", "Other"],
    );
    if (!raw) return t.skip("no new-construction listing with a school district in this dump");
    const details = (await getListingDetails(String(raw.L_ListingID)))!;
    assert.equal(details.newConstruction, true);
    assert.equal(details.fireplace, raw.FireplaceYN === "1");
    assert.equal(details.highSchoolDistrict, String(raw.HighSchoolDistrict).trim());
    assert.equal(details.lotSqft, raw.LotSizeSquareFeet ? Number(raw.LotSizeSquareFeet) : null);
    assert.equal(details.mainLevelBedrooms, raw.MainLevelBedrooms || null);
    assert.equal(details.listOffice, raw.LO1_OrganizationName ? String(raw.LO1_OrganizationName).trim() : null);
    assert.doesNotMatch(JSON.stringify({ ...details, remarks: null, photoUrl: null, photoUrls: [] }), /"[^"]*@[^"]*\.[a-z]{2,}"|\(\d{3}\) ?\d{3}-\d{4}/i, "no email address or phone number is read");
    const [[blank]] = await getPool().query<any[]>("SELECT L_ListingID FROM rets_property WHERE L_Status = 'Active' AND (FireplaceYN = ? OR FireplaceYN IS NULL) AND (NewConstructionYN = ? OR NewConstructionYN IS NULL) LIMIT 1", ["", ""]);
    if (blank) {
      const plain = (await getListingDetails(String(blank.L_ListingID)))!;
      assert.equal(plain.fireplace, false, "a blank flag is not a recorded yes");
      assert.equal(plain.newConstruction, false);
    }
  });
});

test("details card shows the first https photo URL with the expiry caveat, else points to the listing agent (D9-A)", () => {
  const base = {
    listingId: "1", displayId: "OC123", address: "1 Main St", city: "Irvine", zip: "92618", type: "Condominium", price: 850_000, beds: 3, baths: 2.5, sqft: 1_650,
    hoa: null, hasHoa: false, pool: false, view: false, garage: true, stories: 1, daysOnMarket: 12, previousPrice: null, priceChangedAt: null, onMarketDate: null, updatedAt: null,
    remarks: "Bright corner unit.", yearBuilt: 2001,
  };
  const withPhoto = formatListingDetails({ ...base, photoCount: 12, photoUrl: "https://api.cotality.com/trestle/Media/Property/PHOTO-Jpeg/1/1" });
  assert.match(withPhoto, /Photo \(1 of 12, from the MLS feed; links can expire\): https:\/\/api\.cotality\.com\/trestle\/Media\/Property\/PHOTO-Jpeg\/1\/1/);
  const without = formatListingDetails({ ...base, photoCount: 4, photoUrl: null });
  assert.match(without, /4 photos available through the listing agent/);
  assert.ok(!without.includes("https://"));
  assert.equal(firstPhotoUrl(JSON.stringify(["http://insecure.example/1.jpg", "https://ok.example/2.jpg"])), "https://ok.example/2.jpg");
  assert.equal(firstPhotoUrl("not json"), null);
  assert.equal(firstPhotoUrl(JSON.stringify(["javascript:alert(1)"])), null);
});

test("IDX-DATA-026 the lookup by MLS number reads one active listing by its display ID, as a bound parameter", () => {
  const { sql, params } = buildActiveListingByMlsQuery("1118375601");
  assert.match(sql, /WHERE L_Status = 'Active' AND L_DisplayId = \? LIMIT 1$/);
  assert.equal(placeholderCount(sql), 1);
  assert.deepEqual(params, ["1118375601"]);
});

test("IDX-DATA-020 a half bath counts as half: the feed's total of 3 with one half bath is 2.5 baths", () => {
  assert.equal(bathsFromFeed("3.0", 1), 2.5);
  assert.equal(bathsFromFeed("3.0", 0), 3);
  assert.equal(bathsFromFeed("3.0", null), 3);
  assert.equal(bathsFromFeed("2.0", 2), 1);
  assert.equal(bathsFromFeed("1.0", 4), 1, "an impossible half count is ignored");
  assert.equal(bathsFromFeed(null, 1), null);
});


test("IDX-DATA-021 gallery photos preserve feed order and exclude unsafe or duplicate URLs", () => {
  assert.deepEqual(listingPhotoUrls(JSON.stringify(["https://photos.example/first.jpg", "javascript:alert(1)", "http://photos.example/plain.jpg", null, "https://photos.example/second.jpg", "https://photos.example/first.jpg", "https://bad.example/a b.jpg"])), ["https://photos.example/first.jpg", "https://photos.example/second.jpg"]);
  for (const raw of [null, "", "not json", "{}", "[]"]) assert.deepEqual(listingPhotoUrls(raw), []);
});


test("IDX-DATA-022 descriptions keep the original full text and shorten previews at a word boundary", () => {
  const full = "A spacious home with a garden. ".repeat(30) + "The final sentence remains available.";
  const description = listingDescription({ remarks: full })!;
  assert.equal(description.full, full);
  assert.ok(description.preview.length <= 600);
  assert.ok(description.preview.endsWith("..."));
  const prefix = description.preview.slice(0, -3);
  assert.ok(full.startsWith(prefix));
  assert.match(full.slice(prefix.length), /^\s/);
  const short = "A home with two bedrooms.\n\nAn enclosed garden.";
  assert.deepEqual(listingDescription({ remarks: short }), { preview: short, full: short });
  assert.equal(listingDescription({ remarks: null }), undefined);
  assert.deepEqual(listingDescription({ remarks: "x".repeat(600) }), { preview: "x".repeat(600), full: "x".repeat(600) });
});

test("IDX-DATA-023 D154: the result queries return map coordinates as columns only: same parameters, same row cap, no duplicate column in a derived table", async () => {
  const { buildActiveListingsQuery } = await import("../../src/data/listings.js");
  const { buildSoldHomesQuery, buildSoldHomesByKeysQuery } = await import("../../src/data/sold-homes.js");
  const active = buildActiveListingsQuery({ city: "Pasadena", maxPrice: 1_000_000 }, { limit: 5 });
  assert.match(active.sql, /LMD_MP_Latitude, LMD_MP_Longitude/);
  assert.ok(!active.sql.includes("Pasadena") && active.params.includes("Pasadena"), "values stay parameters");
  const window = { start: "2025-08-14", end: "2026-08-14", months: 12 };
  const sold = buildSoldHomesQuery({ city: "Pasadena" }, window, { limit: 5 });
  assert.match(sold.sql, /Latitude, Longitude/);
  assert.ok(sold.params.includes("Pasadena") && !sold.sql.includes("'Pasadena'"));
  for (const built of [sold, buildSoldHomesByKeysQuery([1, 2], "card"), buildSoldHomesByKeysQuery([1, 2], "detail")]) {
    const inner = built.sql.slice(built.sql.indexOf("SELECT", 1));
    const cols = inner.slice(inner.indexOf("SELECT") + 6, inner.indexOf("FROM")).split(",").map((c) => c.trim().split(/\s+/)[0]!).filter((c) => /^[A-Za-z_]+$/.test(c));
    assert.equal(new Set(cols).size, cols.length, `no column twice: ${cols.filter((c, i) => cols.indexOf(c) !== i).join(", ")}`);
  }
});

test("IDX-DATA-024 AC-D1, D171: the active details query adds the lot, subdivision, district, main-level bedrooms, fireplace, new-construction and agent-name columns, still one parameter and one row, and no contact column", async () => {
  const { buildListingDetailsQuery } = await import("../../src/data/listings.js");
  const id = "1118353438' OR '1'='1";
  const built = buildListingDetailsQuery(id);
  for (const col of ["LotSizeSquareFeet", "LotSizeAcres", "SubdivisionName", "HighSchoolDistrict", "MainLevelBedrooms", "FireplaceYN", "NewConstructionYN", "ListAgentFullName", "LA1_UserFirstName", "LA1_UserLastName", "LO1_OrganizationName", "PreviousListPrice"]) {
    assert.match(built.sql, new RegExp(`\\b${col}\\b`), `${col} is selected`);
  }
  assert.deepEqual(built.params, [id], "the ID is the only parameter");
  assert.equal(placeholderCount(built.sql), 1);
  assert.ok(!built.sql.includes("OR '1'"), "the ID is never glued into the SQL");
  assert.match(built.sql, /WHERE L_Status = 'Active' AND L_ListingID = \? LIMIT 1$/);
  assert.doesNotMatch(built.sql, /Email|Phone/i, "contact details are read only by the agent-contact query");
  const cols = built.sql.slice(6, built.sql.indexOf("FROM")).split(",").map((c) => c.trim());
  assert.equal(new Set(cols).size, cols.length, "no column twice");
});
