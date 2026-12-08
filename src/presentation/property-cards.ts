import { WHATSAPP_MAX_CARDS } from "../channels/whatsapp/format.js";
import { followUp, type FollowUp, type ReplyAction } from "./follow-up.js";
import type { DetailAsk } from "./result-page.js";
import type { ActiveListing, ListingDetails } from "../data/listings.js";
import { isSoldHome, type LastSale, type SoldHome, type SoldHomeDetails } from "../data/sold-homes.js";
import type { SoldComp } from "../data/sold.js";

export { WHATSAPP_MAX_CARDS };

export const TYPE_LABELS: Record<string, string> = {
  SingleFamilyResidence: "Single family",
  Condominium: "Condo",
  Townhouse: "Townhouse",
  ManufacturedOnLand: "Manufactured",
  Cabin: "Cabin",
};

function money(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function formatPropertyCard(listing: ActiveListing): string {
  if (isSoldHome(listing)) return formatSoldHomeCard(listing);
  const beds = listing.beds ?? "?";
  const baths = listing.baths ?? "?";
  const sqft = listing.sqft ? `${listing.sqft.toLocaleString("en-US")} sqft` : "sqft n/a";
  const type = listing.type ? TYPE_LABELS[listing.type] ?? listing.type : "Property";
  const extras = [
    listing.pool ? "Pool" : null,
    listing.view ? "View" : null,
    listing.garage ? "Garage" : null,
    listing.stories === 1 ? "Single story" : null,
    hoaLabel(listing),
    listing.previousPrice && listing.previousPrice > listing.price ? `Reduced from ${money(listing.previousPrice)}` : null,
  ].filter(Boolean);

  return [
    `*${listing.address || "Address not provided"}, ${listing.city}*`,
    `${money(listing.price)} | ${beds}bd/${baths}ba | ${sqft}`,
    `${type} | ${plural(listing.photoCount, "photo")}` + (domShort(listing) ? ` | ${domShort(listing)}` : ""),
    ...(extras.length ? [extras.join(" | ")] : []),
    `MLS# ${listing.displayId}`,
  ].join("\n");
}

type DomFields = Pick<ActiveListing, "daysOnMarket" | "onMarketDate" | "updatedAt"> & { cumulativeDaysOnMarket?: number | null };

/**
 * D65: the feed's day count is a snapshot taken when the row was last refreshed, not a count to today. The
 * total across relistings is used when it is higher; a count of 0 on a row refreshed after the listing date
 * is a reset, not a fact, and is not printed.
 */
export function listingDays(listing: DomFields): { days: number; acrossRelistings: boolean } | null {
  const dom = listing.daysOnMarket;
  const total = listing.cumulativeDaysOnMarket ?? null;
  if (total != null && total > (dom ?? 0)) return { days: total, acrossRelistings: true };
  const reset = (dom == null || dom === 0) && listing.onMarketDate != null && listing.updatedAt != null && listing.updatedAt > listing.onMarketDate;
  if (dom == null || reset) return null;
  return { days: dom, acrossRelistings: false };
}

/** "245 days on market as of Feb 26, 2026" for a card. */
export function domShort(listing: DomFields): string | null {
  const d = listingDays(listing);
  if (!d) return null;
  const asOf = formatDateLabel(listing.updatedAt);
  return `${d.days} days on market${d.acrossRelistings ? " across relistings" : ""}${asOf ? ` as of ${asOf}` : ""}`;
}

/** The full sentence for details and offer advice. */
export function domSentence(listing: DomFields): string | null {
  const d = listingDays(listing);
  const listed = formatDateLabel(listing.onMarketDate);
  const asOf = formatDateLabel(listing.updatedAt);
  if (!d) {
    if (!listed) return null;
    return listing.daysOnMarket == null ? `Listed ${listed}; the feed reports no day count.` : `Listed ${listed}; the feed's day count was reset, so I can't say how long it has been for sale.`;
  }
  return `The feed counted ${d.days} days on market${d.acrossRelistings ? " across relistings" : ""}${asOf ? ` as of ${asOf}` : ""}${listed ? ` (listed ${listed})` : ""}; I can't confirm it is still listed.`;
}

/** "No HOA" is a confirmed fact; "HOA: fee not reported" is missing data, not a no. */
export function hoaLabel(listing: Pick<ActiveListing, "hoa" | "hasHoa">): string | null {
  if (listing.hasHoa === false) return "No HOA";
  if (listing.hoa != null && listing.hoa > 0) return `HOA ${money(listing.hoa)}/mo`;
  if (listing.hasHoa === true) return "HOA: fee not reported";
  return null;
}

export function formatDateLabel(iso: string | null): string | null {
  if (!iso) return null;
  const [year, month, day] = iso.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${names[Number(month) - 1] ?? month} ${Number(day)}, ${year}`;
}

/** "22085 Manarola Way, Walnut", or "MLS# 1118319581, Hemet" when the feed gives no street address. */
export function homeLabel(home: { address: string; displayId: string; city: string }): string {
  return `${home.address || `MLS# ${home.displayId}`}, ${home.city}`;
}

/** Every listing reply names its source, what the prices are, and when the data was refreshed. */
export function listingsSourceLine(asOf: string | null): string {
  return `Source: MLS listing feed, asking prices; listings were active as of ${asOf ? formatDateLabel(asOf) : "the last feed update"} (a snapshot, so availability may have changed).`;
}

/**
 * Cards numbered #1..#5 within the page, which is what "#2" refers to.
 * `notes` adds one line under a card by listing id (the sold/active cross-links).
 */
export function formatListingsForWhatsApp(listings: ActiveListing[], options: { numbered?: boolean; start?: number; notes?: ReadonlyMap<string, string> } = {}): string {
  const numbered = options.numbered ?? true;
  const start = options.start ?? 1;
  return listings
    .slice(0, WHATSAPP_MAX_CARDS)
    .map((l, i) => {
      const card = numbered ? `#${start + i} ${formatPropertyCard(l)}` : formatPropertyCard(l);
      const note = options.notes?.get(l.listingId);
      return note ? `${card}\n${note}` : card;
    })
    .join("\n\n");
}

