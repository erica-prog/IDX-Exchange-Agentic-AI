// UI formatting F6 (D175, D176, AC-U9, AC-U11): a city comparison and a snapshot of named figures reach the web as
// briefs through the real orchestrator and web reply, while the WhatsApp text of the same turn is the text it was.
import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

import { toWebReply } from "../../src/channels/web/server.js";
import { closePool } from "../../src/data/db.js";
import type { MarketStats } from "../../src/data/sold.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate, type OrchestratorDeps } from "../../src/orchestrator/orchestrate.js";
import { KNOWN_CITIES } from "../orchestrator/router.test.js";

const stats = (city: string, overrides: Partial<MarketStats> = {}): MarketStats => ({
  city, group: null, soldCount: 441, avgClosePrice: 1_659_955, avgPricePerSqft: 831, avgDaysOnMarket: 34, listToClosePct: 103.2, overAskingPct: 55, firstCloseDate: "2026-03-31", lastCloseDate: "2026-08-12",
  monthsCovered: 5, activeListings: 0, medianDaysOnMarket: 17, priceCutPct: 17, quickSalePct: 45, quantiles: { min: 300_000, p25: 900_000, p50: 1_298_000, p75: 2_000_000, max: 9_000_000 },
  window: { start: "2025-08-14", end: "2026-08-14", months: 12 }, ...overrides,
}) as MarketStats;
const OVERRIDES: Record<string, Partial<MarketStats>> = {
  Irvine: { soldCount: 794, avgPricePerSqft: 812, medianDaysOnMarket: 23, listToClosePct: 98, overAskingPct: 15, priceCutPct: 37, lastCloseDate: "2026-08-13", quantiles: { min: 300_000, p25: 1_000_000, p50: 1_486_500, p75: 2_000_000, max: 9_000_000 } },
};
const deps = (): OrchestratorDeps => ({
  webGrid: true,
  knownCities: async () => KNOWN_CITIES,
  market: { dataThrough: async () => "2026-08-14", stats: async (city: string) => stats(city, OVERRIDES[city]), monthly: async () => [], trend: async () => null, ranking: async () => [], comps: async () => [], qualifiedComps: async () => [], knownCities: async () => KNOWN_CITIES } as never,
});

describe("market briefs on the web (UI formatting F6)", () => {
  after(() => closePool());
  beforeEach(() => {
    useSessionStore(new MemorySessionStore());
    process.env.IDX_VOICE = "off";
  });

  test("IDX-UI-081 AC-U9, AC-U11: 'compare Irvine and Pasadena' draws a brief of city cards with the closing sentence under it and no pipe rows; 'what's the sale-to-list ratio in Irvine?' draws a KPI brief; the WhatsApp text keeps its rows", async () => {
    const compare = await orchestrate("web:f6-compare", "compare Irvine and Pasadena", deps());
    const web = toWebReply(compare);
    assert.equal(web.view?.kind, "brief", compare.interpretation.reasoning);
    if (web.view?.kind !== "brief") return;
    assert.equal(web.view.title, "Irvine vs Pasadena");
    assert.deepEqual(web.view.cards.map((c) => c.title), ["Irvine", "Pasadena", "Difference"]);
    assert.deepEqual(web.view.cards[0]!.rows.find((r) => r.label === "Median sale price"), { label: "Median sale price", value: "$1,486,500" });
    assert.doesNotMatch(JSON.stringify(web.view), /\|/);
    assert.equal(web.after, "You can compare up to five cities in one question.", "the closing sentence the view would otherwise hide");
    assert.match(compare.reply, /Median sale price: Irvine \$1,486,500 \| Pasadena \$1,298,000 \(Irvine higher by 15%\)/, "WhatsApp keeps its rows");
    assert.match(compare.reply, /Say "why\?" for how these are computed, or ask me to compare up to five cities at once\.$/m);

    const ratio = await orchestrate("web:f6-ratio", "what's the sale-to-list ratio in Irvine?", deps());
    const ratioWeb = toWebReply(ratio);
    assert.equal(ratioWeb.view?.kind, "brief", `${ratio.interpretation.reasoning}\n${ratio.reply}\n${JSON.stringify((ratio.interpretation as { market?: unknown }).market)}`);
    if (ratioWeb.view?.kind !== "brief") return;
    assert.deepEqual(ratioWeb.view.kpis, [{ label: "Mean sale-to-list ratio", value: "98%", detail: "15% closed above asking · 37% had a price cut first" }]);
    assert.equal(ratioWeb.after, undefined, "its asks are buttons");
    assert.deepEqual(ratioWeb.actions?.map((a) => a.label), ["Full analysis", "Recent sales in Irvine", "Homes for sale in Irvine"]);
    assert.match(ratio.reply, /Sellers got 98% of the final list price on average; 15% of sales closed above asking and 37% had a price cut first\./);

    const general = toWebReply(await orchestrate("web:f6-general", "how's the market in Pasadena?", deps()));
    assert.equal(general.view?.kind, "marketPanel", "the general snapshot keeps its panel");
  });
});
