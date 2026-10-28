import type { RowDataPacket } from "mysql2/promise";

import type { PropertyFilters } from "../nlu/property-filters.js";
import { getPool } from "./db.js";

export const DEFAULT_PAGE_SIZE = 10;
// Licensed MLS data: never return more than 50 rows from a single query.
export const MAX_PAGE_SIZE = 50;

// The sample dump stores amenity flags as "1"/"" rather than the documented
// "True"/"False", so both spellings are accepted.
const TRUE_FLAG_VALUES = ["True", "1"];

export interface SearchOptions {
  page?: number;
  limit?: number;
}

export interface ActiveListing {
  /** Absent or "active" for a listing for sale; "sold" for a closed sale shown as a home (see sold-homes.ts). */
  status?: "active" | "sold";
  listingId: string;
  displayId: string;
  address: string;
  city: string;
  zip: string | null;
  type: string | null;
  /** Asking price (L_SystemPrice), never a sale price. */
  price: number;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  /** Monthly HOA fee; null when the listing does not report one. */
  hoa: number | null;
  /** AssociationYN: false is a confirmed "no HOA"; true with hoa null means "fee not reported". */
  hasHoa: boolean | null;
  pool: boolean;
  view: boolean;
  /** GarageYN; null when not reported. */
  garage: boolean | null;
  stories: number | null;
  daysOnMarket: number | null;
  /** The list price before the last change, when the listing has had one. */
  previousPrice: number | null;
  priceChangedAt: string | null;
  onMarketDate: string | null;
  /** When this row was last refreshed from the MLS feed. */
  updatedAt: string | null;
  photoCount: number;
}

export interface ListingDetails extends ActiveListing {
  remarks: string | null;
  yearBuilt: number | null;
  /** The first photo URL from the feed, when it is an https link; feed links can expire. */
  photoUrl?: string | null;
}

export interface SearchResult {
  listings: ActiveListing[];
  page: number;
  limit: number;
}

export interface BuiltQuery {
  sql: string;
  params: Array<string | number>;
}

