import { test, expect, type Locator } from "@playwright/test";

// The prompt guide's sidebar (D115-D118): one row style for the guide links and the sections, a grey hover or focus,
// and a green row for the section being read.

// Since the theme refresh (D149) the guide colours are the shared tokens: --canvas-2 and --accent-tint.
const SOFT = "rgb(248, 250, 252)"; // --guide-soft: hover and keyboard focus
const GREEN = "rgb(239, 246, 255)"; // --guide-green-bg (now the accent tint): the current page or section

/** The left edge of a link's text, not of its box. */
function textLeft(link: Locator) {
  return link.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().left;
  });
}

test("IDX-UI-041 D115-D118: the guide sidebar rows line up, hover is grey, and the section being read stays green", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/guides/prompts");
  const nav = page.getByRole("navigation", { name: "Guides" });

  // D115: both guide links are the same kind of row.
  const here = nav.getByRole("link", { name: "User prompt guide" });
  const other = nav.getByRole("link", { name: /Real estate data primer/ });
  expect(Math.abs((await textLeft(here)) - (await textLeft(other))), "the two labels start at the same place").toBeLessThanOrEqual(1);
  const [hereBox, otherBox] = [await here.boundingBox(), await other.boundingBox()];
  expect(Math.abs(hereBox!.height - otherBox!.height), "the two rows are the same height").toBeLessThanOrEqual(1);
  await expect(here).toHaveCSS("background-color", GREEN);
  await expect(other).toHaveCSS("font-size", "13px");
  await other.hover();
  await expect(other).toHaveCSS("background-color", SOFT);

  // D116/D118: section rows highlight grey on hover and on keyboard focus.
  const sections = nav.locator("ol a");
  await expect(sections).toHaveCount(10);
  await expect(nav.locator('[aria-current="location"]'), "nothing is current in the intro").toHaveCount(0);
  await sections.nth(2).hover();
  await expect(sections.nth(2)).toHaveCSS("background-color", SOFT);
  await page.mouse.move(1200, 10);
  await other.focus();
  await page.keyboard.press("Tab");
  await expect(sections.nth(0)).toBeFocused();
  await expect(sections.nth(0)).toHaveCSS("background-color", SOFT);

  // D117: a clicked section is current, and stays green while the pointer is still on it.
  await sections.nth(4).click();
  await expect(sections.nth(4)).toHaveAttribute("aria-current", "location");
  await expect(sections.nth(4)).toHaveCSS("background-color", GREEN);
  await expect(nav.locator('[aria-current="location"]')).toHaveCount(1);

  // Scrolling moves the current section to the one being read.
  await page.mouse.move(1200, 10);
  const eighth = (await sections.nth(7).getAttribute("href"))!;
  await page.locator(eighth).evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(sections.nth(7)).toHaveAttribute("aria-current", "location");
  await expect(nav.locator('[aria-current="location"]')).toHaveCount(1);

  // The last section can be current although the page cannot bring it to the top.
  await sections.nth(9).click();
  await page.mouse.move(1200, 10);
  await expect(sections.nth(9)).toHaveAttribute("aria-current", "location");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(200);
  await expect(sections.nth(9)).toHaveAttribute("aria-current", "location");

  // Back in the intro, no section is current.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(nav.locator('[aria-current="location"]')).toHaveCount(0);

  // A link to a section opens at that section, marked current.
  await page.goto("/guides/prompts#compare");
  await expect(nav.getByRole("link", { name: /03\s+Open and compare homes/ })).toHaveAttribute("aria-current", "location");
  expect(await page.locator("#compare").evaluate((el) => Math.round(el.getBoundingClientRect().top))).toBeLessThanOrEqual(30);
});
