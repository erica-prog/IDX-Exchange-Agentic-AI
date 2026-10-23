import { WHATSAPP_MAX_CARDS } from "../channels/whatsapp/format.js";
import type { ActiveListing, ListingDetails } from "../data/listings.js";
import type { SoldComp } from "../data/sold.js";

export { WHATSAPP_MAX_CARDS };

const TYPE_LABELS: Record<string, string> = {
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
    `${type} | ${plural(listing.photoCount, "photo")}` +
      (listing.daysOnMarket != null ? ` | ${listing.daysOnMarket} days on market` : ""),
    ...(extras.length ? [extras.join(" | ")] : []),
    `MLS# ${listing.displayId}`,
  ].join("\n");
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

/** Every listing reply names its source, what the prices are, and when the data was refreshed. */
export function listingsSourceLine(asOf: string | null): string {
  return `Source: MLS listing feed, asking prices; listings were active as of ${asOf ? formatDateLabel(asOf) : "the last feed update"} (a snapshot, so availability may have changed).`;
}

/** Cards numbered #1..#5 within the page, which is what "#2" refers to. */
export function formatListingsForWhatsApp(listings: ActiveListing[], options: { numbered?: boolean; start?: number } = {}): string {
  const numbered = options.numbered ?? true;
  const start = options.start ?? 1;
  return listings
    .slice(0, WHATSAPP_MAX_CARDS)
    .map((l, i) => (numbered ? `#${start + i} ${formatPropertyCard(l)}` : formatPropertyCard(l)))
    .join("\n\n");
}

export function formatSoldComp(comp: SoldComp): string {
  const size = comp.livingArea ? ` | ${comp.livingArea.toLocaleString("en-US")} sqft` : "";
  const ppsf = comp.pricePerSqft ? ` | ${money(comp.pricePerSqft)}/sqft` : "";
  return `${comp.closeDate}: ${comp.address ?? "Address withheld"} sold for ${money(comp.closePrice)}${size}${ppsf}`;
}

/** A fuller card for one listing the user pointed at. */
export function formatListingDetails(listing: ListingDetails, position?: number): string {
  const remarks = listing.remarks
    ? listing.remarks.length > 600
      ? `${listing.remarks.slice(0, 597).trimEnd()}...`
      : listing.remarks
    : "No description from the listing agent.";
  const facts = [
    listing.yearBuilt ? `Built ${listing.yearBuilt}` : null,
    listing.onMarketDate ? `On the market since ${formatDateLabel(listing.onMarketDate)}` : null,
    listing.previousPrice && listing.previousPrice !== listing.price
      ? `Price ${listing.previousPrice > listing.price ? "reduced" : "raised"} from ${money(listing.previousPrice)}${listing.priceChangedAt ? ` on ${formatDateLabel(listing.priceChangedAt)}` : ""}`
      : "No price change recorded",
    listing.garage === null ? "Garage: not reported" : null,
    listing.hasHoa === true && listing.hoa == null ? "HOA fee: not reported (verify with the agent)" : null,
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
    "",
    'Say "more like this" for similar homes, "can I offer less?" for the negotiating picture, or "how\'s the market there" for the numbers.',
  ].join("\n");
}
