// Closed sales as homes a user can search, open ("#2"), and recommend from
// (ADR-0007). Market statistics over the same rows stay in sold.ts; this module
// returns individual homes.
//
// Identity: a sold home's id is `sold:<ListingKey>`, so it can sit in the same
// focus, "#2" resolution, and lastResults as an active listing (L_ListingID).
// The dump has 326 duplicate ListingKeys; every query keeps the latest sale.

import type { RowDataPacket } from "mysql2/promise";

import type { PropertyFilters } from "../nlu/property-filters.js";
import { getPool } from "./db.js";
import { likePattern, MAX_PAGE_SIZE, toNumberOrNull, type ActiveListing, type BuiltQuery } from "./listings.js";
import { SOLD_TYPES, type MarketWindow } from "./sold.js";

export const SOLD_ID_PREFIX = "sold:";

/** A closed sale shaped like a listing card. `price` is the close (sale) price, never an asking price. */
export interface SoldHome extends ActiveListing {
  status: "sold";
  listingKey: number;
  closeDate: string;
  closePrice: number;
  /** The final list price before the sale. */
  listPrice: number | null;
  originalListPrice: number | null;
  yearBuilt: number | null;
  lotSqft: number | null;
  /** "One", "Two", "ThreeOrMore", "MultiSplit"; Stories is numeric. */
  levels: string | null;
  garageSpaces: number | null;
  /** When the listing agreement was signed (the listing date). */
  listingContractDate: string | null;
}

/** Every field the details card can show. Flags are tri-state: true, false (recorded no), null (not reported). */
export interface SoldHomeDetails extends SoldHome {
  propertyType: string | null;
  state: string | null;
  purchaseContractDate: string | null;
  lotAcres: number | null;
  subdivision: string | null;
  highSchoolDistrict: string | null;
  highSchool: string | null;
  middleSchool: string | null;
  latitude: number | null;
  longitude: number | null;
  mainLevelBedrooms: number | null;
  parkingTotal: number | null;
  flags: {
    pool: boolean | null;
    view: boolean | null;
    fireplace: boolean | null;
    attachedGarage: boolean | null;
    newConstruction: boolean | null;
    basement: boolean | null;
    waterfront: boolean | null;
  };
  /** MLS attribution, shown on the details card only; never in list cards, traces, or logs (D11-A). */
  listAgent: string | null;
  listOffice: string | null;
  buyerAgent: string | null;
  buyerOffice: string | null;
}

export interface SoldSearchOptions {
  page?: number;
  limit?: number;
  /** Living-area band, inclusive ("similar sales" to a home). */
  sqftRange?: [number, number];
  /** Sales to leave out (the seed of "similar sales"). */
  excludeKeys?: readonly number[];
}

export interface SoldSearchResult {
  homes: SoldHome[];
  page: number;
  limit: number;
}

export type SoldSearchFn = (filters: Partial<PropertyFilters>, window: MarketWindow, options: SoldSearchOptions) => Promise<SoldSearchResult>;

const CARD_COLUMNS = `ListingKey, UnparsedAddress, City, PostalCode, PropertySubType, ClosePrice, CloseDate,
    ListPrice, OriginalListPrice, BedroomsTotal, BathroomsTotalInteger, LivingArea, DaysOnMarket,
    AssociationFee, PoolPrivateYN, ViewYN, GarageSpaces, AttachedGarageYN, Stories, Levels,
    YearBuilt, LotSizeSquareFeet, ListingContractDate, Latitude, Longitude`;

// The 46 columns the user asked to make answerable (docs/plans/sold-homes-plan.md).
const DETAIL_COLUMNS = `${CARD_COLUMNS}, PropertyType, StateOrProvince, PurchaseContractDate, LotSizeAcres,
    SubdivisionName, HighSchoolDistrict, HighSchool, MiddleOrJuniorSchool,
    MainLevelBedrooms, ParkingTotal, FireplaceYN, NewConstructionYN, BasementYN, WaterfrontYN,
    ListAgentFullName, ListAgentFirstName, ListAgentLastName, ListOfficeName,
    BuyerAgentFirstName, BuyerAgentLastName, BuyerOfficeName`;

// CloseDate is 'YYYY-MM-DD' text; a handful of rows are mistyped into the future (up to 2072).
const REAL_CLOSE_DATE = "CloseDate <= DATE_FORMAT(CURDATE(), '%Y-%m-%d')";

