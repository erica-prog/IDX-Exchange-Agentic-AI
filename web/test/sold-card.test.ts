import { test, expect } from "@playwright/test";

const heading = "#4 2080 Marich Way 15, Mountain View";
const map = "https://www.google.com/maps?q=37.393283,-122.102130";
const footer = 'Say **"more like this"** for homes for sale like it, **"similar sales"** for what homes like it sold for, or **"how\'s the market there"** for the numbers.';

test("IDX-UI-033 sold-home details render the requested bold title, labelled bullets, map link and footer", async ({ page }, testInfo) => {
  const text = [
    `**${heading}** (sold, not for sale)`, "",
    "* **Sale:** Sold Jul 24, 2026 for $1,000,000.",
    "* **Home:** 3 beds, 2 baths, 1,400 sqft.",
    "* **Location:** Mountain View, CA 94040.",
    `* **Map:** [View on Google Maps](${map})`,
    "* **Representation:** Listed by Agent Example (Example Office).",
    "", "---", "", footer,
  ].join("\n");
  await page.addInitScript((reply) => localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
    id: "sold-detail-card", title: "Sold-home details", updatedAt: 1,
    messages: [{ id: "sold-reply", role: "assistant", text: reply, live: true }],
  }])), text);
  await page.goto("/chat");
  const answer = page.locator(".answer-text").first();
  await expect(answer.locator("p").first().locator("strong")).toHaveText(heading);
  await expect(answer.locator("p").first()).toHaveText(`${heading} (sold, not for sale)`);
  await expect(answer.getByRole("listitem")).toHaveCount(5);
  for (const label of ["Sale:", "Home:", "Location:", "Map:", "Representation:"]) {
    await expect(answer.locator("li strong").filter({ hasText: label })).toHaveText(label);
  }
  await expect(answer.getByRole("link", { name: "View on Google Maps", exact: true })).toHaveAttribute("href", map);
  await expect(answer.locator("hr + p strong")).toHaveText(['"more like this"', '"similar sales"', '"how\'s the market there"']);
  await expect(answer).not.toContainText("https://");
  await page.screenshot({ path: testInfo.outputPath("sold-card-desktop.png") });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(answer.getByRole("link", { name: "View on Google Maps" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("sold-card-mobile.png") });
});

test("IDX-UI-034 reply formatting retains legacy bold and treats HTML and unsafe links as ordinary text", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
    id: "legacy-rich-card", title: "Existing reply", updatedAt: 1,
    messages: [{ id: "legacy-reply", role: "assistant", text: '*Existing heading*\n\n<script>window.unexpected = true</script> [unsafe](javascript:alert(1))', live: true }],
  }])));
  await page.goto("/chat");
  const answer = page.locator(".answer-text").first();
  await expect(answer.locator("strong")).toHaveText("Existing heading");
  await expect(answer).toContainText("<script>window.unexpected = true</script>");
  await expect(answer.getByRole("link")).toHaveCount(0);
  expect(await page.evaluate(() => "unexpected" in window)).toBe(false);
});
