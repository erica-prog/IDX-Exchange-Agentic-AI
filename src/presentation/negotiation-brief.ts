// UI formatting plan F1 (Intent A, D175-D177): the negotiation answer as a brief for the web chat. It is built from the
// same figures as the WhatsApp text (orchestrate.ts handleNegotiate), so the two never disagree: a header with a status
// pill, a one-sentence lead, four KPIs, a comparable-sales card, the facts the feed cannot show, and the source caption.

import type { BriefCard, BriefRow, BriefView, MarketKpi } from "./reply-view.js";
import { money } from "./market-summary.js";

/** Which way the comparable sales point; mirrors the branches of the text's assessment. */
export type NegotiationVerdict = "thin" | "above" | "below" | "hot" | "mixed" | "within";

export interface NegotiationBriefInput {
  /** "22085 Manarola Way, Walnut" */
  title: string;
  city: string;
  verdict: NegotiationVerdict;
  price: number;
  /** The listing feed's refresh date, formatted ("Oct 9, 2025"). */
  asOf: string | null;
  /** Formatted on-market date. */
  listed: string | null;
  days: { days: number; acrossRelistings: boolean } | null;
  /** Whether the feed reports a day count at all (a reset count is reported but unusable). */
  dayCountReported: boolean;
  /** Price history: a cut, a raise, no change, or none recorded. */
  history: { kind: "reduced"; from: number; on: string | null } | { kind: "raised"; from: number } | { kind: "unchanged" } | { kind: "none" };
  /** The city's average sale-to-list ratio over the window, when there are at least 10 sales. */
  saleToList: { pct: number; sales: number; span: string | null } | { pct: null; sales: number };
  comps: {
    count: number;
    /** "$2,450,000 to $2,730,000" */
    range: string | null;
    /** "Apr 23 to May 29, 2026" */
    closed: string | null;
    criteria: string[];
    implied: { value: string; ppsf: string; sqft: number } | null;
    /** How many closed after the asking price was set, and that date. */
    later: { count: number; all: boolean; since: string } | null;
  };
  /** The other facts that lean the same way (a price cut, a long time on market, a city ratio under 99%). */
  signals: string[];
  /** The fewest comparable sales that let the answer lean either way (MIN_QUALIFIED_COMPS). */
  minComps: number;
  source: string;
}

// The pills say what the comparable sales show, no more than the text does ("could support", "less likely"). The tone
// reads from the buyer's side of the question asked: positive when the facts lean toward offering less.
const STATUS: Record<NegotiationVerdict, BriefView["status"]> = {
  thin: { label: "Limited comp sample", tone: "alert" },
  above: { label: "Asking above comps", tone: "positive" },
  below: { label: "Priced below comps", tone: "alert" },
  hot: { label: "Low offer less likely", tone: "alert" },
  mixed: { label: "Mixed signals", tone: "neutral" },
  within: { label: "In line with comps", tone: "neutral" },
};

