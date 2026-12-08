// Issues-3 U3 (docs/plans/issues-3-plan.md, D198, D199; AC-I5, AC-I6): a home's details buttons show the home in the
// visitor's bubble, and a map that cannot load becomes a location card with one link to Google Maps.
import { expect, test, type Page } from "@playwright/test";

const STORAGE_KEY = "idx-exchange-demo-v1";
const DETAIL = {
  kind: "homeDetail", id: "1118353438", status: "Active", address: "22058 Manarola", place: "Walnut, CA 91789", homeKind: "house", hasPhoto: true,
  kpis: [{ label: "Asking price", value: "$1,995,930" }],
  timeline: [{ label: "On market", value: "Jun 23, 2025" }],
  groups: [{ title: "Structure", rows: [{ label: "Type", value: "Single family" }] }],
  representation: [{ label: "Listing agent", value: "Agent Example" }],
  location: { lat: 34.02, lng: -117.86 },
  locationFacts: [
    { label: "Address", value: "22058 Manarola" },
    { label: "Community", value: "Walnut" },
    { label: "ZIP code", value: "91789" },
    { label: "County", value: "Los Angeles" },
    { label: "School district", value: "Walnut Valley Unified" },
  ],
};
const bound = (ask: string, label: string) => ({ label, message: label, resultAction: { kind: "homeAsk", ask, home: "1118353438", status: "Active" } });

async function open(page: Page) {
  const chat = {
    id: "chat-u3", title: "Manarola", updatedAt: Date.now(),
    messages: [
      { id: "q", role: "user", text: "tell me about 22058 Manarola" },
      {
        id: "d", role: "assistant", live: true, text: "", view: DETAIL,
        photo: { url: "https://photos.example/manarola/1.jpg", alt: "Listing photo of 22058 Manarola", count: 1 },
        actions: [bound("similar", "More like 22058 Manarola"), bound("negotiate", "Can I offer less on 22058 Manarola?"), bound("market", "Walnut market summary")],
      },
    ],
  };
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    [STORAGE_KEY, JSON.stringify([chat])],
  );
  await page.route("https://photos.example/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("/chat");
}

test("IDX-UI-095 AC-I5, D198: a details button names the home, and the visitor's bubble shows that home by address beside what was asked", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const buttons = page.locator(".reply-actions button");
  await expect(buttons).toHaveText(["More like 22058 Manarola", "Can I offer less on 22058 Manarola?", "Walnut market summary"]);
  await page.getByRole("button", { name: "Can I offer less on 22058 Manarola?" }).click();
  const bubble = page.locator(".user-bubble.with-home").last();
  await expect(bubble.locator(".bubble-home")).toHaveText("Can I offer less?22058 Manarola, Walnut");
  // As a card's Hide or Why (N1): the bubble is the home and what was asked; the listing ID travels in the action.
  await expect(bubble).toHaveText("Can I offer less?22058 Manarola, Walnut");
});

test("IDX-UI-091 AC-I6, D199: when the map cannot load, the home's map card shows address, community, ZIP, county and school district, with one 'Open in Google Maps' link", async ({ page }) => {
  await page.route("**/api/config", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ maps: null }) }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const card = page.locator(".detail-map .map-card");
  await card.getByRole("button", { name: "Show map" }).click();
  await expect(card).toContainText("The map is unavailable right now. Here is where this home is, from its record.");
  const facts = card.locator(".location-facts");
  await expect(facts.locator("dt")).toHaveText(["Address", "Community", "ZIP code", "County", "School district"]);
  await expect(facts.locator("dd")).toHaveText(["22058 Manarola", "Walnut", "91789", "Los Angeles", "Walnut Valley Unified"]);
  const links = card.getByRole("link");
  await expect(links).toHaveCount(1);
  await expect(links.first()).toHaveText("Open in Google Maps (opens in a new tab)");
  await expect(links.first()).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=34\.020000,-117\.860000/);
  // A list of homes keeps its own links, one per home (AC-W16 unchanged).
  await expect(card.locator(".map-links")).toHaveCount(0);
});
