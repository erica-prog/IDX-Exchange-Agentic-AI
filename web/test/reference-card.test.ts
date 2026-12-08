import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test, expect, type Page } from "@playwright/test";

// Issues-2 R3 (docs/plans/issues-2-parity-plan.md, AC-R1 to AC-R7, D163-D168): every reference answer draws as one
// lesson card. The views come from web/test/fixtures/reference-views.json, written by the server's own code in
// test/orchestrator/reference-answers.test.ts (the web contract test there), so these are the cards the live server sends today.

const STORAGE_KEY = "idx-exchange-demo-v1";
type Fixture = { text: string; view: Record<string, unknown>; actions?: Array<{ label: string; message: string }> };
const FX = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/reference-views.json", import.meta.url)), "utf8")) as Record<string, Fixture>;

async function openSaved(page: Page, names: string[]) {
  const messages = names.flatMap((name) => [
    { id: `q-${name}`, role: "user", text: name },
    { id: name, role: "assistant", text: FX[name]!.text, live: true, view: FX[name]!.view, ...(FX[name]!.actions ? { actions: FX[name]!.actions } : {}) },
  ]);
  const chat = { id: "chat-reference", title: "Reference", updatedAt: Date.now(), messages };
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    [STORAGE_KEY, JSON.stringify([chat])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Reference/ }).first().click();
}

test("IDX-UI-058 AC-R1/R4, D164/D168: 'What does days on market mean?' and 'what is DOM?' with the primer selected draw the same lesson card; only the order of the two definitions changes; Next and Open the full lesson work", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, ["domOff", "domPrimer"]);
  const cards = page.locator(".reference-answer");
  await expect(cards).toHaveCount(2);
  for (const i of [0, 1]) {
    const card = cards.nth(i);
    await expect(card.locator(".ref-header")).toHaveText("Lesson 08 of 11 · Real Estate Data Analyst Primer");
    await expect(card.getByRole("heading", { level: 3 })).toHaveText("Days on market");
    await expect(card.locator(".answer-badge")).toHaveText("Reference guide");
    await expect(card.locator(".compare-card")).toHaveCount(2);
    await expect(card.locator(".lesson-table tbody th")).toHaveText(["DOM", "CDOM"]);
    await expect(card.locator(".ref-takeaway")).toContainText("Key takeaway");
    await expect(card.getByRole("link", { name: "Open the full lesson" })).toHaveAttribute("href", "/primer/days-on-market");
  }
  // D164: the primer off puts this assistant's rule first; the primer selected puts the primer's definition first.
  await expect(cards.nth(0).locator(".compare-card .card-tag").first()).toHaveClass(/assistant/);
  await expect(cards.nth(1).locator(".compare-card .card-tag").first()).not.toHaveClass(/assistant/);
  await expect(cards.nth(0).locator(".rule-figures")).toContainText("Below 10");
  // The text is for Copy only: the raw "*DOM*" heading is never drawn.
  await expect(page.getByText("*DOM*")).toHaveCount(0);
  await expect(page.getByText("*Days on market*")).toHaveCount(0);
  await cards.nth(1).getByRole("button", { name: "Next: Property types" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("What are the property types?");
});

test("IDX-UI-059 AC-R3/R5, D165: escrow marks stage 3 on the four-stage stepper, 'tell me more' is the same card marked continued with the contingencies as list items, and the property types are one card per type", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, ["escrow", "more", "types"]);
  const escrow = page.locator(".reference-answer").nth(0);
  await expect(escrow.locator(".lesson-flow-step")).toHaveCount(4);
  await expect(escrow.locator('.lesson-flow-step[aria-current="step"]')).toContainText("Purchase agreement and escrow");
  await expect(escrow.locator(".ref-callout.tone-note")).toContainText("When deals fall through");
  const more = page.locator(".reference-answer").nth(1);
  await expect(more.locator(".ref-continued")).toHaveText("Continued");
  await expect(more.locator(".ref-passage h4")).toContainText(["Stage 3 — Purchase Agreement & Escrow"]);
  await expect(more.locator(".ref-items li").filter({ hasText: "Inspection contingency" })).toHaveCount(1);
  const types = page.locator(".reference-answer").nth(2);
  await expect(types.locator(".type-card h4")).toHaveText(["Single Family", "Condo", "Townhouse", "Multi-Family", "Manufactured"]);
  await expect(types.locator(".lesson-table")).toHaveCount(0);
  await types.getByRole("button", { name: "Search condos" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("condos");
});

