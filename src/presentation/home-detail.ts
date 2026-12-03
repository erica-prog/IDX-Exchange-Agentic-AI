// The home detail view (plan chat-ux-refresh, D156, AC-W17): one home, sold or for sale, as the detail prototype
// groups it. Built from the same record as the details text (formatSoldHomeDetails, formatListingDetails), with the
// same labels, so every figure here is one the text also states. Agent names and offices come from the closed
// record; no contact detail is ever included (D56). KPI comparisons with city figures are left out (D156).

import { homeKindOf } from "./home-kind.js";
import type { HomeDetailView, MarketKpi } from "./reply-view.js";
import type { ListingDetails } from "../data/listings.js";
import type { LastSale, SoldHomeDetails } from "../data/sold-homes.js";
import { money } from "./market-summary.js";
import { acres, formatDateLabel, LEVEL_LABELS, percentOfList, relistedNote, TYPE_LABELS, yesNo } from "./property-cards.js";
import type { ActiveListing } from "../data/listings.js";

const day = (iso: string | null | undefined) => (iso ? formatDateLabel(iso.slice(0, 10)) ?? iso.slice(0, 10) : null);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

type Row = { label: string; value: string };
const rows = (pairs: Array<[string, string | null | undefined | false]>): Row[] =>
  pairs.filter((p): p is [string, string] => typeof p[1] === "string" && p[1].length > 0).map(([label, value]) => ({ label, value }));

function validLocation(lat: number | null | undefined, lng: number | null | undefined): { lat: number; lng: number } | undefined {
  return lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
    ? { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }
    : undefined;
}

function ppsf(price: number, sqft: number | null): MarketKpi | null {
  return sqft ? { label: "Price / sq ft", value: `${money(Math.round(price / sqft))}`, detail: "This home's price ÷ its living area" } : null;
}

/** A sold home: sale price, share of list, days on market and price per sq ft; the sale timeline; specs; location; representation. */
export function soldDetailView(home: SoldHomeDetails, relisted?: ActiveListing | null): HomeDetailView {
  const pct = percentOfList(home.closePrice, home.listPrice);
  const over = home.listPrice ? home.closePrice - home.listPrice : null;
  const kpis = [
    { label: "Sale price", value: money(home.closePrice), detail: `Closed ${day(home.closeDate)}` },
    pct && home.listPrice
      ? { label: "Final list price", value: money(home.listPrice), detail: `Sold for ${pct} of final list price (${over ? (over > 0 ? "+" : "−") : ""}${money(Math.abs(over ?? 0))})` }
      : null,
    home.daysOnMarket != null ? { label: "Days on market", value: `${home.daysOnMarket} ${home.daysOnMarket === 1 ? "day" : "days"}` } : null,
    ppsf(home.closePrice, home.sqft),
  ].filter((k): k is MarketKpi => Boolean(k));
  const type = home.type ? TYPE_LABELS[home.type] ?? home.type : null;
  const level = home.levels ? LEVEL_LABELS[home.levels] ?? home.levels : home.stories ? `${home.stories} ${home.stories === 1 ? "story" : "stories"}` : null;
  const garage =
    home.garageSpaces != null && home.garageSpaces > 0 ? `${home.garageSpaces}-car garage${home.flags.attachedGarage ? " (attached)" : ""}` : home.flags.attachedGarage === true ? "Attached garage" : null;
  const hoa = home.hoa != null ? (home.hoa > 0 ? `${money(home.hoa)}/mo` : "Reported as $0") : "Not reported";
  return {
    kind: "homeDetail",
    id: home.listingId,
    status: "Sold",
    statusDate: day(home.closeDate) ?? undefined,
    address: home.address || "Address not provided",
    place: `${home.city}${home.state ? `, ${home.state}` : ", CA"}${home.zip ? ` ${home.zip}` : ""}`,
    summary: [type ? cap(type) : null, home.yearBuilt ? `built ${home.yearBuilt}` : null, level].filter(Boolean).join(" · ") || undefined,
    homeKind: homeKindOf(home.type),
    hasPhoto: false,
    kpis,
    timeline: rows([
      ["Listed", day(home.listingContractDate)],
      ["In contract", day(home.purchaseContractDate)],
      ["Sold", day(home.closeDate)],
      ["Original list price", home.originalListPrice && home.listPrice && home.originalListPrice !== home.listPrice ? money(home.originalListPrice) : null],
    ]),
    groups: [
      { title: "Structure", rows: rows([["Type", type ? cap(type) : null], ["Built", home.yearBuilt ? String(home.yearBuilt) : null], ["Levels", level ? cap(level) : null]]) },
      { title: "Layout", rows: rows([["Bedrooms", home.beds != null ? `${home.beds}${home.mainLevelBedrooms ? ` (${home.mainLevelBedrooms} on the main level)` : ""}` : null], ["Bathrooms", home.baths != null ? String(home.baths) : null]]) },
      { title: "Interior", rows: rows([["Living area", home.sqft ? `${home.sqft.toLocaleString("en-US")} sq ft` : null], ["Fireplace", home.flags.fireplace != null ? cap(yesNo(home.flags.fireplace)) : null]]) },
      { title: "Parking", rows: rows([["Garage", garage], ["Parking spaces", home.parkingTotal ? String(home.parkingTotal) : null]]) },
      {
        title: "Features and fees",
        rows: rows([
          ["Pool", cap(yesNo(home.flags.pool))],
          ["View", cap(yesNo(home.flags.view))],
          ["New construction", home.flags.newConstruction != null ? cap(yesNo(home.flags.newConstruction)) : null],
          ["HOA fee", hoa],
        ]),
      },
      {
        title: "Location and schools",
        rows: rows([
          ["ZIP code", home.zip],
          ["Subdivision (as recorded)", home.subdivision],
          ["Lot size", home.lotSqft ? `${home.lotSqft.toLocaleString("en-US")} sq ft${acres(home.lotSqft, home.lotAcres) ? ` (${acres(home.lotSqft, home.lotAcres)})` : ""}` : null],
          ["School district", home.highSchoolDistrict],
          ["High school", home.highSchool],
          ["Middle school", home.middleSchool],
        ]),
      },
    ].filter((g) => g.rows.length > 0),
    representation: rows([
      ["Listing agent", [home.listAgent, home.listOffice ? `(${home.listOffice})` : null].filter(Boolean).join(" ") || null],
      ["Buyer's agent", [home.buyerAgent, home.buyerOffice ? `(${home.buyerOffice})` : null].filter(Boolean).join(" ") || null],
    ]),
    ...(validLocation(home.latitude, home.longitude) ? { location: validLocation(home.latitude, home.longitude)! } : {}),
    ...(relisted ? { note: relistedNote(home, relisted) } : {}),
  };
}

