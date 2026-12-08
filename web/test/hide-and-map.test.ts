// UI formatting F7 (D182, Intent E): Hide on search and sold cards, client-side and saved with the chat; a
// recommendation card keeps its server Hide; and a home's map card can be removed and brought back.
import { expect, test, type Page } from "@playwright/test";

const STORAGE_KEY = "idx-exchange-demo-v1";
const PAGE_ID = "11111111-1111-4111-8111-111111111101";
const home = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `demo-${n}`, name: `${100 + n} Olive Walk`, city: "Pasadena", askingPrice: 750_000 + n * 25_000, beds: 3, baths: 2, sqft: 1_200,
  description: "", position: n, priceLabel: "asking price", pageId: PAGE_ID, lat: 34.14 + n / 1000, lng: -118.14, ...extra,
});
const DETAIL = {
  kind: "homeDetail", id: "1118353438", status: "Active", address: "22058 Manarola", place: "Walnut, CA 91789", homeKind: "house", hasPhoto: false,
  kpis: [{ label: "Asking price", value: "$1,995,930" }],
  timeline: [{ label: "On market", value: "Jun 23, 2025" }],
  groups: [{ title: "Structure", rows: [{ label: "Type", value: "Single family" }] }],
  representation: [{ label: "Listing agent", value: "Agent Example" }],
  location: { lat: 34.02, lng: -117.86 },
};

async function open(page: Page, messages: unknown[]) {
  const chat = { id: "chat-f7", title: "Hide", updatedAt: Date.now(), messages: [{ id: "q", role: "user", text: "homes in Pasadena" }, ...messages] };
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
  await page.getByRole("button", { name: /^Hide/ }).first().click();
}

test("IDX-UI-084 F7, D182, AC-U13: a search card's Hide removes it from that list in this browser, sends nothing, updates the map count, says how many are hidden with a way back, and survives a reload; a sold list hides the same way; a recommendation card keeps its server Hide", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, [
    { id: "search", role: "assistant", live: true, text: "Homes in Pasadena:", resultPage: { id: PAGE_ID, type: null, more: false }, homes: [home(1), home(2), home(3)] },
    { id: "sold", role: "assistant", live: true, text: "Recent sales:", homes: [home(4, { pageId: undefined, status: "Sold", closeDate: "2026-07-15", priceLabel: "sale price" }), home(5, { pageId: undefined, status: "Sold", closeDate: "2026-07-20", priceLabel: "sale price" })] },
    { id: "recs", role: "assistant", live: true, text: "Recommended:", resultPage: { id: PAGE_ID, type: null, more: false, mode: "recommend" }, homes: [home(6)] },
  ]);
  const search = page.locator(".homes").nth(0);
  await expect(search.locator(".home-tile")).toHaveCount(3);
  const hide = search.getByRole("button", { name: "Hide 102 Olive Walk from this list" });
  const box = await hide.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  const users = await page.locator(".user-bubble").count();
  await hide.click();
  await expect(search.locator(".home-tile")).toHaveCount(2);
  await expect(search.getByText("102 Olive Walk")).toHaveCount(0);
  await expect(search.locator(".map-card h4")).toHaveText("Where these 2 homes are");
  await expect(search.locator(".hidden-homes")).toContainText("1 home hidden from this list.");
  await expect(page.locator(".user-bubble")).toHaveCount(users);

  // A sold list hides the same way.
  const sold = page.locator(".homes").nth(1);
  await sold.getByRole("button", { name: "Hide 104 Olive Walk from this list" }).click();
  await expect(sold.locator(".home-tile")).toHaveCount(1);

  // A recommendation card keeps the server Hide (D173), not the local one.
  const recs = page.locator(".homes").nth(2);
  await expect(recs.getByRole("button", { name: "Hide 106 Olive Walk from these recommendations" })).toBeVisible();
  await expect(recs.getByRole("button", { name: /from this list$/ })).toHaveCount(0);

  // Saved with the chat: still hidden after a reload, and "Show it again" brings it back.
  await page.reload();
  await page.getByRole("button", { name: /^Hide/ }).first().click();
  const again = page.locator(".homes").nth(0);
  await expect(again.locator(".home-tile")).toHaveCount(2);
  await again.getByRole("button", { name: "Show it again" }).click();
  await expect(again.locator(".home-tile")).toHaveCount(3);
  await expect(again.locator(".hidden-homes")).toHaveCount(0);
});

test("IDX-UI-085 F7, Intent E: a home's map card has a Remove control; removed, it leaves a line with a way back; the choice survives a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, [{ id: "detail", role: "assistant", live: true, text: "*22058 Manarola, Walnut*", view: DETAIL }]);
  const detail = page.locator(".home-detail");
  const remove = detail.getByRole("button", { name: "Remove the map card" });
  const box = await remove.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  await remove.click();
  await expect(detail.locator(".map-card")).toBeHidden();
  await expect(detail.getByText("Map removed.")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /^Hide/ }).first().click();
  await expect(page.locator(".home-detail .map-card")).toBeHidden();
  await page.getByRole("button", { name: "Show the map card again" }).click();
  await expect(page.locator(".home-detail .map-card h4")).toBeVisible();
  await expect(page.locator(".home-detail .map-card h4")).toHaveText("Where this home is");
});

test("IDX-UI-086 F7: a saved chat with a malformed hidden list or map flag is not loaded as valid history", async ({ page }) => {
  const chat = { id: "chat-bad", title: "Bad", updatedAt: Date.now(), messages: [{ id: "search", role: "assistant", live: true, text: "Homes:", homes: [home(1)], hiddenHomes: [1, 2] }] };
  await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [STORAGE_KEY, JSON.stringify([chat])]);
  await page.goto("/chat");
  await expect(page.getByText("Saved chats could not be loaded")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Bad/ })).toHaveCount(0);
});