test("IDX-UI-060 AC-R6/R7, D166/D167: a Trestle field and a saved summary use the same frame with their own header and no lesson links, the summary says it is not live, a notice is compact, and a phone shows no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSaved(page, ["field", "summary", "primerNotCovered", "domOff"]);
  const [field, summary, notice] = [0, 1, 2].map((i) => page.locator(".reference-answer").nth(i));
  await expect(field!.locator(".ref-header")).toHaveText("Trestle Property field list (RESO standard) · AboveGradeFinishedArea");
  await expect(field!.locator(".answer-badge")).toHaveText("Field definition");
  await expect(field!.locator(".ref-pills")).toHaveCount(0);
  await expect(summary!.locator(".ref-header")).toContainText("not a live read");
  await expect(summary!.locator(".ref-callout")).toContainText("Not a live read");
  await expect(notice!).toHaveClass(/is-notice/);
  await expect(notice!.getByRole("heading", { level: 3 })).toHaveText("Not in the primer");
  await expect(notice!.locator(".answer-badge")).toHaveCount(0);
  await expect(page.locator(".reference-answer .answer-badge").filter({ hasText: /verified/i })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  const dom = page.locator(".reference-answer").nth(3);
  const boxes = () => dom.locator(".compare-card").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { y: r.top, h: r.height }; }));
  await expect.poll(async () => { const [a, b] = await boxes(); return b!.y >= a!.y + a!.h - 1; }, { message: "the two definitions stack on a phone" }).toBe(true);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no sideways scroll on a phone").toBeLessThanOrEqual(1);
});

test("IDX-UI-089 AC-I4, D197: 'what is DOM in Irvine?' draws the definition card with an 'In Irvine' block (the figure, the period, the source) and no snapshot text; the definition asked after a snapshot is the card alone with an 'Irvine days on market' button that sends that text; a phone shows no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // The definition-only reply is the plain card plus the server's figure button (the knowledge suite pins the server side).
  FX.domFocus = { ...FX.domOff!, actions: [{ label: "Irvine days on market", message: "Irvine days on market" }] };
  await openSaved(page, ["domFocus", "domIrvine"]);
  const [alone, named] = [0, 1].map((i) => page.locator(".reference-answer").nth(i));
  await expect(named!.getByRole("heading", { level: 3 })).toHaveText("Days on market");
  const block = named!.locator(".ref-figure");
  await expect(block).toHaveCount(1);
  await expect(block.getByRole("heading", { level: 4 })).toHaveText("In Irvine");
  await expect(block.locator(".ref-figure-period")).toHaveText(/^794 closed residential sales in Irvine/);
  await expect(block.locator("dt").first()).toHaveText("Median days to contract");
  await expect(block.locator(".kpi-value").first()).toHaveText("23 days");
  await expect(block.locator(".ref-figure-source")).toContainText("Irvine");
  await expect(block.locator(".ref-figure-source")).toContainText("Aug 14, 2026");
  await expect(page.getByText("Irvine market snapshot")).toHaveCount(0);
  await expect(alone!.locator(".ref-figure")).toHaveCount(0);
  await page.getByRole("button", { name: "Irvine days on market" }).click();
  await expect(page.locator(".user-bubble").last()).toHaveText("Irvine days on market");
  await page.setViewportSize({ width: 375, height: 812 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, "no sideways scroll on a phone").toBeLessThanOrEqual(1);
});