/** A LIKE pattern matching the text anywhere, with the wildcard characters in it escaped. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function normalizePaging({ page = 1, limit = DEFAULT_PAGE_SIZE }: SearchOptions) {
  const safePage = Math.max(1, Math.floor(page));
  const safeLimit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));
  return { page: safePage, limit: safeLimit, offset: (safePage - 1) * safeLimit };
}

export function buildActiveListingsQuery(
  filters: Partial<PropertyFilters>,
  options: SearchOptions = {},
): BuiltQuery & { page: number; limit: number } {
  const { page, limit, offset } = normalizePaging(options);

  let sql = `SELECT ${LISTING_COLUMNS}
    FROM rets_property WHERE L_Status = 'Active'`;
  const params: Array<string | number> = [];

  if (filters.city) {
    sql += " AND L_City = ?";
    params.push(filters.city);
  }
  if (filters.minPrice) {
    sql += " AND L_SystemPrice >= ?";
    params.push(filters.minPrice);
  }
  if (filters.maxPrice) {
    sql += filters.maxPriceExclusive ? " AND L_SystemPrice < ?" : " AND L_SystemPrice <= ?";
    params.push(filters.maxPrice);
  }
  if (filters.beds) {
    sql += " AND L_Keyword2 >= ?";
    params.push(filters.beds);
  }
  if (filters.maxBeds) {
    sql += " AND L_Keyword2 <= ?";
    params.push(filters.maxBeds);
  }
  if (filters.baths) {
    sql += " AND LM_Dec_3 >= ?";
    params.push(filters.baths);
  }
  if (filters.sqft) {
    sql += " AND LM_Int2_3 >= ?";
    params.push(filters.sqft);
  }
  if (filters.type) {
    sql += " AND L_Type_ = ?";
    params.push(filters.type);
  }
  if (filters.pool) {
    sql += " AND PoolPrivateYN IN (?, ?)";
    params.push(...TRUE_FLAG_VALUES);
  }
  if (filters.view) {
    sql += " AND ViewYN IN (?, ?)";
    params.push(...TRUE_FLAG_VALUES);
  }
  if (filters.maxHoa != null) {
    // Listings that report no HOA, or a fee within the cap, or no fee at all: the
    // reply separates "confirmed" from "not reported" rather than hiding the unknowns.
    sql += " AND (AssociationYN = 0 OR AssociationFee IS NULL OR AssociationFee <= ?)";
    params.push(filters.maxHoa);
  }
  if (filters.garage) {
    sql += " AND GarageYN = 1";
  }
  if (filters.maxDaysOnMarket != null) {
    sql += " AND DaysOnMarket <= ?";
    params.push(filters.maxDaysOnMarket);
  }
  if (filters.stories != null) {
    sql += " AND StoriesTotal = ?";
    params.push(filters.stories);
  }
  if (filters.minLotSqft != null) {
    sql += " AND LotSizeSquareFeet >= ?";
    params.push(filters.minLotSqft);
  }
  if (filters.minYearBuilt != null) {
    sql += " AND YearBuilt >= ?";
    params.push(filters.minYearBuilt);
  }
  if (filters.maxYearBuilt != null) {
    sql += " AND YearBuilt <= ?";
    params.push(filters.maxYearBuilt);
  }
  if (filters.schoolDistrict) {
    sql += " AND HighSchoolDistrict LIKE ?";
    params.push(likePattern(filters.schoolDistrict));
  }
  if (filters.fireplace) {
    sql += " AND FireplaceYN IN (?, ?)";
    params.push(...TRUE_FLAG_VALUES);
  }
  if (filters.newConstruction) {
    sql += " AND NewConstructionYN IN (?, ?)";
    params.push(...TRUE_FLAG_VALUES);
  }
  // waterfront and basement: the active feed has no such columns; the search agent says so.

  sql += " ORDER BY L_SystemPrice ASC, id ASC LIMIT ? OFFSET ?";
  params.push(limit, offset);

  return { sql, params, page, limit };
}

function parsePhotos(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  try {
    const photos: unknown = JSON.parse(raw);
    return Array.isArray(photos) ? photos.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

function countPhotos(raw: unknown): number {
  return parsePhotos(raw).length;
}

/** The first https photo URL, or null; other schemes are never passed through. */
export function firstPhotoUrl(raw: unknown): string | null {
  const first = parsePhotos(raw).find((p) => /^https:\/\/[^\s"'<>]+$/i.test(p));
  return first ?? null;
}

export function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  return null;
}

function toFlag(value: unknown): boolean | null {
  if (value === null || value === undefined || value === "") return null;
  return value === 1 || value === "1" || value === true || value === "True";
}

const LISTING_COLUMNS = `L_ListingID, L_DisplayId, L_Address, L_City, L_Zip, L_Type_,
    L_SystemPrice, L_Keyword2, LM_Dec_3, LM_Int2_3, AssociationFee, AssociationYN,
    PoolPrivateYN, ViewYN, GarageYN, StoriesTotal, DaysOnMarket, PreviousListPrice,
    PriceChangeTimestamp, OnMarketDate, up_date, L_Photos`;

function toListing(row: RowDataPacket): ActiveListing {
  const previous = toNumberOrNull(row.PreviousListPrice);
  return {
    listingId: String(row.L_ListingID),
    displayId: String(row.L_DisplayId),
    address: String(row.L_Address ?? ""),
    city: String(row.L_City ?? ""),
    zip: row.L_Zip ?? null,
    type: row.L_Type_ ?? null,
    price: Number(row.L_SystemPrice),
    beds: toNumberOrNull(row.L_Keyword2),
    baths: toNumberOrNull(row.LM_Dec_3),
    sqft: toNumberOrNull(row.LM_Int2_3),
    hoa: toNumberOrNull(row.AssociationFee),
    hasHoa: toFlag(row.AssociationYN),
    pool: TRUE_FLAG_VALUES.includes(row.PoolPrivateYN),
    view: TRUE_FLAG_VALUES.includes(row.ViewYN),
    garage: toFlag(row.GarageYN),
    stories: toNumberOrNull(row.StoriesTotal),
    daysOnMarket: toNumberOrNull(row.DaysOnMarket),
    previousPrice: previous && previous > 0 ? previous : null,
    priceChangedAt: toIsoDate(row.PriceChangeTimestamp),
    onMarketDate: toIsoDate(row.OnMarketDate),
    updatedAt: toIsoDate(row.up_date),
    photoCount: countPhotos(row.L_Photos),
  };
}

let cachedAsOf: string | null = null;

/** The latest refresh date in the active-listings table, for "as of" lines. */
export async function getListingsAsOf(): Promise<string | null> {
  if (cachedAsOf) return cachedAsOf;
  const [rows] = await getPool().query<RowDataPacket[]>("SELECT MAX(up_date) AS as_of FROM rets_property WHERE L_Status = 'Active'");
  cachedAsOf = toIsoDate(rows[0]?.as_of);
  return cachedAsOf;
}

export async function searchActiveListings(
  filters: Partial<PropertyFilters>,
  options: SearchOptions = {},
): Promise<SearchResult> {
  const { sql, params, page, limit } = buildActiveListingsQuery(filters, options);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return { listings: rows.map(toListing), page, limit };
}

export function buildActiveListingsByIdsQuery(listingIds: readonly string[]): BuiltQuery {
  const ids = listingIds.slice(0, MAX_PAGE_SIZE);
  const sql = `SELECT ${LISTING_COLUMNS}
    FROM rets_property WHERE L_Status = 'Active'
      AND L_ListingID IN (${ids.map(() => "?").join(", ") || "NULL"})`;
  return { sql, params: [...ids] };
}

/** Active listings for the given IDs, in the order the IDs were given. */
export async function getActiveListingsByIds(listingIds: readonly string[]): Promise<ActiveListing[]> {
  if (listingIds.length === 0) return [];
  const { sql, params } = buildActiveListingsByIdsQuery(listingIds);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  const byId = new Map(rows.map((row) => [String(row.L_ListingID), toListing(row)]));
  return listingIds.flatMap((id) => byId.get(id) ?? []);
}

export function buildListingDetailsQuery(listingId: string): BuiltQuery {
  return {
    sql: `SELECT ${LISTING_COLUMNS}, L_Remarks, YearBuilt
    FROM rets_property WHERE L_Status = 'Active' AND L_ListingID = ? LIMIT 1`,
    params: [listingId],
  };
}

/** One active listing with its description, or null when it is no longer active. */
export async function getListingDetails(listingId: string): Promise<ListingDetails | null> {
  const { sql, params } = buildListingDetailsQuery(listingId);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  const row = rows[0];
  if (!row) return null;
  return {
    ...toListing(row),
    remarks: typeof row.L_Remarks === "string" && row.L_Remarks.trim() ? row.L_Remarks.trim() : null,
    yearBuilt: toNumberOrNull(row.YearBuilt),
    photoUrl: firstPhotoUrl(row.L_Photos),
  };
}

/** How many active listings the feed has statewide and in one city (the coverage check before a sold-homes pivot). */
export interface ListingCoverage {
  city: string | null;
  inCity: number;
  statewide: number;
}

export function buildCoverageQuery(city: string | null): BuiltQuery {
  return {
    sql: "SELECT COUNT(*) AS statewide, COALESCE(SUM(L_City = ?), 0) AS in_city FROM rets_property WHERE L_Status = 'Active'",
    params: [city ?? ""],
  };
}

export async function countActiveListings(city: string | null): Promise<ListingCoverage> {
  const { sql, params } = buildCoverageQuery(city);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return { city, inCity: city ? Number(rows[0]?.in_city ?? 0) : 0, statewide: Number(rows[0]?.statewide ?? 0) };
}

export interface CityListingCount {
  city: string;
  count: number;
  minPrice: number;
  maxPrice: number;
}

/** Cities that have active listings matching the filters, busiest first ("which cities have homes under $3M?"). */
export function buildCityDiscoveryQuery(filters: Partial<PropertyFilters>, limit = 10): BuiltQuery {
  const { sql: base, params } = buildActiveListingsQuery({ ...filters, city: null }, { page: 1, limit: MAX_PAGE_SIZE });
  // Reuse the WHERE clause of the listing query; swap the projection and the paging.
  const where = base.slice(base.indexOf("WHERE"), base.indexOf(" ORDER BY"));
  const sql = `SELECT L_City AS city, COUNT(*) AS n, MIN(L_SystemPrice) AS min_price, MAX(L_SystemPrice) AS max_price
    FROM rets_property ${where}
    GROUP BY L_City ORDER BY n DESC, min_price ASC LIMIT ?`;
  return { sql, params: [...params.slice(0, -2), Math.min(25, Math.max(1, limit))] };
}

export async function listCitiesWithListings(filters: Partial<PropertyFilters>, limit = 10): Promise<CityListingCount[]> {
  const { sql, params } = buildCityDiscoveryQuery(filters, limit);
  const [rows] = await getPool().query<RowDataPacket[]>(sql, params);
  return rows.map((r) => ({ city: String(r.city), count: Number(r.n), minPrice: Number(r.min_price), maxPrice: Number(r.max_price) }));
}
