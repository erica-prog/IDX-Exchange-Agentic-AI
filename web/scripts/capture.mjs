import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";
const output = new URL("../screenshots/", import.meta.url).pathname;
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("http://127.0.0.1:5173/chat");
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}desktop-welcome.png` });
  await page.getByRole("button", { name: /Find a place to call home/ }).click();
  await page.getByRole("button", { name: /The garden bungalow/ }).waitFor();
  await page.evaluate(() => {
    document.querySelector(".conversation-scroll").scrollTop = 0;
  });
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}desktop-chat.png` });
  await page
    .getByRole("button", { name: /Pasadena · sample listing collection/ })
    .click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}desktop-source.png` });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /New chat/ }).click();
  await page.getByRole("button", { name: /Get to know the market/ }).click();
  await page
    .getByRole("heading", { name: "A closer look at Pasadena" })
    .waitFor();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}desktop-market.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("heading", { name: "A closer look at Pasadena" })
    .scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}mobile-chat.png` });
  await page
    .getByRole("button", { name: /Pasadena · sample closed-sales summary/ })
    .click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}mobile-source.png` });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}mobile-navigation.png` });
  await page.getByRole("button", { name: /New chat/ }).click();
  await page.waitForFunction(
    () => !document.querySelector("main").hasAttribute("aria-hidden"),
  );
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await page.mouse.move(0, 0);
  await page.screenshot({ path: `${output}mobile-welcome.png` });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("http://127.0.0.1:5173/");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: `${output}desktop-landing.png`,
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: `${output}mobile-landing.png`,
    fullPage: true,
  });
  console.log(`Saved 10 screenshots to ${output}`);
} finally {
  await browser.close();
}
