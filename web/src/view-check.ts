// Checks a reply view from the server (or a saved chat) before the page draws it (D138). Anything that does not
// match the expected shape is dropped, and the answer is drawn as text instead: a malformed view never breaks a chat.

import type { HomeDetailView, MarketKpi, MarketMonth, MarketPanelView, MetricCompareView, ReplyView, SectionCardsView } from "./types.js";

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const optStr = (v: unknown): boolean => v === undefined || str(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const optNum = (v: unknown): boolean => v === undefined || num(v);
const numOrNull = (v: unknown): boolean => v === null || num(v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(str);

function sectionCards(v: Obj): SectionCardsView | undefined {
  const ok =
    str(v.title) && str(v.intro) && num(v.count) && str(v.source) && optStr(v.note) && optStr(v.alsoKnown) &&
    Array.isArray(v.cards) && v.cards.length > 0 && v.cards.length <= 20 &&
    v.cards.every((c) => isObj(c) && str(c.name) && str(c.definition) && optStr(c.search));
  return ok ? (v as unknown as SectionCardsView) : undefined;
}

function metricCompare(v: Obj): MetricCompareView | undefined {
  const a = v.assistant;
  const d = v.document;
  const ok =
    str(v.title) && str(v.lead) && str(v.note) &&
    isObj(a) && str(a.title) && str(a.badge) && str(a.text) && optNum(a.minSales) && optNum(a.cautionBelow) &&
    isObj(d) && str(d.title) && str(d.badge) && str(d.text);
  return ok ? (v as unknown as MetricCompareView) : undefined;
}

const kpi = (k: unknown): k is MarketKpi => isObj(k) && str(k.label) && str(k.value) && optStr(k.detail);
const month = (m: unknown): m is MarketMonth =>
  isObj(m) && str(m.month) && /^\d{4}-\d{2}$/.test(m.month) && str(m.label) && num(m.sales) && num(m.avgPrice) && numOrNull(m.avgPpsf) && numOrNull(m.avgDom) && (m.thin === undefined || typeof m.thin === "boolean");

function marketPanel(v: Obj): MarketPanelView | undefined {
  const c = v.meanChange;
  const change =
    c === undefined ||
    (isObj(c) && ["up", "down", "flat"].includes(String(c.direction)) && num(c.pct) && str(c.recentLabel) && str(c.priorLabel) &&
      num(c.recentAvg) && num(c.priorAvg) && num(c.recentSales) && num(c.priorSales));
  const ok =
    str(v.title) && str(v.city) && str(v.scope) && optStr(v.read) && optStr(v.verdict) && strings(v.notes) && change &&
    (v.chartUnavailable === undefined || typeof v.chartUnavailable === "boolean") &&
    Array.isArray(v.kpis) && v.kpis.length <= 8 && v.kpis.every(kpi) &&
    Array.isArray(v.months) && v.months.length <= 36 && v.months.every(month);
  return ok ? (v as unknown as MarketPanelView) : undefined;
}

const pair = (r: unknown): boolean => isObj(r) && str(r.label) && str(r.value);

function homeDetail(v: Obj): HomeDetailView | undefined {
  const loc = v.location;
  const ok =
    str(v.id) && (v.status === "Sold" || v.status === "Active") && optStr(v.statusDate) && str(v.address) && str(v.place) && optStr(v.summary) && optStr(v.note) && optStr(v.source) &&
    ["condo", "townhouse", "house", "other"].includes(String(v.homeKind)) && typeof v.hasPhoto === "boolean" &&
    Array.isArray(v.kpis) && v.kpis.length <= 8 && v.kpis.every(kpi) &&
    Array.isArray(v.timeline) && v.timeline.length <= 10 && v.timeline.every(pair) &&
    Array.isArray(v.groups) && v.groups.length <= 10 && v.groups.every((g) => isObj(g) && str(g.title) && Array.isArray(g.rows) && g.rows.length <= 12 && g.rows.every(pair)) &&
    Array.isArray(v.representation) && v.representation.length <= 4 && v.representation.every(pair) &&
    (loc === undefined || (isObj(loc) && num(loc.lat) && num(loc.lng) && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180));
  return ok ? (v as unknown as HomeDetailView) : undefined;
}

export function toView(value: unknown): ReplyView | undefined {
  if (!isObj(value)) return undefined;
  switch (value.kind) {
    case "sectionCards":
      return sectionCards(value);
    case "metricCompare":
      return metricCompare(value);
    case "marketPanel":
      return marketPanel(value);
    case "homeDetail":
      return homeDetail(value);
    default:
      return undefined;
  }
}