export function soldIdFor(listingKey: number | string): string {
  return `${SOLD_ID_PREFIX}${listingKey}`;
}

export function isSoldId(id: string): boolean {
  return id.startsWith(SOLD_ID_PREFIX);
}

export function soldKeyOf(id: string): number | null {
  if (!isSoldId(id)) return null;
  const digits = id.slice(SOLD_ID_PREFIX.length);
  // Plain decimal digits only: "sold:0x10" and "sold:1e3" are not keys.
  if (!/^[1-9]\d{0,14}$/.test(digits)) return null;
  return Number(digits);
}

export function isSoldHome(home: ActiveListing | null | undefined): home is SoldHome {
  return home?.status === "sold";
}

/** "1" is yes, "" or "0" is a recorded no, NULL is not reported. */
export function soldFlag(value: unknown): boolean | null {
  if (value === null || value === undefined) return null;
  if (value === 1 || value === "1" || value === true || value === "True") return true;
  return false;
}

// Feed placeholders that mean "no value" ("Not Applicable" subdivisions, "Other" districts).
const PLACEHOLDER = /^(?:not\s+applicable|n\/?a|none|unknown|other|-+)$/i;

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && !PLACEHOLDER.test(trimmed) ? trimmed : null;
}

function positive(value: unknown): number | null {
  const n = toNumberOrNull(value);
  return n != null && n > 0 ? n : null;
}

function personName(full: unknown, first: unknown, last: unknown): string | null {
  return text(full) ?? ([text(first), text(last)].filter(Boolean).join(" ") || null);
}

export function toSoldHome(row: RowDataPacket): SoldHome {
  const key = Number(row.ListingKey);
  const garageSpaces = toNumberOrNull(row.GarageSpaces);
  const attached = soldFlag(row.AttachedGarageYN);
  const fee = toNumberOrNull(row.AssociationFee);
  const stories = toNumberOrNull(row.Stories);
  return {
    status: "sold",
    listingId: soldIdFor(key),
    displayId: String(key),
    listingKey: key,
    address: String(row.UnparsedAddress ?? ""),
    city: String(row.City ?? ""),
    zip: text(row.PostalCode),
    type: text(row.PropertySubType),
    price: Number(row.ClosePrice),
    closePrice: Number(row.ClosePrice),
    closeDate: String(row.CloseDate),
    listPrice: positive(row.ListPrice),
    originalListPrice: positive(row.OriginalListPrice),
    beds: toNumberOrNull(row.BedroomsTotal),
    baths: toNumberOrNull(row.BathroomsTotalInteger),
    sqft: positive(row.LivingArea),
    hoa: fee,
    // The sold table has no AssociationYN: a positive fee means an HOA; anything else is unknown.
    hasHoa: fee != null && fee > 0 ? true : null,
    pool: soldFlag(row.PoolPrivateYN) === true,
    view: soldFlag(row.ViewYN) === true,
    garage: garageSpaces != null && garageSpaces > 0 ? true : attached,
    stories: stories ?? (text(row.Levels) === "One" ? 1 : text(row.Levels) === "Two" ? 2 : null),
    daysOnMarket: toNumberOrNull(row.DaysOnMarket),
    previousPrice: null,
    priceChangedAt: null,
    onMarketDate: text(row.ListingContractDate),
    updatedAt: String(row.CloseDate),
    photoCount: 0,
    yearBuilt: positive(row.YearBuilt),
    lotSqft: positive(row.LotSizeSquareFeet),
    levels: text(row.Levels),
    garageSpaces,
    listingContractDate: text(row.ListingContractDate),
    // D154: the map pin; blanks, the 0 placeholder and out-of-range values are no location.
    latitude: soldCoordinate(row.Latitude, 90),
    longitude: soldCoordinate(row.Longitude, 180),
  };
}

function soldCoordinate(value: unknown, limit: number): number | null {
  const n = toNumberOrNull(value);
  return n == null || n === 0 || Math.abs(n) > limit ? null : n;
}

