import { test, expect, type Page } from "@playwright/test";

// The website's shared header and footer (D103-D108): the landing page and every guide page use the same chrome.

/** Where each nav label's glyphs sit; the box of the text itself, not of the element around it. */
async function navGlyphs(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".landing-desktop-nav > a, .landing-desktop-nav .guides-trigger")].map((el) => {
      const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      return { label: text.textContent!.trim(), top: box.top, height: box.height };
    }),
  );
}

test("IDX-UI-027 D103/D104: Guides lines up with the other nav links and keeps a link-style hover; site buttons use their own hover", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const path of ["/", "/guides/prompts"]) {
    await page.goto(path);
    const glyphs = await navGlyphs(page);
    expect(glyphs.map((g) => g.label)).toEqual(["The assistant", "How it works", "WhatsApp", "Guides"]);
    const link = glyphs[0]!;
    for (const g of glyphs) {
      expect(Math.abs(g.top - link.top), `${path}: "${g.label}" sits on the same line as the links`).toBeLessThanOrEqual(1);
      expect(Math.abs(g.height - link.height), `${path}: "${g.label}" has the links' text size`).toBeLessThanOrEqual(1);
    }
    const guides = page.getByRole("button", { name: "Guides" });
    await guides.hover();
    await expect(guides).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    // Off the guides it darkens like a link; on a guide page it is already the current item's ink.
    await expect(guides).toHaveCSS("color", "rgb(17, 24, 39)"); // --ink on every page since D149
  }

  // The prompt card's Copy button keeps its own green hover.
  const copy = page.locator(".prompt-copy").first();
  await copy.hover();
  await expect(copy).toHaveCSS("background-color", "rgb(239, 246, 255)"); // --accent-tint (D149)

  // The landing page's chat preview imitates the chat, so its topic buttons keep the chat's grey hover.
  await page.goto("/");
  const topic = page.locator(".preview-sidebar button:not(.current)").first();
  await topic.hover();
  await expect(topic).toHaveCSS("background-color", "rgb(241, 245, 249)"); // --canvas-3 (D149)

  // The phone menu button has no grey box either.
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/guides/prompts");
  const toggle = page.getByRole("button", { name: "Open menu" });
  await toggle.hover();
  await expect(toggle).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

const SITE_PAGES = ["/", "/primer", "/primer/mls-fundamentals", "/guides/prompts", "/missing"];

test("IDX-UI-028 D105-D107: every site page has the same footer, with the logo, links, copyright, and a working Back to top", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const year = new Date().getFullYear();
  const heights = new Set<number>();
  for (const path of SITE_PAGES) {
    await page.goto(path);
    const footer = page.locator("footer");
    await expect(footer, `${path} has one footer`).toHaveCount(1);
    await expect(footer.getByRole("link", { name: "IDXExchange home" })).toBeVisible();
    await expect(footer.getByText("REAL ESTATE AGENT")).toBeVisible();
    await expect(footer.getByText("California real estate, one question at a time.")).toBeVisible();
    await expect(footer.getByText("Educational content · Not financial or legal advice.")).toBeVisible();
    for (const name of ["Data primer", "Prompt guide", "Open web chat", "Back to top"]) {
      await expect(footer.getByRole("link", { name, exact: true }), `${path}: ${name}`).toBeVisible();
    }
    await expect(footer.getByText(`© ${year} IDXExchange`)).toBeVisible();

    // The footer's logo lines up with the header's.
    const headerBrand = await page.locator("header .landing-brand").boundingBox();
    const footerBrand = await footer.locator(".landing-brand").boundingBox();
    expect(Math.abs(headerBrand!.x - footerBrand!.x), `${path}: logos line up`).toBeLessThanOrEqual(1);
    heights.add(Math.round((await footer.boundingBox())!.height));

    // Back to top returns to the top of this page, whichever page it is.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await footer.getByRole("link", { name: "Back to top", exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY), { message: `${path}: back at the top` }).toBe(0);
  }
  expect([...heights], "the footer is the same size on every page").toHaveLength(1);

  await page.setViewportSize({ width: 375, height: 812 });
  for (const path of SITE_PAGES) {
    await page.goto(path);
    const fits = await page.locator("footer").evaluate((f) => f.scrollWidth <= f.clientWidth);
    expect(fits, `${path}: the footer fits a phone`).toBe(true);
    await expect(page.locator("footer").getByRole("link", { name: "IDXExchange home" })).toBeVisible();
  }
});

