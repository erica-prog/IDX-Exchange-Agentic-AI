import { test, expect, type Page } from "@playwright/test";

// The theme of docs/plans/chat-ux-refresh-plan.md, slice W1 (D149): hit areas, text size, focus, reduced motion,
// and one gradient brand mark with no review tools in the customer interface.

const PAGES = ["/chat", "/", "/primer", "/guides/prompts"];

/** Every visible control smaller than 44 by 44px, except links that sit inside a sentence (WCAG 2.5.8 exempts them). */
async function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, a[href], input, textarea, select, summary, [role=button]")]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height) return false;
        const inline = e.tagName === "A" && getComputedStyle(e).display === "inline";
        return !inline && (r.width < 44 || r.height < 44);
      })
      .map((e) => {
        const r = e.getBoundingClientRect();
        return `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
      }),
  );
}

test("IDX-UI-044 AC-W2: every control has a 44px hit area on desktop and phone, answers are 16px, and focus shows a 2px ring", async ({ page }) => {
  for (const size of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(size);
    for (const path of PAGES) {
      await page.goto(path);
      expect(await smallControls(page), `${path} at ${size.width}px`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/chat");
  await page.getByRole("button", { name: /Find a place to call home/ }).click();
  await expect(page.getByRole("button", { name: /The garden bungalow.*View details/ })).toBeVisible();
  expect(await smallControls(page), "with an answer and its controls on screen").toEqual([]);
  const answer = page.locator(".answer-text").first();
  await expect(answer).toHaveCSS("font-size", "16px");
  const copy = page.getByRole("button", { name: "Copy answer" }).first();
  await copy.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => {
    const s = getComputedStyle(document.activeElement!);
    return { style: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor };
  });
  expect(ring).toEqual({ style: "solid", width: "2px", color: "rgb(37, 99, 235)" });
});

test("IDX-UI-045 AC-W10/AC-W11: reduced motion stops transitions; every page shows the one gradient brand mark and no review tools", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/chat");
  const duration = await page.getByRole("button", { name: "Send message", exact: true }).evaluate((e) => getComputedStyle(e).transitionDuration);
  expect(parseFloat(duration)).toBeLessThan(0.001);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/chat");
  const normal = await page.getByRole("button", { name: "Send message", exact: true }).evaluate((e) => getComputedStyle(e).transitionDuration);
  expect(parseFloat(normal)).toBeGreaterThan(0.1);
  for (const path of PAGES) {
    await page.goto(path);
    const marks = await page.evaluate(() =>
      [...document.querySelectorAll("svg.brand-mark")].map((svg) => [...svg.querySelectorAll("path")].map((p) => p.getAttribute("stroke") ?? "")),
    );
    expect(marks.length, `${path} shows the brand mark`).toBeGreaterThan(0);
    for (const strokes of marks) {
      expect(strokes.every((s) => /^url\(#brand-(left|right)-/.test(s)), `${path}: gradient strokes`).toBe(true);
    }
    await expect(page.getByText(/UX Audit|UX Diff|Before vs\.? After|Parent-Child RAG/i)).toHaveCount(0);
  }
});
