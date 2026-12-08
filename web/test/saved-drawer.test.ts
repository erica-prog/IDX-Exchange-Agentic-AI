import { test, expect, type Page } from "@playwright/test";

// Issues-2 S1 (docs/plans/issues-2-parity-plan.md, D170, AC-S1 to AC-S4): the Saved Homes drawer shows each home's
// photo at 16:10 (the illustration when there is none or it fails), offers View details, Email me listing (active
// homes only) and Remove, and its footer note is never cut off. The browser tests run on the scripted demo, which
// answers the drawer's actions like the live server's openHome action (demo homes demo-1 to demo-9).

const SAVED_KEY = "idx-saved-homes-v1";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

const saved = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `demo-${n}`,
  name: `${100 + n} Olive Walk`,
  city: "Pasadena",
  price: 750_000 + n * 25_000,
  priceLabel: "asking price",
  status: "Active",
  beds: 3,
  baths: 2,
  sqft: 1_200,
  savedAt: "2026-12-02",
  kind: "condo",
  ...extra,
});

async function seed(page: Page, homes: unknown[]) {
  await page.route("https://photos.example.test/**", (route) =>
    route.request().url().endsWith("ok.png") ? route.fulfill({ contentType: "image/png", body: PNG }) : route.fulfill({ status: 404, body: "" }),
  );
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    [SAVED_KEY, JSON.stringify(homes)],
  );
  await page.goto("/chat");
}

test("IDX-UI-062 AC-S1/S2/S3, D170: a saved home shows its photo at 16:10 (the illustration when there is none or it fails), View details opens it in the chat, Email me listing (active only) starts the email, and Remove stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, [
    saved(1, { photo: "https://photos.example.test/ok.png" }),
    saved(2, { photo: "https://photos.example.test/broken.png", kind: "townhouse" }),
    saved(3), // saved before D170: no photo field
    saved(4, { status: "Sold", priceLabel: "sale price" }),
  ]);
  await page.getByRole("button", { name: /^Saved \(4\)$/ }).click();
  const drawer = page.getByRole("dialog", { name: /Saved homes/ });
  const items = drawer.locator(".saved-item");
  await expect(items).toHaveCount(4);
  await expect(items.nth(0).locator(".saved-thumb img")).toHaveAttribute("src", "https://photos.example.test/ok.png");
  await expect(items.nth(0).locator(".saved-thumb img")).toHaveAttribute("alt", "Listing photo of 101 Olive Walk, Pasadena");
  await expect(items.nth(1).locator(".saved-thumb .home-art-label")).toHaveText("Illustration");
  await expect(items.nth(1).locator(".saved-thumb img")).toHaveCount(0);
  await expect(items.nth(2).locator(".saved-thumb .home-art-label")).toHaveText("Illustration");
  const ratio = await items.nth(0).locator(".saved-thumb").evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height);
  expect(ratio).toBeCloseTo(1.6, 1);
  const fallbackRatio = await items.nth(2).locator(".saved-thumb").evaluate((el) => el.getBoundingClientRect().width / el.getBoundingClientRect().height);
  expect(fallbackRatio).toBeCloseTo(1.6, 1);
  // Three actions on an active home; a closed sale has no listing to email.
  await expect(items.nth(0).getByRole("button")).toHaveText(["View details", "Email me listing", "Remove"]);
  await expect(items.nth(3).getByRole("button")).toHaveText(["View details", "Remove"]);
  for (const name of ["View details", "Email me listing"]) {
    const h = await items.nth(0).getByRole("button", { name: new RegExp(`^${name === "View details" ? "View details for" : "Email me the listing for"} 101 Olive Walk$`) }).boundingBox();
    expect(h!.height, `${name} is a 44px target`).toBeGreaterThanOrEqual(44);
  }
  await items.nth(0).getByRole("button", { name: "View details for 101 Olive Walk" }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.locator(".user-bubble.with-home").last()).toHaveText("View details101 Olive Walk, Pasadena");
  await expect(page.locator(".answer-text").last()).toContainText("101 Olive Walk, Pasadena");
  await page.getByRole("button", { name: /^Saved \(4\)$/ }).click();
  await page.getByRole("button", { name: "Email me the listing for 101 Olive Walk" }).click();
  await expect(page.locator(".user-bubble.with-home").last()).toHaveText("Email me this listing101 Olive Walk, Pasadena");
  await expect(page.locator(".answer-text").last()).toContainText('Nothing is sent until you say "send"');
  await page.getByRole("button", { name: /^Saved \(4\)$/ }).click();
  await page.getByRole("button", { name: "Remove 104 Olive Walk from saved homes" }).click();
  await expect(page.getByRole("dialog", { name: /Saved homes/ }).locator(".saved-item")).toHaveCount(3);
});