/** A home for sale: asking price, days on market, price per sq ft and HOA; its listing history; specs. */
export function activeDetailView(details: ListingDetails, lastSale: LastSale | null): HomeDetailView {
  const type = details.type ? TYPE_LABELS[details.type] ?? details.type : null;
  const hoa =
    details.hoa != null && details.hoa > 0 ? `${money(details.hoa)}/mo` : details.hasHoa === false ? "No HOA" : details.hasHoa === true ? "Fee not reported" : "Not reported";
  const kpis = [
    { label: "Asking price", value: money(details.price), detail: "Asking price, not a sale price" },
    details.daysOnMarket != null ? { label: "Days on market", value: `${details.daysOnMarket} ${details.daysOnMarket === 1 ? "day" : "days"}` } : null,
    ppsf(details.price, details.sqft),
    { label: "HOA fee", value: hoa },
  ].filter((k): k is MarketKpi => Boolean(k));
  return {
    kind: "homeDetail",
    id: details.listingId,
    status: "Active",
    address: details.address || `MLS# ${details.displayId}`,
    place: `${details.city}, CA${details.zip ? ` ${details.zip}` : ""}`,
    summary: [type ? cap(type) : null, details.yearBuilt ? `built ${details.yearBuilt}` : null, details.stories ? `${details.stories} ${details.stories === 1 ? "story" : "stories"}` : null].filter(Boolean).join(" · ") || undefined,
    homeKind: homeKindOf(details.type),
    hasPhoto: Boolean(details.photoUrl || details.photoUrls?.length),
    kpis,
    timeline: rows([
      ["On market", day(details.onMarketDate)],
      ["Price change", details.previousPrice && details.priceChangedAt ? `${details.previousPrice > details.price ? "Reduced" : "Raised"} from ${money(details.previousPrice)} on ${day(details.priceChangedAt)}` : null],
      ["Last recorded sale", lastSale ? `${money(lastSale.closePrice)} on ${day(lastSale.closeDate)}` : null],
      ["Feed updated", day(details.updatedAt)],
    ]),
    groups: [
      { title: "Structure", rows: rows([["Type", type ? cap(type) : null], ["Built", details.yearBuilt ? String(details.yearBuilt) : null], ["Stories", details.stories ? String(details.stories) : null]]) },
      { title: "Layout", rows: rows([["Bedrooms", details.beds != null ? String(details.beds) : null], ["Bathrooms", details.baths != null ? String(details.baths) : null], ["Living area", details.sqft ? `${details.sqft.toLocaleString("en-US")} sq ft` : null]]) },
      { title: "Features and fees", rows: rows([["Pool", details.pool ? "Yes" : "Not listed"], ["View", details.view ? "Yes" : "Not listed"], ["Garage", details.garage == null ? "Not reported" : details.garage ? "Yes" : "No"], ["HOA fee", hoa]]) },
      { title: "Location", rows: rows([["ZIP code", details.zip], ["MLS number", details.displayId]]) },
    ].filter((g) => g.rows.length > 0),
    representation: [],
    ...(validLocation(details.latitude, details.longitude) ? { location: validLocation(details.latitude, details.longitude)! } : {}),
  };
}
