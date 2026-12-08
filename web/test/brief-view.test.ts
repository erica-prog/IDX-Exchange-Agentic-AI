// UI formatting plan F0 (D175-D177, AC-U4, AC-U10, AC-U14): the generic brief and the text fallback's label rows.
// The fixture's figures are the negotiation answer the sweep captured for 22085 Manarola Way (scratchpad/fmt/full.txt).
import { expect, test, type Page } from "@playwright/test";

const brief = {
  kind: "brief",
  title: "22085 Manarola Way, Walnut",
  status: { label: "Limited comp sample", tone: "alert" },
  lead: "There are too few close sales to say whether there is room below asking.",
  kpis: [
    { label: "Asking price", value: "$2,791,161", detail: "Active asking price" },
    { label: "Days on market", value: "80 days", detail: "As of Oct 9, 2025 (listed Jun 23, 2025)" },
    { label: "Price reductions", value: "0 recorded", detail: "Unchanged since Aug 11, 2025" },
    { label: "Walnut sale-to-list", value: "99.5%", detail: "86 sales, Apr 1 to Aug 13, 2026" },
  ],
  cards: [
    {
      title: "Comparable sales",
      rows: [
        { label: "Walnut comps found", value: "2 closed sales, $2,450,000 to $2,730,000", notes: ["Closed Apr 23 to May 29, 2026, after the Aug 11, 2025 list price"] },
        { label: "Sample verdict", value: "Too few to judge the asking price" },
      ],
    },
    { title: "Why it matched", tone: "strength", rows: [{ label: "Layout", value: "5 beds · 4.5 baths · 3,728 sq ft" }] },
    { title: "Key trade-off", tone: "alert", rows: [{ label: "Price against comps", value: "+29.2% above comps", notes: ["13 similar sales suggest about $2,160,507"] }] },
  ],
  chips: [{ title: "Sale and listing", items: [{ name: "ListingKey", type: "bigint" }, { name: "ClosePrice", type: "double" }] }],
  notes: ["Condition, the seller's situation and competing offers matter, and the feed does not show them."],
  source: "Source: MLS listing feed (asking price, as of Oct 9, 2025) and MLS closed sales (sale prices; data through Aug 14, 2026).",
};

async function seed(page: Page, messages: unknown[]) {
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, value);
        sessionStorage.setItem("seeded", "1");
      }
    },
    ["idx-exchange-demo-v1", JSON.stringify([{ id: "chat-f0", title: "Formatting", updatedAt: Date.now(), messages }])],
  );
  await page.goto("/chat");
  await page.getByRole("button", { name: /^Formatting/ }).first().click();
}

