// Issues-2 N1 (D173, AC-N1 to AC-N3): the web names a home by its photo and address, never "#N". Every card click and
// card-bound button carries the listing's ID, a recommendation card has Hide, and the user bubble shows the home.
import { expect, test, type Page } from "@playwright/test";

const PAGE_ID = "11111111-1111-4111-8111-111111111101"; // a sample page id (demo.ts), so the sample client answers it
const home = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `demo-${n}`, name: `${100 + n} Olive Walk`, city: "Pasadena", askingPrice: 750_000 + n * 25_000, beds: 3, baths: 2, sqft: 1_200,
  description: "", position: n, priceLabel: "asking price", pageId: PAGE_ID, ...extra,
});
const messages = [
  { id: "u1", role: "user", text: "more like #1" },
  {
    id: "rec", role: "assistant", live: true, text: "Homes like 101 Olive Walk, ranked by how closely they match:",
    resultPage: { id: PAGE_ID, type: null, more: false, mode: "recommend" },
    homes: [home(2), home(3), home(4)],
    after: "Use Hide on a card to drop a home, or More like on a card for homes like it.",
    actions: [
      { label: "Why 102 Olive Walk?", message: "Why 102 Olive Walk?", resultAction: { page: PAGE_ID, kind: "why", home: "demo-2" } },
      { label: "Same city only (Pasadena)", message: "same city only" },
    ],
  },
  { id: "u2", role: "user", text: "sales like 101 Olive Walk" },
  {
    id: "matched", role: "assistant", live: true, text: "*Sales most like 101 Olive Walk*",
    resultPage: { id: PAGE_ID, type: null, more: false, mode: "matched" },
    homes: [home(5, { priceLabel: "sale price", closeDate: "2026-07-15", note: "1 more bed, 0.4 mi away" })],
  },
  { id: "u3", role: "user", text: "a quiet home among pines" },
  // Live cards with no result page (a description search): they once read "#1 · asking price" and sent "#1".
  { id: "plain", role: "assistant", live: true, text: "Homes that read like a quiet home among pines:", homes: [home(6, { pageId: undefined }), home(7, { pageId: undefined })] },
];

async function seed(page: Page) {
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    ["idx-exchange-demo-v1", JSON.stringify([{ id: "chat-n1", title: "Identity", updatedAt: Date.now(), messages }])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Identity/ }).first().click();
}

/** AC-N1: every string a visitor can read or hear in the conversation: text, button names, labels and titles. */
async function drawnStrings(page: Page): Promise<string[]> {
  return page.locator(".message").evaluateAll((nodes) =>
    nodes.flatMap((n) => [
      (n as HTMLElement).innerText,
      ...[...n.querySelectorAll("[aria-label],[title],[alt]")].flatMap((el) => [el.getAttribute("aria-label"), el.getAttribute("title"), el.getAttribute("alt")]),
    ]).filter((s): s is string => Boolean(s)),
  );
}

test("IDX-UI-066 AC-N1/N2/N3, D173: no '#N' on the web; recommendation cards have Hide and no type filter; Hide, a card-bound Why and a card click send the listing, and the bubble shows the home by photo and address", async ({ page }) => {
  await seed(page);
  const rec = page.locator(".message.assistant").filter({ hasText: "Homes like 101 Olive Walk" });
  const tiles = rec.locator(".home-tile");
  await expect(tiles).toHaveCount(3);
  const strings = await drawnStrings(page);
  // The user's own typed words ("more like #1") are theirs; everything the page draws must be free of "#N".
  const offending = strings.filter((s) => /#\d/.test(s) && s.trim() !== "more like #1");
  expect(offending, "no card, button, bubble or hint names a home by number").toEqual([]);
  await expect(rec.locator(".price-kind").first()).toHaveText("asking price");
  const plain = page.locator(".message.assistant").filter({ hasText: "Homes that read like" });
  await expect(plain.locator(".price-kind")).toHaveText(["asking price", "asking price"]);
  // F7 (D182): a search list hides in this browser only; the server Hide stays on recommendations.
  await expect(plain.getByRole("button", { name: /from these recommendations$/ })).toHaveCount(0);
  await expect(plain.getByRole("button", { name: /from this list$/ })).toHaveCount(2);

  // A ranked list and a matched list keep their own scope: no property-type pills.
  await expect(page.locator(".type-filter")).toHaveCount(0);
  // The matched sale shows its difference from the home it was matched to; a sold list has the local Hide only (F7, D182).
  const matched = page.locator(".message.assistant").filter({ hasText: "Sales most like" });
  await expect(matched.locator(".home-note")).toHaveText("1 more bed, 0.4 mi away");
  await expect(matched.getByRole("button", { name: /from these recommendations$/ })).toHaveCount(0);
  await expect(matched.getByRole("button", { name: /from this list$/ })).toHaveCount(1);

  // Hide on the second card: the bubble shows that home, and the reply names the listing the action carried.
  const hide = tiles.nth(1).getByRole("button", { name: "Hide 103 Olive Walk from these recommendations" });
  const box = await hide.boundingBox();
  expect(box!.height, "Hide is a 44px target").toBeGreaterThanOrEqual(44);
  await hide.click();
  const bubble = page.locator(".user-bubble.with-home").last();
  await expect(bubble.locator(".bubble-home")).toHaveText("Hide this home103 Olive Walk, Pasadena");
  await expect(bubble.locator(".bubble-thumb .home-art")).toHaveCount(1);
  await expect(page.locator(".message.assistant").last()).toContainText("103 Olive Walk, Pasadena: the live chat drops it from the recommendations");

  // A card-bound Why under the list: the bubble shows that card's home.
  await rec.getByRole("button", { name: "Why 102 Olive Walk?" }).click();
  await expect(page.locator(".user-bubble.with-home").last().locator(".bubble-home")).toHaveText("Why this home?102 Olive Walk, Pasadena");
  await expect(page.locator(".message.assistant").last()).toContainText("102 Olive Walk, Pasadena: the live chat explains its match score");

  // A live card with no result page opens by its ID (the Saved Homes action), not by "#2".
  await plain.locator(".home-card").nth(1).click();
  await expect(page.locator(".user-bubble.with-home").last().locator(".bubble-home")).toHaveText("View details107 Olive Walk, Pasadena");
  await expect(page.locator(".message.assistant").last()).toContainText("107 Olive Walk, Pasadena");

  // A plain button stays words only.
  await rec.getByRole("button", { name: "Same city only (Pasadena)" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("same city only");
  await expect(page.locator(".user-bubble").last()).not.toHaveClass(/with-home/);
});

test("IDX-UI-067 AC-N2, D173: a card shown without a result page opens by its ID too (no '#N' is sent), and the bubble shows its address", async ({ page }) => {
  await page.goto("/chat");
  await page.getByRole("textbox").first().fill("Find homes in Pasadena under $1M");
  await page.keyboard.press("Enter");
  const tiles = page.locator(".message.assistant").last().locator(".home-tile");
  await expect(tiles).toHaveCount(3);
  await expect(page.locator(".message.assistant").last().locator(".price-kind").first()).toHaveText("sample asking price");
  await tiles.nth(1).locator(".home-card").click();
  await expect(page.locator(".user-bubble.with-home").last().locator(".bubble-home")).toHaveText("View detailsThe garden bungalow, Pasadena");
  await expect(page.getByRole("heading", { name: "The garden bungalow" }).last()).toBeVisible();
  const strings = await drawnStrings(page);
  expect(strings.filter((s) => /#\d/.test(s)), "no '#N' in the sample conversation either").toEqual([]);
});