// ---------------------------------------------------------------------------
// Sold homes (ADR-0007): the sale leads every card, so a sold home never reads as one for sale.
// ---------------------------------------------------------------------------

export function percentOfList(closePrice: number, listPrice: number | null): string | null {
  return listPrice ? `${((closePrice / listPrice) * 100).toFixed(1).replace(/\.0$/, "")}%` : null;
}

function shareOfList(closePrice: number, listPrice: number | null): string | null {
  const pct = percentOfList(closePrice, listPrice);
  return pct ? `${pct} of final list` : null;
}

export function formatSoldHomeCard(home: SoldHome): string {
  const beds = home.beds ?? "?";
  const baths = home.baths ?? "?";
  const sqft = home.sqft ? `${home.sqft.toLocaleString("en-US")} sqft` : "sqft n/a";
  const type = home.type ? TYPE_LABELS[home.type] ?? home.type : "Home";
  const share = shareOfList(home.closePrice, home.listPrice);
  const extras = [
    home.pool ? "Pool" : null,
    home.view ? "View" : null,
    home.garage ? "Garage" : null,
    home.hoa != null && home.hoa > 0 ? `HOA ${money(home.hoa)}/mo` : null,
    home.yearBuilt ? `Built ${home.yearBuilt}` : null,
  ].filter(Boolean);
  return [
    `*${home.address || "Address not provided"}, ${home.city}*`,
    `Sold ${formatDateLabel(home.closeDate) ?? home.closeDate} for ${money(home.closePrice)}${home.listPrice ? ` (listed at ${money(home.listPrice)}${share ? `, ${share}` : ""})` : ""}`,
    `${beds}bd/${baths}ba | ${sqft} | ${type}${home.daysOnMarket != null ? ` | ${home.daysOnMarket} days on market` : ""}`,
    ...(extras.length ? [extras.join(" | ")] : []),
  ].join("\n");
}

