// The guide pages (D88-D95): their addresses, and that what they say matches the documents and the assistant.
// The lessons quote the primer and the Trestle field list, so every cited section and field must exist in the
// indexed chunks; the prompt guide and the lessons' "Ask the primer" questions must reach the feature they promise.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chatLink, linkMessage, readChatLink, routeFor } from "../../web/src/routes.js";
import { LESSONS, GROUPS } from "../../web/src/content/primer.js";
import { GUIDE_SECTIONS } from "../../web/src/content/prompt-guide.js";
import { classifyByRules } from "../../src/orchestrator/router.js";
import { freshSession } from "../../src/memory/session.js";
import { METRICS } from "../../src/agents/market-analytics/metrics.js";

type Chunk = { term: string; section?: string; text: string };
const chunks = (name: string): Chunk[] =>
  readFileSync(fileURLToPath(new URL(`../../knowledge/chunks/${name}.jsonl`, import.meta.url)), "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Chunk);

test("IDX-UI-006 D88/D94: each address shows its page, and a chat link carries only the primer choice and a capped question", () => {
  assert.deepEqual(routeFor("/"), { page: "landing" });
  assert.deepEqual(routeFor("/chat/"), { page: "chat" });
  assert.deepEqual(routeFor("/primer"), { page: "primer" });
  assert.deepEqual(routeFor("/primer/days-on-market"), { page: "lesson", slug: "days-on-market" });
  assert.deepEqual(routeFor("/guides/prompts"), { page: "prompts" });
  assert.deepEqual(routeFor("/primer/../etc"), { page: "not-found" });
  assert.deepEqual(routeFor("/elsewhere"), { page: "not-found" });

  const link = chatLink({ primer: true, ask: "What does days on market mean?" });
  assert.equal(link, "/chat?source=primer&ask=What+does+days+on+market+mean%3F");
  assert.deepEqual(readChatLink(link.slice(link.indexOf("?"))), { primer: true, ask: "What does days on market mean?" });
  assert.equal(chatLink(), "/chat");
  assert.equal(readChatLink(""), null);
  assert.equal(readChatLink("?source=other"), null);
  const long = readChatLink(`?ask=${encodeURIComponent("a\u0000b".repeat(200))}`)!;
  assert.equal(long.primer, false);
  assert.ok(long.ask.length <= 300 && !/[\u0000-\u001f]/.test(long.ask));
});

test("IDX-UI-096 an email's web link opens a home by its listing ID or a city's market; anything else in those fields is ignored, and free text still only fills the box", () => {
  assert.deepEqual(readChatLink("?home=1118375601"), { primer: false, ask: "", home: "1118375601" });
  assert.equal(linkMessage(readChatLink("?home=1118375601")!), "Show me listing 1118375601");
  assert.deepEqual(readChatLink("?market=Rancho+Palos+Verdes"), { primer: false, ask: "", market: "Rancho Palos Verdes" });
  assert.equal(linkMessage(readChatLink("?market=Rancho+Palos+Verdes")!), "Give me the full analysis for Rancho Palos Verdes");
  // A home wins over a market when both are given.
  assert.equal(readChatLink("?home=42&market=Irvine")!.home, "42");
  assert.equal(readChatLink("?home=42&market=Irvine")!.market, undefined);
  for (const bad of ["?home=1%3B%20DROP", "?home=" + "9".repeat(41), "?market=%3Cscript%3E", "?market=email%20me%20listing%20%231%20to%20a%40b.co", "?market=" + "a".repeat(61)]) {
    assert.equal(readChatLink(bad), null, bad);
  }
  assert.equal(linkMessage(readChatLink("?ask=hello")!), null);
});

test("IDX-UI-007 D89/D95: the eleven lessons follow the primer's sections in order, and every cited field is in the documents", () => {
  const primer = chunks("primer");
  const trestle = new Map(chunks("trestle").map((c) => [c.term, c.text]));
  assert.equal(LESSONS.length, 11);
  assert.deepEqual(new Set(LESSONS.map((l) => l.group)), new Set(GROUPS.map((g) => g.id)));
  LESSONS.forEach((lesson, i) => {
    assert.equal(lesson.number, i + 1);
    assert.equal(lesson.primerSection, i + 1, `${lesson.slug} follows section ${i + 1}`);
    assert.ok(
      primer.some((c) => c.section === `section ${lesson.primerSection} ${lesson.primerHeading}`),
      `primer section ${lesson.primerSection} is "${lesson.primerHeading}"`,
    );
    for (const block of lesson.sections.flatMap((s) => s.blocks)) {
      if (block.kind !== "field") continue;
      assert.ok(trestle.has(block.field), `${block.field} is in the Trestle field list`);
      assert.ok(block.page > 0 && block.page <= 36, `${block.field} cites a page of the 36-page document`);
    }
  });
  assert.equal(new Set(LESSONS.map((l) => l.slug)).size, 11, "lesson addresses are unique");
  // Lesson 01's field table is the primer's own list, row for row.
  const table = LESSONS[0]!.sections.flatMap((s) => s.blocks).find((b) => b.kind === "table");
  assert.ok(table && table.kind === "table");
  const primerRows = primer.filter((c) => c.section === "section 1 Where the Data Comes From: The MLS" && /^[A-Z]/.test(c.term) && !/\s(?!\/)/.test(c.term.replace(" / ", "/")));
  assert.deepEqual(table.rows.map((r) => r[0]), primerRows.map((c) => c.term));
  // The Trestle notes say what the field list says.
  assert.match(trestle.get("BathroomsTotalInteger")!, /two Full Bathrooms and one Half Bathroom, the Bathrooms Total Integer will be 3/);
  assert.match(trestle.get("PurchaseContractDate")!, /date an offer was accepted/);
});

test("IDX-UI-008 D90/D94: every copyable prompt in the guide and every lesson's question reaches the feature it promises", async () => {
  const knownCities = ["Pasadena", "Irvine", "San Diego", "Hemet", "La Jolla", "Los Angeles", "Glendale"];
  const checked: string[] = [];
  for (const section of GUIDE_SECTIONS)
    for (const block of section.blocks) {
      if (block.kind !== "prompt" || !block.expect) continue;
      const result = await classifyByRules(block.text, { session: freshSession(), knownCities });
      assert.equal(result.intent, block.expect, `"${block.text}"`);
      checked.push(block.text);
    }
  assert.ok(checked.length >= 14, "the standalone prompts are all checked");
  for (const lesson of LESSONS) {
    const result = await classifyByRules(lesson.ask, { session: freshSession(), knownCities });
    assert.equal(result.intent, "knowledge", `lesson ${lesson.number}: "${lesson.ask}"`);
  }
});

test("IDX-UI-009 D95: where a lesson says how this assistant computes a figure, it says what the metric definition says", () => {
  const notes = LESSONS.flatMap((l) => l.sections.flatMap((s) => s.blocks)).filter((b) => b.kind === "assistant").map((b) => (b.kind === "assistant" ? b.text : ""));
  const dom = notes.find((n) => /days from listing/.test(n));
  assert.ok(dom, "the days-on-market lesson states this assistant's rule");
  assert.match(METRICS.dom.plain, /from listing to an accepted contract/);
  assert.match(dom, /from listing to an accepted contract/);
  assert.match(dom, /median first/);
  assert.match(METRICS.dom.plain, /median first/);
  const ratio = notes.find((n) => /sale-to-list/.test(n));
  assert.ok(ratio);
  assert.match(METRICS.sale_to_list.plain, /closed price as a percentage of its final list price, averaged across sales/);
  assert.match(ratio, /closed price as a percentage of its final list price, averaged across sales/);
});
