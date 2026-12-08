import { test, expect, type Page } from "@playwright/test";

// Answers as components, result cards and Saved Homes (docs/plans/chat-ux-refresh-plan.md, W2-W4). The browser
// tests run on the scripted demo, which has no views, so each test opens a saved conversation whose replies carry
// the views the live server sends (their shape is the server's, src/presentation/reply-view.ts). Buttons then send
// messages to the demo client, which is enough to see what they send.

const STORAGE_KEY = "idx-exchange-demo-v1";

const TYPES = {
  kind: "sectionCards",
  title: "Property Types",
  intro: "Not all residential properties behave the same way in the market or in the data.",
  count: 5,
  cards: [
    { name: "Single Family", definition: "Detached home on its own lot.", search: "single-family homes" },
    { name: "Condo", definition: "Unit within a multi- unit building.", search: "condos" },
    { name: "Townhouse", definition: "Attached home, usually multi-story.", search: "townhouses" },
    { name: "Multi-Family", definition: "2–4 unit residential property.", search: "multi-family homes" },
    { name: "Manufactured", definition: "Factory-built home on leased or owned land." },
  ],
  note: "Always filter by PropertyType before calculating median price.",
  source: "Real Estate Data Analyst Primer, section 9 Property Types",
};

const DOM = {
  kind: "metricCompare",
  title: "Days on market",
  lead: "Days on market (DOM) measures how long a home is on the market.",
  assistant: { title: "Assistant calculation", badge: "Used for assistant statistics", text: "Days from listing to an accepted contract.", minSales: 5, cautionBelow: 10 },
  document: { title: "Primer definition", badge: "Real Estate Data Analyst Primer, section 8 Days on Market (DOM)", text: "Days from listing date to Pending or Close for a single listing period." },
  note: "Where the definitions differ, the figures this assistant reports follow its own calculation.",
};

const month = (m: string, label: string, sales: number, avgPrice: number) => ({ month: m, label, sales, avgPrice, avgPpsf: 830, avgDom: 30 });

const MARKET = {
  kind: "marketPanel",
  title: "Pasadena market snapshot",
  city: "Pasadena",
  scope: "441 closed residential sales (sale prices, not asking prices) from Mar 31 to Aug 12, 2026 · data through Aug 14, 2026",
  kpis: [
    { label: "Median sale price", value: "$1,298,000", detail: "Average $1,659,955 · about $831 per sq ft" },
    { label: "Median days to contract", value: "17 days", detail: "Average 34 days" },
    { label: "Mean sale-to-list ratio", value: "103.2%", detail: "55% of sales closed above asking" },
    { label: "Price-cut share", value: "17%", detail: "Had a price cut before selling" },
  ],
  months: [month("2026-04", "Apr 2026", 93, 1_539_676), month("2026-05", "May 2026", 94, 1_672_026), month("2026-06", "Jun 2026", 103, 1_674_318), month("2026-07", "Jul 2026", 108, 1_673_101)],
  meanChange: { direction: "up", pct: 4.2, recentLabel: "Jun-Jul", priorLabel: "Apr-May", recentAvg: 1_673_695, priorAvg: 1_606_205, recentSales: 211, priorSales: 187 },
  read: "Pasadena looks like a seller's market.",
  verdict: "A seller's market",
  notes: [],
};

const home = (n: number, sold = true) => ({
  id: `sold:${n}`,
  name: `${n} Sample Avenue`,
  city: "Pasadena",
  askingPrice: 800_000 + n * 10_000,
  beds: 2,
  baths: 2,
  sqft: 1_000 + n,
  description: "",
  position: n,
  priceLabel: sold ? "sale price" : "asking price",
});

function reply(id: string, text: string, extra: Record<string, unknown>) {
  return { id, role: "assistant", text, live: true, ...extra };
}

async function openSaved(page: Page, messages: unknown[]) {
  const chat = { id: "chat-views", title: "Views", updatedAt: Date.now(), messages: [{ id: "q", role: "user", text: "Question" }, ...messages] };
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    [STORAGE_KEY, JSON.stringify([chat])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Views/ }).first().click();
}

