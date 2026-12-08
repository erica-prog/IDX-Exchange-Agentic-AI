// Answers drawn as components (plan chat-ux-refresh, D138, W2-W3): the primer's sections as cards, a metric's
// two definitions side by side, a city's closed-sales snapshot as a panel, and (Issues-2 R3) every reference
// answer as one lesson card. Each is drawn from the reply's
// view in place of its text; the text stays for Copy. Buttons send ordinary chat messages, so every action
// runs through the same assistant a typed message would.

import { useId, useState } from "react";

import type { Block } from "./content/primer.js";
import { HomeDetail } from "./home-detail.js";
import { BlockView } from "./primer.js";
import type { BriefChipGroup, BriefRow, BriefView, ExamplesView, LessonVisual, MarketMonth, MarketPanelView, MetricCompareView, ReferenceAnswerView, ReferenceFigure, ReplyView, SectionCardsView } from "./types.js";
import "./lesson-blocks.css";

type Send = (message: string) => void;

function Badge({ children, tone = "reference" }: { children: string; tone?: "reference" | "history" }) {
  return <span className={`answer-badge ${tone}`}>{children}</span>;
}

function TypeCards({ cards, onSend, busy }: { cards: SectionCardsView["cards"]; onSend: Send; busy: boolean }) {
  return (
    <ul className="type-grid">
      {cards.map((card) => (
        <li className="type-card" key={card.name}>
          <h4>{card.name}</h4>
          <p>{card.definition}</p>
          {card.search ? (
            <button type="button" className="type-search" disabled={busy} onClick={() => onSend(card.search!)} aria-label={`Search ${card.search}`}>
              Use in search
            </button>
          ) : (
            <p className="type-no-search">Not a search filter in this listing feed.</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function SectionCards({ view, onSend, busy }: { view: SectionCardsView; onSend: Send; busy: boolean }) {
  const titleId = useId();
  return (
    <section className="answer-view section-cards" aria-labelledby={titleId}>
      <header className="answer-view-head">
        <h3 id={titleId}>{view.title}</h3>
        <Badge>Reference guide</Badge>
      </header>
      {view.intro ? <p className="answer-lead">{view.intro}</p> : null}
      <p className="section-count">
        <span className="count-pill tabular">{view.count} in this primer</span>
        <span>The primer's own list, not every MLS category.</span>
      </p>
      <TypeCards cards={view.cards} onSend={onSend} busy={busy} />
      {view.note ? (
        <p className="answer-note">
          <strong>Analyst note:</strong> {view.note}
        </p>
      ) : null}
      {view.alsoKnown ? <p className="answer-fine">{view.alsoKnown}</p> : null}
      <p className="answer-fine">Source: {view.source}.</p>
    </section>
  );
}

function CompareGrid({ assistant, document, order = "assistant-first" }: Pick<MetricCompareView, "assistant" | "document"> & { order?: "assistant-first" | "document-first" }) {
  const rule = (
    <article className="compare-card">
      <span className="card-tag assistant">{assistant.badge}</span>
      <h4>{assistant.title}</h4>
      <p>{assistant.text}</p>
      {assistant.minSales != null || assistant.cautionBelow != null ? (
        <dl className="rule-figures">
          {assistant.minSales != null ? (
            <div>
              <dt>Minimum to report</dt>
              <dd className="tabular">{assistant.minSales} sales</dd>
            </div>
          ) : null}
          {assistant.cautionBelow != null ? (
            <div>
              <dt>Sample-size caution</dt>
              <dd className="tabular">Below {assistant.cautionBelow}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </article>
  );
  const doc = (
    <article className="compare-card">
      <span className="card-tag">{document.badge}</span>
      <h4>{document.title}</h4>
      <p>{document.text}</p>
    </article>
  );
  return <div className="compare-grid">{order === "document-first" ? <>{doc}{rule}</> : <>{rule}{doc}</>}</div>;
}

function MetricCompare({ view }: { view: MetricCompareView }) {
  const titleId = useId();
  return (
    <section className="answer-view metric-compare" aria-labelledby={titleId}>
      <header className="answer-view-head">
        <h3 id={titleId}>{view.title}</h3>
        <Badge>Reference guide</Badge>
      </header>
      <p className="answer-lead">{view.lead}</p>
      <CompareGrid assistant={view.assistant} document={view.document} />
      <p className="answer-note">{view.note}</p>
    </section>
  );
}

/** A lesson's stepper, table or list as a Guides block, so the card and the lesson page look the same. */
function visualBlock(v: LessonVisual): Block {
  if (v.kind === "flow") return { kind: "flow", steps: v.steps };
  if (v.kind === "table") return { kind: "table", columns: v.columns, rows: v.rows, ...(v.caption ? { caption: v.caption } : {}) };
  return { kind: "list", items: v.items };
}

/**
 * Issues-3 D197: a metric asked with a city named ("what is DOM in Irvine?"): the city's figure under the definition,
 * with its period and its own source line, so the card replaces the text without losing the figure.
 */
function FigureBlock({ figure }: { figure: ReferenceFigure }) {
  const id = useId();
  return (
    <section className="ref-figure" aria-labelledby={id}>
      <h4 id={id}>{figure.heading}</h4>
      <p className="ref-figure-period">{figure.period}</p>
      {figure.kpis.length ? (
        <dl className="kpi-grid">
          {figure.kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <dt>{k.label}</dt>
              <dd className="kpi-value tabular">{k.value}</dd>
              {k.detail ? <dd className="kpi-detail">{k.detail}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
      {figure.notes?.map((n, i) => (
        <p className="answer-note" key={i}>
          {n}
        </p>
      ))}
      <p className="answer-fine ref-figure-source">{figure.source}</p>
    </section>
  );
}

const CALLOUT_CLASS = { assistant: "ref-callout tone-assistant", note: "ref-callout tone-note", document: "ref-callout tone-document" } as const;

/**
 * Every answer from the reference material in one frame (Issues-2 D163-D168): the lesson header and badge, the
 * answer, the lesson's stepper or table, the passages, callouts, the takeaway and the source, then "Next" and "Open
 * the full lesson". Trestle, schema, method and summary answers use the same frame with their own header; notices
 * are the compact form.
 */
function ReferenceAnswer({ view, onSend, busy }: { view: ReferenceAnswerView; onSend: Send; busy: boolean }) {
  const titleId = useId();
  const notice = view.origin === "notice";
  const visual = view.visual;
  return (
    <section className={`answer-view reference-answer origin-${view.origin}${notice ? " is-notice" : ""}`} aria-labelledby={titleId}>
      <header className="ref-head">
        <p className="ref-header">
          <span>{view.header}</span>
          {view.continued ? <span className="ref-continued">Continued</span> : null}
        </p>
        <div className="answer-view-head">
          <h3 id={titleId}>{view.title}</h3>
          {notice ? null : <Badge>{view.badge}</Badge>}
        </div>
      </header>
      {view.lead ? <p className="answer-lead">{view.lead}</p> : null}
      {view.compare ? <CompareGrid assistant={view.compare.assistant} document={view.compare.document} order={view.compare.order} /> : null}
      {view.compare ? <p className="answer-note">{view.compare.note}</p> : null}
      {visual ? (
        <div className="ref-visual">
          <BlockView block={visualBlock(visual)} current={visual.kind === "flow" ? visual.current : undefined} />
        </div>
      ) : null}
      {view.passages.map((p, i) => (
        <section className="ref-passage" key={`${p.heading}-${i}`}>
          {p.heading !== view.title ? <h4>{p.heading}</h4> : null}
          {p.paragraphs.map((t, k) => (
            <p key={k}>{t}</p>
          ))}
          {p.items?.length ? (
            <ul className="ref-items">
              {p.items.map((item, k) => (
                <li key={k}>
                  {item.term ? <strong>{item.term}</strong> : null}
                  {item.term ? " — " : null}
                  {item.text}
                </li>
              ))}
            </ul>
          ) : null}
          {p.source && p.source !== view.source ? <p className="answer-fine">{p.source}</p> : null}
        </section>
      ))}
      {view.cards?.length ? <TypeCards cards={view.cards} onSend={onSend} busy={busy} /> : null}
      {view.alsoKnown ? <p className="answer-fine">{view.alsoKnown}</p> : null}
      {view.callouts.map((c) => (
        <aside className={CALLOUT_CLASS[c.tone]} key={`${c.tone}-${c.label}`}>
          <span>{c.label}</span>
          <p>{c.text}</p>
        </aside>
      ))}
      {view.takeaway ? (
        <p className="ref-takeaway">
          <strong>Key takeaway</strong> {view.takeaway}
        </p>
      ) : null}
      {view.source ? <p className="answer-fine ref-source">{view.source}</p> : null}
      {view.figure ? <FigureBlock figure={view.figure} /> : null}
      {view.column ? <CopyName name={view.column.name} /> : null}
      {view.lesson ? (
        <div className="ref-pills" role="group" aria-label="Lesson links">
          {view.lesson.next ? (
            <button type="button" disabled={busy} onClick={() => onSend(view.lesson!.next!.ask)}>
              Next: {view.lesson.next.title}
            </button>
          ) : null}
          <a href={`/primer/${view.lesson.slug}`}>Open the full lesson</a>
        </div>
      ) : null}
    </section>
  );
}

type Measure = "avgPrice" | "avgPpsf" | "avgDom";

const MEASURES: Record<Measure, { label: string; short: string; format: (v: number) => string; axis: (v: number) => string }> = {
  avgPrice: {
    label: "Average sale price",
    short: "Sale price",
    format: (v) => `$${Math.round(v).toLocaleString("en-US")}`,
    axis: (v) => (v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(2)}M` : `$${Math.round(v / 1000)}k`),
  },
  avgPpsf: {
    label: "Average price per sq ft",
    short: "Price / sq ft",
    format: (v) => `$${Math.round(v).toLocaleString("en-US")}`,
    axis: (v) => `$${Math.round(v)}`,
  },
  avgDom: {
    label: "Average days to contract",
    short: "Days to contract",
    format: (v) => `${Math.round(v)} days`,
    axis: (v) => `${Math.round(v)}d`,
  },
};

/**
 * One series at a time, so no legend: the title names it. A 2px line, 10px points, three recessive grid lines.
 * Months sit at their calendar positions, and the line breaks across a missing or thin month instead of implying a
 * value for it. Every point is focusable and hoverable and shows the month, value and sales count (D144, AC-W5).
 */
function MonthChart({ months, measure }: { months: MarketMonth[]; measure: Measure }) {
  const [active, setActive] = useState<number | null>(null);
  // A thin month is in the table, flagged, but never drawn: one or two sales are not a month's price.
  const points = months.map((m, i) => ({ m, i, v: m[measure] })).filter((p): p is { m: MarketMonth; i: number; v: number } => p.v != null && !p.m.thin);
  const spec = MEASURES[measure];
  if (points.length < 2) return <p className="chart-empty">Not enough complete months have this figure to draw a line.</p>;
  const W = 640;
  const H = 220;
  const pad = { l: 64, r: 16, t: 16, b: 32 };
  const values = points.map((p) => p.v);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || hi * 0.05 || 1;
  const min = lo - span * 0.15;
  const max = hi + span * 0.15;
  // Calendar positions (re-review): a month with no sales keeps its gap instead of closing it up.
  const serial = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  const first = serial(months[0]!.month);
  const spanMonths = Math.max(1, serial(months[months.length - 1]!.month) - first);
  const at = (month: string) => serial(month) - first;
  const x = (i: number) => pad.l + (at(months[i]!.month) * (W - pad.l - pad.r)) / spanMonths;
  const y = (v: number) => pad.t + ((max - v) * (H - pad.t - pad.b)) / (max - min);
  const line = points
    .map((p, k) => {
      const joined = k > 0 && at(p.m.month) - at(points[k - 1]!.m.month) === 1;
      return `${joined ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`;
    })
    .join(" ");
  const ticks = [0, 0.5, 1].map((t) => min + (max - min) * t);
  const shown = active != null ? points.find((p) => p.i === active) : undefined;
  return (
    <div className="month-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${spec.label} by month`} onMouseLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <g key={t} aria-hidden="true">
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="grid-line" />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="axis-label">
              {spec.axis(t)}
            </text>
          </g>
        ))}
        {months.map((m, i) => (
          <text key={m.month} x={x(i)} y={H - 8} textAnchor="middle" className="axis-label" aria-hidden="true">
            {m.label.slice(0, 3)}
          </text>
        ))}
        <path d={line} className="series-line" aria-hidden="true" />
        {points.map((p) => (
          <g
            key={p.m.month}
            tabIndex={0}
            role="img"
            aria-label={`${p.m.label}: ${spec.format(p.v)}, ${p.m.sales.toLocaleString("en-US")} sales`}
            onMouseEnter={() => setActive(p.i)}
            onFocus={() => setActive(p.i)}
            onBlur={() => setActive(null)}
            className="chart-point"
          >
            <rect x={x(p.i) - 22} y={pad.t} width={44} height={H - pad.t - pad.b} fill="transparent" />
            <circle cx={x(p.i)} cy={y(p.v)} r={active === p.i ? 6 : 5} />
          </g>
        ))}
      </svg>
      <p className="chart-readout" aria-live="polite">
        {shown ? (
          <>
            <strong>{shown.m.label}</strong> · {spec.format(shown.v)} · <span className="tabular">{shown.m.sales.toLocaleString("en-US")}</span> sales
          </>
        ) : (
          "Point at or tab to a month for its figure."
        )}
      </p>
    </div>
  );
}

function MarketPanel({ view, onSend, busy }: { view: MarketPanelView; onSend: Send; busy: boolean }) {
  const [measure, setMeasure] = useState<Measure>("avgPrice");
  const [table, setTable] = useState(false);
  const tableId = useId();
  const titleId = useId();
  const change = view.meanChange;
  return (
    <section className="answer-view market-panel" aria-labelledby={titleId}>
      <header className="answer-view-head">
        <h3 id={titleId}>{view.title}</h3>
        <Badge tone="history">Historical data</Badge>
      </header>
      <p className="market-scope">{view.scope}</p>
      {view.read ? (
        <p className="market-read">
          <strong>My read{view.verdict ? ` (${view.verdict.toLowerCase()})` : ""}:</strong> {view.read}
        </p>
      ) : null}
      <dl className="kpi-grid">
        {view.kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <dt>{k.label}</dt>
            <dd className="kpi-value tabular">{k.value}</dd>
            {k.detail ? <dd className="kpi-detail">{k.detail}</dd> : null}
          </div>
        ))}
      </dl>
      <div className="chart-block">
        <div className="chart-head">
          <div>
            <h4>{MEASURES[measure].label} by month</h4>

          </div>
          <div className="segmented" role="group" aria-label="Figure to chart">
            {(Object.keys(MEASURES) as Measure[]).map((id) => (
              <button type="button" key={id} aria-pressed={measure === id} onClick={() => setMeasure(id)}>
                {MEASURES[id].short}
              </button>
            ))}
          </div>
        </div>
        {view.months.filter((m) => !m.thin).length >= 2 ? (
          <MonthChart months={view.months} measure={measure} />
        ) : (
          <p className="chart-empty">
            {view.chartUnavailable ? "The monthly figures are unavailable right now." : "Not enough complete months of sales to draw a monthly chart."}
          </p>
        )}
        {view.months.length ? (
          <>
            <button type="button" className="table-toggle" aria-expanded={table} aria-controls={tableId} onClick={() => setTable(!table)}>
              {table ? "Hide data table" : "View data table"}
            </button>
            <div id={tableId} hidden={!table}>
              <table className="month-table tabular">
                <caption>
                  Complete months, averages of homes that sold. Price per sq ft and days to contract average only the sales that
                  record them.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    <th scope="col">Sales</th>
                    <th scope="col">Average sale price</th>
                    <th scope="col">Price / sq ft</th>
                    <th scope="col">Days to contract</th>
                  </tr>
                </thead>
                <tbody>
                  {view.months.map((m) => (
                    <tr key={m.month}>
                      <th scope="row">
                        {m.label}
                        {m.thin ? <span className="thin-flag"> (too few sales; not charted)</span> : null}
                      </th>
                      <td>{m.sales.toLocaleString("en-US")}</td>
                      <td>{MEASURES.avgPrice.format(m.avgPrice)}</td>
                      <td>{m.avgPpsf != null ? MEASURES.avgPpsf.format(m.avgPpsf) : "Not reported"}</td>
                      <td>{m.avgDom != null ? MEASURES.avgDom.format(m.avgDom) : "Not reported"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </div>
      {change ? (
        <div className="mean-change">
          <div>
            <h4>Mean sale price, complete months</h4>
            <p className="tabular">
              {MEASURES.avgPrice.format(change.recentAvg)} in {change.recentLabel} ({change.recentSales.toLocaleString("en-US")} sales) vs{" "}
              {MEASURES.avgPrice.format(change.priorAvg)} in {change.priorLabel} ({change.priorSales.toLocaleString("en-US")} sales)
            </p>
            <p className="answer-fine">Which homes sold can move an average; this is not the change in any one home's value, and not the median above.</p>
          </div>
          <p className="mean-change-figure tabular" aria-label={change.direction === "flat" ? `About level, within ${change.pct.toFixed(1)}%` : `${change.direction === "down" ? "Down" : "Up"} ${change.pct.toFixed(1)}%`}>
            {change.direction === "flat" ? `within ${change.pct.toFixed(1)}%` : `${change.direction === "down" ? "−" : "+"}${change.pct.toFixed(1)}%`}
          </p>
        </div>
      ) : null}
      {view.notes.length ? (
        <ul className="answer-notes">
          {view.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
      <div className="panel-actions">
        <button type="button" disabled={busy} onClick={() => onSend(`email me a market report for ${view.city}`)}>
          Email this report
        </button>
        <span className="answer-fine">You'll see a preview first; nothing is sent until you confirm.</span>
      </div>
    </section>
  );
}

/** A bold label on its own line with its value indented under it on the rail (the spec's colon rule, D176). */
export function SpecRows({ rows }: { rows: BriefRow[] }) {
  return (
    <dl className="brief-rows">
      {rows.map((r) => (
        <div key={r.label}>
          <dt>{r.label}:</dt>
          <dd className="spec-indented-group">
            {r.value ? <span className="brief-value tabular">{r.value}</span> : null}
            {r.items?.map((item) => (
              <span className="brief-value tabular" key={item}>
                {item}
              </span>
            ))}
            {r.notes?.map((n) => (
              <span className="brief-subnote" key={n}>
                {n}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Issues-3 D196: chips a group shows before its "Show all" toggle, so one long group does not stretch the card row. */
export const CHIP_CAP = 16;

function Chip({ item, table, onExplain, onCopy, busy }: { item: BriefChipGroup["items"][number]; table?: string; onExplain: (name: string) => void; onCopy: (name: string) => void; busy: boolean }) {
  return (
    <li>
      <button
        type="button"
        className="brief-chip"
        disabled={Boolean(table) && busy}
        onClick={() => (table ? onExplain(item.name) : onCopy(item.name))}
        aria-label={table ? `Explain ${item.name} in table ${table}` : `Copy ${item.name}`}
      >
        <code>{item.name}</code>
        {item.type ? <span className="brief-chip-type">{item.type}</span> : null}
      </button>
    </li>
  );
}

/**
 * Column names and other identifiers as chips. A table's columns (`table`, Issues-3 D195-D196) are a schema explorer: a
 * click asks for that column's field card, a filter narrows them by name or type, and each group shows its first 16
 * until expanded. Chips with no table copy their name (D181).
 */
function ChipGroups({ groups, table, onSend, busy }: { groups: BriefChipGroup[]; table?: string; onSend: Send; busy: boolean }) {
  const [copied, setCopied] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const filterId = useId();
  const copy = (name: string) => {
    void navigator.clipboard?.writeText(name).then(
      () => setCopied(name),
      () => setCopied(""),
    );
  };
  const explain = (name: string) => onSend(`Explain ${name} (${table})`);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const needle = table ? query.trim().toLowerCase() : "";
  const shown = groups
    .map((g) => ({ group: g, items: needle ? g.items.filter((i) => i.name.toLowerCase().includes(needle) || (i.type ?? "").toLowerCase().includes(needle)) : g.items }))
    .filter((g) => g.items.length > 0);
  const matches = shown.reduce((n, g) => n + g.items.length, 0);
  return (
    <div className="brief-chip-groups">
      {table ? (
        <div className="brief-filter">
          <label htmlFor={filterId}>Filter {total} columns</label>
          <input id={filterId} type="search" value={query} placeholder="Name or type, e.g. Agent or decimal" onChange={(e) => setQuery(e.target.value)} autoComplete="off" spellCheck={false} />
          <p className="brief-filter-status" role="status">
            {needle ? (matches ? `${matches} of ${total} columns match` : `No column matches "${query.trim()}".`) : ""}
          </p>
        </div>
      ) : null}
      {shown.map(({ group: g, items }) => {
        // A filter opens every group with a match; otherwise a long group shows its first chips until expanded.
        const expanded = Boolean(needle) || !table || open[g.title] === true;
        const visible = expanded ? items : items.slice(0, CHIP_CAP);
        const capped = !needle && table && items.length > CHIP_CAP;
        const name = g.title.toLowerCase();
        return (
          <article className="detail-card brief-chip-card" key={g.title}>
            <h4>
              {g.title} <span className="brief-count tabular">({g.items.length})</span>
            </h4>
            <ul className="brief-chips">
              {visible.map((i) => (
                <Chip key={i.name} item={i} table={table} onExplain={explain} onCopy={copy} busy={busy} />
              ))}
            </ul>
            {capped ? (
              <button type="button" className="brief-chip-toggle" aria-expanded={expanded} onClick={() => setOpen((o) => ({ ...o, [g.title]: !expanded }))}>
                {expanded ? `Show fewer ${name} columns` : `Show all ${items.length} ${name} columns`}
              </button>
            ) : null}
          </article>
        );
      })}
      {table ? null : (
        <p className="brief-copied" role="status">
          {copied ? `Copied ${copied}` : ""}
        </p>
      )}
    </div>
  );
}

/** Issues-3 D195: a field card's column name to the clipboard, now that a chip click explains the column instead. */
function CopyName({ name }: { name: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="ref-copy-name">
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard?.writeText(name).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        Copy name
      </button>
      <span role="status">{copied ? `Copied ${name}` : ""}</span>
    </div>
  );
}

/** The generic structured answer (D175): lead, KPI strip, cards of labelled rows, chips, cautions, source caption. */
function Brief({ view, onSend, busy }: { view: BriefView; onSend: Send; busy: boolean }) {
  const titleId = useId();
  return (
    <section className="answer-view brief-view" aria-labelledby={titleId}>
      <header className="answer-view-head">
        <h3 id={titleId}>{view.title}</h3>
        {view.status ? <span className={`brief-status ${view.status.tone ?? "neutral"}`}>{view.status.label}</span> : null}
      </header>
      <p className="answer-lead brief-lead">{view.lead}</p>
      {view.kpis.length ? (
        <dl className="kpi-grid brief-kpis">
          {view.kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <dt>{k.label}</dt>
              <dd className="kpi-value tabular">{k.value}</dd>
              {k.detail ? <dd className="kpi-detail">{k.detail}</dd> : null}
            </div>
          ))}
        </dl>
      ) : null}
      {view.cards.length ? (
        <div className="brief-cards">
          {view.cards.map((c) => (
            <article className={`detail-card brief-card${c.tone ? ` ${c.tone}` : ""}`} key={c.title}>
              <h4>{c.title}</h4>
              <SpecRows rows={c.rows} />
            </article>
          ))}
        </div>
      ) : null}
      {view.chips?.length ? <ChipGroups groups={view.chips} table={view.chipTable} onSend={onSend} busy={busy} /> : null}
      {view.notes?.map((n) => (
        <p className="answer-note brief-note" key={n}>
          {n}
        </p>
      ))}
      <p className="answer-fine brief-source">{view.source}</p>
    </section>
  );
}

/** F5's Help (D179): example asks grouped by what they do, each a button that sends it. */
function Examples({ view, onSend, busy }: { view: ExamplesView; onSend: Send; busy: boolean }) {
  const titleId = useId();
  return (
    <section className="answer-view examples-view" aria-labelledby={titleId}>
      <header className="answer-view-head">
        <h3 id={titleId}>{view.title}</h3>
      </header>
      <p className="answer-lead">{view.lead}</p>
      <div className="brief-cards">
        {view.groups.map((g) => (
          <article className="detail-card examples-group" key={g.title}>
            <h4>{g.title}</h4>
            <div className="suggestions">
              {g.examples.map((e) => (
                <button type="button" key={e.label} disabled={busy} onClick={() => onSend(e.message)}>
                  {e.label}
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>
      {view.note ? <p className="answer-note">{view.note}</p> : null}
    </section>
  );
}

export function AnswerView({ view, onSend, busy, mapRemoved, onMapRemoved }: { view: ReplyView; onSend: Send; busy: boolean; mapRemoved?: boolean; onMapRemoved?: (removed: boolean) => void }) {
  switch (view.kind) {
    case "sectionCards":
      return <SectionCards view={view} onSend={onSend} busy={busy} />;
    case "metricCompare":
      return <MetricCompare view={view} />;
    case "marketPanel":
      return <MarketPanel view={view} onSend={onSend} busy={busy} />;
    case "homeDetail":
      return <HomeDetail view={view} onSend={onSend} busy={busy} mapRemoved={mapRemoved} onMapRemoved={onMapRemoved} />;
    case "referenceAnswer":
      return <ReferenceAnswer view={view} onSend={onSend} busy={busy} />;
    case "brief":
      return <Brief view={view} onSend={onSend} busy={busy} />;
    case "examples":
      return <Examples view={view} onSend={onSend} busy={busy} />;
  }
}
