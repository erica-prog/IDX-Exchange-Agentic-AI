import { test, expect } from "@playwright/test";

test("IDX-UI-016 landing page previews the assistant and opens the existing chat", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: /Your next home/ }),
  ).toBeVisible();
  const preview = page.getByLabel("Assistant conversation examples");
  await expect(
    preview.getByText("The garden bungalow", { exact: true }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "Market insights" }).click();
  await expect(
    preview.getByRole("heading", { name: "A closer look at Pasadena" }),
  ).toBeVisible();
  await preview.getByRole("button", { name: "Real estate terms" }).click();
  await expect(
    preview.getByRole("heading", { name: /What does “days on market” mean/ }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Open web chat", exact: true })
    .first()
    .click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(
    page.getByRole("textbox", { name: "Ask about homes or the market" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "IDXExchange home" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("IDX-UI-017 WhatsApp calls to action use the supplied business number and an unsent draft", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "WhatsApp", exact: true })
    .click();
  await expect(page).toHaveURL(/#whatsapp$/);
  const section = page.locator("#whatsapp");
  await expect(
    section.getByRole("heading", { name: /Already on WhatsApp/ }),
  ).toBeInViewport();
  const cta = section.getByRole("link", {
    name: /Talk to IDXExchange on WhatsApp/,
  });
  const destination = new URL((await cta.getAttribute("href"))!);
  expect(destination.origin).toBe("https://wa.me");
  expect(destination.pathname).toBe("/12029148570");
  expect(destination.searchParams.get("text")).toContain("Hi IDXExchange");
  await expect(cta).toHaveAttribute("target", "_blank");
  await expect(cta).toHaveAttribute("rel", "noopener noreferrer");
  await expect(section).toContainText("ready for you to send");
  await expect(section).toContainText("Conversation example.");
});

test("IDX-UI-018 mobile landing navigation and page sections fit the viewport", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Market", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "A closer look at Pasadena" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open menu" }).click();
  await page
    .getByRole("navigation", { name: "Mobile navigation" })
    .getByRole("link", { name: "WhatsApp", exact: true })
    .click();
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(
    page.getByRole("heading", { name: /Already on WhatsApp/ }),
  ).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("link", { name: "Open web chat", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("textbox", { name: "Ask about homes or the market" }),
  ).toBeVisible();
});
