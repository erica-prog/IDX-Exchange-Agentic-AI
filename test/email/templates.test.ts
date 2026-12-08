// The two email bodies (ADR-0009, D41, D45): the same content as HTML and text, prices labelled, nothing unescaped.
import assert from "node:assert/strict";
import { test } from "node:test";

import type { CityFacts, MarketFacts } from "../../src/agents/market-analytics/facts.js";
import { renderMarketReport } from "../../src/email/templates.js";


/** Pasadena as the market agent computes it (the figures in the reviewed Gmail report). */
function pasadena(over: Partial<CityFacts> = {}): MarketFacts {
  const c: CityFacts = {
    city: "Pasadena", n: 441, first: "2026-03-31", last: "2026-08-12", monthsCovered: 6,
    metrics: { median_price: 1_298_000, avg_price: 1_659_955, ppsf: 831, dom: 33, median_dom: 17, quick_sale_share: 45.2, sale_to_list: 103.2, over_asking_share: 55.1, price_cut_share: 17.3, p25: 868_000, p75: 1_850_000, min: 416_000, max: 17_350_000, sold_count: 441 },
    trend: { direction: "up", changePct: 4.2, recentLabel: "Jun-Jul", priorLabel: "Apr-May", recentAvg: 1_673_695 },
    months: [
      { month: "2026-03", soldCount: 3, avgPrice: 1_163_333, avgPricePerSqft: null, avgDom: 15, priceChangePct: null },
      { month: "2026-04", soldCount: 93, avgPrice: 1_539_676, avgPricePerSqft: null, avgDom: 29, priceChangePct: null },
      { month: "2026-05", soldCount: 94, avgPrice: 1_672_026, avgPricePerSqft: null, avgDom: 35, priceChangePct: null },
      { month: "2026-06", soldCount: 103, avgPrice: 1_674_318, avgPricePerSqft: null, avgDom: 29, priceChangePct: null },
      { month: "2026-07", soldCount: 108, avgPrice: 1_673_101, avgPricePerSqft: null, avgDom: 39, priceChangePct: null },
      { month: "2026-08", soldCount: 40, avgPrice: 1_876_006, avgPricePerSqft: null, avgDom: 43, priceChangePct: null },
    ],
    signals: [{ id: "sale_to_list", value: 103.2, lean: "seller" }, { id: "median_dom", value: 17, lean: "middle" }, { id: "over_asking", value: 55.1, lean: "seller" }, { id: "price_cut", value: 17.3, lean: "seller" }],
    verdict: "seller", flags: [], ...over,
  };
  return { kind: "snapshot", requestedMetrics: [], depth: "analysis", window: { start: "2025-08-14", end: "2026-08-14", months: 12, label: "the last 12 months", dataThrough: "2026-08-14", explicit: false }, segmentLabel: null, cities: [c], flags: [] };
}

const PROVENANCE = ["Closed residential sales for Pasadena, 2026-03-31 to 2026-08-12 (441 sales).", "Market reading: four closed-sale signals, each with its own band."];

function inOrder(body: string, parts: string[]): void {
  const at = parts.map((s) => body.indexOf(s));
  assert.ok(at.every((i) => i >= 0), `missing: ${parts.filter((_, i) => at[i]! < 0).join(" | ")}`);
  assert.deepEqual([...at].sort((a, b) => a - b), at, "in order");
}

