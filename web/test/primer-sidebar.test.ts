import { test, expect } from "@playwright/test";

test("IDX-UI-019 D86: the sidebar collapses to an icon rail, keeps named controls, and stays collapsed after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto("/chat");
  const sidebar = page.getByRole("complementary", { name: "Chat navigation" });
  await expect(sidebar).toHaveJSProperty("offsetWidth", 254);
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveJSProperty("offsetWidth", 72);
  for (const name of ["Expand sidebar", "New chat", "Search conversations", "Clear history"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(sidebar.locator(".section-label")).toBeHidden();
  await page.reload();
  await expect(sidebar).toHaveJSProperty("offsetWidth", 72);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(sidebar).toHaveJSProperty("offsetWidth", 254);
  await expect(sidebar.locator(".section-label")).toBeVisible();
});

test("IDX-UI-020 D84: Ask the primer shows the source chip, stays with its conversation until Clear, and a new chat starts without it", async ({ page }) => {
  await page.goto("/chat");
  const toggle = page.getByRole("button", { name: "Ask the primer" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeVisible();
  const box = page.getByRole("textbox", { name: "Ask about homes or the market" });
  await box.fill("What does days on market mean?");
  await box.press("Enter");
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Ask the primer" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "New chat" }).click();
  await expect(page.getByRole("button", { name: "Ask the primer" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeHidden();
  await page.getByRole("button", { name: /What does days on market mean/ }).first().click();
  await page.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(page.getByRole("button", { name: "Ask the primer" })).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeHidden();
});

test("IDX-UI-021 D86: on a phone the drawer stays, there is no collapse button, and the primer chip fits", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/chat");
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toHaveCount(0);
  await page.getByRole("button", { name: "Ask the primer" }).click();
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBe(false);
});
