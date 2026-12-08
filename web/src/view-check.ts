// Checks a reply view from the server (or a saved chat) before the page draws it (D138). Anything that does not
// match the expected shape is dropped, and the answer is drawn as text instead: a malformed view never breaks a chat.

import type { BriefView, ExamplesView, HomeDetailView, MarketKpi, MarketMonth, MarketPanelView, MetricCompareView, ReferenceAnswerView, ReplyView, SectionCardsView } from "./types.js";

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
    v.cards.every(typeCard);
  return ok ? (v as unknown as SectionCardsView) : undefined;
}

const typeCard = (c: unknown): boolean => isObj(c) && str(c.name) && str(c.definition) && optStr(c.search);

const ruleCard = (a: unknown): boolean => isObj(a) && str(a.title) && str(a.badge) && str(a.text) && optNum(a.minSales) && optNum(a.cautionBelow);
const docCard = (d: unknown): boolean => isObj(d) && str(d.title) && str(d.badge) && str(d.text);

function metricCompare(v: Obj): MetricCompareView | undefined {
  const ok = str(v.title) && str(v.lead) && str(v.note) && ruleCard(v.assistant) && docCard(v.document);
  return ok ? (v as unknown as MetricCompareView) : undefined;
}

const list = (v: unknown, max: number, each: (x: unknown) => boolean): boolean => Array.isArray(v) && v.length <= max && v.every(each);
const row3 = (r: unknown): boolean => Array.isArray(r) && r.length === 3 && r.every(str);

function lessonVisual(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isObj(v)) return false;
  switch (v.kind) {
    case "flow":
      return list(v.steps, 8, str) && (v.steps as unknown[]).length > 0 && (v.current === undefined || (Number.isInteger(v.current) && (v.current as number) >= 0 && (v.current as number) < (v.steps as unknown[]).length));
    case "table":
      return row3(v.columns) && list(v.rows, 30, row3) && optStr(v.caption);
    case "list":
      return list(v.items, 30, (i) => isObj(i) && str(i.term) && str(i.text));
    default:
      return false;
  }
}

const ORIGINS = ["primer", "trestle", "schema", "method", "summary", "notice"];
const TONES = ["assistant", "note", "document"];

/** Issues-2 D163: the lesson card. The slug becomes a link path, so it must be a plain slug. */
/** Issues-3 D195: a table and a column as identifiers only, since a chip sends them as the next message. */
const TABLE_NAME = /^[a-z][a-z0-9_]{0,39}$/;
const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

function referenceAnswer(v: Obj): ReferenceAnswerView | undefined {
  const l = v.lesson;
  const c = v.compare;
  const lesson =
    l === undefined ||
    (isObj(l) && Number.isInteger(l.number) && Number.isInteger(l.total) && (l.number as number) >= 1 && (l.number as number) <= (l.total as number) &&
      str(l.slug) && /^[a-z0-9-]{1,80}$/.test(l.slug) && str(l.title) &&
      (l.next === undefined || (isObj(l.next) && str(l.next.title) && str(l.next.ask))));
  const compare = c === undefined || (isObj(c) && (c.order === "assistant-first" || c.order === "document-first") && ruleCard(c.assistant) && docCard(c.document) && str(c.note));
  const ok =
    ORIGINS.includes(String(v.origin)) && str(v.title) && str(v.header) && str(v.badge) && str(v.source) && optStr(v.lead) && optStr(v.alsoKnown) && optStr(v.takeaway) &&
    (v.continued === undefined || typeof v.continued === "boolean") && lesson && compare && lessonVisual(v.visual) &&
    (v.column === undefined || (isObj(v.column) && typeof v.column.name === "string" && COLUMN_NAME.test(v.column.name) && typeof v.column.table === "string" && TABLE_NAME.test(v.column.table))) &&
    (v.figure === undefined || (isObj(v.figure) && str(v.figure.heading) && str(v.figure.period) && str(v.figure.source) && list(v.figure.kpis, 4, kpi) && (v.figure.notes === undefined || list(v.figure.notes, 4, str)) && ((v.figure.kpis as unknown[]).length > 0 || ((v.figure.notes as unknown[] | undefined)?.length ?? 0) > 0))) &&
    list(v.passages, 10, (p) => isObj(p) && str(p.heading) && str(p.source) && list(p.paragraphs, 20, str) && (p.items === undefined || list(p.items, 30, (i) => isObj(i) && optStr(i.term) && str(i.text)))) &&
    (v.cards === undefined || (list(v.cards, 20, typeCard) && (v.cards as unknown[]).length > 0)) &&
    list(v.callouts, 6, (k) => isObj(k) && str(k.label) && str(k.text) && TONES.includes(String(k.tone)));
  return ok ? (v as unknown as ReferenceAnswerView) : undefined;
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
    (loc === undefined || (isObj(loc) && num(loc.lat) && num(loc.lng) && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180)) &&
    (v.locationFacts === undefined || (Array.isArray(v.locationFacts) && v.locationFacts.length <= 6 && v.locationFacts.every(pair)));
  return ok ? (v as unknown as HomeDetailView) : undefined;
}

