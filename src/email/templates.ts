// The two email bodies, each as HTML and plain text with the same content.
// Both are built by code from what the assistant already said or computed:
// listings from the selected homes and the report from the market agent's
// own figures (its CityFacts). No model writes
// either (ADR-0009, D41, D45).
//
// The HTML follows the Figma design "IDXExchange-email-listing-design" (frame 4:2) and Gmail's rules (D67-D73):
// nested tables only, every style inline, no flexbox or grid, explicit image sizes, and under Gmail's 102 KB
// clipping limit. The <style> block only tightens padding on narrow screens; the layout works without it.

import { LOW_VOLUME_SALES, type CityFacts, type MarketFacts } from "../agents/market-analytics/facts.js";
import { monthLabel } from "../agents/market-analytics/trend.js";
import type { ListingDetails } from "../data/listings.js";
import type { LastSale } from "../data/sold-homes.js";
import { marketRead } from "../presentation/market-facts.js";
import { dateRange, formatDate, money } from "../presentation/market-summary.js";
import { activeDetailView } from "../presentation/home-detail.js";
import { closedAfterListing, formatDateLabel, lastSaleNote } from "../presentation/property-cards.js";
import { LOGO_CID } from "./assets.js";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}


// --- Design tokens (Figma frame 4:2) -------------------------------------------------------------------------

const INK = "#212426";
const MUTED = "#5c6166";
const INTRO = "#616669";
const RULE = "#e0e3e5";
const NOTICE = "#d9d9d9";
const FOOTER = "#f5f6f7";
const FONT = "font-family:Inter, Arial, Helvetica, sans-serif;";
const TABLE = 'role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;"';

/** Inline type: size and line height in px, as the design gives them. */
function type(size: number, line: number, weight: 400 | 700, color: string, extra = ""): string {
  return `${FONT} font-size:${size}px; line-height:${line}px; font-weight:${weight}; color:${color};${extra ? ` ${extra}` : ""}`;
}

/** One table row holding one cell; `content` is already escaped HTML. */
function row(content: string, style: string, paddingTop = 0, attrs = ""): string {
  return `<tr><td${attrs} style="${paddingTop ? `padding-top:${paddingTop}px; ` : ""}${style}">${content}</td></tr>`;
}

const SPACER_24 = '<tr><td height="24" style="height:24px; font-size:0; line-height:0;">&nbsp;</td></tr>';
const DIVIDER = `<tr><td style="padding-top:16px;"><table ${TABLE}><tr><td height="1" bgcolor="${RULE}" style="height:1px; background-color:${RULE}; font-size:0; line-height:0;">&nbsp;</td></tr></table></td></tr>`;