export function yesNo(value: boolean | null): string {
  return value == null ? "not reported" : value ? "yes" : "no";
}

/**
 * A lot area worth stating: none over one square mile (640 acres). The feed has rows where acreage was keyed into the
 * square-feet field (a 950 sq ft cabin on "18,490 acres"); leaving such a lot out says nothing false (Issues-2 D171).
 */
export const MAX_LOT_SQFT = 640 * 43_560;
export function plausibleLot(sqft: number | null | undefined): number | null {
  return sqft != null && sqft > 0 && sqft <= MAX_LOT_SQFT ? sqft : null;
}

/** "3,195 sq ft (0.07 acres)": a lot as the detail rows show it, or null when there is none worth stating. */
export function lotSize(sqft: number | null | undefined, given: number | null | undefined, unit = "sq ft"): string | null {
  const lot = plausibleLot(sqft);
  if (!lot) return null;
  const a = acres(lot, given ?? null);
  return `${lot.toLocaleString("en-US")} ${unit}${a ? ` (${a})` : ""}`;
}

export function acres(sqft: number | null, given: number | null): string | null {
  const value = given ?? (sqft ? sqft / 43_560 : null);
  return value ? `${value >= 10 ? Math.round(value) : value.toFixed(2).replace(/0$/, "")} acres` : null;
}