test("IDX-UI-046 AC-W3/W4/W6: the property types draw as one card per primer row, DOM as two cards side by side (stacked on a phone), and buttons send their message", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [
    reply("types", "*Property Types*\nThe primer explains 5 property types.", { view: TYPES, actions: [{ label: "Compare condo and townhouse", message: "What's the difference between a condo and a townhouse?" }] }),
    reply("dom", "*Days on market*\nDays from listing to an accepted contract.", { view: DOM }),
  ]);
  const types = page.locator(".section-cards");
  await expect(types.getByRole("heading", { level: 3, name: "Property Types" })).toBeVisible();
  await expect(types.getByText("Reference guide")).toBeVisible();
  await expect(types.getByText("5 in this primer")).toBeVisible();
  await expect(types.getByRole("heading", { level: 4 })).toHaveText(["Single Family", "Condo", "Townhouse", "Multi-Family", "Manufactured"]);
  await expect(types.getByRole("button", { name: /^Search / })).toHaveCount(4);
  await expect(types.locator(".type-card").filter({ hasText: "Manufactured" }).getByRole("button")).toHaveCount(0);
  await expect(page.getByText("*Property Types*")).toHaveCount(0, { timeout: 1000 });
  const action = page.getByRole("button", { name: "Compare condo and townhouse" });
  await expect(action).toHaveAttribute("type", "button");
  // Both cards measured in one snapshot: the chat may still be scrolling to the newest answer.
  const boxes = () => page.locator(".compare-card").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: r.top, h: r.height }; }));
  const [a, b] = await boxes();
  expect(Math.abs(a!.y - b!.y), "side by side on a desktop").toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => { const [c, d] = await boxes(); return d!.y >= c!.y + c!.h - 1; }, { message: "stacked on a phone" }).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await types.getByRole("button", { name: "Search condos" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("condos");
});