export function toSoldHomeDetails(row: RowDataPacket): SoldHomeDetails {
  return {
    ...toSoldHome(row),
    propertyType: text(row.PropertyType),
    state: text(row.StateOrProvince),
    purchaseContractDate: text(row.PurchaseContractDate),
    lotAcres: positive(row.LotSizeAcres),
    subdivision: text(row.SubdivisionName),
    highSchoolDistrict: text(row.HighSchoolDistrict),
    highSchool: text(row.HighSchool),
    middleSchool: text(row.MiddleOrJuniorSchool),
    latitude: toNumberOrNull(row.Latitude) || null,
    longitude: toNumberOrNull(row.Longitude) || null,
    mainLevelBedrooms: toNumberOrNull(row.MainLevelBedrooms),
    parkingTotal: toNumberOrNull(row.ParkingTotal),
    flags: {
      pool: soldFlag(row.PoolPrivateYN),
      view: soldFlag(row.ViewYN),
      fireplace: soldFlag(row.FireplaceYN),
      attachedGarage: soldFlag(row.AttachedGarageYN),
      newConstruction: soldFlag(row.NewConstructionYN),
      basement: soldFlag(row.BasementYN),
      waterfront: soldFlag(row.WaterfrontYN),
    },
    listAgent: personName(row.ListAgentFullName, row.ListAgentFirstName, row.ListAgentLastName),
    listOffice: text(row.ListOfficeName),
    buyerAgent: personName(null, row.BuyerAgentFirstName, row.BuyerAgentLastName),
    buyerOffice: text(row.BuyerOfficeName),
  };
}

/** WHERE conditions for a sold-homes search; every value is a bound parameter. */
export function soldConditions(filters: Partial<PropertyFilters>, window: MarketWindow, options: SoldSearchOptions = {}): { where: string; params: Array<string | number> } {
  // ClosePrice > 0: a sale with no price cannot be shown as "sold for $0".
  const conditions = ["PropertyType = 'Residential'", "ClosePrice > 0", "CloseDate >= ?", "CloseDate <= ?"];
  const params: Array<string | number> = [window.start, window.end];
  const add = (condition: string, ...values: Array<string | number>) => {
    conditions.push(condition);
    params.push(...values);
  };
  if (filters.city) add("City = ?", filters.city);
  if (filters.minPrice) add("ClosePrice >= ?", filters.minPrice);
  if (filters.maxPrice) add(filters.maxPriceExclusive ? "ClosePrice < ?" : "ClosePrice <= ?", filters.maxPrice);
  if (filters.beds) add("BedroomsTotal >= ?", filters.beds);
  if (filters.maxBeds) add("BedroomsTotal <= ?", filters.maxBeds);
  if (filters.baths) add("BathroomsTotalInteger >= ?", filters.baths);
  if (filters.sqft) add("LivingArea >= ?", filters.sqft);
  if (options.sqftRange) add("LivingArea BETWEEN ? AND ?", options.sqftRange[0], options.sqftRange[1]);
  if (filters.type) {
    const types = SOLD_TYPES[filters.type] ?? [filters.type];
    if (types.length) add(`PropertySubType IN (${types.map(() => "?").join(", ")})`, ...types);
    else conditions.push("1 = 0");
  }
  if (filters.pool) add("PoolPrivateYN = ?", "1");
  if (filters.view) add("ViewYN = ?", "1");
  if (filters.maxHoa != null) add("(AssociationFee IS NULL OR AssociationFee <= ?)", filters.maxHoa);
  if (filters.garage) add("(GarageSpaces > 0 OR AttachedGarageYN = ?)", "1");
  if (filters.stories != null) add("(Stories = ? OR (Stories IS NULL AND Levels = ?))", filters.stories, filters.stories === 1 ? "One" : filters.stories === 2 ? "Two" : "ThreeOrMore");
  if (filters.minLotSqft != null) add("LotSizeSquareFeet >= ?", filters.minLotSqft);
  if (filters.minYearBuilt != null) add("YearBuilt >= ?", filters.minYearBuilt);
  if (filters.maxYearBuilt != null) add("YearBuilt <= ?", filters.maxYearBuilt);
  if (filters.schoolDistrict) add("HighSchoolDistrict LIKE ?", likePattern(filters.schoolDistrict));
  if (filters.fireplace) add("FireplaceYN = ?", "1");
  if (filters.waterfront) add("WaterfrontYN = ?", "1");
  if (filters.basement) add("BasementYN = ?", "1");
  if (filters.newConstruction) add("NewConstructionYN = ?", "1");
  // maxDaysOnMarket is a listing-age filter ("listed in the last two weeks"); it has no meaning for a sale.
  const exclude = (options.excludeKeys ?? []).filter((k) => Number.isSafeInteger(k)).slice(0, MAX_PAGE_SIZE);
  if (exclude.length) add(`ListingKey NOT IN (${exclude.map(() => "?").join(", ")})`, ...exclude);
  return { where: conditions.join("\n      AND "), params };
}

