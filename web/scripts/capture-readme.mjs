// Captures the README's web chat screenshots from the real assistant (README.md, "Using the web chat").
// Start the live server first (npm run web, or npm run web:server after building web/), then from web/:
//   node scripts/capture-readme.mjs [base-url]        (default http://127.0.0.1:8787)
// Writes ../assets/screenshots/*.png. A fresh browser is used, so no saved chats appear in the shots.
// The shots show listings and sales from the MLS data; agent names and contacts are never opened.
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const base = process.argv[2] ?? "http://127.0.0.1:8787";
const out = new URL("../../assets/screenshots/", import.meta.url).pathname;
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
const page = await context.newPage();
await page.emulateMedia({ reducedMotion: "reduce" });

async function settle() {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
}

/** Photo-heavy shots are JPEG, to keep the repository small. */
async function shot(name, { jpeg = false } = {}) {
  await settle();
  const file = `${out}${name}.${jpeg ? "jpg" : "png"}`;
  await page.screenshot(jpeg ? { path: file, type: "jpeg", quality: 82 } : { path: file });
  console.log(`saved ${file.slice(out.length)}`);
}

/** Sends a message and waits for the assistant's answer. */
async function ask(text) {
  const before = await page.locator(".message.assistant").count();
  const box = page.locator("#chat-input");
  await box.fill(text);
  await box.press("Enter");
  await page.waitForFunction((n) => document.querySelectorAll(".message.assistant").length > n, before, { timeout: 60_000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Preparing your response"), null, { timeout: 60_000 });
  return page.locator(".message.assistant").last();
}

/** Scrolls the conversation so this answer starts at the top of the screen, and lets its photos load. */
async function toTop(message) {
  await message.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await message
    .evaluate((el) => Promise.all([...el.querySelectorAll("img")].map((img) => img.complete || new Promise((done) => {
      img.addEventListener("load", done, { once: true });
      img.addEventListener("error", done, { once: true });
    }))))
    .catch(() => undefined);
  await page.waitForTimeout(500);
}

try {
  // 1. The landing page.
  await page.goto(`${base}/`);
  await shot("01-landing");

  // 2. A search: a city, then "show me" at the budget question.
  await page.goto(`${base}/chat`);
  await ask("homes in Los Angeles");
  const results = await ask("show me");
  await toTop(results);
  await shot("02-search-results");

  // 3-4. A home with its photo set still on the MLS, then its gallery.
  let detail = null;
  for (let n = 1; n <= 7 && !detail; n++) {
    const reply = await ask(`#${n}`);
    const gallery = reply.getByRole("button", { name: /View photos \((\d+)\)/ });
    try {
      await gallery.waitFor({ timeout: 15_000 });
      const count = Number((await gallery.textContent()).match(/\((\d+)\)/)[1]);
      if (count >= 4) detail = reply;
    } catch {
      // This home has one photo left on the MLS; try the next.
    }
  }
  if (detail) {
    await toTop(detail);
    await shot("03-home-details", { jpeg: true });
    await detail.getByRole("button", { name: /View photos/ }).click();
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(800);
    await shot("04-photo-gallery", { jpeg: true });
    await page.keyboard.press("Escape");
  } else {
    console.log("no home with four or more photos left; skipped 03 and 04");
  }

  // 5-6. The market, and where its numbers came from.
  const market = await ask("How is the market in Los Angeles?");
  await toTop(market);
  await shot("05-market-snapshot");
  const sources = market.locator("details.source-lines");
  if (await sources.count()) {
    await sources.locator("summary").click();
    await sources.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await shot("06-where-this-came-from");
  }

  // 7. "Ask the primer": a definition from the Real Estate Data Analyst Primer.
  await page.goto(`${base}/chat?source=primer&ask=${encodeURIComponent("What does days on market mean?")}`);
  await page.locator("#chat-input").waitFor();
  const before = await page.locator(".message.assistant").count();
  await page.locator("#chat-input").press("Enter");
  await page.waitForFunction((n) => document.querySelectorAll(".message.assistant").length > n, before, { timeout: 60_000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Preparing your response"), null, { timeout: 60_000 });
  await toTop(page.locator(".message.assistant").last());
  await shot("07-ask-the-primer");

  // 8-10. The guides.
  await page.goto(`${base}/primer`);
  await shot("08-primer-overview");
  await page.goto(`${base}/primer/days-on-market`);
  await shot("09-primer-lesson");
  await page.goto(`${base}/guides/prompts#find`);
  await shot("10-prompt-guide");

  // 11. A phone, in a new chat (the primer chat above is the one /chat reopens).
  await page.goto(`${base}/chat`);
  await page.getByRole("button", { name: /New chat/ }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await ask("3 bedroom homes in Los Angeles under $2 million");
  await toTop(phone);
  await shot("11-phone-chat");
} finally {
  await browser.close();
}
