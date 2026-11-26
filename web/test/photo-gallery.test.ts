import { test, expect, type Page } from "@playwright/test";

const urls = [1, 2, 3].map((n) => `https://photos.example.test/home-a/${n}.svg`);
/** `missing` answer as the MLS photo server does for a deleted photo: 404 with a JSON body, not an image. */
async function seed(page: Page, photo: Record<string, unknown>, missing: string[] = []) {
  await page.route("https://photos.example.test/**", (route) => missing.includes(route.request().url())
    ? route.fulfill({ status: 404, contentType: "application/json", body: '{"code":"404","message":"Media record not found!"}' })
    : route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#bac5b0"/></svg>',
    }));
  await page.addInitScript((data) => {
    if (localStorage.getItem("idx-exchange-demo-v1")) return;
    localStorage.setItem("idx-exchange-demo-v1", JSON.stringify([{
      id: "gallery-test-chat", title: "A selected home", updatedAt: 1,
      messages: [{ id: "gallery-reply", role: "assistant", text: "#1 *Sample home, Irvine*", photo: data, live: true }],
    }]));
  }, photo);
  await page.goto("/chat");
}

test("IDX-UI-029 a multi-photo home opens its gallery, navigates, restores focus and survives reload", async ({ page }, testInfo) => {
  await seed(page, { url: urls[0], urls, count: 3, alt: "Listing photo of Sample home, Irvine", title: "Sample home, Irvine" });
  const trigger = page.getByRole("button", { name: "View photos (3)" });
  await expect(page.locator(".listing-photo figcaption")).toHaveText("Photo 1 of 3 · from the MLS listing feed");
  await page.screenshot({ path: testInfo.outputPath("listing-desktop.png") });
  await trigger.click();
  const gallery = page.getByRole("dialog", { name: "Photos of Sample home, Irvine" });
  await expect(gallery).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("gallery-desktop.png") });
  await expect(gallery.getByRole("status")).toHaveText("Photo 1 of 3");
  await gallery.getByRole("button", { name: "Next photo" }).click();
  await expect(gallery.getByRole("img", { name: "Sample home, Irvine, photo 2 of 3" })).toHaveAttribute("src", urls[1]!);
  await page.keyboard.press("ArrowRight");
  await expect(gallery.getByRole("status")).toHaveText("Photo 3 of 3");
  await page.keyboard.press("ArrowRight");
  await expect(gallery.getByRole("status")).toHaveText("Photo 1 of 3");
  await gallery.getByRole("button", { name: "Previous photo" }).click();
  await expect(gallery.getByRole("status")).toHaveText("Photo 3 of 3");
  await gallery.getByRole("button", { name: "Show photo 2", exact: true }).click();
  await expect(gallery.getByRole("button", { name: "Show photo 2", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(gallery).not.toBeVisible();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(trigger).toBeFocused();
  await page.reload();
  await trigger.click();
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText("Photo 1 of 3");
});

test("IDX-UI-030 one-photo and legacy first-photo-only messages have no misleading gallery button", async ({ page }) => {
  await seed(page, { url: urls[0], urls: [urls[0]], count: 1, alt: "One photo" });
  await expect(page.getByRole("button", { name: "View photos" })).toHaveCount(0);
  await page.evaluate(() => {
    const chats = JSON.parse(localStorage.getItem("idx-exchange-demo-v1")!);
    chats[0].messages[0].photo = { url: "https://photos.example.test/old.svg", count: 30, alt: "Older saved photo" };
    localStorage.setItem("idx-exchange-demo-v1", JSON.stringify(chats));
  });
  await page.reload();
  await expect(page.getByRole("img", { name: "Older saved photo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "View photos" })).toHaveCount(0);
});

test("IDX-UI-031 D110: a photo the MLS no longer has is left out, and the mobile gallery stays usable with keyboard focus trapped", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { url: urls[0], urls, count: 3, alt: "Listing photo", title: "Sample home, Irvine" }, [urls[1]!]);
  await page.getByRole("button", { name: "View photos (2)" }).click();
  const gallery = page.getByRole("dialog");
  await expect(gallery.getByRole("status")).toHaveText("Photo 1 of 2");
  await gallery.getByRole("button", { name: "Next photo" }).click();
  await expect(gallery.locator(".photo-gallery-stage img")).toHaveAttribute("src", urls[2]!);
  await expect(gallery.getByText("Photo unavailable")).toHaveCount(0);
  await expect(gallery).toHaveJSProperty("clientWidth", 390);
  await expect(gallery).toHaveJSProperty("scrollWidth", 390);
  await page.screenshot({ path: testInfo.outputPath("gallery-mobile.png") });
  await gallery.getByRole("button", { name: "Show photo 2", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(gallery.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toHaveCSS("overflow", "hidden");
});

const four = [1, 2, 3, 4].map((n) => `https://photos.example.test/home-b/${n}.svg`);

test("IDX-UI-039 D109/D110/D111: photos the MLS deleted drop out of the gallery, and the page says how many", async ({ page }, testInfo) => {
  await seed(page, { url: four[0], urls: four, count: 4, alt: "Listing photo of Sample home, Irvine", title: "Sample home, Irvine" }, [four[1]!]);
  await expect(page.locator(".listing-photo figcaption")).toHaveText("Photo 1 of 3 available · 1 no longer on the MLS");
  await page.getByRole("button", { name: "View photos (3)" }).click();
  const gallery = page.getByRole("dialog", { name: "Photos of Sample home, Irvine" });
  await expect(gallery.getByRole("status")).toHaveText("Photo 1 of 3");
  await expect(gallery.getByText("1 of the listing’s 4 photos is no longer available from the MLS.")).toBeVisible();
  await expect(gallery.locator(".photo-gallery-thumbnails button")).toHaveCount(3);
  await expect(gallery.getByText("Photo unavailable")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("gallery-missing-desktop.png") });
  for (const expected of [four[2], four[3], four[0]]) {
    await gallery.getByRole("button", { name: "Next photo" }).click();
    await expect(gallery.locator(".photo-gallery-stage img")).toHaveAttribute("src", expected!);
  }
});

test("IDX-UI-040 D111: with only the first photo left there is no gallery button, and with none the page says the MLS no longer has them", async ({ page }) => {
  await seed(page, { url: urls[0], urls, count: 3, alt: "Listing photo of Sample home, Irvine", title: "Sample home, Irvine" }, [urls[1]!, urls[2]!]);
  await expect(page.locator(".listing-photo figcaption")).toHaveText("Photo 1 of 1 available · 2 no longer on the MLS");
  await expect(page.getByRole("img", { name: "Listing photo of Sample home, Irvine" })).toBeVisible();
  await expect(page.getByRole("button", { name: /View photos/ })).toHaveCount(0);

  await page.evaluate(() => localStorage.clear());
  await seed(page, { url: urls[0], urls, count: 3, alt: "Listing photo of Sample home, Irvine", title: "Sample home, Irvine" }, [...urls]);
  await expect(page.locator(".listing-photo figcaption")).toHaveText("The MLS no longer has this listing’s 3 photos.");
  await expect(page.getByRole("button", { name: /View photos/ })).toHaveCount(0);
});