test("IDX-EML-007 the market report is built from the market agent's own figures: KPI cards, snapshot bullets, month table, the reading, and its provenance", () => {
  const report = renderMarketReport({ facts: pasadena(), provenance: PROVENANCE, generatedOn: "2026-11-25" });
  assert.equal(report.subject, "Pasadena market report, Nov 25, 2026");
  const html = report.html.slice(report.html.indexOf("</div>"));
  inOrder(html, [
    "ABOUT THESE NUMBERS",
    ">$1.30M<", ">Median Sale Price<", ">Avg: $1,659,955<",
    ">17 Days<", ">Median to Contract<", ">45% under 2 weeks<",
    ">103.2%<", ">Avg. Sale-to-List<", ">55% above asking<",
    ">Pasadena market snapshot<",
    "Based on 441 closed residential sales from Mar 31 to Aug 12, 2026. Sale prices, not asking prices; data through Aug 14, 2026.",
    "<strong>Price per sq ft:</strong> About $831/sq ft across all closed sales.",
    "<strong>Price range:</strong> Half of sales landed between $868,000 and $1,850,000 (full range: $416,000 \u2013 $17,350,000).",
    "<strong>Price cuts:</strong> 17% of homes took a price reduction before going under contract.",
    "<strong>Recent momentum:</strong> Jun\u2013Jul average sale prices rose 4.2% to $1,673,695 compared to Apr\u2013May.",
    ">Month by month<", ">Month<", ">Avg. Price<", ">Sales<", ">Avg. Days<",
    ">Mar*<", ">$1,163,333<", ">3<", ">15 days<", ">Apr<", ">$1,539,676<", ">93<", ">Jul<", ">$1,673,101<", ">108<", ">39 days<", ">Aug*<", ">$1,876,006<", ">43 days<",
    "*Excluded from trend (Mar: insufficient sample size; Aug: partial month).",
    "<strong>My read:</strong> Pasadena looks like a seller&#39;s market",
    "How these numbers were computed", "Closed residential sales for Pasadena, 2026-03-31 to 2026-08-12 (441 sales).",
    "This report was requested in a chat",
  ].map((s) => s.replace("&#39;", "'")));
  assert.match(html, /<strong>My read:<\/strong> Pasadena looks like a seller's market: sellers got 103.2% of the final list price on average, 55% sold above asking and 17% had a price cut before selling\. Days to contract is in the middle\. Expect competition for well-priced homes\./);
  // Excluded months are muted italics; counted months are not.
  assert.match(html, /font-style:italic;">Mar\*<\/td>/);
  assert.doesNotMatch(html, /font-style:italic;">Apr</);
  assert.match(html, /border-left:3px solid #111827/);
  // The text body carries the same figures in the same order, without markup.
  inOrder(report.text, ["Pasadena market report, Nov 25, 2026", "Every figure comes from closed residential sales", "KEY FIGURES", "- Median Sale Price: $1.30M (Avg: $1,659,955)", "- Median to Contract: 17 Days (45% under 2 weeks)", "- Avg. Sale-to-List: 103.2% (55% above asking)", "PASADENA MARKET SNAPSHOT", "- Price per sq ft: About $831/sq ft", "MONTH BY MONTH", "Mar*: $1,163,333, 3 sales, 15 days", "Aug*: $1,876,006, 40 sales, 43 days", "*Excluded from trend", "My read: Pasadena looks like a seller's market", "HOW THESE NUMBERS WERE COMPUTED", "This report was requested in a chat"]);
  assert.doesNotMatch(report.text, /<|\*\*|Try "|\$X/);
});

test("IDX-EML-049 missing figures and small samples are said, never shown as zero or as a reading", () => {
  const thin = pasadena({ city: "Winters", n: 6, metrics: { median_price: 610_000, avg_price: 640_000, ppsf: null, median_dom: null, sale_to_list: 99.1, over_asking_share: null, p25: null, p75: null, price_cut_share: null }, trend: null, months: [], signals: [], verdict: null });
  const { html, text } = renderMarketReport({ facts: thin, provenance: [], generatedOn: "2026-11-25" });
  assert.match(html, />Not available</);
  assert.match(html, /Not enough sales in Winters to call it either way \(6 sales\)\./);
  assert.doesNotMatch(html, /Month by month|Price per sq ft|Recent momentum|NaN|undefined|null/);
  assert.match(text, /- Median to Contract: Not available\n/);
  const flat = renderMarketReport({ facts: pasadena({ trend: { direction: "flat", changePct: -0.8, recentLabel: "Jun-Jul", priorLabel: "Apr-May", recentAvg: 1_600_000 } }), provenance: [], generatedOn: "2026-11-25" });
  assert.match(flat.html, /Jun\u2013Jul average sale prices held about level \(-0\.8%\) at \$1,600,000 compared to Apr\u2013May\./);
});

// --- The listing email in the Figma design (D67-D73) ---------------------------------------------------------

import type { ListingDetails } from "../../src/data/listings.js";
import { LOGO_CID } from "../../src/email/assets.js";
import { activeDetailView } from "../../src/presentation/home-detail.js";
import { renderListingEmail, type ChatLinks } from "../../src/email/templates.js";

const LINKS: ChatLinks = { whatsapp: "https://wa.me/12029148570?text=Tell%20me%20about%207745%20Radford%20Ave", web: "https://chat.example.com/chat?home=1137643640&from=email" };

function home(over: Partial<ListingDetails> = {}): ListingDetails {
  return {
    listingId: "1137643640", displayId: "1137643640", address: "7745 Radford Ave", city: "Los Angeles", zip: "91605", type: "SingleFamilyResidence",
    price: 1_150_000, beds: 5, baths: 4, sqft: 1_982, hoa: null, hasHoa: false, pool: false, view: false, garage: false, stories: 1,
    daysOnMarket: 30, previousPrice: 1_250_000, priceChangedAt: "2026-03-16", onMarketDate: "2025-10-02", updatedAt: "2026-04-28",
    photoCount: 20, photoUrl: "https://photos.example.com/1.jpg", remarks: "A remodeled home.", yearBuilt: 1948, ...over,
  };
}

const TATUM = home({ listingId: "1117620958", displayId: "1117620958", address: "2617 E Tatum Lane", city: "Ontario", price: 924_900, baths: 4.5, sqft: 3_085, hoa: 168, hasHoa: true, garage: true, previousPrice: null, priceChangedAt: null, onMarketDate: "2025-06-18", yearBuilt: 2021 });

function two(links: ChatLinks | null = LINKS) {
  return renderListingEmail({ homes: [{ home: home(), lastSale: null }, { home: TATUM, lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links });
}

/** What the reader sees: everything after the hidden inbox preview line, which repeats the names. */
function visible(html: string): string {
  return html.slice(html.indexOf("</div>"));
}

/** Gmail's rules (AC 1): tables only, inline styles, explicit image sizes, no flexbox or grid. */
function assertGmailSafe(html: string): void {
  assert.ok(html.startsWith('<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"'));
  assert.match(html, /<meta name="color-scheme" content="light dark" \/>/);
  assert.match(html, /<meta name="supported-color-schemes" content="light dark" \/>/);
  assert.doesNotMatch(html, /display:\s*(?:flex|grid)|background-image|[^-]gap:/);
  assert.equal(html.match(/<div\b/g)?.length, 1, "the hidden preheader is the only div");
  for (const tag of html.match(/<(?:td|th|a|img)\b[^>]*>/g) ?? []) assert.match(tag, /style="/, `inline style on ${tag.slice(0, 40)}`);
  for (const img of html.match(/<img\b[^>]*>/g) ?? []) for (const need of ["width=", "height=", "alt=", "display:block", "border:0", "outline:none", "text-decoration:none"]) assert.ok(img.includes(need), `${need} on ${img}`);
}

test("IDX-EML-038 the listing email follows the design's order and Gmail's rules, with the logo as the only image", () => {
  const { html } = two();
  assertGmailSafe(html);
  const shown = visible(html);
  inOrder(shown, [`cid:${LOGO_CID}`, "YOUR HOME SELECTION", ">Your selected homes<", "Prepared Nov 25, 2026", "ABOUT THESE LISTINGS", "as it stood on Apr 28, 2026", "7745 Radford Ave, Los Angeles", "2617 E Tatum Lane, Ontario", "Explore your homes in the chat", "IDX EXCHANGE", "These listings were requested in a chat"]);
  // D67: no feed photo and no sample photo; D70: nothing to unsubscribe from.
  assert.equal(html.match(/<img\b/g)?.length, 1);
  assert.doesNotMatch(html, /photos\.example\.com|sample-home|Unsubscribe|Manage preferences|\{\{/);
});

test("IDX-EML-039 each card leads with status and the labelled asking price, then beds, baths and size, then the facts", () => {
  const html = visible(two().html);
  const card = html.slice(html.indexOf("7745 Radford Ave"), html.indexOf("2617 E Tatum Lane"));
  inOrder(card, ["Status: listed for sale in the feed; availability not verified since.", ">Asking price<", ">$1,150,000<", "An asking price, not a sale price.", ">5<", "Bedrooms", ">4<", "Bathrooms", ">1,982<", "Living area · sq ft", "PRICE AND HISTORY", "Days on market", "30 days", "On market", "Oct 2, 2025", "Price change", "Reduced by $100,000 on Mar 16, 2026", "STRUCTURE", "Single family", "Built", "1948", "FEATURES AND FEES", "Garage", ">No<", "HOA fee", ">No HOA<", "LOCATION AND SCHOOLS", "MLS number", "1137643640"]);
  const second = html.slice(html.indexOf("2617 E Tatum Lane"));
  for (const s of [">4.5<", ">3,085<", "$168/mo", ">Yes<", "Jun 18, 2025"]) assert.ok(second.includes(s), s);
  assert.ok(!second.slice(0, second.indexOf("Explore")).includes("Price change"), "no price-change row without a change");
  // Unknown is not zero (CLAUDE.md): a missing value says so.
  const unknown = renderListingEmail({ homes: [{ home: home({ beds: null, sqft: null, garage: null, hasHoa: null, yearBuilt: null, onMarketDate: null }), lastSale: null }], asOf: null, generatedOn: "2026-11-25" });
  assert.match(unknown.html, /Not reported<\/td><\/tr><tr><td style="padding-top:2px;[^"]*">Bedrooms/);
  assert.match(unknown.html, /HOA fee<\/td><td[^>]*>Not reported</);
  assert.match(unknown.html, /Garage<\/td><td[^>]*>Not reported</);
  // As on the web page, a fact with no value at all is left out rather than shown as zero or "no".
  assert.doesNotMatch(unknown.html, />Built<|>On market</);
  assert.match(unknown.html, /the date of that feed is not known\. Availability and price may have changed; check/, "an unknown feed date is said, not left out");
});

test("IDX-EML-040 a home that sold after it was listed leads with its sale price; the asking price is history and no offer is suggested", () => {
  const sold = renderListingEmail({ homes: [{ home: home({ address: "7559 Midfield Avenue", price: 1_375_000, onMarketDate: "2026-01-10" }), lastSale: { closeDate: "2026-06-04", closePrice: 1_285_000 } }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  inOrder(sold.html, ["Status: sold Jun 4, 2026 for $1,285,000 (sale price), after this listing went on the market.", ">Sold for<", ">$1,285,000<", "A sale price, closed Jun 4, 2026.", "Asking price (historical)", "$1,375,000 (an asking price, not a sale price)"]);
  assert.doesNotMatch(sold.html, /An asking price, not a sale price\.|can I offer less/);
  assert.match(sold.html, /“more like this” for homes like this one that are for sale, or “similar sales” for what homes like it sold for\./);
  assert.match(sold.html, />Photos are in the chat\. Open it on WhatsApp or on the web to see them and ask about this home\.</);
  assert.equal(sold.subject, "7559 Midfield Avenue, Los Angeles: listing details (sold)");
  // A sale before this listing is an earlier sale, not the status.
  const earlier = renderListingEmail({ homes: [{ home: home(), lastSale: { closeDate: "2019-05-01", closePrice: 900_000 } }], asOf: null, generatedOn: "2026-11-25" });
  assert.match(earlier.html, /Earlier sale<\/td><td[^>]*>Last sold May 1, 2019 for \$900,000 \(sale price\), before this listing\./);
  assert.match(earlier.html, /Status: listed for sale in the feed/);
});

test("IDX-EML-042 listing values are escaped, and five homes with long values stay under Gmail's 102 KB clipping limit", () => {
  const hostile = home({ address: '<script>alert("x")</script> & Co', city: "Los Angeles" });
  const { html, text } = renderListingEmail({ homes: [{ home: hostile, lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co"));
  assert.ok(text.includes('<script>alert("x")</script> & Co'), "the text body is plain text");
  const long = "A".repeat(80);
  const five = Array.from({ length: 5 }, (_, i) => ({ home: home({ listingId: String(i), displayId: `${long}${i}`, address: `${i} ${long} Boulevard`, city: "Rancho Palos Verdes" }), lastSale: { closeDate: "2019-01-01", closePrice: 1 } }));
  const big = renderListingEmail({ homes: five, asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  assertGmailSafe(big.html);
  assert.ok(Buffer.byteLength(big.html, "utf8") < 102_400, `${Buffer.byteLength(big.html, "utf8")} bytes`);
});

test("IDX-EML-043 one home reads as one: 'Your selected home', 'Explore this home', and the subject names it", () => {
  const one = renderListingEmail({ homes: [{ home: home(), lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  assert.equal(one.subject, "7745 Radford Ave, Los Angeles: listing details");
  assert.match(one.html, />Your selected home</);
  assert.match(one.html, />Explore this home in the chat</);
  assert.match(one.html, /This listing was requested in a chat/);
  assert.equal(two().subject, "Your selected homes: 7745 Radford Ave, Los Angeles & 2617 E Tatum Lane, Ontario");
});

test("IDX-EML-044 the plain-text body carries the same facts in the same order, every price labelled", () => {
  const { text } = two();
  inOrder(text, ["Your selected homes: 7745 Radford Ave", "Prepared Nov 25, 2026.", "7745 RADFORD AVE, LOS ANGELES", "Status: listed for sale in the feed", "Asking price: $1,150,000 (an asking price, not a sale price)", "PRICE AND HISTORY", "Days on market: 30 days", "On market: Oct 2, 2025", "Price change: Reduced by $100,000 on Mar 16, 2026", "STRUCTURE", "Type: Single family", "Built: 1948", "LAYOUT AND INTERIOR", "Bedrooms: 5", "Bathrooms: 4", "Living area: 1,982 sq ft", "FEATURES AND FEES", "Garage: No", "HOA fee: No HOA", "LOCATION AND SCHOOLS", "MLS number: 1137643640", "FROM THE LISTING AGENT (their words, not checked by us)", "A remodeled home.", "2617 E TATUM LANE, ONTARIO", "HOA fee: $168/mo", "These details come from the MLS listing feed as it stood on Apr 28, 2026.", 'In the chat you can ask "can I offer less?"', `Open WhatsApp: ${LINKS.whatsapp}`, `Open web: ${LINKS.web}`, "These listings were requested in a chat"]);
  assert.doesNotMatch(text, /<|\*/);
});

test("IDX-EML-053 a listing email shows every fact the web chat's page shows for that home, under the same headings and labels, plus the county", () => {
  const full = home({ county: "Los Angeles", lotSqft: 6_250, lotAcres: 0.14, subdivision: "Sun Valley", highSchoolDistrict: "Los Angeles Unified", mainLevelBedrooms: 2, fireplace: true, newConstruction: true, listAgent: "Pat Lister", listOffice: "Sample Realty", stories: 2 });
  const { html, text } = renderListingEmail({ homes: [{ home: full, lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  const view = activeDetailView(full, null);
  for (const g of view.groups) {
    assert.ok(html.includes(`>${g.title.toUpperCase()}<`), g.title);
    for (const r of g.rows) {
      assert.match(html, new RegExp(`>${r.label.replace(/[()]/g, "\\$&")}</td><td[^>]*>${r.value.replace(/[()$]/g, "\\$&")}<`), `${g.title}: ${r.label}`);
      assert.ok(text.includes(`${r.label}: ${r.value}`), `text ${r.label}`);
    }
  }
  for (const r of [...view.timeline, ...view.representation]) assert.ok(text.includes(`${r.label}: ${r.value}`), r.label);
  inOrder(text, ["ZIP code: 91605", "County: Los Angeles", "Subdivision (as recorded): Sun Valley", "Lot size:", "School district: Los Angeles Unified", "LISTED BY", "Listing agent: Pat Lister (Sample Realty)"]);
  assert.ok(text.includes("Bedrooms: 5 (2 on the main level)") && text.includes("Fireplace: Yes") && text.includes("New construction: Yes"));
  // Names only: the agent's phone and email never go into an email (they are given in the chat on request).
  assert.doesNotMatch(html, /tel:|mailto:|@example\.com/);
});

test("IDX-EML-054 the listing agent's description is included in full, labelled as their words, escaped, after the facts", () => {
  const remarks = 'Sunny corner lot <b>near</b> the park & schools.\n\nNew roof in 2024. "Must see!"';
  const { html, text } = renderListingEmail({ homes: [{ home: home({ remarks }), lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  inOrder(visible(html), ["MLS number", "FROM THE LISTING AGENT", "The agent's own words, as written in the listing. We have not checked them.", "Sunny corner lot &lt;b&gt;near&lt;/b&gt; the park &amp; schools.", "New roof in 2024. &quot;Must see!&quot;", "Explore this home in the chat"]);
  assert.ok(!html.includes("<b>near</b>"));
  inOrder(text, ["MLS number: 1137643640", "FROM THE LISTING AGENT (their words, not checked by us)", remarks]);
  const none = renderListingEmail({ homes: [{ home: home({ remarks: null }), lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  assert.doesNotMatch(none.html + none.text, /FROM THE LISTING AGENT/);
});

test("IDX-EML-055 the listing email ends with 'Open WhatsApp' and 'Open web', in the HTML and the plain text; without links it has no buttons", () => {
  const { html, text } = renderListingEmail({ homes: [{ home: home(), lastSale: null }], asOf: "2026-04-28", generatedOn: "2026-11-25", links: LINKS });
  const tail = visible(html).slice(visible(html).indexOf("Explore this home in the chat"));
  inOrder(tail, [`<a href="${LINKS.whatsapp}" target="_blank"`, ">Open WhatsApp</a>", `<a href="https://chat.example.com/chat?home=1137643640&amp;from=email" target="_blank"`, ">Open web</a>", "This listing was requested in a chat"]);
  assert.equal(html.match(/<a\b/g)?.length, 2, "the two buttons are the only links");
  assert.match(html, /\.btn-col \{ display: block !important; width: 100% !important; \}/, "they stack on a phone");
  assert.match(tail, />Photos are in the chat\. Open it on WhatsApp or on the web to see them and ask about this home\.</);
  inOrder(text, [`Open WhatsApp: ${LINKS.whatsapp}`, `Open web: ${LINKS.web}`]);
  const many = two();
  assert.match(many.html, />Photos are in the chat\. Open it on WhatsApp or on the web; both start with 7745 Radford Ave, Los Angeles\.</);
  const bare = two(null);
  assert.doesNotMatch(bare.html, /<a\b/);
  assert.doesNotMatch(bare.text, /https?:\/\//);
});

test("IDX-EML-057 the market report has 'Open WhatsApp' and 'Open web' under 'See the charts and ask more', before the method notes, in the HTML and the text; without links it has none", () => {
  const links: ChatLinks = { whatsapp: "https://wa.me/12029148570?text=Give%20me%20the%20full%20analysis%20for%20Pasadena", web: "https://chat.example.com/chat?market=Pasadena" };
  const report = renderMarketReport({ facts: pasadena(), provenance: PROVENANCE, generatedOn: "2026-11-19", links });
  assertGmailSafe(report.html);
  inOrder(visible(report.html), ["<strong>My read:</strong>", ">See the charts and ask more<", "The chat draws these figures as charts, month by month, and answers follow-ups such as “how’s the condo market there?” or “compare Pasadena and Glendale”.", `<a href="${links.whatsapp}" target="_blank"`, ">Open WhatsApp</a>", `<a href="${links.web}" target="_blank"`, ">Open web</a>", "How these numbers were computed"]);
  assert.equal(report.html.match(/<a\b/g)?.length, 2);
  inOrder(report.text, ["My read:", "SEE THE CHARTS AND ASK MORE", `Open WhatsApp: ${links.whatsapp}`, `Open web: ${links.web}`, "HOW THESE NUMBERS WERE COMPUTED"]);
  assert.ok(Buffer.byteLength(report.html, "utf8") < 102_400);
  const bare = renderMarketReport({ facts: pasadena(), provenance: PROVENANCE, generatedOn: "2026-11-19" });
  assert.doesNotMatch(bare.html, /<a\b|See the charts/);
  assert.doesNotMatch(bare.text, /https?:\/\/|SEE THE CHARTS/);
});

test("IDX-EML-048 the market report uses the same frame: logo, label, data notice, and the request note in the footer", () => {
  const report = renderMarketReport({ facts: pasadena(), provenance: ["Closed residential sales for Pasadena."], generatedOn: "2026-11-19" });
  assertGmailSafe(report.html);
  inOrder(report.html, [`cid:${LOGO_CID}`, "MARKET REPORT", ">Pasadena market report<", "Prepared Nov 19, 2026", "ABOUT THESE NUMBERS", "it is not a forecast or advice", ">$1.30M<", ">Pasadena market snapshot<", ">Month by month<", "<strong>My read:</strong>", "How these numbers were computed", "Closed residential sales for Pasadena.", "IDX EXCHANGE", "This report was requested in a chat"]);
  // The text body reads in the same order: the data note before the figures, the request note last.
  inOrder(report.text, ["Prepared Nov 19, 2026.", "Every figure comes from closed residential sales (sale prices, not asking prices)", "PASADENA MARKET SNAPSHOT", "HOW THESE NUMBERS WERE COMPUTED", "This report was requested in a chat"]);
});