function lead(input: NegotiationBriefInput): string {
  switch (input.verdict) {
    case "thin":
      return input.comps.count
        ? "There are too few close comparable sales to say whether there is room below asking."
        : "No close comparable sales were found, so there is no basis to judge the asking price.";
    case "above":
      return "The asking price is above what the comparable homes sold for, which could support an offer below asking.";
    case "below":
      return "The asking price is below what the comparable homes sold for, so they don't support a lower offer.";
    case "hot":
      return `The asking price is within what the comparable homes sold for, it has been listed under 3 weeks, and ${input.city} homes of all types sold at or above list on average, so a low offer is less likely to land.`;
    case "mixed":
      return "The asking price is within what the comparable homes sold for, while other facts suggest some room to negotiate.";
    case "within":
      return "The asking price is within what the comparable homes sold for, so there is no strong basis for a lower offer.";
  }
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The spec's comma rule: three or more items stack one per line; fewer read as one value. */
function listRow(label: string, items: string[], notes?: string[]): BriefRow {
  const row: BriefRow = items.length >= 3 ? { label, value: "", items: items.map(sentence) } : { label, value: sentence(items.join(" and ")) };
  return notes?.length ? { ...row, notes } : row;
}

function kpis(input: NegotiationBriefInput): MarketKpi[] {
  const { days, listed, asOf } = input;
  const dom: MarketKpi = days
    ? {
        label: "Days on market",
        value: `${days.days.toLocaleString("en-US")} days`,
        // The feed's own counter, which can pause or restart, so it is never set against the listed date as a sum.
        detail: days.acrossRelistings
          ? `Total across relistings${asOf ? `, as of ${asOf}` : ""}; not one listing's time`
          : `Feed's count${asOf ? ` as of ${asOf}` : ""}${listed ? `; listed ${listed}` : ""}`,
      }
    : {
        label: "Days on market",
        value: "Unavailable",
        detail: listed ? `Listed ${listed}; ${input.dayCountReported ? "the feed's day count was reset" : "the feed reports no day count"}` : "The feed reports no day count",
      };
  const h = input.history;
  const cuts: MarketKpi =
    h.kind === "reduced"
      ? // The feed keeps one earlier price, so a cut is the latest change it shows, not a count of cuts.
        { label: "Price reductions", value: "Reduced", detail: `From ${money(h.from)}${h.on ? ` on ${h.on}` : ""}; the latest change the feed shows` }
      : h.kind === "raised"
        ? { label: "Price reductions", value: "None seen", detail: `Raised from ${money(h.from)}; earlier changes are not shown` }
        : h.kind === "unchanged"
          ? { label: "Price reductions", value: "None seen", detail: "No cut in the feed's price history" }
          : { label: "Price reductions", value: "Unavailable", detail: "No price history is recorded for this listing" };
  const r = input.saleToList;
  const ratio: MarketKpi =
    r.pct != null
      ? { label: `${input.city} sale-to-list`, value: `${r.pct}%`, detail: `Sale ÷ final list price, mean of ${r.sales.toLocaleString("en-US")} sales of all types${r.span ? `, closed ${r.span}` : ""}` }
      : { label: `${input.city} sale-to-list`, value: "Unavailable", detail: r.sales < 10 ? `Only ${r.sales.toLocaleString("en-US")} sales in the period` : "No list prices to compare" };
  // The text's caveat travels with the figure: the feed is a snapshot, and the listing may have changed since.
  const asking: MarketKpi = { label: "Asking price", value: money(input.price), detail: `In the listing feed${asOf ? ` as of ${asOf}` : ""}; not confirmed still listed` };
  return [asking, dom, cuts, ratio];
}

function compsCard(input: NegotiationBriefInput): BriefCard {
  const c = input.comps;
  const rows: BriefRow[] = [];
  if (c.count) {
    rows.push({
      label: "Sales found",
      value: `${c.count} comparable ${c.count === 1 ? "sale" : "sales"}${c.range ? `, ${c.range}` : ""} (sale prices)`,
      ...(c.closed ? { notes: [`Closed ${c.closed}`] } : {}),
    });
  } else {
    rows.push({ label: "Sales found", value: "None like it", notes: ["So there is no comparable range"] });
  }
  if (c.criteria.length) rows.push(listRow("Matched on", c.criteria));
  if (c.implied) rows.push({ label: "Implied value", value: `About ${c.implied.value}`, notes: [`At ${c.implied.ppsf} per sq ft for ${c.implied.sqft.toLocaleString("en-US")} sq ft`, "An estimate, not an appraisal"] });
  if (c.later) {
    rows.push(
      c.later.all
        ? { label: "Timing", value: `All closed after the asking price was set (${c.later.since})`, notes: ["They show what similar homes fetched later, not what the seller priced against"] }
        : { label: "Timing", value: `${c.later.count} of ${c.count} closed after the asking price was set (${c.later.since})`, notes: ["Those show later prices than the seller had"] },
    );
  }
  if (c.count && input.verdict === "thin") rows.push({ label: "Sample", value: "Too few to judge the asking price", notes: [`At least ${input.minComps} are needed before leaning either way`] });
  return { title: "Comparable sales", rows };
}

function status(input: NegotiationBriefInput): BriefView["status"] {
  return input.verdict === "thin" && !input.comps.count ? { label: "No comparable sales", tone: "alert" } : STATUS[input.verdict];
}

export function negotiationBrief(input: NegotiationBriefInput): BriefView {
  const cards: BriefCard[] = [compsCard(input)];
  if (input.signals.length && (input.verdict === "above" || input.verdict === "mixed")) {
    const rows = [listRow(input.verdict === "above" ? "Pointing the same way" : "Suggesting some room", input.signals)];
    cards.push(input.verdict === "above" ? { title: "Other facts", tone: "strength", rows } : { title: "Other facts", rows });
  }
  cards.push({
    title: "What the feed can't show",
    rows: [
      { label: "Condition", value: "Repairs, updates and wear" },
      { label: "Seller's situation", value: "How soon or how much they need to sell" },
      { label: "Competing offers", value: "Whether other buyers are bidding" },
    ],
  });
  return { kind: "brief", title: input.title, status: status(input), lead: lead(input), kpis: kpis(input), cards, source: input.source };
}
