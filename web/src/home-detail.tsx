// The home detail view (plan chat-ux-refresh, D156-D157, AC-W17): the detail prototype's layout drawn from the
// reply's view: the illustration (or nothing, when the reply already shows the listing's photo above), KPI tiles,
// the timeline, indented spec groups with bold labels, representation by name only, the map (W7), and the email
// action through the assistant's preview-and-send step.

import { useId, type ReactNode } from "react";

import { HomeArt } from "./home-art.js";
import { MapCard, pinLabel } from "./map.js";
import type { HomeDetailView } from "./types.js";

function detailPinLabel(view: HomeDetailView): string {
  const first = view.kpis[0]?.value ?? "";
  if (!first.startsWith("$")) return "This home";
  const amount = Number(first.replace(/[^0-9.]/g, ""));
  return Number.isFinite(amount) && amount > 0 ? pinLabel(amount) : first;
}

function Rows({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <dl className="spec-rows">
      {rows.map((r) => (
        <div key={r.label}>
          <dt>{r.label}:</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function HomeDetail({
  view,
  onSend,
  busy,
  map,
  mapRemoved,
  onMapRemoved,
}: {
  view: HomeDetailView;
  onSend: (message: string) => void;
  busy: boolean;
  map?: ReactNode;
  /** F7: the map card is removable; the choice is saved with the chat, and a small button brings it back. */
  mapRemoved?: boolean;
  onMapRemoved?: (removed: boolean) => void;
}) {
  const titleId = useId();
  return (
    <section className="answer-view home-detail" aria-labelledby={titleId}>
      <header className="detail-head">
        <div>
          <h3 id={titleId}>
            {view.address}, {view.place}
          </h3>
          {view.summary ? <p className="detail-summary">{view.summary}</p> : null}
        </div>
        <span className={`status-pill ${view.status.toLowerCase()}`}>
          {view.status === "Sold" ? `Sold${view.statusDate ? ` · ${view.statusDate}` : ""} · not for sale` : "Active · asking price"}
        </span>
      </header>
      {view.hasPhoto ? null : <HomeArt id={view.id} kind={view.homeKind} />}
      <dl className="kpi-grid detail-kpis">
        {view.kpis.map((k) => (
          <div className="kpi" key={k.label}>
            <dt>{k.label}</dt>
            <dd className="kpi-value tabular">{k.value}</dd>
            {k.detail ? <dd className="kpi-detail">{k.detail}</dd> : null}
          </div>
        ))}
      </dl>
      <div className="detail-grid">
        {view.timeline.length ? (
          <article className="detail-card">
            <h4>{view.status === "Sold" ? "Sale timeline" : "Listing history"}</h4>
            <Rows rows={view.timeline} />
          </article>
        ) : null}
        {view.groups.map((g) => (
          <article className="detail-card" key={g.title}>
            <h4>{g.title}</h4>
            <Rows rows={g.rows} />
          </article>
        ))}
        {view.representation.length ? (
          <article className="detail-card">
            <h4>Representation</h4>
            <Rows rows={view.representation} />
            <p className="answer-fine">{view.status === "Sold" ? "From the closed MLS record." : "From the active MLS listing."} Contact details are not shown here.</p>
          </article>
        ) : null}
      </div>
      {view.note ? <p className="answer-note">{view.note}</p> : null}
      {view.source ? <p className="answer-fine detail-source">Source: {view.source}</p> : null}
      {map ??
        (view.location ? (
          // A removed card stays mounted but hidden: Google keeps references to the map box and may still touch it.
          <>
            {mapRemoved && onMapRemoved ? (
              <p className="hidden-homes">
                Map removed.{" "}
                <button type="button" className="text-button" onClick={() => onMapRemoved(false)}>
                  Show the map card again
                </button>
              </p>
            ) : null}
            <div className="detail-map" hidden={Boolean(mapRemoved && onMapRemoved)}>
              <MapCard
                pins={[{ id: view.id, lat: view.location.lat, lng: view.location.lng, label: detailPinLabel(view), title: `${view.address}, ${view.place}` }]}
                total={1}
                title="Where this home is"
                onRemove={onMapRemoved ? () => onMapRemoved(true) : undefined}
                facts={view.locationFacts}
              />
            </div>
          </>
        ) : null)}
      {view.status === "Active" ? (
        // D157: an easy way to email the selected home. It asks the assistant, which takes the address, shows a
        // preview, and sends only after the visitor confirms (ADR-0009). Sold homes are not emailed (the email agent
        // refuses closed sales), so the card appears for homes for sale only.
        <section className="email-card" aria-labelledby={`${titleId}-email`}>
          <div>
            <h4 id={`${titleId}-email`}>Email me this listing</h4>
            <p className="answer-fine">
              Get {view.address}'s details, asking price and listing source in your inbox. You'll see a preview first; nothing is sent until you
              confirm.
            </p>
          </div>
          <button type="button" className="email-card-button" disabled={busy} onClick={() => onSend("email me this listing")}>
            Email me this listing
          </button>
        </section>
      ) : null}
    </section>
  );
}
