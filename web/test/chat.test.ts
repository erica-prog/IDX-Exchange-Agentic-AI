import { test, expect } from "@playwright/test";

test("IDX-UI-010 chat, contextual results, sources, rename, search, persistence, and deletion", async ({
  page,
}) => {
  await page.goto("/chat");
  await expect(
    page.getByRole("heading", { name: /Find your place/ }),
  ).toBeVisible();
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: /Find a place to call home/ }).click();
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /Preparing/ })
      .first(),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /The garden bungalow.*View details/ }), // the card, not its save heart
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Tell me about the garden bungalow", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "The garden bungalow" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Pasadena · sample listing collection/ })
    .last()
    .click();
  await expect(page.getByRole("dialog")).toContainText(
    "Asking prices; not verified sale prices",
  );
  await expect(page.getByRole("dialog")).toContainText("Geography");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("button", { name: "Rename chat", exact: true }).click();
  await page.getByLabel("Conversation name").fill("My Pasadena shortlist");
  await page.getByRole("button", { name: "Save name" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "My Pasadena shortlist", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Search conversations", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Search conversations", exact: true })
    .fill("no-such-chat");
  await expect(page.getByText("No matching conversations.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await page
    .getByRole("button", { name: "Clear history", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Clear history", exact: true })
    .click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /Find your place/ }),
  ).toBeVisible();
});

test("IDX-UI-011 pending replies stay in the original conversation and duplicate sends are blocked", async ({
  page,
}) => {
  await page.goto("/chat");
  await page
    .getByRole("textbox", { name: "Ask about homes or the market" })
    .fill("What does DOM mean?");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Send message", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: /New chat/ }).click();
  await page
    .getByRole("textbox", { name: "Ask about homes or the market" })
    .fill("Unsupported question");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", {
      name: "I can help you get started",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /What does “days on market” mean/ }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "What does DOM mean?", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: /What does “days on market” mean/ }),
  ).toBeVisible();
  await expect(page.getByRole("article", { name: "Your message" })).toHaveCount(
    1,
  );
});

test("IDX-UI-012 invalid storage leave the demo usable", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("idx-exchange-demo-v1", "{bad"),
  );
  await page.goto("/chat");
  await expect(
    page.getByText("Saved chats could not be loaded.", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Get to know the market/ }).click();
  await expect(
    page.getByRole("heading", { name: "A closer look at Pasadena" }),
  ).toBeVisible();
});

test("IDX-UI-013 mobile drawer, multiline input, keyboard source dialog, and overflow", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/chat");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(
    page.getByRole("button", { name: "Close navigation", exact: true }).last(),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: /New chat/ })).toBeFocused();
  await expect(page.getByRole("button", { name: /New chat/ })).toBeInViewport();
  await page
    .getByRole("button", { name: "Close navigation", exact: true })
    .last()
    .click();
  const input = page.getByRole("textbox", {
    name: "Ask about homes or the market",
  });
  await input.fill("How is the market");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("in Pasadena?");
  await expect(input).toHaveValue("How is the market\nin Pasadena?");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "A closer look at Pasadena" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Pasadena · sample closed-sales summary/ })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("IDX-UI-014 blocked storage keeps replies usable for this visit", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Storage blocked", "SecurityError");
      },
    });
  });
  await page.goto("/chat");
  await expect(
    page.getByRole("status").filter({ hasText: /storage is unavailable/i }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Make sense of the details/ }).click();
  await expect(
    page.getByRole("heading", { name: /What does “days on market” mean/ }),
  ).toBeVisible();
});

test("IDX-UI-015 deleting a pending chat does not recreate it", async ({
  page,
}) => {
  await page.goto("/chat");
  await page.getByRole("button", { name: /Find a place to call home/ }).click();
  await page.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("button", { name: "Delete chat", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: /Find your place/ }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      return page.evaluate(() => localStorage.getItem("idx-exchange-demo-v1"));
    })
    .toBe("[]");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /Find your place/ }),
  ).toBeVisible();
});