test("IDX-UI-063 AC-S4: with a long shortlist the footer note ends inside the drawer with room below it, and no card is cut off at the right, on a 375px phone and on a desktop with a scrollbar", async ({ page }) => {
  await seed(page, Array.from({ length: 8 }, (_, i) => saved(i + 1, { photo: "https://photos.example.test/ok.png" })));
  for (const size of [{ width: 375, height: 812 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    // The reported screenshot: a browser that always shows scrollbars (macOS "Show scroll bars: Always").
    if (size.width > 400) await page.addStyleTag({ content: "html { overflow: scroll !important; }" });
    await page.getByRole("button", { name: /^Saved \(8\)$/ }).click();
    const drawer = page.getByRole("dialog", { name: /Saved homes/ });
    await drawer.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const m = await drawer.evaluate((el) => {
      const d = el.getBoundingClientRect();
      // The note's last line of text, not its box: padding must not count as room.
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(".saved-foot")!);
      const foot = range.getBoundingClientRect();
      const cards = [...el.querySelectorAll(".saved-item")].map((c) => c.getBoundingClientRect().right);
      // The visible bottom: above the window's edge, and above the drawer's own sideways scrollbar if it has one.
      const scrollbar = el.offsetHeight - el.clientHeight - parseFloat(getComputedStyle(el).borderTopWidth) - parseFloat(getComputedStyle(el).borderBottomWidth);
      return { footBottom: foot.bottom, footTop: foot.top, drawerBottom: Math.min(d.bottom - scrollbar, window.innerHeight), drawerRight: Math.min(d.right, document.documentElement.clientWidth), cardRight: Math.max(...cards), sideways: el.scrollWidth - el.clientWidth, line: parseFloat(getComputedStyle(el.querySelector(".saved-foot")!).lineHeight) };
    });
    expect(m.footTop, `${size.width}px: the note is on screen`).toBeGreaterThanOrEqual(0);
    expect(m.drawerBottom - m.footBottom, `${size.width}px: room below the note`).toBeGreaterThanOrEqual(20);
    expect(m.cardRight, `${size.width}px: the cards end inside the visible drawer`).toBeLessThanOrEqual(m.drawerRight);
    expect(m.sideways, `${size.width}px: no sideways scroll in the drawer`).toBeLessThanOrEqual(0);
    expect(m.line, "a readable line height").toBeGreaterThanOrEqual(19);
    await page.keyboard.press("Escape");
  }
});

test("IDX-UI-064 a long chat whose home cards carry map links never makes the page itself taller than the window, so opening a saved home does not shift the page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 768 });
  const card = (n: number) => ({ id: `demo-${n}`, name: `${100 + n} Olive Walk`, city: "Pasadena", askingPrice: 800_000 + n, beds: 3, baths: 2, sqft: 1_200, description: "", priceLabel: "asking price", lat: 34.14 + n * 0.001, lng: -118.15 });
  const messages = [1, 2, 3, 4].flatMap((n) => [
    { id: `q${n}`, role: "user", text: `homes ${n}` },
    { id: `a${n}`, role: "assistant", text: "Homes", live: true, homes: [card(n), card(n + 4)] },
  ]);
  await page.addInitScript(
    ([chatKey, chats, savedKey, homes]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(chatKey, chats);
        localStorage.setItem(savedKey, homes);
        sessionStorage.setItem("seeded", "1");
      }
    },
    ["idx-exchange-demo-v1", JSON.stringify([{ id: "chat-map", title: "Map", updatedAt: Date.now(), messages }]), SAVED_KEY, JSON.stringify([saved(1)])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Map/ }).first().click();
  await expect(page.getByRole("link", { name: /in Google Maps/ }).first()).toBeAttached();
  const height = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  expect(await height(), "the page is the window's height; only the conversation scrolls").toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: /^Saved \(1\)$/ }).click();
  await page.getByRole("button", { name: "View details for 101 Olive Walk" }).click();
  await expect(page.locator(".user-bubble.with-home").last()).toHaveText("View details101 Olive Walk, Pasadena");
  expect(await height()).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollY), "the page did not shift").toBe(0);
});