test("IDX-UI-047 AC-W5: the market panel puts the scope above the KPIs, its chart is inspectable by keyboard, the table matches, and the report action sends the email request", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [reply("market", "*Pasadena market snapshot*", { view: MARKET }), reply("thin", "*Thin*", { view: { ...MARKET, city: "Thin", title: "Thin market snapshot", months: [MARKET.months[0]] } })]);
  const panel = page.locator(".market-panel").first();
  // One snapshot of both positions: the chat may still be scrolling to the newest answer.
  const [scopeY, kpisY] = await panel.evaluate((el) => [".market-scope", ".kpi-grid"].map((sel) => el.querySelector(sel)!.getBoundingClientRect().top));
  expect(scopeY!).toBeLessThan(kpisY!);
  await expect(panel.locator(".kpi-value")).toHaveText(["$1,298,000", "17 days", "103.2%", "17%"]);
  const points = panel.getByRole("img", { name: /Apr 2026|May 2026|Jun 2026|Jul 2026/ });
  await expect(points).toHaveCount(4);
  await points.nth(2).focus();
  await expect(panel.locator(".chart-readout")).toHaveText(/Jun 2026 · \$1,674,318 · 103 sales/);
  await panel.getByRole("button", { name: "Days to contract" }).click();
  await expect(panel.getByRole("button", { name: "Days to contract" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("heading", { name: "Average days to contract by month" })).toBeVisible();
  const toggle = panel.getByRole("button", { name: "View data table" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel.locator("table")).toBeHidden();
  await toggle.click();
  await expect(panel.locator("table tbody tr")).toHaveCount(4);
  await expect(panel.locator("table tbody tr").first()).toContainText("$1,539,676");
  await expect(panel.locator(".mean-change")).toContainText("$1,673,695 in Jun-Jul (211 sales) vs $1,606,205 in Apr-May (187 sales)");
  await expect(panel.locator(".mean-change-figure")).toHaveText("+4.2%");
  await expect(page.locator(".market-panel").nth(1).getByText("Not enough complete months of sales to draw a monthly chart.")).toBeVisible();
  await expect(panel.locator(".chart-sub")).toHaveCount(0);
  await panel.getByRole("button", { name: "Email this report" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("email me a market report for Pasadena");
});

test("IDX-UI-048 AC-W7/W8: four cards a turn with the rest shown in place, Sold and price type on each, and a Saved Homes drawer that persists, closes with Escape, and returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [reply("homes", "*Homes that sold*", { homes: [1, 2, 3, 4, 5].map((n) => home(n)) })]);
  const cards = page.locator(".home-tile");
  await expect(cards).toHaveCount(4);
  await expect(cards.first()).toContainText("Sold");
  await expect(cards.first()).toContainText("Sale price · not for sale");
  await page.getByRole("button", { name: "Show 1 more home" }).click();
  await expect(cards).toHaveCount(5);
  const trigger = page.getByRole("button", { name: /^Saved \(0\)$/ });
  await expect(trigger).toBeVisible();
  await expect(page.getByRole("dialog", { name: /Saved homes/ })).toHaveCount(0);
  const heart = page.getByRole("button", { name: "Save 3 Sample Avenue" });
  await heart.click();
  await expect(page.getByRole("button", { name: "Remove 3 Sample Avenue from saved homes" }).first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: /^Saved \(1\)$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Saved \(1\)$/ })).toBeVisible();
  await page.getByRole("button", { name: /^Saved \(1\)$/ }).click();
  const drawer = page.getByRole("dialog", { name: /Saved homes/ });
  await expect(drawer).toContainText("3 Sample Avenue");
  await expect(drawer).toContainText("Sale price, not for sale");
  await expect(drawer).toContainText(/saved [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  await expect(page.getByRole("button", { name: "Close saved homes" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Saved \(1\)$/ })).toBeFocused();
});

test("IDX-UI-049 AC-W13/AC-W14: a home without a photo, or whose photo link fails, shows the type's illustration labelled as one; cards show price per sq ft, the sold date, ZIP and the facts the record has", async ({ page }) => {
  await page.route("https://photos.example.test/**", (route) =>
    route.request().url().endsWith("ok.png")
      ? route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64") })
      : route.fulfill({ status: 404, body: "" }),
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  const sold = { ...home(1), zip: "91105", kind: "condo", hoa: 908, hoaStatus: "fee", yearBuilt: 2007, daysOnMarket: 9, closeDate: "2026-08-12", askingPrice: 910_000, sqft: 1_180 };
  const photo = { ...home(2, false), photoUrl: "https://photos.example.test/ok.png", hoaStatus: "unreported" };
  const broken = { ...home(3, false), photoUrl: "https://photos.example.test/broken.png", kind: "townhouse", hoaStatus: "none" };
  await openSaved(page, [reply("homes", "*Homes*", { homes: [sold, photo, broken] })]);
  const tiles = page.locator(".home-tile");
  await expect(tiles.nth(0).locator(".home-art-label")).toHaveText("Illustration · no photo in the feed");
  await expect(tiles.nth(0)).toContainText("Sold · Aug 12, 2026");
  await expect(tiles.nth(0)).toContainText("$771/sqft");
  await expect(tiles.nth(0)).toContainText("Pasadena, CA 91105");
  await expect(tiles.nth(0).locator(".home-chip")).toHaveText(["HOA $908/mo", "Built 2007", "9 DOM"]);
  await expect(tiles.nth(1).locator("img.card-photo")).toBeVisible();
  await expect(tiles.nth(1).locator(".home-art")).toHaveCount(0);
  await expect(tiles.nth(1).locator(".home-chip")).toHaveText(["HOA fee not reported"]);
  await expect(tiles.nth(2).locator(".home-art-label")).toHaveText("Illustration · no photo in the feed", { timeout: 5000 });
  await expect(tiles.nth(2).locator(".home-chip").first()).toHaveText("No HOA");
  await expect(page.locator(".home-tile").getByText(/\$0\/mo|HOA \$0/)).toHaveCount(0);
});

const DETAIL = {
  kind: "homeDetail",
  id: "sold:7",
  status: "Sold",
  statusDate: "Aug 12, 2026",
  address: "111 S De Lacey Avenue 417",
  place: "Pasadena, CA 91105",
  summary: "Condo · built 2007 · one level",
  homeKind: "condo",
  hasPhoto: false,
  kpis: [
    { label: "Sale price", value: "$910,000", detail: "Closed Aug 12, 2026" },
    { label: "Final list price", value: "$880,000", detail: "Sold for 103.4% of final list price (+$30,000)" },
    { label: "Days on market", value: "9 days" },
    { label: "Price / sq ft", value: "$771", detail: "This home's price ÷ its living area" },
  ],
  timeline: [{ label: "Listed", value: "Jul 16, 2026" }, { label: "In contract", value: "Jul 25, 2026" }, { label: "Sold", value: "Aug 12, 2026" }],
  groups: [
    { title: "Structure", rows: [{ label: "Type", value: "Condo" }, { label: "Built", value: "2007" }] },
    { title: "Features and fees", rows: [{ label: "Pool", value: "No" }, { label: "HOA fee", value: "$908/mo" }] },
  ],
  representation: [{ label: "Listing agent", value: "Garrett Chan (Compass)" }],
  location: { lat: 34.14, lng: -118.15 },
  source: "MLS closed sale (sale price); data through Aug 14, 2026.",
};

test("IDX-UI-050 AC-W17: the home detail draws the illustration, KPI tiles, timeline, bold-label specs and representation by name, with the email action only for a home for sale", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [reply("sold", "**111 S De Lacey Avenue 417, Pasadena** (sold, not for sale)", { view: DETAIL }), reply("active", "Active home", { view: { ...DETAIL, id: "9", status: "Active", statusDate: undefined, hasPhoto: true, representation: [] } })]);
  const sold = page.locator(".home-detail").first();
  await expect(sold.getByRole("heading", { level: 3 })).toHaveText("111 S De Lacey Avenue 417, Pasadena, CA 91105");
  await expect(sold.locator(".status-pill")).toHaveText("Sold · Aug 12, 2026 · not for sale");
  await expect(sold.locator(".home-art-label")).toHaveText("Illustration · no photo in the feed");
  await expect(sold.locator(".kpi-value")).toHaveText(["$910,000", "$880,000", "9 days", "$771"]);
  await expect(sold.getByRole("heading", { name: "Sale timeline" })).toBeVisible();
  await expect(sold.locator(".spec-rows dd").first()).toHaveCSS("border-left-width", "0px");
  await expect(sold.locator(".spec-rows dt").first()).toHaveCSS("font-weight", "600");
  await expect(sold.locator(".detail-card").filter({ hasText: "Features and fees" })).toContainText("Pool:");
  await expect(sold.locator(".detail-card").filter({ hasText: "Features and fees" })).toContainText("No");
  await expect(sold).toContainText("Garrett Chan (Compass)");
  await expect(sold).toContainText("Contact details are not shown here.");
  await expect(sold.locator(".detail-source")).toHaveText("Source: MLS closed sale (sale price); data through Aug 14, 2026.");
  await expect(sold.getByRole("button", { name: "Email this home" })).toHaveCount(0);
  const active = page.locator(".home-detail").nth(1);
  await expect(active.locator(".home-art")).toHaveCount(0, { timeout: 1000 });
  await expect(active.getByRole("heading", { name: "Email me this listing" })).toBeVisible();
  await active.getByRole("button", { name: "Email me this listing" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("email me this listing");
});

// The active view as activeDetailView builds it for a new-construction Walnut listing (the root sold-card tests hold the same rows).
const ACTIVE_DETAIL = {
  kind: "homeDetail",
  id: "1118353438",
  status: "Active",
  address: "22058 Manarola",
  place: "Walnut, CA 91789",
  summary: "Single family · built 2025 · 3 stories",
  homeKind: "house",
  hasPhoto: false,
  kpis: [{ label: "Asking price", value: "$1,995,930", detail: "Asking price, not a sale price" }, { label: "HOA fee", value: "$415/mo" }],
  timeline: [{ label: "On market", value: "Jun 23, 2025" }, { label: "Previous list price", value: "$1,995,100" }, { label: "Price change", value: "Raised by $830 on Aug 11, 2025" }],
  groups: [
    { title: "Structure", rows: [{ label: "Type", value: "Single family" }, { label: "Built", value: "2025" }, { label: "Levels", value: "3 stories" }] },
    { title: "Layout and interior", rows: [{ label: "Bedrooms", value: "5 (1 on the main level)" }, { label: "Bathrooms", value: "4" }, { label: "Living area", value: "2,979 sq ft" }, { label: "Fireplace", value: "Not listed" }] },
    { title: "Features and fees", rows: [{ label: "Garage", value: "Yes" }, { label: "Pool", value: "Not listed" }, { label: "View", value: "Not listed" }, { label: "New construction", value: "Yes" }, { label: "HOA fee", value: "$415/mo" }] },
    { title: "Location and schools", rows: [{ label: "ZIP code", value: "91789" }, { label: "Lot size", value: "3,195 sq ft (0.07 acres)" }, { label: "School district", value: "Walnut Valley Unified" }, { label: "MLS number", value: "1118353438" }] },
  ],
  representation: [{ label: "Listing agent", value: "Grace Zhang (CBC Sales Corporation)" }],
};

test("IDX-UI-065 AC-D1/D3, D171: an active home's detail draws the same groups as a sale, the previous list price in its history, and the listing agent by name from the active listing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [reply("active", "*22058 Manarola, Walnut*", { view: ACTIVE_DETAIL })]);
  const detail = page.locator(".home-detail").first();
  await expect(detail.locator(".detail-card h4")).toHaveText(["Listing history", "Structure", "Layout and interior", "Features and fees", "Location and schools", "Representation"]);
  const history = detail.locator(".detail-card").filter({ hasText: "Listing history" });
  await expect(history).toContainText("Previous list price");
  await expect(history).toContainText("Raised by $830 on Aug 11, 2025");
  await expect(history).not.toContainText("Original");
  await expect(detail.locator(".detail-card").filter({ hasText: "Location and schools" })).toContainText("Walnut Valley Unified");
  await expect(detail.locator(".detail-card").filter({ hasText: "Features and fees" })).toContainText("New construction");
  const rep = detail.locator(".detail-card").filter({ hasText: "Representation" });
  await expect(rep).toContainText("Grace Zhang (CBC Sales Corporation)");
  await expect(rep.locator(".answer-fine")).toHaveText("From the active MLS listing. Contact details are not shown here.");
  await expect(detail.locator(".spec-rows dd").filter({ hasText: /^No$/ })).toHaveCount(0);
});

// A stand-in for the Maps JavaScript API under loading=async: resolves libraries through importLibrary and dispatches real gmp-click events.
const MAPS_STUB = `
  window.__markers = [];
  const MapCtor = function (el) { this.el = el; this.fitBounds = function () {}; this.setCenter = function () {}; };
  const LatLngBounds = function () { this.extend = function () {}; };
  const AdvancedMarkerElement = function (o) {
    const button = document.createElement("button");
    button.type = "button";
    button.appendChild(o.content);
    button.addEventListener("click", () => button.dispatchEvent(new Event("gmp-click")));
    Object.defineProperty(button, "map", {
      get() { return this._map; },
      set(v) { this._map = v; if (!v && button.parentNode) button.parentNode.removeChild(button); },
    });
    button._map = o.map;
    o.map.el.appendChild(button);
    return button;
  };
  window.google = { maps: {
    importLibrary: async function (name) {
      if (name === "maps") return { Map: MapCtor };
      if (name === "marker") return { AdvancedMarkerElement };
      if (name === "core") return { LatLngBounds };
      return {};
    },
  } };
  window.__idxMapsReady && window.__idxMapsReady();
`;

test("IDX-UI-051 AC-W15/AC-W16/D161: nothing goes to Google before Show map; importLibrary, retries, real gmp-click events, keyboard pins, auth failures and fallback links all work", async ({ page }) => {
  const google: string[] = [];
  page.on("request", (r) => {
    // Maps only: the site's fonts come from Google Fonts on every page, as they did before this change.
    if (/maps\.googleapis\.com|google\.com\/maps/.test(r.url())) google.push(r.url());
  });
  let maps: unknown = null;
  await page.route("**/api/config", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ maps }) }));
  await page.route("https://maps.googleapis.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: MAPS_STUB }));
  await page.setViewportSize({ width: 1440, height: 900 });
  const homes = [1, 2, 3].map((n) => ({ ...home(n), lat: 34.14 + n / 1000, lng: -118.15 }));
  homes.push({ ...home(4) } as (typeof homes)[number]);
  await openSaved(page, [reply("homes", "*Homes*", { homes })]);
  const card = page.locator(".map-card");
  await expect(card).toContainText("3 of 4 homes have a location on record; the rest have no pin.");
  await expect(card).toContainText("Showing the map loads Google Maps");
  expect(google, "no request to Google before the visitor asks").toEqual([]);
  // First attempt without a key falls back cleanly with links; supplying the key and clicking Show map again retries.
  await card.getByRole("button", { name: "Show map" }).click();
  await expect(card).toContainText("The map is unavailable right now.");
  await expect(card.getByRole("link", { name: /Open 1 Sample Avenue, Pasadena in Google Maps/ })).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=34\.141000,-118\.150000/);
  maps = { key: "AIzaTEST_key-0123456789abcdef", mapId: "testmap" };
  await card.getByRole("button", { name: "Show map" }).click();
  await expect(card.locator(".map-pin")).toHaveCount(3);
  await expect(card.locator(".map-pin").first()).toHaveText("$810k");
  await expect(card.locator(".map-pin").first()).toHaveCSS("background-color", "rgb(30, 41, 59)"); // #1E293B slate pin
  expect(google.length, "the Maps script was requested once").toBe(1);
  expect(google[0]).toContain("libraries=marker");
  await page.locator(".home-card").nth(1).hover();
  await expect(card.locator(".map-pin.is-active")).toHaveText("$820k");
  await card.locator(".map-pin").first().click();
  await expect(page.locator(".home-card").first()).toBeFocused();
  await card.locator(".map-pin").nth(2).locator("..").press("Enter");
  await expect(page.locator(".home-card").nth(2)).toBeFocused();
  await expect(page.locator(".home-tile").nth(2)).toHaveClass(/is-active/);
  // Provider auth failure transitions cleanly to unavailable with fallback links.
  await page.evaluate(() => window.gm_authFailure?.());
  await expect(card).toContainText("The map is unavailable right now.");
  await expect(card.getByRole("link", { name: /Open 2 Sample Avenue, Pasadena in Google Maps/ })).toBeVisible();
  // Hide map after re-opening forgets the choice.
  await card.getByRole("button", { name: "Show map" }).click();
  await expect(card.locator(".map-pin")).toHaveCount(3);
  await card.getByRole("button", { name: "Hide map" }).click();
  await expect(card.getByRole("button", { name: "Show map" })).toBeVisible();
});

