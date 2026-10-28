// Sold homes as searchable, openable homes (docs/plans/sold-homes-plan.md, S1).

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import type { RowDataPacket } from "mysql2/promise";

import { closePool, getPool } from "../../src/data/db.js";
import { buildCoverageQuery, countActiveListings } from "../../src/data/listings.js";
import { buildCompsQuery, resolveSoldWindow } from "../../src/data/sold.js";
import {
  buildLastSalesQuery,
  buildSoldHomesByKeysQuery,
  buildSoldHomesQuery,
  getSoldHomeDetails,
  getSoldHomesByIds,
  isSoldId,
  searchSoldHomes,
  soldFlag,
  soldKeyOf,
  toSoldHome,
  toSoldHomeDetails,
} from "../../src/data/sold-homes.js";

const WINDOW = { start: "2025-08-14", end: "2026-08-14", months: 12 };

function placeholders(sql: string): number {
  return (sql.match(/\?/g) ?? []).length;
}

describe("sold-homes builders", () => {
  test("IDX-SOLD-001 every filter adds one bound condition, the cap is at most 50 rows, and user text never reaches the SQL", () => {
    const q = buildSoldHomesQuery(
      {
        city: "Pasadena", minPrice: 500_000, maxPrice: 1_500_000, maxPriceExclusive: true, beds: 2, maxBeds: 4, baths: 2, sqft: 1_000,
        type: "Condominium", pool: "True", view: "True", maxHoa: 600, garage: "True", stories: 1, minLotSqft: 5_000,
        minYearBuilt: 1990, maxYearBuilt: 2020, schoolDistrict: "Pasadena_Unified%'; DROP TABLE x; --", fireplace: "True",
        waterfront: "True", basement: "True", newConstruction: "True", maxDaysOnMarket: 14,
      },
      WINDOW,
      { page: 2, limit: 500, sqftRange: [900, 1_400], excludeKeys: [7, 8] },
    );
    for (const fragment of [
      "City = ?", "ClosePrice >= ?", "ClosePrice < ?", "BedroomsTotal >= ?", "BedroomsTotal <= ?", "BathroomsTotalInteger >= ?",
      "LivingArea >= ?", "LivingArea BETWEEN ? AND ?", "PropertySubType IN (?)", "PoolPrivateYN = ?", "ViewYN = ?",
      "(AssociationFee IS NULL OR AssociationFee <= ?)", "(GarageSpaces > 0 OR AttachedGarageYN = ?)",
      "(Stories = ? OR (Stories IS NULL AND Levels = ?))", "LotSizeSquareFeet >= ?", "YearBuilt >= ?", "YearBuilt <= ?",
      "HighSchoolDistrict LIKE ?", "FireplaceYN = ?", "WaterfrontYN = ?", "BasementYN = ?", "NewConstructionYN = ?",
      "ListingKey NOT IN (?, ?)",
    ]) {
      assert.ok(q.sql.includes(fragment), fragment);
    }
    assert.equal(placeholders(q.sql), q.params.length);
    assert.equal(q.limit, 50);
    assert.deepEqual(q.params.slice(-2), [50, 50]);
    assert.ok(!q.sql.includes("DROP TABLE"));
    assert.ok(q.params.includes("%Pasadena\\_Unified\\%'; DROP TABLE x; --%"), "the district is an escaped LIKE parameter");
    assert.ok(!q.sql.includes("DaysOnMarket <="), "listing age does not apply to a sale");
  });

  test("IDX-SOLD-002 duplicate ListingKeys collapse to the latest sale and results are newest first", () => {
    const q = buildSoldHomesQuery({ city: "Pasadena" }, WINDOW);
    assert.match(q.sql, /ROW_NUMBER\(\) OVER \(PARTITION BY ListingKey ORDER BY CloseDate DESC\) AS rn/);
    assert.match(q.sql, /WHERE rn = 1\s+ORDER BY CloseDate DESC, ListingKey ASC/);
    assert.deepEqual(q.params, ["2025-08-14", "2026-08-14", "Pasadena", 5, 0]);
    const byKeys = buildSoldHomesByKeysQuery([1, 2, Number.NaN]);
    assert.equal(placeholders(byKeys.sql), 2);
    assert.match(byKeys.sql, /CloseDate <= DATE_FORMAT\(CURDATE\(\)/);
    const lastSales = buildLastSalesQuery(["123", "abc", "-4", "0x10"]);
    assert.deepEqual(lastSales.params, [123, 50], "keys, then the row cap");
    assert.match(lastSales.sql, /PARTITION BY ListingKey ORDER BY CloseDate DESC/);
    assert.match(lastSales.sql, /LIMIT \?$/);
    assert.equal(soldKeyOf("sold:0x10"), null);
    assert.equal(soldKeyOf("sold:1e3"), null);
    assert.equal(soldKeyOf("sold:007"), null);
    assert.match(buildSoldHomesQuery({ city: "Pasadena" }, WINDOW).sql, /ClosePrice > 0/);
    assert.deepEqual(buildCoverageQuery("Pasadena").params, ["Pasadena"]);
    assert.equal(soldKeyOf("sold:1118294602"), 1118294602);
    assert.equal(soldKeyOf("1118294602"), null);
    assert.equal(soldKeyOf("sold:x"), null);
    assert.ok(isSoldId("sold:1") && !isSoldId("1"));
  });

  test("IDX-SOLD-003 flags are tri-state, the price is the close price, and names stay on the details record only", () => {
    assert.deepEqual([soldFlag("1"), soldFlag(""), soldFlag(null), soldFlag(undefined), soldFlag("0")], [true, false, null, null, false]);
    const row = {
      ListingKey: 42, UnparsedAddress: "1 Test Ave", City: "Pasadena", PostalCode: "91106", PropertySubType: "Condominium", ClosePrice: 910_000,
      CloseDate: "2026-08-12", ListPrice: 880_000, OriginalListPrice: 0, BedroomsTotal: 2, BathroomsTotalInteger: 2, LivingArea: 1_180,
      DaysOnMarket: 6, AssociationFee: 908.11, PoolPrivateYN: "", ViewYN: null, GarageSpaces: 2, AttachedGarageYN: "1", Stories: null, Levels: "One",
      YearBuilt: 2007, LotSizeSquareFeet: 23_699, ListingContractDate: "2026-07-10", ListAgentFullName: "Agent Example", ListOfficeName: "Office A",
      BuyerAgentFirstName: "Buyer", BuyerAgentLastName: "Agent", BuyerOfficeName: "Office B", WaterfrontYN: null, BasementYN: null, FireplaceYN: "1",
    } as unknown as RowDataPacket;
    const home = toSoldHome(row);
    assert.equal(home.listingId, "sold:42");
    assert.equal(home.status, "sold");
    assert.equal(home.price, 910_000);
    assert.equal(home.originalListPrice, null, "a zero original list price is missing, not $0");
    assert.equal(home.stories, 1, "Levels fills in a missing story count");
    assert.equal(home.garage, true);
    assert.ok(!JSON.stringify(home).includes("Agent Example"), "list cards never carry agent names");
    const details = toSoldHomeDetails(row);
    assert.deepEqual(details.flags, { pool: false, view: null, fireplace: true, attachedGarage: true, newConstruction: null, basement: null, waterfront: null });
    assert.equal(details.listAgent, "Agent Example");
    assert.equal(details.buyerAgent, "Buyer Agent");
  });
});

describe("sold-homes windows", () => {
  test("IDX-SOLD-005 windows are cut to the data's span and named periods resolve to calendar dates", () => {
    const twelve = resolveSoldWindow({ months: 12 }, "2026-08-14", "2026-03-31");
    assert.deepEqual([twelve.window.start, twelve.window.end, twelve.clamped, twelve.named], ["2026-03-31", "2026-08-14", true, null]);
    const three = resolveSoldWindow({ months: 3 }, "2026-08-14", "2026-03-31");
    assert.deepEqual([three.window.start, three.clamped], ["2026-05-14", false]);
    const june = resolveSoldWindow({ months: 1, label: "in June" }, "2026-08-14", "2026-03-31");
    assert.deepEqual([june.window.start, june.window.end, june.named], ["2026-06-01", "2026-06-30", "in June"]);
    const since = resolveSoldWindow({ months: 6, label: "since May" }, "2026-08-14", "2026-03-31");
    assert.deepEqual([since.window.start, since.window.end, since.named], ["2026-05-01", "2026-08-14", "since May"]);
    const summer = resolveSoldWindow({ months: 3, label: "this summer (Jun-Aug)" }, "2026-08-14", "2026-03-31");
    assert.deepEqual([summer.window.start, summer.window.end, summer.clamped, summer.named], ["2026-06-01", "2026-08-14", true, "this summer"]);
    const spring = resolveSoldWindow({ months: 3, label: "this spring (Mar-May)" }, "2026-08-14", "2026-03-31");
    assert.deepEqual([spring.window.start, spring.window.end], ["2026-03-31", "2026-05-31"]);
    // The recent-sales list drops exact duplicate rows.
    assert.match(buildCompsQuery("La Jolla", WINDOW).sql, /SELECT DISTINCT ListingKey/);
  });
});

describe("sold homes against MySQL (skipped when the database is unreachable)", async () => {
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

  test("IDX-SOLD-004 Pasadena: no active listings, recent sales newest first without duplicates, details by id, all within the latency budget", async (t) => {
    if (!available) return t.skip("MySQL unavailable");
    const coverage = await countActiveListings("Pasadena");
    assert.equal(coverage.inCity, 0);
    assert.ok(coverage.statewide > 0);
    const { homes } = await searchSoldHomes({ city: "Pasadena", beds: 3, maxPrice: 1_500_000 }, WINDOW, { limit: 5 });
    // Timed warm, so a cold cache under the parallel suite does not decide it; an unindexed scan takes ~160 ms either way.
    const started = Date.now();
    await searchSoldHomes({ city: "Pasadena", beds: 3, maxPrice: 1_500_000 }, WINDOW, { limit: 5 });
    const ms = Date.now() - started;
    assert.equal(homes.length, 5);
    assert.ok(homes.every((h) => h.city === "Pasadena" && (h.beds ?? 0) >= 3 && h.price <= 1_500_000));
    const dates = homes.map((h) => h.closeDate);
    assert.deepEqual([...dates].sort().reverse(), dates);
    assert.equal(new Set(homes.map((h) => h.listingId)).size, homes.length);
    assert.ok(ms < 100, `a warm indexed sold search took ${ms} ms (is migration 002 applied?)`);
    const again = await getSoldHomesByIds([homes[1]!.listingId, "123", homes[0]!.listingId]);
    assert.deepEqual(again.map((h) => h.listingId), [homes[1]!.listingId, homes[0]!.listingId]);
    const details = await getSoldHomeDetails(homes[0]!.listingId);
    assert.equal(details?.city, "Pasadena");
    assert.equal(details?.closePrice, homes[0]!.closePrice);
  });
});