/** Where the visible content of each footer part sits: the box around its text and logo, not the element. */
async function footerParts(page: Page) {
  return page.evaluate(() => {
    const content = (selector: string) => {
      const el = document.querySelector(selector)!;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, center: (r.left + r.right) / 2 };
    };
    const shell = document.querySelector(".site-footer-shell")!.getBoundingClientRect();
    const padding = parseFloat(getComputedStyle(document.querySelector(".site-footer-shell")!).paddingLeft);
    return {
      inner: { left: shell.left + padding, right: shell.right - padding, center: (shell.left + shell.right) / 2 },
      brand: content(".site-footer .landing-brand"),
      tagline: content(".site-footer-text p"),
      disclaimer: content(".site-footer-text small"),
      links: content(".site-footer-links"),
      copyright: content(".site-footer-legal span"),
      backToTop: content(".site-footer-legal a"),
      headerBrandLeft: document.querySelector("header .landing-brand")!.getBoundingClientRect().left,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
}

test("IDX-UI-042 D134-D136: the footer uses the width it has: centered on phones, two columns on tablets, three on desktops", async ({ page }) => {
  for (const path of ["/", "/primer"]) {
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      const f = await footerParts(page);
      expect(f.overflow, `${path} at ${width}: no sideways scrolling`).toBe(false);
      for (const part of ["brand", "tagline", "disclaimer", "links", "copyright", "backToTop"] as const) {
        expect(Math.abs(f[part].center - f.inner.center), `${path} at ${width}: ${part} is centered`).toBeLessThanOrEqual(2);
      }
    }

    await page.setViewportSize({ width: 768, height: 800 });
    await page.goto(path);
    let f = await footerParts(page);
    expect(f.overflow).toBe(false);
    expect(Math.abs(f.brand.left - f.headerBrandLeft), `${path} at 768: logo under the header's`).toBeLessThanOrEqual(1);
    expect(f.links.top, `${path} at 768: links on the logo's row`).toBeLessThan(f.brand.bottom);
    expect(Math.abs(f.links.right - f.inner.right), `${path} at 768: links at the right edge`).toBeLessThanOrEqual(1);
    expect(f.tagline.top, `${path} at 768: tagline under the logo`).toBeGreaterThanOrEqual(f.brand.bottom - 1);

    for (const width of [1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      f = await footerParts(page);
      expect(f.overflow).toBe(false);
      expect(Math.abs(f.brand.left - f.headerBrandLeft), `${path} at ${width}: logo under the header's`).toBeLessThanOrEqual(1);
      expect(f.tagline.left, `${path} at ${width}: three columns`).toBeGreaterThan(f.brand.right);
      expect(f.links.left).toBeGreaterThan(f.tagline.right);
      expect(Math.abs(f.links.right - f.inner.right)).toBeLessThanOrEqual(1);
    }
  }
});

test("IDX-UI-052 D158-D159: brand sizes, aligned guide rows and responsive navigation", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/guides/prompts");
    const brand = page.locator(".landing-header .landing-brand");
    await expect(brand.locator("strong")).toHaveCSS("font-size", width === 390 ? "15px" : "18px");
    await expect(brand.locator("small")).toHaveCSS("font-size", "12px");
    await expect(brand.locator("svg")).toHaveCSS("width", width === 390 ? "44px" : "52px");
    await expect(brand.locator("svg")).toHaveCSS("height", width === 390 ? "34px" : "40px");
    if (width === 1440) {
      await page.getByRole("button", { name: "Guides" }).click();
      const rows = page.locator(".guides-panel a");
      await rows.first().hover();
      await rows.last().focus();
      const boxes = await rows.evaluateAll((links) =>
        links.map((link) => [
          link.clientWidth,
          link.clientHeight,
          link.getBoundingClientRect().left,
          link.firstElementChild!.getBoundingClientRect().left,
          link.lastElementChild!.getBoundingClientRect().left,
        ]),
      );
      expect(boxes[0]).toEqual(boxes[1]);
      expect(boxes[0]![3]).toBe(boxes[0]![4]);
      expect(boxes[0]![0]).toBeGreaterThan(280);
    } else {
      await page.getByRole("button", { name: "Open menu" }).click();
      await expect(page.locator(".landing-mobile-nav").getByRole("link").allTextContents()).resolves.toEqual([
        "The assistant",
        "How it works",
        "WhatsApp",
        "User prompt guide",
        "Real estate data primer",
        "Open web chat",
      ]);
    }
    await page.goto("/chat");
    await expect(page.getByText("Saved on this browser", { exact: true })).toHaveCount(0);
    const chatBrand = page.locator(".sidebar .brand");
    const open = page.getByRole("button", { name: "Open navigation" });
    if (width === 390) {
      await open.click();
      await expect(chatBrand.locator("svg")).toHaveCSS("width", "44px");
      await expect(chatBrand.locator("svg")).toHaveCSS("height", "34px");
      await expect(chatBrand.locator("> span:last-child")).toHaveCSS("font-size", "15px");
      await expect(chatBrand.locator("small")).toHaveCSS("font-size", "12px");
      await page.locator(".mobile-close").click();
      await expect(open).toBeFocused();
    } else {
      await expect(chatBrand.locator("svg")).toHaveCSS("width", "52px");
      await expect(chatBrand.locator("svg")).toHaveCSS("height", "40px");
      await expect(chatBrand.locator("> span:last-child")).toHaveCSS("font-size", "18px");
      await expect(chatBrand.locator("small")).toHaveCSS("font-size", "12px");
      await expect(open).toBeHidden();
      await expect(page.locator(".mobile-close")).toBeHidden();
    }
  }
});