/** A maps link from the sale's coordinates (feed data, never user text). */
export function mapLink(latitude: number | null, longitude: number | null): string | null {
  if (latitude == null || longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}

export const LEVEL_LABELS: Record<string, string> = { One: "one level", Two: "two levels", ThreeOrMore: "three or more levels", MultiSplit: "split level", "One,Two": "one and two levels" };

/**
 * The grouped details card for a sale (D11-A): Sale, Home, Location, Representation.
 * Blank fields are omitted. Pool and view always show yes, no, or not reported; the rarer
 * flags (fireplace, new construction, basement, waterfront) show only when recorded.
 */
export function formatSoldHomeDetails(home: SoldHomeDetails, position?: number, relisted?: ActiveListing | null): string {
  const date = (iso: string | null) => (iso ? formatDateLabel(iso.slice(0, 10)) ?? iso : null);
  const pct = percentOfList(home.closePrice, home.listPrice);
  const dates = [home.listingContractDate ? `Listed ${date(home.listingContractDate)}` : null, home.purchaseContractDate ? `in contract ${date(home.purchaseContractDate)}` : null].filter(Boolean).join(", ");
  const sale = [
    `Sold ${date(home.closeDate)} for ${money(home.closePrice)}${home.listPrice ? `, ${pct} of the ${money(home.listPrice)} final list price` : ""}.`,
    home.originalListPrice && home.listPrice && home.originalListPrice !== home.listPrice ? `Originally listed at ${money(home.originalListPrice)}.` : null,
    dates ? `${dates}.` : null,
    home.daysOnMarket != null ? `${home.daysOnMarket} days on market.` : null,
  ].filter(Boolean).join(" ");
  const size = [
    home.beds != null ? `${home.beds} beds${home.mainLevelBedrooms ? ` (${home.mainLevelBedrooms} on the main level)` : ""}` : null,
    home.baths != null ? `${home.baths} baths` : null,
    home.sqft ? `${home.sqft.toLocaleString("en-US")} sqft` : null,
  ].filter(Boolean).join(", ");
  const lot = plausibleLot(home.lotSqft) ? `on a ${home.lotSqft!.toLocaleString("en-US")} sqft lot (${acres(home.lotSqft, home.lotAcres)})` : null;
  const garage = home.garageSpaces != null && home.garageSpaces > 0
    ? `${home.garageSpaces}-car garage${home.flags.attachedGarage ? " (attached)" : ""}`
    : home.flags.attachedGarage === true ? "attached garage" : null;
  const optionalFlags = [
    home.flags.fireplace != null ? `**Fireplace:** ${yesNo(home.flags.fireplace)}` : null,
    home.flags.newConstruction != null ? `**New construction:** ${yesNo(home.flags.newConstruction)}` : null,
    home.flags.basement != null ? `**Basement:** ${yesNo(home.flags.basement)}` : null,
    home.flags.waterfront != null ? `**Waterfront:** ${yesNo(home.flags.waterfront)}` : null,
  ];
  const homeLine = [
    [size, lot].filter(Boolean).join(" ") || null,
    [home.type ? TYPE_LABELS[home.type] ?? home.type : null, home.yearBuilt ? `built ${home.yearBuilt}` : null, home.levels ? LEVEL_LABELS[home.levels] ?? home.levels : home.stories ? `${home.stories} ${home.stories === 1 ? "story" : "stories"}` : null].filter(Boolean).join(", ") || null,
    garage,
    home.parkingTotal ? `${home.parkingTotal} parking spaces` : null,
    `**Pool:** ${yesNo(home.flags.pool)}`,
    `**View:** ${yesNo(home.flags.view)}`,
    ...optionalFlags,
    // One bold label for every HOA case, like Pool and View; $0 and "not reported" stay distinct.
    home.hoa != null ? (home.hoa > 0 ? `**HOA fee:** ${money(home.hoa)}/mo` : "**HOA fee:** reported as $0") : "**HOA fee:** not reported",
  ].filter(Boolean).join(". ");
  const location = [
    `${home.city}${home.state ? `, ${home.state}` : ""}${home.zip ? ` ${home.zip}` : ""}`,
    home.subdivision ? `**Subdivision:** ${home.subdivision}` : null,
    home.highSchoolDistrict ? `**School district:** ${home.highSchoolDistrict}` : null,
    home.highSchool ? `**High school:** ${home.highSchool}` : null,
    home.middleSchool ? `**Middle school:** ${home.middleSchool}` : null,
  ].filter(Boolean).join(". ");
  const map = mapLink(home.latitude, home.longitude);
  const listed = [home.listAgent, home.listOffice ? `(${home.listOffice})` : null].filter(Boolean).join(" ");
  const bought = [home.buyerAgent, home.buyerOffice ? `(${home.buyerOffice})` : null].filter(Boolean).join(" ");
  const representation = [listed ? `Listed by ${listed}` : null, bought ? `Buyer represented by ${bought}` : null].filter(Boolean).join(". ");
  const header = position ? `#${position} ` : "";
  return [
    `**${header}${home.address || "Address not provided"}, ${home.city}** (sold, not for sale)`,
    "",
    `* **Sale:** ${sale}`,
    `* **Home:** ${homeLine}.`,
    `* **Location:** ${location}.`,
    ...(map ? [`* **Map:** [View on Google Maps](${map})`] : []),
    ...(representation ? [`* **Representation:** ${representation}.`] : []),
    ...(relisted ? ["", relistedNote(home, relisted)] : []),
  ].join("\n");
}

/** What an opened sale invites (D139): a closing line on WhatsApp, buttons on the web. */
export const SOLD_DETAIL_FOLLOW_UP = followUp('Say **"more like this"** for homes for sale like it, **"similar sales"** for what homes like it sold for, or **"how\'s the market there"** for the numbers.', [
  { label: "Homes for sale like it", message: "more like this" },
  { label: "Similar sales", message: "similar sales" },
  { label: "Market summary", message: "how's the market there" },
]);

/** The home a details reply is about: its ID, its street (or MLS number) and its city. */
export interface DetailSubject {
  listingId: string;
  address: string;
  displayId: string | number;
  city: string;
}

/**
 * Issues-3 D198 (AC-I5): the buttons on one home's details name the home and carry its ID, so the bubble shows the home
 * and the ask reaches it whatever the conversation has moved to. The closing line WhatsApp shows is unchanged.
 */
export function boundDetailFollowUp(base: FollowUp, home: DetailSubject, status: "Active" | "Sold", asks: ReadonlyArray<readonly [DetailAsk, (street: string) => string]>): FollowUp {
  const street = home.address || `MLS# ${home.displayId}`;
  const actions = asks.flatMap(([ask, name]): ReplyAction[] => {
    if (ask === "market" && !home.city) return [];
    const label = ask === "market" ? `${home.city} market summary` : name(street);
    return [{ label, message: label, resultAction: { kind: "homeAsk", ask, home: home.listingId, status } }];
  });
  return { ...base, actions };
}

/** An active listing's details: More like it, Can I offer less on it, its city's market summary. */
export function activeDetailFollowUp(home: DetailSubject): FollowUp {
  return boundDetailFollowUp(DETAIL_FOLLOW_UP, home, "Active", [["similar", (s) => `More like ${s}`], ["negotiate", (s) => `Can I offer less on ${s}?`], ["market", () => ""]]);
}

/** A sale's details: homes for sale like it, sales like it, its city's market summary. */
export function soldDetailFollowUp(home: DetailSubject): FollowUp {
  return boundDetailFollowUp(SOLD_DETAIL_FOLLOW_UP, home, "Sold", [["similar", (s) => `Homes for sale like ${s}`], ["sales", (s) => `Sales like ${s}`], ["market", () => ""]]);
}

/** Every sold-homes reply names the data, the price kind, and the period. */
export function soldSourceLine(dataThrough: string, windowLabel: string): string {
  return `Source: MLS closed sales (sale prices, not asking prices), ${windowLabel}; data through ${formatDateLabel(dataThrough) ?? dataThrough}. These homes sold; they are not for sale.`;
}

/**
 * A sale recorded for an active listing. When the sale closed after the listing went on the
 * market, it is this listing's own closing and the feed simply predates it; only an older sale
 * is an earlier sale of the same home.
 */
/**
 * The status rule every surface applies (cards, details, buying, negotiation, both emails): a sale recorded on or after
 * the day a listing went on the market is that listing's own closing, so the listing is history, not a home for sale.
 * A newer listing of the same home would carry a later on-market date and would not match.
 */
export function closedAfterListing(sale: LastSale | null | undefined, listing: Pick<ActiveListing, "onMarketDate">): sale is LastSale {
  return sale != null && listing.onMarketDate != null && sale.closeDate >= listing.onMarketDate;
}

export function lastSaleNote(sale: LastSale, listing: Pick<ActiveListing, "onMarketDate" | "updatedAt">): string {
  const date = formatDateLabel(sale.closeDate) ?? sale.closeDate;
  if (closedAfterListing(sale as LastSale | null, listing)) {
    return `Sold ${date} for ${money(sale.closePrice)} (sale price), after this listing went on the market. The listing is historical: its asking price is an old one, and I can't confirm a newer listing.`;
  }
  return `Last sold ${date} for ${money(sale.closePrice)} (sale price), before this listing.`;
}

/** The mirror note under a sold card whose home is in the listing feed. */
export function relistedNote(home: Pick<SoldHome, "closeDate">, active: Pick<ActiveListing, "price" | "onMarketDate" | "updatedAt">): string {
  if (active.onMarketDate && home.closeDate >= active.onMarketDate) {
    return `Still in the listing feed at ${money(active.price)} asking, but the feed${active.updatedAt ? ` (${formatDateLabel(active.updatedAt)})` : ""} predates this sale; it may no longer be available.`;
  }
  return `Listed again: asking ${money(active.price)} in the current feed.`;
}

export function formatSoldComp(comp: SoldComp): string {
  const size = comp.livingArea ? ` | ${comp.livingArea.toLocaleString("en-US")} sqft` : "";
  const ppsf = comp.pricePerSqft ? ` | ${money(comp.pricePerSqft)}/sqft` : "";
  return `${comp.closeDate}: ${comp.address ?? "Address withheld"} sold for ${money(comp.closePrice)}${size}${ppsf}`;
}

/** The original remarks and a short preview; the full text is never rewritten. */
export function listingDescription(listing: Pick<ListingDetails, "remarks">): { preview: string; full: string } | undefined {
  const full = listing.remarks;
  if (!full) return undefined;
  const start = full.slice(0, 597);
  const preview = full.length > 600
    ? `${(/\s/.test(full[597] ?? "") ? start : start.replace(/\s+\S*$/, "")).trimEnd()}...`
    : full;
  return { preview, full };
}

/** A fuller card for one listing the user pointed at. */
export function formatListingDetails(listing: ListingDetails, position?: number, lastSale?: LastSale | null): string {
  const remarks = listingDescription(listing)?.preview ?? "No description from the listing agent.";
  const lot = lotSize(listing.lotSqft, listing.lotAcres, "sqft");
  const agent = [listing.listAgent, listing.listOffice ? `(${listing.listOffice})` : null].filter(Boolean).join(" ");
  // Issues-2 D171: the same facts as the detail view. A blank fireplace or new-construction flag is left out, never "no".
  const facts = [
    [listing.yearBuilt ? `Built ${listing.yearBuilt}` : null, listing.newConstruction ? "New construction" : null].filter(Boolean).join(", ") || null,
    listing.mainLevelBedrooms && listing.beds ? `${listing.mainLevelBedrooms} of ${listing.beds} bedrooms on the main level` : null,
    listing.fireplace ? "Fireplace: yes" : null,
    lot ? `Lot: ${lot}` : null,
    listing.subdivision ? `Subdivision: ${listing.subdivision}` : null,
    listing.highSchoolDistrict ? `School district: ${listing.highSchoolDistrict}` : null,
    listing.onMarketDate ? `On the market since ${formatDateLabel(listing.onMarketDate)}` : null,
    listing.previousPrice && listing.previousPrice !== listing.price
      ? `Price ${listing.previousPrice > listing.price ? "reduced" : "raised"} from ${money(listing.previousPrice)} (${listing.previousPrice > listing.price ? "down" : "up"} ${money(Math.abs(listing.previousPrice - listing.price))})${listing.priceChangedAt ? ` on ${formatDateLabel(listing.priceChangedAt)}` : ""}`
      : "No price change recorded",
    listing.garage === null ? "Garage: not reported" : null,
    listing.hasHoa === true && listing.hoa == null ? "HOA fee: not reported (verify with the agent)" : null,
    lastSale ? lastSaleNote(lastSale, listing) : null,
    agent ? `Listed by ${agent}` : null,
    listing.photoUrl
      ? `Photo (1 of ${listing.photoCount}, from the MLS feed; links can expire): ${listing.photoUrl}`
      : listing.photoCount > 0
        ? `${plural(listing.photoCount, "photo")} available through the listing agent`
        : null,
  ].filter((f): f is string => Boolean(f));
  const header = position ? `#${position} ` : "";
  return [
    `${header}${formatPropertyCard(listing)}`,
    ...facts,
    "",
    remarks,
  ].join("\n");
}

/** What an open active listing invites (D139): a closing line on WhatsApp, buttons on the web. */
export const DETAIL_FOLLOW_UP = followUp('Say "more like this" for similar homes, "can I offer less?" for the negotiating picture, or "how\'s the market there" for the numbers.', [
  { label: "More like this", message: "more like this" },
  { label: "Can I offer less?", message: "can I offer less?" },
  { label: "Market summary", message: "how's the market there" },
]);
