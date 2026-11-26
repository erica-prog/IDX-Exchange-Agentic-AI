import { test, expect } from "@playwright/test";

const preview = "A spacious home with an enclosed garden...";
const ending = "The final sentence remains available.";
const full = "A spacious home with an enclosed garden. ".repeat(25) + "\n\n" + ending;

test("IDX-UI-035 long listing descriptions expand and collapse without duplicating the preview or footer", async ({ page }, testInfo) => {
  await page.addInitScript(({ preview, full }) => localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
    id: "description-chat", title: "Selected home", updatedAt: 1,
    messages: [{ id: "description-reply", role: "assistant", text: "#1 *Selected home, Irvine*", live: true,
      description: { preview, full }, after: 'Say "more like this" for similar homes.\n\nSource: MLS listing feed.' }],
  }])), { preview, full });
  await page.goto("/chat");
  const section = page.getByRole("region", { name: "Listing description" });
  await expect(section).toContainText(preview);
  await expect(section).not.toContainText(ending);
  const expand = section.getByRole("button", { name: "Read full description", exact: true });
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  await expand.focus();
  await page.keyboard.press("Enter");
  await expect(section).toContainText(ending);
  await expect(section.getByRole("button", { name: "Show less", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(section.locator("p")).toHaveCount(2);
  await expect(page.getByText("Source: MLS listing feed.", { exact: true })).toHaveCount(1);
  await expect(page.getByText('Say "more like this" for similar homes.', { exact: true })).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("full-description-desktop.png") });
  await section.getByRole("button", { name: "Show less", exact: true }).click();
  await expect(section).not.toContainText(ending);
  await expect(expand).toBeFocused();
  await page.reload();
  await expand.click();
  await expect(section).toContainText(ending);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(section.getByRole("button", { name: "Show less", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath("full-description-mobile.png") });
});

test("IDX-UI-036 short, missing and legacy descriptions have no unnecessary expand control", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
    id: "short-chat", title: "Home", updatedAt: 1, messages: [
      { id: "short", role: "assistant", text: "Home facts", live: true, description: { preview: "A short description.", full: "A short description." } },
      { id: "missing", role: "assistant", text: "No description from the listing agent.", live: true },
      { id: "legacy", role: "assistant", text: "An older saved preview...", live: true },
    ],
  }])));
  await page.goto("/chat");
  await expect(page.getByText("A short description.", { exact: true })).toBeVisible();
  await expect(page.getByText("No description from the listing agent.", { exact: true })).toBeVisible();
  await expect(page.getByText("An older saved preview...", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Read full description" })).toHaveCount(0);
});

test("IDX-UI-037 expansion is local to each reply and MLS remarks remain literal text", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
    id: "two-home-chat", title: "Two homes", updatedAt: 1, messages: [
      { id: "home-a", role: "assistant", text: "Home A", live: true, description: { preview: "Home A preview...", full: "Home A full description. <script>window.unexpected = true</script>" } },
      { id: "home-b", role: "assistant", text: "Home B", live: true, description: { preview: "Home B preview...", full: "Home B full description." } },
    ],
  }])));
  await page.goto("/chat");
  const sections = page.getByRole("region", { name: "Listing description" });
  await sections.nth(0).getByRole("button", { name: "Read full description" }).click();
  await expect(sections.nth(0)).toContainText("<script>window.unexpected = true</script>");
  await expect(sections.nth(1)).toContainText("Home B preview...");
  await expect(sections.nth(1)).not.toContainText("Home B full description.");
  expect(await page.evaluate(() => "unexpected" in window)).toBe(false);
});
