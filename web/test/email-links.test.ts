// An email's "Open web" button opens a new chat that asks for that home or that city's market straight away.
import { expect, test } from "@playwright/test";

test("IDX-UI-097 /chat?home=<id> opens a new chat showing that home, and a reload does not start another chat", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat?home=sample-1");
  await expect(page.locator(".user-bubble").last()).toHaveText("Show me listing sample-1");
  await expect(page.getByText("The courtyard home").first()).toBeVisible();
  await expect(page).toHaveURL(/\/chat$/);
  await page.reload();
  await expect(page.locator(".user-bubble")).toHaveCount(1);
});

test("IDX-UI-098 /chat?market=<city> opens a new chat with that city's market analysis; a crafted value runs nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat?market=Pasadena");
  await expect(page.locator(".user-bubble").last()).toHaveText("Give me the full analysis for Pasadena");
  await expect(page.getByText(/illustrative three-month snapshot/i)).toBeVisible({ timeout: 15_000 });

  await page.goto("/chat?market=%3Cscript%3Ealert(1)%3C%2Fscript%3E");
  await expect(page.locator(".composer textarea, textarea").first()).toHaveValue("");
});
