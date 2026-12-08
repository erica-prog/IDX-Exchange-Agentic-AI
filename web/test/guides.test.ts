import { test, expect } from "@playwright/test";

test("IDX-UI-022 D92: the Guides menu opens both guides from the landing page, closes on Escape, and the phone menu lists them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "Guides" });
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await expect(page.getByRole("link", { name: /User prompt guide/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("link", { name: /Real estate data primer/ }).click();
  await expect(page).toHaveURL(/\/primer$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Real estate data.");
  await expect(page).toHaveTitle("IDXExchange · Real estate data primer");

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).click();
  const mobile = page.getByRole("navigation", { name: "Mobile navigation" });
  await mobile.getByRole("link", { name: "User prompt guide" }).click();
  await expect(page).toHaveURL(/\/guides\/prompts$/);
});

test("IDX-UI-023 D89: the primer overview lists the eleven lessons; a lesson leads to the next and back to the overview", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/primer");
  await expect(page.locator(".path-lesson")).toHaveCount(11);
  await expect(page.getByText("Download primer PDF")).toHaveCount(0);
  await page.getByRole("link", { name: "Start with MLS fundamentals" }).click();
  await expect(page).toHaveURL(/\/primer\/mls-fundamentals$/);
  await expect(page.getByRole("heading", { level: 1, name: "MLS fundamentals" })).toBeVisible();
  await expect(page.getByText("LESSON 01 OF 11")).toBeVisible();
  await expect(page.getByText("Source: Real Estate Data Analyst Primer · Section 1")).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "BathroomsTotalInteger" })).toBeVisible();
  await expect(page.getByText("Source: Trestle Property Metadata · BathroomsTotalInteger, page 3")).toBeVisible();
  await expect(page.getByRole("link", { name: /01\s+MLS fundamentals/ })).toHaveAttribute("aria-current", "page");
  await page.getByRole("navigation", { name: "On this page" }).getByRole("link", { name: "Key data fields" }).click();
  await expect(page).toHaveURL(/#key-data-fields$/);
  await page.getByRole("link", { name: /UP NEXT · LESSON 02/ }).click();
  await expect(page).toHaveURL(/\/primer\/transaction-lifecycle$/);
  await page.goto("/primer/analyst-mindset");
  await expect(page.getByRole("link", { name: /Back to the primer overview/ })).toBeVisible();
  await page.goto("/primer/not-a-lesson");
  await expect(page.getByRole("heading", { name: "That lesson isn’t in the primer." })).toBeVisible();
  await page.getByRole("link", { name: "Primer overview" }).click();
  await expect(page).toHaveURL(/\/primer$/);
});

test("IDX-UI-024 D94: Ask the primer on a lesson opens a new chat with the primer selected and the question waiting, not sent", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/primer/days-on-market");
  await expect(page.getByText("IN THIS ASSISTANT’S NUMBERS")).toBeVisible();
  await page.getByRole("link", { name: /Ask the primer/ }).click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByRole("button", { name: "Ask the primer" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Source: Real Estate Data Analyst Primer")).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Ask about homes or the market" })).toHaveValue("What does days on market mean?");
  await expect(page.getByLabel("Your message")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Ask about homes or the market" })).toHaveValue("");
});

test("IDX-UI-025 D90: the prompt guide's sections are linked from its navigation and Copy puts the prompt on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/guides/prompts");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Better questions.");
  const sections = page.getByRole("navigation", { name: "Guides" }).locator("ol a");
  await expect(sections).toHaveCount(10);
  await sections.filter({ hasText: "Ask the primer" }).click();
  await expect(page).toHaveURL(/#primer$/);
  await expect(page.getByText("Source: Real Estate Data Analyst Primer · Clear")).toBeVisible();
  const copy = page.getByRole("button", { name: "Copy “What is the transaction lifecycle?”" });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("What is the transaction lifecycle?");
  // The page shows the guide's date under its closing links (the longer "Source: ..." wording was never shipped).
  await expect(page.locator(".guide-continue").getByText("Updated December 7, 2026")).toBeVisible();
});

test("IDX-UI-099 the prompt guide covers the card buttons, saved homes, city rankings, definitions, the price check, the map and the email buttons, and no longer says web emails lack a button", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/guides/prompts");
  for (const prompt of ["Which cities have the lowest days on market?", "What is supply?", "Is it a good price?", "Email me this listing."]) {
    await expect(page.getByRole("button", { name: `Copy “${prompt}”` })).toBeVisible();
  }
  const main = page.locator("main");
  for (const button of ["View details", "More like this", "♡", "×", "Where this home is", "Email me this listing"]) {
    await expect(main.locator(".guide-chip", { hasText: button }).first()).toBeVisible();
  }
  await expect(main).toContainText("Saved list at the top of the chat");
  await expect(main).toContainText("Open WhatsApp starts a WhatsApp chat");
  await expect(main).toContainText("Open web opens web chat");
  await expect(main).not.toContainText("omit that button");
  await expect(main).not.toContainText("full descriptions stay in chat");
  await expect(page.getByRole("button", { name: "Copy “More like #2 and less like #3.”" })).toBeVisible();
  await expect(main).toContainText("“Where is it?”");
});

test("IDX-UI-026 D93/D88: the chat sidebar links to the primer (a card, or a book on the rail), and the guide pages fit a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 760 });
  await page.goto("/chat");
  const card = page.getByRole("link", { name: /Data primer/ });
  await expect(card).toContainText("Read the guide →");
  await expect(card).toHaveAttribute("href", "/primer");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  const rail = page.getByRole("link", { name: "Data primer: read the guide" });
  await expect(rail).toBeVisible();
  await expect(rail).toHaveJSProperty("offsetWidth", 40);
  await expect(rail.locator("img")).toHaveJSProperty("naturalWidth", 18);

  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of ["/", "/primer", "/primer/mls-fundamentals", "/primer/property-types", "/guides/prompts", "/missing"]) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, `${path} fits a phone`).toBe(false);
  }
});
