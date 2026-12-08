// Takes the README's screenshots from the real assistant, so the pictures match what people see.
// Start the live server first (npm run web, or npm run web:server after building web/). For the two email
// pictures, run `npm run email:preview` and serve data/email-preview/ (the "email-preview" launch entry does).
// Then, from web/:
//   node scripts/capture-readme.mjs [chat-url] [email-preview-url]
//   (defaults http://127.0.0.1:8787 and http://127.0.0.1:8791)
// Writes ../assets/screenshots/. A fresh browser is used, so no saved chats from your own browser appear.
// Agent names on a home's details are covered with a grey box; agent phone numbers and emails are never opened.
import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const base = process.argv[2] ?? "http://127.0.0.1:8787";
const emailBase = process.argv[3] ?? "http://127.0.0.1:8791";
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

function fileFor(name, jpeg) {
  return `${out}${name}.${jpeg ? "jpg" : "png"}`;
}

/** The listing agent's name in a home's details: a real person, so it is covered in the pictures. */
const agentNames = () => [page.locator(".spec-rows div").filter({ has: page.locator("dt", { hasText: /^Listing agent:/ }) }).locator("dd")];

/** Photo-heavy pictures are JPEG, to keep the repository small. */
function options(file, jpeg) {
  const common = { path: file, mask: agentNames(), maskColor: "#d9dee5" };
  return jpeg ? { ...common, type: "jpeg", quality: 82 } : common;
}

async function shot(name, { jpeg = false } = {}) {
  await settle();
  const file = fileFor(name, jpeg);
  await page.screenshot(options(file, jpeg));
  console.log(`saved ${file.slice(out.length)}`);
}

/**
 * One answer from top to bottom, however tall it is. The conversation scrolls inside the page and the message box
 * sits over its bottom edge, so the window is made tall enough to show the whole answer, then put back.
 */
async function shotOf(locator, name, { jpeg = false } = {}) {
  const size = page.viewportSize();
  const height = await locator.evaluate((el) => el.getBoundingClientRect().height);
  await page.setViewportSize({ width: size.width, height: Math.ceil(height) + 420 });
  await toTop(locator);
  await settle();
  const file = fileFor(name, jpeg);
  await locator.screenshot(options(file, jpeg));
  console.log(`saved ${file.slice(out.length)}`);
  await page.setViewportSize(size);
}

async function waitForAnswer(before) {
  await page.waitForFunction((n) => document.querySelectorAll(".message.assistant").length > n, before, { timeout: 60_000 });
  await page.waitForFunction(() => !document.body.innerText.includes("Preparing your response"), null, { timeout: 60_000 });
  return page.locator(".message.assistant").last();
}

async function ask(text) {
  const before = await page.locator(".message.assistant").count();
  const box = page.locator("#chat-input");
  await box.fill(text);
  await box.press("Enter");
  return waitForAnswer(before);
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
  await page.goto(`${base}/`);
  await shot("01-landing");

  // A search with a budget, so the results come back at once. Two homes are saved for the Saved drawer later.
  await page.goto(`${base}/chat`);
  const results = await ask("homes in Los Angeles under $2 million");
  await shotOf(results, "02-search-results");
  const saveButtons = results.getByRole("button", { name: /^Save / });
  for (let i = 0; i < Math.min(2, await saveButtons.count()); i++) await saveButtons.nth(0).click();

  // A home's details, then its gallery. Most homes have only one photo left on the MLS and so no gallery; the
  // first few are tried and the one with the most photos is kept. With no gallery anywhere, 04 is left as it was.
  let detail = null;
  let most = 0;
  for (let n = 1; n <= 4 && most < 4; n++) {
    const reply = await ask(`#${n}`);
    await page.waitForTimeout(2_500);
    const gallery = reply.getByRole("button", { name: /View photos \((\d+)\)/ });
    const count = (await gallery.count())
      ? Number((await gallery.first().textContent()).match(/\((\d+)\)/)[1])
      : (await reply.locator("img").count()) ? 1 : 0;
    if (count > most) [detail, most] = [reply, count];
  }
  if (detail) {
    await shotOf(detail, "03-home-details", { jpeg: true });
    if (most > 1) {
      await detail.getByRole("button", { name: /View photos/ }).click();
      await page.getByRole("dialog").waitFor();
      await page.waitForTimeout(800);
      await shot("04-photo-gallery", { jpeg: true });
      await page.keyboard.press("Escape");
    } else {
      console.log("no home with more than one photo left; kept 04");
    }
  } else {
    console.log("no home with a photo; skipped 03 and 04");
  }

  // The full market analysis, with its monthly chart, and where its numbers came from.
  const market = await ask("Give me the full analysis for Los Angeles");
  await toTop(market);
  await shotOf(market, "05-market-snapshot");
  const sources = market.locator("details.source-lines");
  if (await sources.count()) {
    await sources.locator("summary").click();
    await sources.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot("06-where-this-came-from");
  }

  // The Saved drawer, with the two homes saved above.
  const savedButton = page.getByRole("button", { name: /^Saved \(\d+\)$/ });
  if (await savedButton.count()) {
    await savedButton.first().click();
    await page.getByRole("dialog", { name: /Saved homes/ }).waitFor();
    await page.waitForTimeout(500);
    await shot("12-saved-homes");
    await page.keyboard.press("Escape");
  }

  // "Ask the primer": a definition from the Real Estate Data Analyst Primer.
  await page.goto(`${base}/chat?source=primer&ask=${encodeURIComponent("What does days on market mean?")}`);
  await page.locator("#chat-input").waitFor();
  const before = await page.locator(".message.assistant").count();
  await page.locator("#chat-input").press("Enter");
  await toTop(await waitForAnswer(before));
  await shot("07-ask-the-primer");

  await page.goto(`${base}/primer`);
  await shot("08-primer-overview");
  await page.goto(`${base}/primer/days-on-market`);
  await shot("09-primer-lesson");
  await page.goto(`${base}/guides/prompts#find`);
  await shot("10-prompt-guide");

  // A phone, in a new chat (the primer chat above is the one /chat reopens).
  await page.goto(`${base}/chat`);
  await page.getByRole("button", { name: /New chat/ }).first().click();
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = await ask("homes in Los Angeles under $1 million");
  await toTop(phone);
  await shot("11-phone-chat");

  // The emails, as the sample previews render them.
  await page.setViewportSize({ width: 760, height: 900 });
  for (const [file, name] of [["listing-one.html", "13-listing-email"], ["report.html", "14-market-email"]]) {
    try {
      await page.goto(`${emailBase}/${file}`);
      await settle();
      await page.screenshot({ path: fileFor(name, false), fullPage: true });
      console.log(`saved ${name}.png`);
    } catch {
      console.log(`no email preview at ${emailBase}/${file}; skipped ${name}`);
    }
  }
} finally {
  await browser.close();
}