/** Straight quotes in the shared wording become typographic ones in the HTML, as in the design. */
function typographic(html: string): string {
  return html.replace(/&quot;([^&]*?)&quot;/g, "“$1”").replace(/'/g, "’");
}

// --- The frame both emails share -----------------------------------------------------------------------------

interface Frame {
  title: string;
  /** Hidden inbox preview line. */
  preheader: string;
  label: string;
  headline: string;
  prepared: string;
  /** Table rows for the main section, already escaped. */
  body: string[];
  footerNote: string;
}

function emailFrame(f: Frame): string {
  const header = `<tr><td align="center" valign="top" style="padding:32px 0 28px 0;"><img src="cid:${LOGO_CID}" width="197" height="83" alt="IDX Exchange" style="display:block; border:0; outline:none; text-decoration:none; width:197px; height:83px;" /></td></tr>`;
  const intro = `<tr><td class="px" align="left" valign="top" style="padding:0 32px 28px 32px;"><table ${TABLE}>${[
    row(escapeHtml(f.label), type(11, 15, 700, INTRO, "letter-spacing:1.8px;")),
    row(escapeHtml(f.headline), type(30, 42, 700, INK), 10, ' class="h1"'),
    row(`Prepared ${escapeHtml(f.prepared)}`, type(15, 21, 400, INTRO), 10),
  ].join("")}</table></td></tr>`;
  const main = `<tr><td class="px" align="left" valign="top" style="padding:0 32px 32px 32px;"><table ${TABLE}>${f.body.join("")}</table></td></tr>`;
  const footer = `<tr><td class="px" align="center" valign="top" bgcolor="${FOOTER}" style="background-color:${FOOTER}; padding:24px 32px 28px 32px;"><table ${TABLE}>${[
    row("IDX EXCHANGE", type(12, 18, 700, INK, "letter-spacing:1.2px; text-align:center;"), 0, ' align="center"'),
    row(escapeHtml(f.footerNote), type(12, 18, 400, MUTED, "text-align:center;"), 12, ' align="center"'),
  ].join("")}</table></td></tr>`;
  return [
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">',
    '<html xmlns="http://www.w3.org/1999/xhtml" lang="en"><head>',
    '<meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    '<meta name="color-scheme" content="light dark" />',
    '<meta name="supported-color-schemes" content="light dark" />',
    '<meta name="format-detection" content="telephone=no, date=no, address=no, email=no" />',
    `<title>${escapeHtml(f.title)}</title>`,
    '<style type="text/css">@media only screen and (max-width: 480px) { .px { padding-left: 16px !important; padding-right: 16px !important; } .card { padding: 16px !important; } .label-col { width: 96px !important; } .h1 { font-size: 26px !important; line-height: 36px !important; } .kpi { display: block !important; width: auto !important; margin-bottom: 12px !important; } .kpi-gap { display: none !important; } .btn-col { display: block !important; width: 100% !important; } .btn-gap { display: block !important; width: 100% !important; height: 12px !important; } }</style>',
    "</head>",
    '<body style="margin:0; padding:0; background-color:#ffffff; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%;" bgcolor="#ffffff">',
    `<div style="display:none; font-size:1px; line-height:1px; max-height:0; max-width:0; opacity:0; overflow:hidden; mso-hide:all;">${escapeHtml(f.preheader)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background-color:#ffffff; border-collapse:collapse;"><tr><td align="center" valign="top" style="padding:0;">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%; max-width:600px; background-color:#ffffff; border-collapse:collapse;">`,
    "<!-- HEADER -->",
    header,
    "<!-- INTRODUCTION -->",
    intro,
    "<!-- CONTENT -->",
    main,
    "<!-- FOOTER -->",
    footer,
    "</table></td></tr></table></body></html>",
  ].join("\n");
}

/** The grey notice box under the introduction. */
function notice(label: string, text: string): string {
  return `<tr><td bgcolor="${NOTICE}" style="background-color:${NOTICE}; padding:16px;"><table ${TABLE}>${row(escapeHtml(label), type(11, 17, 700, "#000000"))}${row(escapeHtml(text), type(13, 20, 400, "#000000"), 6)}</table></td></tr>`;
}

// --- Market report -------------------------------------------------------------------------------------------
// Built from the market agent's own figures for one city (CityFacts), not from its chat text: KPI cards, a short
// snapshot, the month table and the reading. Every number comes from closed sales; nothing here computes a statistic.

export interface ReportInput {
  /** The market agent's facts for the report ("analysis" depth, one city). */
  facts: MarketFacts;
  /** Its provenance lines ("why?"). */
  provenance: string[];
  generatedOn: string;
  /** The "Open WhatsApp" and "Open web" buttons. Left out, the report has no buttons (the preview script). */
  links?: ChatLinks | null;
}

/** Both follow-ups were tried in a new chat right after the full analysis, where "there" means this city. */
function reportChatNote(city: string): string {
  const other = city === "Pasadena" ? "Glendale" : "Pasadena";
  return `The chat draws these figures as charts, month by month, and answers follow-ups such as "how's the condo market there?" or "compare ${city} and ${other}".`;
}

const REPORT_DATA_NOTE = "Every figure comes from closed residential sales (sale prices, not asking prices). It describes what sold in the period shown; it is not a forecast or advice.";
const REPORT_REQUEST_NOTE = "This report was requested in a chat with the IDX Exchange assistant and sent to the address the person gave; if you did not expect it, you can ignore it.";

// Report components (the KPI strip, table and callout) use a light slate palette on top of the Figma frame.
const CARD_BG = "#f8fafc";
const CARD_BORDER = "#e2e8f0";
const FAINT = "#94a3b8";
const CALLOUT_BG = "#f1f5f9";
const CALLOUT_RULE = "#111827";

/** "$1.30M", "$950K": the headline figure only; the exact value is given beside it. */
function compactMoney(v: number): string {
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return money(v);
}

const whole = (v: number) => Math.round(v);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
/** Month ranges read with an en dash in the email: "Jun–Jul". */
const dash = (label: string) => label.replace(/-/g, "–");

interface Kpi {
  value: string;
  label: string;
  sub: string | null;
}

function reportKpis(c: CityFacts): Kpi[] {
  const m = c.metrics;
  const na = "Not available";
  return [
    { value: m.median_price != null ? compactMoney(m.median_price) : na, label: "Median Sale Price", sub: m.avg_price != null ? `Avg: ${money(m.avg_price)}` : null },
    {
      value: m.median_dom != null ? `${whole(m.median_dom)} ${plural(whole(m.median_dom), "Day", "Days")}` : na,
      label: "Median to Contract",
      sub: m.quick_sale_share != null ? `${whole(m.quick_sale_share)}% under 2 weeks` : null,
    },
    { value: m.sale_to_list != null ? `${m.sale_to_list.toFixed(1)}%` : na, label: "Avg. Sale-to-List", sub: m.over_asking_share != null ? `${whole(m.over_asking_share)}% above asking` : null },
  ];
}

/** The four snapshot bullets, each only when its figures exist. [label, text] */
function reportBullets(c: CityFacts): Array<[string, string]> {
  const m = c.metrics;
  const out: Array<[string, string]> = [];
  if (m.ppsf != null) out.push(["Price per sq ft", `About ${money(m.ppsf)}/sq ft across all closed sales.`]);
  if (m.p25 != null && m.p75 != null) {
    const full = m.min != null && m.max != null ? ` (full range: ${money(m.min)} – ${money(m.max)})` : "";
    out.push(["Price range", `Half of sales landed between ${money(m.p25)} and ${money(m.p75)}${full}.`]);
  }
  if (m.price_cut_share != null) out.push(["Price cuts", `${whole(m.price_cut_share)}% of homes took a price reduction before going under contract.`]);
  if (c.trend) {
    const t = c.trend;
    const moved = t.direction === "flat" ? `held about level (${t.changePct > 0 ? "+" : ""}${t.changePct.toFixed(1)}%) at` : `${t.direction === "up" ? "rose" : "fell"} ${Math.abs(t.changePct).toFixed(1)}% to`;
    out.push(["Recent momentum", `${dash(t.recentLabel)} average sale prices ${moved} ${money(t.recentAvg)} compared to ${dash(t.priorLabel)}.`]);
  }
  return out;
}

interface ReportMonth {
  label: string;
  avgPrice: number;
  sales: number;
  avgDays: number | null;
  /** Why the month is left out of the trend, or null when it counts. */
  excluded: "partial month" | "insufficient sample size" | null;
}

/** The months as the chat's month table marks them: the partial last month and thin months are excluded from the trend. */
function reportMonths(c: CityFacts, dataThrough: string): ReportMonth[] {
  const rows = c.months.filter((m) => m.soldCount > 0 && m.avgPrice != null);
  if (rows.length < 2) return [];
  const throughMonth = dataThrough.slice(0, 7);
  const partial = Number(dataThrough.slice(8, 10)) < 28;
  const counts = rows.map((m) => m.soldCount).sort((a, b) => a - b);
  const typical = counts[Math.floor(counts.length / 2)] ?? 0;
  return rows.map((m) => ({
    label: monthLabel(m.month),
    avgPrice: m.avgPrice!,
    sales: m.soldCount,
    avgDays: m.avgDom,
    excluded: m.month === throughMonth && partial ? "partial month" : m.soldCount < typical * 0.25 ? "insufficient sample size" : null,
  }));
}

/** The reading (D59), with the numbers just shown; or why there is none. */
function reportRead(c: CityFacts): string {
  if (c.n < LOW_VOLUME_SALES) return `Not enough sales in ${c.city} to call it either way (${c.n} ${plural(c.n, "sale", "sales")}).`;
  return marketRead(c, true) ?? `Not enough evidence to call ${c.city} either way: fewer than three of the four market signals are available.`;
}

function kpiStrip(kpis: Kpi[]): string {
  const card = (k: Kpi) =>
    `<td class="kpi" width="160" valign="top" align="center" bgcolor="${CARD_BG}" style="width:31%; background-color:${CARD_BG}; border:1px solid ${CARD_BORDER}; border-radius:4px; padding:16px 8px; text-align:center;"><table ${TABLE}>${[
      row(escapeHtml(k.value), type(24, 30, 700, INK, "text-align:center;"), 0, ' align="center"'),
      row(escapeHtml(k.label), type(13, 19, 400, MUTED, "text-align:center;"), 4, ' align="center"'),
      ...(k.sub ? [row(escapeHtml(k.sub), type(12, 18, 400, FAINT, "text-align:center;"), 2, ' align="center"')] : []),
    ].join("")}</table></td>`;
  const gap = '<td class="kpi-gap" width="12" style="width:12px; font-size:0; line-height:0;">&nbsp;</td>';
  return `<!-- KPI HIGHLIGHTS --><tr><td style="padding:0;"><table ${TABLE}><tr>${kpis.map(card).join(gap)}</tr></table></td></tr>`;
}

function snapshotSection(city: string, subtitle: string, bullets: Array<[string, string]>): string {
  const items = bullets
    .map(([k, v], i) => `<tr><td width="18" valign="top" style="width:18px; padding-top:${i ? 8 : 12}px; ${type(15, 23, 700, INK)}">&bull;</td><td valign="top" style="padding-top:${i ? 8 : 12}px; ${type(15, 23, 400, INK)}"><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v)}</td></tr>`)
    .join("");
  return `<!-- SNAPSHOT --><tr><td style="padding:0;"><table ${TABLE}>${row(`${escapeHtml(city)} market snapshot`, type(19, 28, 700, INK))}${row(escapeHtml(subtitle), type(15, 23, 400, INK), 4)}${items ? `<tr><td style="padding:0;"><table ${TABLE}>${items}</table></td></tr>` : ""}</table></td></tr>`;
}

function monthSection(months: ReportMonth[], footnote: string): string {
  const cell = (content: string, align: "left" | "center", extra: string) => `<td align="${align}" valign="top" style="padding:10px 4px; border-bottom:1px solid ${CARD_BORDER}; text-align:${align}; ${extra}">${content}</td>`;
  const head = `<tr>${[["Month", "left"], ["Avg. Price", "center"], ["Sales", "center"], ["Avg. Days", "center"]]
    .map(([h, a]) => `<th align="${a}" valign="bottom" style="padding:8px 4px; border-bottom:1px solid #cbd5e1; text-align:${a}; ${type(14, 20, 700, INK)}">${h}</th>`)
    .join("")}</tr>`;
  const body = months
    .map((m) => {
      const style = m.excluded ? type(14, 20, 400, FAINT, "font-style:italic;") : type(14, 20, 400, INK);
      return `<tr>${cell(`${escapeHtml(m.label)}${m.excluded ? "*" : ""}`, "left", style)}${cell(money(m.avgPrice), "center", style)}${cell(String(m.sales), "center", style)}${cell(m.avgDays != null ? `${whole(m.avgDays)} days` : "n/a", "center", style)}</tr>`;
    })
    .join("");
  return `<!-- MONTH BY MONTH --><tr><td style="padding:0;"><table ${TABLE}>${row("Month by month", type(19, 28, 700, INK))}<tr><td style="padding-top:8px;"><table ${TABLE}>${head}${body}</table></td></tr>${row(escapeHtml(footnote), type(11, 17, 400, FAINT), 8)}</table></td></tr>`;
}

function readCallout(read: string): string {
  return `<!-- MY READ --><tr><td bgcolor="${CALLOUT_BG}" style="background-color:${CALLOUT_BG}; border-left:3px solid ${CALLOUT_RULE}; padding:16px 20px; ${type(15, 23, 400, INK)}"><strong>My read:</strong> ${escapeHtml(read)}</td></tr>`;
}

function monthFootnote(months: ReportMonth[]): string {
  const marked = months.filter((m) => m.excluded).map((m) => `${m.label}: ${m.excluded}`);
  const caveat = "Averages describe the homes that sold each month, not a change in any one home's value.";
  return marked.length ? `*Excluded from trend (${marked.join("; ")}). ${caveat}` : caveat;
}

export function renderMarketReport(input: ReportInput): RenderedEmail {
  const { facts } = input;
  const links = input.links ?? null;
  const c = facts.cities[0]!;
  const city = c.city;
  const date = formatDateLabel(input.generatedOn) ?? input.generatedOn;
  const subject = `${city} market report, ${date}`;
  const through = formatDate(facts.window.dataThrough, true);
  const subtitle = `Based on ${c.n.toLocaleString("en-US")} closed residential ${plural(c.n, "sale", "sales")}${dateRange(c.first, c.last)}. Sale prices, not asking prices; data through ${through}.`;
  const kpis = reportKpis(c);
  const bullets = reportBullets(c);
  const months = reportMonths(c, facts.window.dataThrough);
  const footnote = monthFootnote(months);
  const read = reportRead(c);
  const text = [
    subject,
    "",
    `Prepared ${date}.`,
    "",
    REPORT_DATA_NOTE,
    "",
    "KEY FIGURES",
    ...kpis.map((k) => `- ${k.label}: ${k.value}${k.sub ? ` (${k.sub})` : ""}`),
    "",
    `${city.toUpperCase()} MARKET SNAPSHOT`,
    subtitle,
    ...bullets.map(([k, v]) => `- ${k}: ${v}`),
    ...(months.length
      ? ["", "MONTH BY MONTH (average sale price, sales, average days on market)", ...months.map((m) => `${m.label}${m.excluded ? "*" : ""}: ${money(m.avgPrice)}, ${m.sales} ${plural(m.sales, "sale", "sales")}, ${m.avgDays != null ? `${whole(m.avgDays)} days` : "n/a"}`), footnote]
      : []),
    "",
    `My read: ${read}`,
    ...(links ? ["", "SEE THE CHARTS AND ASK MORE", reportChatNote(city), ...chatLinkLines(links)] : []),
    "",
    "HOW THESE NUMBERS WERE COMPUTED",
    ...input.provenance.map((l) => `- ${l}`),
    "",
    REPORT_REQUEST_NOTE,
  ].join("\n");
  const body = [
    notice("ABOUT THESE NUMBERS", REPORT_DATA_NOTE),
    SPACER_24,
    kpiStrip(kpis),
    SPACER_24,
    snapshotSection(city, subtitle, bullets),
    ...(months.length ? [SPACER_24, monthSection(months, footnote)] : []),
    SPACER_24,
    readCallout(read),
    // The buttons come before the method notes, which are long; at the very end they would be missed.
    ...(links ? [row("See the charts and ask more", type(17, 26, 700, INK), 28), row(typographic(escapeHtml(reportChatNote(city))), type(14, 21, 400, MUTED), 8), chatButtons(links)] : []),
    row("How these numbers were computed", type(17, 26, 700, INK), 28),
    ...input.provenance.map((l, i) => row(`&bull;&nbsp;${escapeHtml(l)}`, type(13, 20, 400, MUTED), i ? 6 : 8)),
  ];
  const html = emailFrame({
    title: subject,
    preheader: `${city}: median sale price ${kpis[0]!.value}, ${c.n.toLocaleString("en-US")} closed sales, data through ${through}.`,
    label: "MARKET REPORT",
    headline: `${city} market report`,
    prepared: date,
    body,
    footerNote: REPORT_REQUEST_NOTE,
  });
  return { subject, html, text };
}

// --- Listing email -------------------------------------------------------------------------------------------

export interface ListingEmailHome {
  home: ListingDetails;
  lastSale: LastSale | null;
}

/** Where the two buttons at the end of an email go. */
export interface ChatLinks {
  whatsapp: string;
  web: string;
}

export interface ListingEmailInput {
  /** The homes the person named, in the order they named them (one or more). */
  homes: ListingEmailHome[];
  /** When the listing feed was current. */
  asOf: string | null;
  generatedOn: string;
  /** The "Open WhatsApp" and "Open web" buttons. Left out, the email has no buttons (the preview script). */
  links?: ChatLinks | null;
}

interface FactGroup {
  title: string;
  rows: Array<[string, string]>;
}

interface ListingSection {
  name: string;
  status: string;
  sold: boolean;
  /** The large price on the card: the asking price, or the sale price for a home that sold after it was listed. */
  price: { label: string; amount: string; note: string };
  counts: Array<{ value: string | null; label: string }>;
  groups: FactGroup[];
  remarks: string | null;
}

/**
 * The same facts, under the same headings and labels, as the home's page in the web chat, so the email never says
 * more or less than the chat did. County is added to the location rows because the web shows it on the map card.
 */
function factGroups(home: ListingDetails, lastSale: LastSale | null, sold: boolean): FactGroup[] {
  const view = activeDetailView(home, lastSale);
  const pairs = (rows: Array<{ label: string; value: string }>): Array<[string, string]> => rows.map((r) => [r.label, r.value]);
  const earlier = lastSale && !sold ? lastSaleNote(lastSale, home) : null;
  const history: Array<[string, string]> = [
    ...(sold ? [["Asking price (historical)", `${money(home.price)} (an asking price, not a sale price)`] as [string, string]] : []),
    ...pairs(view.kpis.filter((k) => k.label === "Days on market" || k.label === "Price / sq ft")),
    ...pairs(view.timeline).map(([k, v]): [string, string] => (k === "Last recorded sale" && earlier ? ["Earlier sale", earlier] : [k, v])),
  ];
  const groups: FactGroup[] = [{ title: "Price and history", rows: history }];
  for (const g of view.groups) {
    const rows = pairs(g.rows);
    if (g.title === "Location and schools" && home.county) rows.splice(Math.max(0, rows.findIndex(([k]) => k === "ZIP code") + 1), 0, ["County", home.county]);
    groups.push({ title: g.title, rows });
  }
  if (view.representation.length) groups.push({ title: "Listed by", rows: pairs(view.representation) });
  return groups.filter((g) => g.rows.length > 0);
}

function listingSection(entry: ListingEmailHome): ListingSection {
  const { home, lastSale } = entry;
  const name = `${home.address || `MLS# ${home.displayId}`}, ${home.city}`;
  const sold = closedAfterListing(lastSale, home);
  const soldOn = sold ? formatDateLabel(lastSale!.closeDate) ?? lastSale!.closeDate : null;
  const status = sold
    ? `Status: sold ${soldOn} for ${money(lastSale!.closePrice)} (sale price), after this listing went on the market. The listing is historical; it is not known to be for sale.`
    : "Status: listed for sale in the feed; availability not verified since.";
  return {
    name,
    status,
    sold,
    price: sold
      ? { label: "Sold for", amount: money(lastSale!.closePrice), note: `A sale price, closed ${soldOn}.` }
      : { label: "Asking price", amount: money(home.price), note: "An asking price, not a sale price." },
    counts: [
      { value: home.beds != null ? String(home.beds) : null, label: "Bedrooms" },
      { value: home.baths != null ? String(home.baths) : null, label: "Bathrooms" },
      { value: home.sqft != null ? home.sqft.toLocaleString("en-US") : null, label: "Living area · sq ft" },
    ],
    groups: factGroups(home, lastSale, sold),
    remarks: home.remarks?.trim() || null,
  };
}

function countColumn(c: { value: string | null; label: string }, width: number, pct: number): string {
  const value = c.value != null ? row(escapeHtml(c.value), type(19, 29, 700, INK)) : row("Not reported", type(13, 29, 400, MUTED));
  return `<td width="${width}" valign="top" style="width:${pct}%;"><table ${TABLE}>${value}${row(escapeHtml(c.label), type(11, 17, 400, MUTED), 2)}</table></td>`;
}

const GUTTER_16 = '<td width="16" style="width:16px; font-size:0; line-height:0;">&nbsp;</td>';

function factTable(group: FactGroup, first: boolean): string {
  const rows = group.rows
    .map(([k, v], i) => {
      const bottom = i === group.rows.length - 1 ? 0 : 10;
      return `<tr><td class="label-col" width="140" valign="top" style="width:140px; padding:0 16px ${bottom}px 0; ${type(13, 20, 700, MUTED)}">${escapeHtml(k)}</td><td valign="top" style="padding:0 0 ${bottom}px 0; ${type(13, 20, 400, INK)}">${escapeHtml(v)}</td></tr>`;
    })
    .join("");
  return `${row(escapeHtml(group.title.toUpperCase()), type(11, 17, 700, INTRO, "letter-spacing:1.2px;"), first ? 16 : 20)}<tr><td style="padding-top:8px;"><table ${TABLE}>${rows}</table></td></tr>`;
}

/** The listing agent's own description, kept apart and labelled so it is not read as ours. */
function remarksBlock(remarks: string): string {
  const paragraphs = remarks.split(/\n\s*\n|\r\n\s*\r\n/).map((p) => p.trim()).filter(Boolean);
  return [
    DIVIDER,
    row("FROM THE LISTING AGENT", type(11, 17, 700, INTRO, "letter-spacing:1.2px;"), 16),
    row("The agent's own words, as written in the listing. We have not checked them.", type(12, 18, 400, MUTED), 4),
    ...paragraphs.map((p) => row(escapeHtml(p).replace(/\n/g, "<br />"), type(14, 22, 400, INK), 10)),
  ].join("");
}

function homeCard(x: ListingSection): string {
  const inner = [
    row(escapeHtml(x.name), type(20, 30, 700, INK)),
    row(escapeHtml(x.status), type(13, 20, 400, MUTED), 6),
    row(escapeHtml(x.price.label), type(12, 18, 400, MUTED), 16),
    row(escapeHtml(x.price.amount), type(28, 42, 700, INK), 2),
    row(escapeHtml(x.price.note), type(12, 18, 400, MUTED), 2),
    DIVIDER,
    `<tr><td style="padding-top:16px;"><table ${TABLE}><tr>${countColumn(x.counts[0]!, 151, 31)}${GUTTER_16}${countColumn(x.counts[1]!, 151, 31)}${GUTTER_16}${countColumn(x.counts[2]!, 152, 32)}</tr></table></td></tr>`,
    DIVIDER,
    ...x.groups.map((g, i) => factTable(g, i === 0)),
    ...(x.remarks ? [remarksBlock(x.remarks)] : []),
  ].join("");
  return `<!-- HOME: ${escapeHtml(x.name)} --><tr><td class="card" valign="top" style="padding:24px; border:1px solid ${RULE}; border-radius:4px;"><table ${TABLE}>${inner}</table></td></tr>`;
}

/** Two buttons side by side; the narrow-screen style stacks them. Plain table cells, so they work without the style. */
export function chatButtons(links: ChatLinks): string {
  const button = (label: string, href: string, solid: boolean) => {
    const bg = solid ? INK : "#ffffff";
    const color = solid ? "#ffffff" : INK;
    return `<td class="btn-col" width="48%" valign="top" style="width:48%;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td align="center" bgcolor="${bg}" style="background-color:${bg}; border:1px solid ${INK}; border-radius:4px; padding:0;"><a href="${escapeHtml(href)}" target="_blank" style="display:block; padding:14px 12px; ${type(15, 23, 700, color, "text-align:center; text-decoration:none; border-radius:4px;")} background-color:${bg};">${label}</a></td></tr></table></td>`;
  };
  return `<tr><td style="padding-top:16px;"><table ${TABLE}><tr>${button("Open WhatsApp", links.whatsapp, true)}<td class="btn-gap" width="4%" style="width:4%; min-width:12px; font-size:0; line-height:0;">&nbsp;</td>${button("Open web", links.web, false)}</tr></table></td></tr>`;
}

export function chatLinkLines(links: ChatLinks): string[] {
  return [`Open WhatsApp: ${links.whatsapp}`, `Open web: ${links.web}`];
}

function chatSection(heading: string, guidance: string, photos: string, links: ChatLinks | null): string {
  return `<!-- CONTINUE IN CHAT --><tr><td valign="top" style="padding:0;"><table ${TABLE}>${row(escapeHtml(heading), type(21, 32, 700, INK))}${row(typographic(escapeHtml(guidance)), type(14, 21, 400, MUTED), 16)}${row(escapeHtml(photos), type(14, 21, 400, MUTED), 16)}${links ? chatButtons(links) : ""}</table></td></tr>`;
}

/**
 * The homes a person named: each with its status first, every fact the web chat shows for it with every price
 * labelled, the listing agent's description marked as theirs, and the feed date with a warning to verify. A home
 * that sold after it was listed leads with its sale price, is labelled as history, and gets no offer prompt. No photo:
 * feed links expire, and MLS rules limit passing photos on. No unsubscribe link: nothing is subscribed to.
 */
export function renderListingEmail(input: ListingEmailInput): RenderedEmail {
  const date = formatDateLabel(input.generatedOn) ?? input.generatedOn;
  const links = input.links ?? null;
  const sections = input.homes.map(listingSection);
  const names = sections.map((x) => x.name);
  const one = sections.length === 1;
  const subject = one ? `${names[0]}: listing details${sections[0]!.sold ? " (sold)" : ""}` : sections.length === 2 ? `Your selected homes: ${names[0]} & ${names[1]}` : `Your ${sections.length} selected homes`;
  const asOf = input.asOf ? formatDateLabel(input.asOf) ?? input.asOf : null;
  const fresh = asOf
    ? `These details come from the MLS listing feed as it stood on ${asOf}. Availability and price may have changed since; check before acting on them.`
    : "These details come from the MLS listing feed; the date of that feed is not known. Availability and price may have changed; check before acting on them.";
  const anyActive = sections.some((x) => !x.sold);
  const guidance = anyActive
    ? 'In the chat you can ask "can I offer less?" about a home for sale, "similar sales" for what homes like it sold for, or "who is the listing agent?" for the agent\'s contact.'
    : one
      ? 'In the chat you can ask "more like this" for homes like this one that are for sale, or "similar sales" for what homes like it sold for.'
      : 'In the chat you can ask "more like this" for homes like these that are for sale, or "similar sales" for what homes like them sold for.';
  // Anyone can be given as the recipient, so the email never assumes the reader is the person who asked.
  const photos = links
    ? one
      ? "Photos are in the chat. Open it on WhatsApp or on the web to see them and ask about this home."
      : `Photos are in the chat. Open it on WhatsApp or on the web; both start with ${names[0]}.`
    : "Photos are in the chat where this email was requested.";
  const closing = `${one ? "This listing was" : "These listings were"} requested in a chat with the IDX Exchange assistant and sent to the address the person gave. If you did not expect it, you can ignore it. It is information, not advice.`;
  const text = [
    subject,
    "",
    `Prepared ${date}.`,
    ...sections.flatMap((x) => [
      "",
      ...(one ? [] : [x.name.toUpperCase()]),
      x.status,
      `${x.price.label}: ${x.price.amount} (${x.sold ? "sale price" : "an asking price, not a sale price"})`,
      ...x.groups.flatMap((g) => ["", g.title.toUpperCase(), ...g.rows.map(([k, v]) => `${k}: ${v}`)]),
      ...(x.remarks ? ["", "FROM THE LISTING AGENT (their words, not checked by us)", x.remarks] : []),
    ]),
    "",
    fresh,
    "",
    `${guidance} ${photos}`,
    ...(links ? ["", ...chatLinkLines(links)] : []),
    "",
    closing,
  ].join("\n");
  const body = [notice("ABOUT THESE LISTINGS", fresh), ...sections.flatMap((x) => [SPACER_24, homeCard(x)]), SPACER_24, chatSection(one ? "Explore this home in the chat" : "Explore your homes in the chat", guidance, photos, links)];
  const html = emailFrame({
    title: one ? names[0]! : "Your selected homes",
    preheader: one ? `${names[0]}: listing details, prepared ${date}.` : `${sections.length} homes from your chat: ${names.join("; ")}.`,
    label: "YOUR HOME SELECTION",
    headline: one ? "Your selected home" : "Your selected homes",
    prepared: date,
    body,
    footerNote: closing,
  });
  return { subject, html, text };
}