const STATUS_TONES = ["neutral", "positive", "alert"];
const CARD_TONES = ["strength", "alert"];
const short = (v: unknown, max: number): v is string => str(v) && v.trim().length > 0 && v.length <= max;
const briefRow = (r: unknown): boolean =>
  isObj(r) && short(r.label, 60) && str(r.value) && r.value.length <= 300 &&
  (r.items === undefined || (list(r.items, 8, (i) => short(i, 200)) && (r.items as unknown[]).length > 0)) &&
  (r.value.trim().length > 0 || r.items !== undefined) &&
  (r.notes === undefined || list(r.notes, 4, (n) => short(n, 200)));

/** The UI formatting plan's brief (D175): bounded so a bad view cannot flood the page; dropped whole when malformed. */
function brief(v: Obj): BriefView | undefined {
  const st = v.status;
  const ok =
    short(v.title, 120) && short(v.lead, 400) && short(v.source, 400) &&
    (st === undefined || (isObj(st) && short(st.label, 60) && (st.tone === undefined || STATUS_TONES.includes(String(st.tone))))) &&
    list(v.kpis, 4, kpi) &&
    list(v.cards, 6, (c) => isObj(c) && short(c.title, 80) && (c.tone === undefined || CARD_TONES.includes(String(c.tone))) && list(c.rows, 12, briefRow) && (c.rows as unknown[]).length > 0) &&
    (v.chipTable === undefined || (typeof v.chipTable === "string" && TABLE_NAME.test(v.chipTable))) &&
    (v.chips === undefined || list(v.chips, 6, (g) => isObj(g) && short(g.title, 80) && list(g.items, 80, (i) => isObj(i) && short(i.name, 80) && (i.type === undefined || short(i.type, 40))) && (g.items as unknown[]).length > 0)) &&
    (v.notes === undefined || list(v.notes, 4, (n) => short(n, 300)));
  return ok ? (v as unknown as BriefView) : undefined;
}

/** F5's Help (D179): at most six groups of four example buttons, each short; dropped whole when malformed. */
function examples(v: Obj): ExamplesView | undefined {
  const ok =
    short(v.title, 120) && short(v.lead, 300) &&
    list(v.groups, 6, (g) => isObj(g) && short(g.title, 60) && list(g.examples, 4, (e) => isObj(e) && short(e.label, 60) && short(e.message, 200)) && (g.examples as unknown[]).length > 0) &&
    (v.groups as unknown[]).length > 0 &&
    (v.note === undefined || short(v.note, 300));
  return ok ? (v as unknown as ExamplesView) : undefined;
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
    case "referenceAnswer":
      return referenceAnswer(value);
    case "brief":
      return brief(value);
    case "examples":
      return examples(value);
    default:
      return undefined;
  }
}
