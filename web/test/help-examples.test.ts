// UI formatting F5 (D179, AC-U1, AC-U14): Help on the web is grouped example buttons, not typed commands.
import { expect, test, type Page } from "@playwright/test";

const help = {
  kind: "examples",
  title: "What I can do",
  lead: "Ask in your own words, or start with one of these.",
  groups: [
    { title: "Find homes", examples: [{ label: "3 bed condo in Irvine under $1.2M", message: "3 bed condo in Irvine under $1.2M" }, { label: "A quiet cabin among pines", message: "a quiet cabin among pines" }] },
    { title: "Market numbers", examples: [{ label: "How's the market in Pasadena?", message: "how's the market in Pasadena?" }] },
  ],
  note: "On a home's card: open it, More like this, Can I offer less?, Similar sales, Email me this listing, or Hide.",
};
const TEXT = '*What I can do*\n• Find homes: "3 bed condo in Irvine under $1.2M"\n• Follow-ups: "more", "#2", "reset".';

async function seed(page: Page, messages: unknown[]) {
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    ["idx-exchange-demo-v1", JSON.stringify([{ id: "chat-f5", title: "Help", updatedAt: Date.now(), messages }])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Help/ }).first().click();
}

test("IDX-UI-079 D179, AC-U1/U14: Help draws its groups as headed cards of example buttons with no typed command or '#N'; a button sends its example; a malformed examples view falls back to the text", async ({ page, context }) => {
  await seed(page, [
    { id: "u", role: "user", text: "what can you do?" },
    { id: "a", role: "assistant", live: true, text: TEXT, view: help },
    { id: "u2", role: "user", text: "help again" },
    { id: "b", role: "assistant", live: true, text: "Fallback help text.", view: { ...help, groups: [{ title: "Too many", examples: Array.from({ length: 5 }, (_, i) => ({ label: `x${i}`, message: `x${i}` })) }] } },
  ]);
  const view = page.locator(".examples-view");
  await expect(view).toHaveCount(1);
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("What I can do");
  await expect(view.locator(".examples-group h4")).toHaveText(["Find homes", "Market numbers"]);
  await expect(view.getByRole("button")).toHaveText(["3 bed condo in Irvine under $1.2M", "A quiet cabin among pines", "How's the market in Pasadena?"]);
  const drawn = await view.innerText();
  expect(drawn).not.toMatch(/Say "|#\d|Follow-ups/);
  for (const box of await view.getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
  await expect(page.getByText("Fallback help text.")).toBeVisible();

  await view.getByRole("button", { name: "How's the market in Pasadena?" }).click();
  await expect(page.locator(".message.user, [data-role=user]").last()).toContainText("how's the market in Pasadena?");

  // At 375px the groups stack without sideways scroll.
  const phone = await context.newPage();
  await seed(phone, [{ id: "u", role: "user", text: "what can you do?" }, { id: "a", role: "assistant", live: true, text: TEXT, view: help }]);
  await phone.setViewportSize({ width: 375, height: 800 });
  await expect(phone.locator(".examples-view")).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