test("IDX-UI-069 D175/D177, AC-U4/U14: a brief draws its title and status, a one-sentence lead, four tabular KPIs, cards of bold labels with values on the indentation rail, tinted cards, copyable chips, visible cautions and the source caption; a malformed brief falls back to the text", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seed(page, [
    { id: "u", role: "user", text: "can I offer less?" },
    { id: "a", role: "assistant", live: true, text: "*22085 Manarola Way, Walnut: the negotiating picture*\n\nAsking $2,791,161.", view: brief },
    { id: "u2", role: "user", text: "and again?" },
    { id: "b", role: "assistant", live: true, text: "Fallback text for a malformed brief.", view: { ...brief, kpis: [...brief.kpis, brief.kpis[0]] } },
  ]);
  const view = page.locator(".brief-view");
  await expect(view).toHaveCount(1);
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("22085 Manarola Way, Walnut");
  await expect(view.locator(".brief-status.alert")).toHaveText("Limited comp sample");
  await expect(view.locator(".brief-lead")).toHaveText(brief.lead);

  const kpis = view.locator(".brief-kpis .kpi");
  await expect(kpis).toHaveCount(4);
  await expect(kpis.locator("dt")).toHaveText(["Asking price", "Days on market", "Price reductions", "Walnut sale-to-list"]);
  for (const numeric of await kpis.locator(".kpi-value").all()) {
    expect(await numeric.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain("tabular-nums");
  }

  // The colon rule: the label is bold on its own line, the value sits under it on the 2px rail, sub-notes below it.
  const row = view.locator(".brief-card").first().locator(".brief-rows > div").first();
  await expect(row.locator("dt")).toHaveText("Walnut comps found:");
  const label = await row.locator("dt").evaluate((el) => ({ weight: getComputedStyle(el).fontWeight, display: getComputedStyle(el).display }));
  expect(Number(label.weight)).toBeGreaterThanOrEqual(700);
  const rail = await row.locator("dd").evaluate((el) => ({ border: getComputedStyle(el).borderLeftWidth, pad: getComputedStyle(el).paddingLeft }));
  expect(rail).toEqual({ border: "2px", pad: "14px" });
  // Measured in one pass, so the chat scrolling between two reads cannot skew it.
  const under = await row.evaluate((el) => {
    const [dt, dd] = [el.querySelector("dt")!.getBoundingClientRect(), el.querySelector("dd")!.getBoundingClientRect()];
    return dd.top >= dt.bottom - 1;
  });
  expect(under, "the value is on the line under its label").toBe(true);
  await expect(row.locator(".brief-subnote")).toHaveText("Closed Apr 23 to May 29, 2026, after the Aug 11, 2025 list price");

  // Tones tint the card and its heading says what it is, so colour is never the only signal.
  await expect(view.locator(".brief-card.strength h4")).toHaveText("Why it matched");
  await expect(view.locator(".brief-card.alert h4")).toHaveText("Key trade-off");
  expect(await view.locator(".brief-card.strength").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(236, 253, 245)");
  expect(await view.locator(".brief-card.alert").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(254, 242, 242)");

  // Chips: a name and type, a 44px target, and a click copies the name.
  const chip = view.getByRole("button", { name: "Copy ListingKey" });
  await expect(chip).toContainText("ListingKeybigint");
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(view.locator(".brief-chip-card h4")).toHaveText("Sale and listing (2)");
  await chip.click();
  await expect(view.locator(".brief-copied")).toHaveText("Copied ListingKey");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ListingKey");

  await expect(view.locator(".brief-note")).toHaveText(brief.notes[0]!);
  await expect(view.locator(".brief-source")).toHaveText(brief.source);
  await expect(view.locator(".brief-source")).toBeVisible();

  // A brief over its limits (five KPIs) is dropped and the answer's text is drawn instead.
  await expect(page.locator(".message.assistant").last().locator(".answer-text")).toHaveText("Fallback text for a malformed brief.");

  // A phone: no sideways scroll.
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("IDX-UI-070 D175/D177, AC-U10: in a text answer a 'Label: value' line draws as a bold label over its indented value, bullets sit on the rail, the source line is a caption, and times, links and prose notes stay paragraphs word for word", async ({ page }) => {
  const text = [
    "*Irvine vs Pasadena*",
    "Median sale price: Irvine $1,486,500 | Pasadena $1,298,000 (Irvine higher by 15%)",
    "*Price per square foot:* Irvine $812/sq ft | Pasadena $831/sq ft",
    "",
    "Open house 10:30 to 12:00 on Saturday.",
    "See https://example.com/a: the full list.",
    "Note: The feed is a snapshot. Availability may have changed.",
    "",
    "• no price to compare",
    "- same city",
    "",
    "Source: MLS closed sales (sale prices), data through Aug 14, 2026.",
  ].join("\n");
  await seed(page, [{ id: "u", role: "user", text: "compare" }, { id: "a", role: "assistant", live: true, text }]);
  const answer = page.locator(".message.assistant .answer-text");
  const rows = answer.locator(".text-rows > div");
  await expect(rows.locator("dt")).toHaveText(["Median sale price:", "Price per square foot:"]);
  await expect(rows.locator("dd")).toHaveText(["Irvine $1,486,500 | Pasadena $1,298,000 (Irvine higher by 15%)", "Irvine $812/sq ft | Pasadena $831/sq ft"]);
  expect(await rows.first().locator("dd").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("2px");
  await expect(answer.locator("p").filter({ hasText: "Open house" })).toHaveText(
    "Open house 10:30 to 12:00 on Saturday.See https://example.com/a: the full list.Note: The feed is a snapshot. Availability may have changed.",
  );
  await expect(answer.locator("ul.spec-indented-group li")).toHaveText(["no price to compare", "same city"]);
  await expect(answer.locator(".text-source")).toHaveText("Source: MLS closed sales (sale prices), data through Aug 14, 2026.");
  await expect(answer.locator("strong").first()).toHaveText("Irvine vs Pasadena");
});

test("IDX-UI-071 F1, AC-U1/U2: the negotiation brief stacks three or more matching rules one per line on the rail, draws no empty value, offers its closing question as 44px buttons, and a row with neither a value nor items drops the brief for the text", async ({ page }) => {
  const negotiation = {
    ...brief,
    status: { label: "Mixed signals", tone: "neutral" },
    cards: [
      {
        title: "Comparable sales",
        rows: [
          { label: "Sales found", value: "4 comparable sales, $2,950,000 to $3,730,000 (sale prices)", notes: ["Closed May 11, 2026 to Aug 14, 2026"] },
          { label: "Matched on", value: "", items: ["Same property type", "Beds and baths within one", "Size within 20% of 2,769 sq ft", "Built within 20 years of 1976", "Within 2 miles"] },
        ],
      },
      { title: "What the feed can't show", rows: [{ label: "Condition", value: "Repairs, updates and wear" }] },
    ],
    chips: undefined,
    notes: undefined,
  };
  const actions = [
    { label: "See the 4 comparable sales", message: "yes", once: true },
    { label: "Compare with the Irvine market", message: "how is the market in Irvine?" },
  ];
  await seed(page, [
    { id: "u", role: "user", text: "can I offer less?" },
    { id: "a", role: "assistant", live: true, text: "*19 Rippling, Irvine: the negotiating picture*\n\nAsking $2,999,000.", view: negotiation, actions },
    { id: "u2", role: "user", text: "and again?" },
    { id: "b", role: "assistant", live: true, text: "Fallback for an empty row.", view: { ...negotiation, cards: [{ title: "Comparable sales", rows: [{ label: "Matched on", value: " " }] }] } },
    { id: "u3", role: "user", text: "and the latest?" },
    { id: "c", role: "assistant", live: true, text: "*19 Rippling, Irvine: the negotiating picture*\n\nAsking $2,999,000.", view: negotiation, actions },
  ]);
  await expect(page.locator(".brief-view")).toHaveCount(2);
  const view = page.locator(".brief-view").last();
  await expect(view.locator(".brief-status.neutral")).toHaveText("Mixed signals");
  const matched = view.locator(".brief-rows > div").filter({ has: page.locator("dt", { hasText: "Matched on:" }) });
  const items = matched.locator(".brief-value");
  await expect(items).toHaveText(negotiation.cards[0]!.rows[1]!.items!);
  // One per line, in one pass so scrolling cannot skew it, and all on the 2px rail.
  const tops = await matched.evaluate((el) => [...el.querySelectorAll(".brief-value")].map((s) => s.getBoundingClientRect().top));
  for (let i = 1; i < tops.length; i++) expect(tops[i]!, `item ${i} sits under item ${i - 1}`).toBeGreaterThan(tops[i - 1]!);
  expect(await matched.locator("dd").evaluate((el) => getComputedStyle(el).borderLeftWidth)).toBe("2px");
  await expect(view.locator(".brief-value:empty")).toHaveCount(0);
  await expect(view.locator(".brief-card").nth(1).locator("h4")).toHaveText("What the feed can't show");

  // The closing question is buttons, not a typed command.
  const message = page.locator(".message.assistant").last();
  for (const a of actions) {
    const button = message.getByRole("button", { name: a.label });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(message).not.toContainText(/Say "|Would you like to see/);
  // The bare "yes" answers only its own reply: on the older answer it is gone, the self-contained button stays.
  const older = page.locator(".message.assistant").first();
  await expect(older.getByRole("button", { name: "See the 4 comparable sales" })).toHaveCount(0);
  await expect(older.getByRole("button", { name: "Compare with the Irvine market" })).toBeVisible();

  await expect(page.locator(".message.assistant").nth(1).locator(".answer-text")).toHaveText("Fallback for an empty row.");

  // Four KPIs never leave an orphan (a strip of four or two by two), and on a phone every figure fits its card.
  const rowsOf = () => view.locator(".brief-kpis .kpi").evaluateAll((els) => {
    const tops = els.map((e) => Math.round(e.getBoundingClientRect().top));
    return [...new Set(tops)].map((t) => tops.filter((x) => x === t).length);
  });
  for (const width of [1280, 900, 375]) {
    await page.setViewportSize({ width, height: 900 });
    const rows = await rowsOf();
    expect([[4], [2, 2]], `KPI rows at ${width}px: ${JSON.stringify(rows)}`).toContainEqual(rows);
  }
  const fits = await view.locator(".brief-kpis .kpi-value").evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().height < 40));
  expect(fits).toEqual([true, true, true, true]);
});

test("IDX-UI-072 F2, AC-U6: the why brief has a score badge and no empty figure strip; its strengths card is emerald and its trade-off card coral, each headed in words, and a long best-matching line wraps on a phone", async ({ page }) => {
  const why = {
    kind: "brief",
    title: "Why 19 Rippling, Irvine",
    status: { label: "40 / 100 match", tone: "neutral" },
    lead: "Compared with what you asked for (homes in Irvine), it matches on city and how its description reads, but its asking price is well above comps.",
    kpis: [],
    cards: [
      {
        title: "Why it matched",
        tone: "strength",
        rows: [
          { label: "Location", value: "Same city" },
          { label: "Description", value: "Descriptions read alike", notes: ["Best-matching line: “Enjoy close proximity to UC Irvine, Concordia University, scenic parks and premier golf courses in one of Irvine's most desirable neighborhoods.”"] },
        ],
      },
      { title: "Key trade-off", tone: "alert", rows: [{ label: "Price against comps", value: "Asking is well above comps (+25.6%)", notes: ["155 similar sales suggest about $2,387,004", "An estimate, not an appraisal"] }, { label: "Price", value: "No price to compare" }] },
    ],
    source: "Source: MLS listing feed (asking price, as of Apr 28, 2026) and MLS closed sales (comparable sale prices, Feb 14, 2026 to Aug 14, 2026).",
  };
  await seed(page, [
    { id: "u", role: "user", text: "Why 19 Rippling?" },
    { id: "a", role: "assistant", live: true, text: "*Why 19 Rippling, Irvine* (match 40/100, compared with what you asked for (homes in Irvine))\n• same city", view: why, actions: [{ label: "How match scoring works", message: "why?", once: true }] },
  ]);
  const view = page.locator(".brief-view");
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("Why 19 Rippling, Irvine");
  await expect(view.locator(".brief-status.neutral")).toHaveText("40 / 100 match");
  await expect(view.locator(".brief-kpis")).toHaveCount(0);
  await expect(view.locator(".brief-card.strength h4")).toHaveText("Why it matched");
  await expect(view.locator(".brief-card.alert h4")).toHaveText("Key trade-off");
  expect(await view.locator(".brief-card.strength").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(236, 253, 245)");
  expect(await view.locator(".brief-card.alert").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(254, 242, 242)");
  await expect(view.locator(".brief-card.alert .brief-rows dt")).toHaveText(["Price against comps:", "Price:"]);
  await expect(page.getByRole("button", { name: "How match scoring works" })).toBeVisible();
  await expect(view).not.toContainText(/#\d|0\.\d\d|Scoring:|baseline/);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("IDX-UI-073 F3, AC-U7: the empty recommendation brief heads with '0 close matches near' the home, stacks the limits as label rows with their ranges beneath, and offers the relaxation as a button with no typed ask", async ({ page }) => {
  const empty = {
    kind: "brief",
    title: "0 close matches near 2 Test Ave, Hemet",
    lead: "No active listing was close enough to 2 Test Ave, Hemet in price, bedrooms and size to recommend.",
    kpis: [],
    cards: [
      { title: "Reference home", rows: [{ label: "Home", value: "2 Test Ave, Hemet" }, { label: "Asking price", value: "$420,000" }, { label: "Bedrooms", value: "3" }, { label: "Size", value: "1,440 sq ft" }] },
      { title: "Held back", rows: [{ label: "Outside the limits", value: "2 homes", notes: ["Scored as similar, then held back by the limits below"] }] },
      {
        title: "Limits",
        rows: [
          { label: "Price", value: "Within 30% of $420,000", notes: ["$294,000 to $546,000 asking"] },
          { label: "Bedrooms", value: "Within one of 3", notes: ["2 to 4 beds"] },
          { label: "Size", value: "Within 40% of 1,440 sq ft", notes: ["864 to 2,016 sq ft"] },
          { label: "Your filters", value: "Up to $500,000" },
        ],
      },
    ],
    source: "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed).",
  };
  await seed(page, [
    { id: "u", role: "user", text: "More like 2 Test Ave" },
    {
      id: "a", role: "assistant", live: true,
      text: "I couldn't find active listings close enough to 2 Test Ave, Hemet to recommend within up to $500,000: 2 were left out for being more than 30% away in price, more than one bedroom apart, or more than 40% away in size. Tell me what may differ (a higher budget, another city, fewer bedrooms) and I'll look again.",
      view: empty,
      actions: [{ label: "Raise the budget to $650,000", message: "homes like #2 under $650,000", once: true }],
    },
  ]);
  const view = page.locator(".brief-view");
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("0 close matches near 2 Test Ave, Hemet");
  await expect(view.locator(".brief-kpis")).toHaveCount(0);
  await expect(view.locator(".brief-card h4")).toHaveText(["Reference home", "Held back", "Limits"]);
  const limits = view.locator(".brief-card").filter({ has: page.locator("h4", { hasText: /^Limits$/ }) });
  await expect(limits.locator(".brief-rows dt")).toHaveText(["Price:", "Bedrooms:", "Size:", "Your filters:"]);
  await expect(limits).toContainText("$294,000 to $546,000 asking");
  await expect(page.getByRole("button", { name: "Raise the budget to $650,000" })).toBeVisible();
  await expect(page.locator(".message.assistant").last()).not.toContainText(/Tell me what may differ|#\d/);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("IDX-UI-074 Copy on a brief copies what the page shows (title, lead, labelled rows, notes, source), never the WhatsApp text's typed asks or scoring lines; a plain answer still copies its text", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const empty = {
    kind: "brief",
    title: "0 close matches near 2 Test Ave, Hemet",
    lead: "No active listing was close enough to 2 Test Ave, Hemet in price, bedrooms and size to recommend.",
    kpis: [],
    cards: [
      { title: "Held back", rows: [{ label: "Outside the limits", value: "2 homes", notes: ["Top-ranked by the match scoring, then outside the price, bedroom or size limits below"] }] },
      { title: "Limits", rows: [{ label: "Price", value: "Within 30% of $420,000", notes: ["$294,000 to $546,000 asking"] }, { label: "Your filters", value: "", items: ["In Hemet", "Up to $500,000", "3+ beds"] }] },
    ],
    notes: ["Ask again with a higher budget, another city or fewer requirements to widen the search."],
    source: "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed).",
  };
  await seed(page, [
    { id: "u", role: "user", text: "More like 2 Test Ave" },
    { id: "a", role: "assistant", live: true, text: "I couldn't find active listings close enough to 2 Test Ave, Hemet to recommend within up to $500,000: 2 were left out. Tell me what may differ (a higher budget, another city, fewer bedrooms) and I'll look again.\nScoring: baseline profile. Say \"why?\" for the full method.", view: empty },
    { id: "u2", role: "user", text: "What does DOM mean?" },
    { id: "b", role: "assistant", live: true, text: "Days on market counts the days a listing has been active." },
  ]);
  await page.locator(".message.assistant").first().getByRole("button", { name: "Copy answer" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe([
    "0 close matches near 2 Test Ave, Hemet",
    "No active listing was close enough to 2 Test Ave, Hemet in price, bedrooms and size to recommend.",
    "Held back\nOutside the limits: 2 homes\n  Top-ranked by the match scoring, then outside the price, bedroom or size limits below",
    "Limits\nPrice: Within 30% of $420,000\n  $294,000 to $546,000 asking\nYour filters:\n  - In Hemet\n  - Up to $500,000\n  - 3+ beds",
    "Ask again with a higher budget, another city or fewer requirements to widen the search.",
    "Source: MLS listing feed, asking prices; listings were active as of Apr 28, 2026 (a snapshot, so availability may have changed).",
  ].join("\n\n"));
  expect(copied).not.toMatch(/Tell me what|Say "|Scoring:|baseline/);
  await page.locator(".message.assistant").last().getByRole("button", { name: "Copy answer" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("Days on market counts the days a listing has been active.");
});

test("IDX-UI-075 F4, AC-U8: the columns answer draws four domain cards of name-and-type chips with each domain's count; a chip explains its column (Issues-3 D195, was copy); Copy answer copies every group, capped or not; no sideways scroll on a phone", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const names = (prefix: string, n: number, type = "varchar") => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i + 1}`, type }));
  const columns = {
    kind: "brief",
    title: "california_sold columns",
    lead: "The california_sold table holds closed sales (sold homes): 46 columns in four groups.",
    kpis: [],
    cards: [],
    chipTable: "california_sold",
    chips: [
      { title: "Sale and listing", items: [{ name: "ListingKey", type: "bigint" }, { name: "ClosePrice", type: "double" }, ...names("SaleField", 8)] },
      { title: "Home", items: [{ name: "LivingArea", type: "double" }, ...names("HomeField", 18)] },
      { title: "Representation (agents and offices)", items: [{ name: "BuyerAgentFirstName", type: "varchar" }, ...names("AgentField", 6)] },
      { title: "Location", items: [{ name: "UnparsedAddress", type: "varchar" }, ...names("PlaceField", 9)] },
    ],
    source: "Source: this assistant's database schema notes (columns of california_sold).",
  };
  await seed(page, [
    { id: "u", role: "user", text: "What columns are in california_sold?" },
    { id: "a", role: "assistant", live: true, text: "*california_sold columns*\nThe table california_sold holds closed sales (sold homes). california_sold has 46 columns: …\nSource: this assistant's database schema notes (columns of california_sold).", view: columns },
  ]);
  const view = page.locator(".brief-view");
  await expect(view.getByRole("heading", { level: 3 })).toHaveText("california_sold columns");
  await expect(view.locator(".brief-chip-card h4")).toHaveText(["Sale and listing (10)", "Home (19)", "Representation (agents and offices) (7)", "Location (10)"]);
  // Issues-3 D196: Home's 19 show 16 until "Show all"; the other groups are under the cap.
  await expect(view.locator(".brief-chip")).toHaveCount(43);
  await view.getByRole("button", { name: "Show all 19 home columns" }).click();
  await expect(view.locator(".brief-chip")).toHaveCount(46);
  await expect(view.locator(".brief-kpis")).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Explain BuyerAgentFirstName in table california_sold" })).toBeVisible();
  await page.locator(".message.assistant").last().getByRole("button", { name: "Copy answer" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Sale and listing (10)\nListingKey (bigint)\nClosePrice (double)");
  expect(copied).toContain("Location (10)\nUnparsedAddress (varchar)");
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  // The active-listings table's home group has 63 columns: still drawn, not dropped for the text; 16 until "Show all".
  const listings = { ...columns, title: "rets_property columns", chipTable: "rets_property", chips: [{ title: "Home", items: names("HomeCol", 63) }] };
  const other = await context.newPage();
  await seed(other, [{ id: "a2", role: "assistant", live: true, text: "rets_property fallback text", view: listings }]);
  await expect(other.locator(".brief-view .brief-chip")).toHaveCount(16);
  await other.locator(".message.assistant").last().getByRole("button", { name: "Copy answer" }).click();
  expect(await other.evaluate(() => navigator.clipboard.readText())).toContain("HomeCol63 (varchar)");
  await other.getByRole("button", { name: "Show all 63 home columns" }).click();
  await expect(other.locator(".brief-view .brief-chip")).toHaveCount(63);
  await expect(other.getByText("rets_property fallback text")).toHaveCount(0);
});

// Issues-3 U1 (D195, D196, AC-I3): the columns answer as a schema explorer. The counts are rets_property's own (126 columns:
// sale and listing 36, home 63, representation 11, location 16).
const named = (prefix: string, n: number, type = "varchar") => Array.from({ length: n }, (_, i) => ({ name: `${prefix}${i + 1}`, type }));
const explorer = {
  kind: "brief",
  title: "rets_property columns",
  lead: "The rets_property table holds active listings (homes for sale): 126 columns in four groups.",
  kpis: [],
  cards: [],
  chipTable: "rets_property",
  chips: [
    { title: "Sale and listing", items: [{ name: "L_SystemPrice", type: "int" }, { name: "L_Keyword1", type: "varchar" }, ...named("SaleCol", 34)] },
    { title: "Home", items: [{ name: "L_Keyword2", type: "int" }, { name: "LM_Dec_3", type: "decimal" }, ...named("HomeCol", 61)] },
    { title: "Representation (agents and offices)", items: [{ name: "LA1_UserFirstName", type: "varchar" }, { name: "LA1_UserLastName", type: "varchar" }, ...named("AgentCol", 9)] },
    { title: "Location", items: [{ name: "L_City", type: "varchar" }, { name: "LMD_MP_Latitude", type: "decimal" }, ...named("PlaceCol", 14)] },
  ],
  source: "Source: this assistant's database schema notes (columns of rets_property).",
};
const fieldCard = {
  kind: "referenceAnswer",
  origin: "schema",
  header: "Table definition · LA1_UserLastName",
  badge: "Column definition",
  title: "LA1_UserLastName",
  lead: "The table definition labels it 'LA1Agent Last Name'.",
  passages: [],
  callouts: [],
  column: { name: "LA1_UserLastName", table: "rets_property" },
  source: "Source: the rets_property table definition (column comment), and how this assistant reads the column.",
};

test("IDX-UI-087 D195, AC-I3: a column chip is a button named 'Explain <column> in table <table>' whose click sends 'Explain <column> (<table>)', shown in the bubble, and copies nothing; the field card's Copy name copies the column's name", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seed(page, [
    { id: "u", role: "user", text: "what columns are in rets_property?" },
    { id: "a", role: "assistant", live: true, text: "rets_property fallback text", view: explorer },
    { id: "u2", role: "user", text: "Explain LA1_UserLastName (rets_property)" },
    { id: "b", role: "assistant", live: true, text: "*LA1_UserLastName*\nThe table definition labels it 'LA1Agent Last Name'.", view: fieldCard },
  ]);
  await page.evaluate(() => navigator.clipboard.writeText("untouched"));
  const view = page.locator(".brief-view");
  const chip = view.getByRole("button", { name: "Explain LA1_UserLastName in table rets_property" });
  await expect(chip).toContainText("LA1_UserLastNamevarchar");
  expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(view.getByRole("button", { name: /^Copy / })).toHaveCount(0);

  const card = page.locator(".reference-answer").last();
  await card.getByRole("button", { name: "Copy name" }).click();
  await expect(card.getByRole("status")).toHaveText("Copied LA1_UserLastName");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("LA1_UserLastName");

  await page.evaluate(() => navigator.clipboard.writeText("untouched"));
  await chip.click();
  await expect(page.locator(".user-bubble").last()).toHaveText("Explain LA1_UserLastName (rets_property)");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("untouched");
});

test("IDX-UI-088 D196, AC-I3: no group shows more than 16 chips until its 'Show all' toggle is pressed; 'Filter 126 columns' narrows the chips by name or type and opens every group with a match; no sideways scroll on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, [{ id: "a", role: "assistant", live: true, text: "rets_property fallback text", view: explorer }]);
  const view = page.locator(".brief-view");
  const cards = view.locator(".brief-chip-card");
  const visible = (i: number) => cards.nth(i).locator(".brief-chip");
  await expect(visible(0)).toHaveCount(16);
  await expect(visible(1)).toHaveCount(16);
  await expect(visible(2)).toHaveCount(11);
  await expect(visible(3)).toHaveCount(16);
  await expect(cards.nth(2).getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await expect(cards.nth(3).getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  const homeHeight = (await cards.nth(1).boundingBox())!.height;
  const placeHeight = (await cards.nth(3).boundingBox())!.height;
  expect(homeHeight).toBeLessThanOrEqual(placeHeight * 1.5);

  const toggle = cards.nth(1).getByRole("button", { name: "Show all 63 home columns" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(visible(1)).toHaveCount(63);
  const fewer = cards.nth(1).getByRole("button", { name: "Show fewer home columns" });
  await expect(fewer).toHaveAttribute("aria-expanded", "true");
  await fewer.click();
  await expect(visible(1)).toHaveCount(16);

  const filter = view.getByRole("searchbox", { name: "Filter 126 columns" });
  await filter.fill("keyword");
  await expect(view.locator(".brief-chip")).toHaveText(["L_Keyword1varchar", "L_Keyword2int"]);
  await expect(cards).toHaveCount(2);
  await expect(view.locator(".brief-filter-status")).toHaveText("2 of 126 columns match");
  await filter.fill("decimal");
  await expect(view.locator(".brief-chip")).toHaveText(["LM_Dec_3decimal", "LMD_MP_Latitudedecimal"]);
  // A match opens its group: all 61 matches show, past the cap.
  await filter.fill("homecol");
  await expect(view.locator(".brief-chip")).toHaveCount(61);
  await expect(view.getByRole("button", { name: /^Show (all|fewer)/ })).toHaveCount(0);
  await filter.fill("zzz");
  await expect(view.locator(".brief-chip")).toHaveCount(0);
  await expect(view.locator(".brief-filter-status")).toHaveText('No column matches "zzz".');
  await filter.fill("");
  await expect(visible(1)).toHaveCount(16);

  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
