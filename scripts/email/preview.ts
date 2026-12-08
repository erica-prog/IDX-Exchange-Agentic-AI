// Renders the two emails with sample data, exactly as the renderer builds them, so the layout can be checked in a
// browser against the Figma design (D73). It reads no database and sends nothing. The logo, which an email carries
// as an inline attachment, is copied next to the files so a browser can show it.
// Usage: npm run email:preview   (then open data/email-preview/, or start the "email-preview" launch entry)

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { MarketFacts } from "../../src/agents/market-analytics/facts.js";
import { listingAsk, marketAsk, webHomeLink, webMarketLink, whatsappLink } from "../../src/config/channels.js";
import type { ListingDetails } from "../../src/data/listings.js";
import { LOGO_CID, LOGO_PATH } from "../../src/email/assets.js";
import { renderListingEmail, renderMarketReport, type RenderedEmail } from "../../src/email/templates.js";

const OUT = fileURLToPath(new URL("../../data/email-preview/", import.meta.url));

function home(over: Partial<ListingDetails>): ListingDetails {
  return {
    listingId: "0", displayId: "0", address: "", city: "", zip: null, type: "SingleFamilyResidence", price: 0, beds: null, baths: null, sqft: null,
    hoa: null, hasHoa: null, pool: false, view: false, garage: null, stories: null, daysOnMarket: null, previousPrice: null, priceChangedAt: null,
    onMarketDate: null, updatedAt: null, photoCount: 0, remarks: null, yearBuilt: null, ...over,
  };
}

function linksFor(h: ListingDetails) {
  return { whatsapp: whatsappLink(listingAsk(h)), web: webHomeLink(h.listingId) };
}

// The two homes in the Figma frame.
const RADFORD = home({ listingId: "1137643640", displayId: "1137643640", address: "7745 Radford Ave", city: "Los Angeles", zip: "91605", county: "Los Angeles", price: 1_150_000, beds: 5, baths: 4, sqft: 1_982, hasHoa: false, garage: false, stories: 1, daysOnMarket: 30, onMarketDate: "2025-10-02", previousPrice: 1_250_000, priceChangedAt: "2026-03-16", yearBuilt: 1948, lotSqft: 6_250, lotAcres: 0.14, highSchoolDistrict: "Los Angeles Unified", fireplace: true, listAgent: "Pat Lister", listOffice: "Sample Realty", remarks: "A sample description, as a listing agent would write it.\n\nThis paragraph shows how a second paragraph reads." });
const TATUM = home({ listingId: "1117620958", displayId: "1117620958", address: "2617 E Tatum Lane", city: "Ontario", price: 924_900, beds: 5, baths: 4.5, sqft: 3_085, hoa: 168, hasHoa: true, garage: true, onMarketDate: "2025-06-18", yearBuilt: 2021 });
const MIDFIELD = home({ listingId: "1", displayId: "OC26001234", address: "7559 Midfield Avenue", city: "Los Angeles", price: 1_375_000, beds: 3, baths: 2, sqft: 1_640, hoa: 0, hasHoa: true, garage: true, onMarketDate: "2026-01-10", yearBuilt: 1955 });

// Pasadena as the market agent computed it on the live data (sample figures for the layout check).
const PASADENA: MarketFacts = {
  kind: "snapshot", requestedMetrics: [], depth: "analysis", segmentLabel: null, flags: [],
  window: { start: "2025-08-14", end: "2026-08-14", months: 12, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false },
  cities: [{
    city: "Pasadena", n: 441, first: "2026-03-31", last: "2026-08-12", monthsCovered: 6, flags: [], verdict: "seller",
    metrics: { median_price: 1_298_000, avg_price: 1_659_955, ppsf: 831, median_dom: 17, quick_sale_share: 45, sale_to_list: 103.2, over_asking_share: 55, price_cut_share: 17, p25: 868_000, p75: 1_850_000, min: 416_000, max: 17_350_000 },
    trend: { direction: "up", changePct: 4.2, recentLabel: "Jun-Jul", priorLabel: "Apr-May", recentAvg: 1_673_695 },
    months: [["2026-03", 3, 1_163_333, 15], ["2026-04", 93, 1_539_676, 29], ["2026-05", 94, 1_672_026, 35], ["2026-06", 103, 1_674_318, 29], ["2026-07", 108, 1_673_101, 39], ["2026-08", 40, 1_876_006, 43]].map(([month, soldCount, avgPrice, avgDom]) => ({ month: month as string, soldCount: soldCount as number, avgPrice: avgPrice as number, avgPricePerSqft: null, avgDom: avgDom as number, priceChangePct: null })),
    signals: [{ id: "sale_to_list", value: 103.2, lean: "seller" }, { id: "median_dom", value: 17, lean: "middle" }, { id: "over_asking", value: 55, lean: "seller" }, { id: "price_cut", value: 17, lean: "seller" }],
  }],
};

const generatedOn = "2026-11-25";
const files: Record<string, RenderedEmail> = {
  "listing.html": renderListingEmail({ homes: [{ home: RADFORD, lastSale: null }, { home: TATUM, lastSale: null }], asOf: "2026-04-28", generatedOn, links: linksFor(RADFORD) }),
  "listing-one.html": renderListingEmail({ homes: [{ home: RADFORD, lastSale: null }], asOf: "2026-04-28", generatedOn, links: linksFor(RADFORD) }),
  "listing-sold.html": renderListingEmail({ homes: [{ home: MIDFIELD, lastSale: { closeDate: "2026-06-04", closePrice: 1_285_000 } }], asOf: "2026-04-28", generatedOn, links: linksFor(MIDFIELD) }),
  "report.html": renderMarketReport({ facts: PASADENA, provenance: ["Closed residential sales for Pasadena, 2026-03-31 to 2026-08-12 (441 sales).", "Market reading: four closed-sale signals, each with its own band."], generatedOn, links: { whatsapp: whatsappLink(marketAsk("Pasadena")), web: webMarketLink("Pasadena") } }),
};

mkdirSync(OUT, { recursive: true });
copyFileSync(LOGO_PATH, join(OUT, "idx-exchange-logo.png"));
for (const [name, email] of Object.entries(files)) {
  writeFileSync(join(OUT, name), email.html.replaceAll(`cid:${LOGO_CID}`, "idx-exchange-logo.png"));
  writeFileSync(join(OUT, name.replace(/\.html$/, ".txt")), `Subject: ${email.subject}\n\n${email.text}\n`);
  console.log(`${name.padEnd(18)} ${Buffer.byteLength(email.html, "utf8").toLocaleString("en-US")} bytes  ${email.subject}`);
}
console.log(`written to ${OUT}`);