test("IDX-UI-053 D162: inline search pages twice without duplicates or extra bubbles, filters by property type and back to All types, updates open map pins, runs More like this, and opens a home from the first batch", async ({ page }) => {
  await page.route("**/api/config", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ maps: { key: "AIzaTEST_key-0123456789abcdef", mapId: "testmap" } }) }));
  await page.route("https://maps.googleapis.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: MAPS_STUB }));
  await page.setViewportSize({ width: 1440, height: 900 });
  const page1 = "11111111-1111-4111-8111-111111111101";
  const initialHomes = [1, 2, 3, 4].map((n) => ({
    id: `demo-${n}`,
    name: `${100 + n} Olive Walk`,
    city: "Pasadena",
    askingPrice: 750_000 + n * 25_000,
    beds: 2 + (n % 2),
    baths: 2,
    sqft: 1_100 + n * 40,
    description: "",
    priceLabel: "asking price",
    pageId: page1,
    lat: 34.14 + n * 0.001,
    lng: -118.15,
  }));
  await openSaved(page, [
    reply("inline-search", "Here's what I found for homes in Pasadena (asking prices):", {
      resultPage: { id: page1, type: null, more: true },
      homes: initialHomes,
      after: "Source: sample listing feed, asking prices.",
    }),
  ]);
  const tiles = page.locator(".message.assistant").first().locator(".home-tile");
  await expect(tiles).toHaveCount(4);
  await expect(page.getByRole("button", { name: "All types" })).toHaveAttribute("aria-pressed", "true");

  // Open the map first so inline paging and filtering also exercise dynamic pin updates.
  await page.locator(".map-card").getByRole("button", { name: "Show map" }).click();
  await expect(page.locator(".map-pin")).toHaveCount(4);

  // Page twice inline: 4 -> 8 -> 9 unique cards, no extra chat bubbles, Show more homes disappears at the end.
  await page.getByRole("button", { name: "Show more homes" }).click();
  await expect(tiles).toHaveCount(8);
  await expect(page.locator(".map-pin")).toHaveCount(8);
  await page.getByRole("button", { name: "Show more homes" }).click();
  await expect(tiles).toHaveCount(9);
  await expect(page.locator(".map-pin")).toHaveCount(9);
  await expect(page.getByRole("button", { name: "Show more homes" })).toHaveCount(0);
  await expect(page.locator(".message")).toHaveCount(2, "paging adds no user or assistant bubbles");
  const names = await tiles.locator(".home-card strong").allTextContents();
  expect(new Set(names).size, "no duplicate cards").toBe(9);

  // Filter to Condo, then return to All types: still 2 messages, pins and cards match the selected type.
  await page.getByRole("button", { name: "Condo", exact: true }).click();
  await expect(page.getByRole("button", { name: "Condo", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(tiles).toHaveCount(3);
  await expect(page.locator(".map-pin")).toHaveCount(3);
  await expect(tiles.locator(".home-card strong")).toHaveText(["102 Olive Walk", "105 Olive Walk", "108 Olive Walk"]);
  await expect(page.locator(".message")).toHaveCount(2, "filtering adds no user or assistant bubbles");

  await page.getByRole("button", { name: "All types" }).click();
  await expect(page.getByRole("button", { name: "All types" })).toHaveAttribute("aria-pressed", "true");
  await expect(tiles).toHaveCount(4);
  await expect(tiles.locator(".home-card strong")).toHaveText(["101 Olive Walk", "102 Olive Walk", "103 Olive Walk", "104 Olive Walk"]);

  // More like this sits inside each card's border and opens recommendations as the next turn.
  const insideCard = await tiles.first().evaluate((tile) => {
    const t = tile.getBoundingClientRect();
    const b = tile.querySelector(".similar-home")!.getBoundingClientRect();
    return b.left >= t.left && b.right <= t.right && b.bottom <= t.bottom;
  });
  expect(insideCard, "More like this sits inside the home card").toBe(true);
  await tiles.nth(1).getByRole("button", { name: "More like 102 Olive Walk" }).click();
  await expect(page.locator(".user-bubble.with-home").last()).toHaveText("More like this102 Olive Walk, Pasadena");
  await expect(page.locator(".message.assistant").last()).toContainText("Homes like 102 Olive Walk, Pasadena:");

  // Now scroll back to the first search and open a home from the first batch: the exact home opens.
  await tiles.nth(2).locator(".home-card").click();
  await expect(page.locator(".user-bubble.with-home").last()).toHaveText("View details103 Olive Walk, Pasadena");
  await expect(page.locator(".message.assistant").last()).toContainText("103 Olive Walk, Pasadena");
  await expect(page.locator(".message.assistant").last()).toContainText("A sample Townhouse home on Olive Walk.");
});

// Google rejecting the key after the map is drawn, as RefererNotAllowedMapError does: the auth-failure hook fires, and a
// marker throws when detached from its map, as the real library does ("reading 'getRootNode'").
const MAPS_REJECTS_KEY = `
  window.google = { maps: {
    Map: function (el) { this.el = el; this.fitBounds = function () {}; this.setCenter = function () {}; },
    LatLngBounds: function () { this.extend = function () {}; },
    marker: { AdvancedMarkerElement: function (o) {
      let map = o.map;
      Object.defineProperty(this, "map", { get: () => map, set: (v) => { if (v === null) throw new TypeError("Cannot read properties of undefined (reading 'getRootNode')"); map = v; } });
      this.addEventListener = function () {};
      o.map.el.appendChild(o.content);
    } },
  } };
  window.__idxMapsReady && window.__idxMapsReady();
  setTimeout(() => window.gm_authFailure && window.gm_authFailure(), 50);
`;

test("IDX-UI-055 AC-W16: when Google rejects the key after drawing the map, the chat stays on screen and the card offers the Google Maps links", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/config", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ maps: { key: "AIzaTEST_key-0123456789abcdef", mapId: "testmap" } }) }));
  await page.route("https://maps.googleapis.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: MAPS_REJECTS_KEY }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, [reply("homes", "*Homes*", { homes: [1, 2].map((n) => ({ ...home(n), lat: 34.14 + n / 1000, lng: -118.15 })) })]);
  await page.locator(".map-card").getByRole("button", { name: "Show map" }).click();
  await expect(page.locator(".map-card")).toContainText("The map is unavailable right now.");
  await expect(page.locator(".map-card").getByRole("link", { name: /Open 1 Sample Avenue, Pasadena in Google Maps/ })).toBeVisible();
  await expect(page.locator(".home-tile")).toHaveCount(2);
  await expect(page.getByPlaceholder(/Ask about a home/)).toBeVisible();
  expect(errors.filter((e) => /getRootNode/.test(e)), "nothing escapes to the page").toEqual([]);
});