/** Newest sales first, one row per ListingKey (the latest sale), at most 50 rows. */
export function buildSoldHomesQuery(filters: Partial<PropertyFilters>, window: MarketWindow, options: SoldSearchOptions = {}): BuiltQuery & { page: number; limit: number } {
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(options.limit ?? 5)));
  const { where, params } = soldConditions(filters, window, options);
  const sql = `SELECT ${CARD_COLUMNS} FROM (
    SELECT ${CARD_COLUMNS},
      ROW_NUMBER() OVER (PARTITION BY ListingKey ORDER BY CloseDate DESC) AS rn
    FROM california_sold
    WHERE ${where}
  ) latest
  WHERE rn = 1
  ORDER BY CloseDate DESC, ListingKey ASC
  LIMIT ? OFFSET ?`;
  return { sql, params: [...params, limit, (page - 1) * limit], page, limit };
}

export async function searchSoldHomes(filters: Partial<PropertyFilters>, window: MarketWindow, options: SoldSearchOptions = {}): Promise<SoldSearchResult> {
  const { sql, params, page, limit } = buildSoldHomesQuery(filters, window, options);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return { homes: rows.map(toSoldHome), page, limit };
}

export function buildSoldHomesByKeysQuery(keys: readonly number[], columns: "card" | "detail" = "card"): BuiltQuery {
  const safe = keys.filter((k) => Number.isSafeInteger(k)).slice(0, MAX_PAGE_SIZE);
  const cols = columns === "card" ? CARD_COLUMNS : DETAIL_COLUMNS;
  const sql = `SELECT ${cols} FROM (
    SELECT ${cols},
      ROW_NUMBER() OVER (PARTITION BY ListingKey ORDER BY CloseDate DESC) AS rn
    FROM california_sold
    WHERE ListingKey IN (${safe.map(() => "?").join(", ") || "NULL"}) AND ${REAL_CLOSE_DATE}
  ) latest
  WHERE rn = 1`;
  return { sql, params: [...safe] };
}

/** Sold homes for `sold:<key>` ids, in the order given; other ids are ignored. */
export async function getSoldHomesByIds(ids: readonly string[]): Promise<SoldHome[]> {
  const keys = ids.map(soldKeyOf).filter((k): k is number => k != null);
  if (!keys.length) return [];
  const { sql, params } = buildSoldHomesByKeysQuery(keys);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  const byId = new Map(rows.map((row) => [soldIdFor(Number(row.ListingKey)), toSoldHome(row)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** The full record of one sale (all requested columns), or null. */
export async function getSoldHomeDetails(id: string): Promise<SoldHomeDetails | null> {
  const key = soldKeyOf(id);
  if (key == null) return null;
  const { sql, params } = buildSoldHomesByKeysQuery([key], "detail");
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows[0] ? toSoldHomeDetails(rows[0]) : null;
}

export interface LastSale {
  closeDate: string;
  closePrice: number;
}

export function buildLastSalesQuery(listingIds: readonly string[]): BuiltQuery {
  const keys = listingIds.filter((id) => /^[1-9]\d{0,14}$/.test(id)).map(Number).slice(0, MAX_PAGE_SIZE);
  // One row per key (its latest sale), so the result holds at most as many rows as keys (≤ 50).
  return {
    sql: `SELECT ListingKey, CloseDate, ClosePrice FROM (
      SELECT ListingKey, CloseDate, ClosePrice,
        ROW_NUMBER() OVER (PARTITION BY ListingKey ORDER BY CloseDate DESC) AS rn
      FROM california_sold
      WHERE ListingKey IN (${keys.map(() => "?").join(", ") || "NULL"}) AND ClosePrice > 0 AND ${REAL_CLOSE_DATE}
    ) latest WHERE rn = 1 LIMIT ?`,
    params: [...keys, MAX_PAGE_SIZE],
  };
}

/** For active listings that sold before (13 in the sample): the latest sale, keyed by the active listing id. */
export async function getLastSales(listingIds: readonly string[]): Promise<Map<string, LastSale>> {
  const out = new Map<string, LastSale>();
  if (!listingIds.length) return out;
  const { sql, params } = buildLastSalesQuery(listingIds);
  if (params.length <= 1) return out;
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  for (const row of rows) {
    const id = String(row.ListingKey);
    if (!out.has(id)) out.set(id, { closeDate: String(row.CloseDate), closePrice: Number(row.ClosePrice) });
  }
  return out;
}
