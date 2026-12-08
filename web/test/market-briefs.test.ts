// UI formatting F6 (D175, D176, AC-U9, AC-U14): a city comparison draws as city cards side by side, not pipe rows.
// The fixture is the brief the server built for "compare Irvine and Pasadena" (MySQL, 2026-12-06).
import { expect, test, type Page } from "@playwright/test";

const card = (city: string, sales: string, range: string, rows: Array<[string, string]>, read: string) => ({
  title: city,
  rows: [{ label: "Closed sales", value: sales, notes: [range] }, ...rows.map(([label, value]) => ({ label, value })), { label: "My read", value: read }],
});
const compare = {
  kind: "brief",
  title: "Irvine vs Pasadena",
  lead: "By my read of four closed-sale signals, Irvine reads as leaning toward buyers, and Pasadena reads as a seller's market.",
  kpis: [],
  cards: [
    card("Irvine", "794", "From Mar 31 to Aug 13, 2026", [["Median sale price", "$1,486,500"], ["Price per square foot", "$812/sq ft"], ["Days on market (median)", "23 days"], ["Sale-to-list ratio", "98%"]], "Leaning toward buyers"),
    card("Pasadena", "441", "From Mar 31 to Aug 12, 2026", [["Median sale price", "$1,298,000"], ["Price per square foot", "$831/sq ft"], ["Days on market (median)", "17 days"], ["Sale-to-list ratio", "103.2%"]], "A seller's market"),
    { title: "Difference", rows: [{ label: "Median sale price", value: "Irvine higher by 15%" }, { label: "Sale-to-list ratio", value: "Irvine lower by 5.2 points" }] },
  ],
  source: "Source: MLS closed residential sales in Irvine and Pasadena (sale prices, not asking prices) from Mar 31 to Aug 13, 2026; historical data through Aug 14, 2026.",
};
const TEXT = "*Irvine vs Pasadena*\nMedian sale price: Irvine $1,486,500 | Pasadena $1,298,000 (Irvine higher by 15%)";

async function seed(page: Page, messages: unknown[]) {
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    ["idx-exchange-demo-v1", JSON.stringify([{ id: "chat-f6", title: "Compare", updatedAt: Date.now(), messages }])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Compare/ }).first().click();
}

test("IDX-UI-082 AC-U9, AC-U14: a city comparison draws the reading as its lead, one card per city side by side with tabular values, a Difference card, the source and the closing sentence under it, with no pipe rows; at 375px the cards stack without sideways scroll", async ({ page, context }) => {
  const messages = [
    { id: "u", role: "user", text: "compare Irvine and Pasadena" },
    { id: "a", role: "assistant", live: true, text: TEXT, view: compare, after: "You can compare up to five cities in one question." },
  ];
  await page.setViewportSize({ width: 1280, height: 900 });
  await seed(page, messages);
  const view = page.locator(".brief-view");
  await expect(view).toHaveCount(1);
  await expect(view.locator(".brief-lead")).toHaveText(compare.lead);
  const cards = view.locator(".brief-card");
  await expect(cards.locator("h4")).toHaveText(["Irvine", "Pasadena", "Difference"]);
  await expect(cards.nth(0).locator(".brief-rows > div").nth(1).locator("dt")).toHaveText("Median sale price:");
  await expect(cards.nth(0).locator(".brief-rows > div").nth(1).locator("dd").first()).toHaveText("$1,486,500");
  const [a, b] = await Promise.all([cards.nth(0).boundingBox(), cards.nth(1).boundingBox()]);
  expect(Math.abs(a!.y - b!.y), "the two city cards sit side by side").toBeLessThan(2);
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(await view.innerText()).not.toContain("|");
  await expect(view.locator(".brief-source")).toHaveText(compare.source);
  await expect(page.getByText("You can compare up to five cities in one question.")).toBeVisible();

  const phone = await context.newPage();
  await seed(phone, messages);
  await phone.setViewportSize({ width: 375, height: 800 });
  const phoneCards = phone.locator(".brief-view .brief-card");
  await expect(phoneCards).toHaveCount(3);
  const [p, q] = await Promise.all([phoneCards.nth(0).boundingBox(), phoneCards.nth(1).boundingBox()]);
  expect(q!.y, "stacked on a phone").toBeGreaterThan(p!.y + p!.height - 1);
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
