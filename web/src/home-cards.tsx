import type { ResultPage, ResultType } from "../../src/presentation/result-page.js";
// Result cards (plan chat-ux-refresh, W4-W5, AC-W7, AC-W13, AC-W14): the photo, or an illustration labelled as one;
// price first with the home's own price per sq ft; Sold with its date, or Active; the address with city and ZIP; beds,
// baths and size; chips for the HOA fee, year built and days on market when the record has them; and a save heart.
// Four per turn, the rest shown in place. The card's main area stays one button that opens the home.

import { Heart, X } from "lucide-react";
import { useRef, useState } from "react";

import { HomeArt } from "./home-art.js";
import { MapCard, pinLabel, type MapPin } from "./map.js";
import { homeStatus } from "./saved.js";
import type { Home } from "./types.js";

const TYPE_PILLS = [
  [null, "All types"], ["Condominium", "Condo"], ["Townhouse", "Townhome"], ["SingleFamilyResidence", "Single-family"],
  ["MultiFamily", "Multi-family"], ["Land", "Land"],
] as const;

export const CARDS_PER_TURN = 4;

export function dateLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function place(h: Home): string {
  return [`${h.city}, CA${h.zip ? ` ${h.zip}` : ""}`, h.beds != null ? `${h.beds} bd` : null, h.baths != null ? `${h.baths} ba` : null, h.sqft != null ? `${h.sqft.toLocaleString()} sqft` : null]
    .filter(Boolean)
    .join(" · ");
}

/** HOA as the record has it: a fee, a recorded "no HOA", or a fee the listing does not report (never "$0"). */
function hoaChip(h: Home): string | null {
  if (h.hoaStatus === "fee" && h.hoa != null) return `HOA $${h.hoa.toLocaleString()}/mo`;
  if (h.hoaStatus === "none") return "No HOA";
  if (h.hoaStatus === "unreported") return "HOA fee not reported";
  return null;
}

/** The listing photo, or the illustration when there is none or the link no longer loads (D150). */
export function HomeImage({ home, bare = false }: { home: Pick<Home, "id" | "name" | "city" | "photoUrl" | "kind">; bare?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (!home.photoUrl || failed) return <HomeArt id={home.id} kind={home.kind} bare={bare} />;
  return (
    <img
      className="card-photo"
      src={home.photoUrl}
      alt={`Listing photo of ${home.name}, ${home.city}`}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

export function HomeCards({
  homes,
  busy,
  isSaved,
  onOpen,
  onToggleSave,
  resultPage,
  onNext,
  onFilter,
  onSimilar,
  onHide,
  hiddenIds,
  onDismiss,
  onRestore,
  notice,
}: {
  homes: Home[];
  resultPage?: ResultPage;
  onNext: () => void;
  onFilter: (type: ResultType) => void;
  onSimilar: (home: Home) => void;
  /** A recommendation card's Hide button (D173): drops that listing from the list, as "not #N" does on WhatsApp. */
  onHide?: (home: Home) => void;
  /** F7 (D182): search and sold cards hidden from this list in this browser, and the controls that change it. */
  hiddenIds?: readonly string[];
  onDismiss?: (home: Home) => void;
  onRestore?: () => void;
  notice?: string;
  busy: boolean;
  isSaved: (id: string) => boolean;
  onOpen: (home: Home, index: number) => void;
  onToggleSave: (home: Home) => void;
}) {
  const [all, setAll] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  // A recommendation list hides on the server (D173); search and sold lists hide here, for this list only (D182).
  const local = resultPage?.mode !== "recommend" && onDismiss ? homes.filter((h) => !hiddenIds?.includes(h.id)) : homes;
  const dismissed = homes.length - local.length;
  const shown = resultPage || all ? local : local.slice(0, CARDS_PER_TURN);
  const hidden = local.length - shown.length;
  const pins: MapPin[] = local
    .filter((h) => h.lat != null && h.lng != null)
    .map((h) => ({ id: h.id, lat: h.lat!, lng: h.lng!, label: pinLabel(h.askingPrice), title: `${h.name}, ${h.city}` }));
  return (
    <div className="homes">
      {pins.length ? (
        <MapCard
          pins={pins}
          total={local.length}
          activeId={active}
          onActivate={setActive}
          onOpen={(id) => {
            // A pin opens its card in the list: shown if it was folded away, scrolled to and focused.
            setAll(true);
            requestAnimationFrame(() => {
              const card = cards.current.get(id);
              const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
              card?.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "center" });
              card?.focus({ preventScroll: true });
            });
          }}
          title={`Where these ${local.length} homes are`}
        />
      ) : null}
      {shown.length ? (
        <ul className="home-grid">
          {shown.map((h, i) => {
            const status = homeStatus(h);
            const saved = isSaved(h.id);
            const ppsf = h.sqft ? Math.round(h.askingPrice / h.sqft) : null;
            const chips = [hoaChip(h), h.yearBuilt ? `Built ${h.yearBuilt}` : null, h.daysOnMarket != null ? `${h.daysOnMarket} DOM` : null].filter(
              (c): c is string => Boolean(c),
            );
            return (
              <li className={`home-tile${active === h.id ? " is-active" : ""}`} key={h.id}>
                <button
                  type="button"
                  className="home-card"
                  disabled={busy}
                  ref={(el) => {
                    if (el) cards.current.set(h.id, el);
                    else cards.current.delete(h.id);
                  }}
                  onClick={() => onOpen(h, i)}
                  onMouseEnter={() => setActive(h.id)}
                  onMouseLeave={() => setActive((a) => (a === h.id ? null : a))}
                  onFocus={() => setActive(h.id)}
                >
                  <span className="home-media">
                    <HomeImage home={h} />
                    <span className={`status-pill on-media ${status.toLowerCase()}`}>
                      {status === "Sold" && h.closeDate ? `Sold · ${dateLabel(h.closeDate)}` : status}
                    </span>
                  </span>
                  <span className="home-top">
                    <span className="home-price tabular">${h.askingPrice.toLocaleString()}</span>
                    {ppsf ? <span className="home-ppsf tabular">${ppsf.toLocaleString()}/sqft</span> : null}
                  </span>
                  <strong>{h.name}</strong>
                  <small>{place(h)}</small>
                  {chips.length ? (
                    <span className="home-chips">
                      {chips.map((c) => (
                        <span className="home-chip" key={c}>
                          {c}
                        </span>
                      ))}
                    </span>
                  ) : null}
                  {h.note ? <small className="home-note">{h.note}</small> : null}
                  {/* D173: no "#N" on the web; a card is named by its address and every button carries its listing. */}
                  <small className="price-kind">{status === "Sold" ? "Sale price · not for sale" : h.priceLabel ?? "sample asking price"}</small>
                  <span className="home-open">{status === "Sold" ? "View sale details" : "View details"}</span>
                </button>
                {h.pageId && (
                  <button type="button" className="similar-home" disabled={busy} onClick={() => onSimilar(h)} aria-label={`More like ${h.name}`}>
                    More like this
                  </button>
                )}
                {h.pageId && resultPage?.mode === "recommend" && onHide && (
                  <button type="button" className="hide-home" disabled={busy} onClick={() => onHide(h)} aria-label={`Hide ${h.name} from these recommendations`} title="Hide">
                    <X size={18} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
                {resultPage?.mode !== "recommend" && onDismiss && (
                  <button type="button" className="hide-home" onClick={() => onDismiss(h)} aria-label={`Hide ${h.name} from this list`} title="Hide from this list">
                    <X size={18} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
                <button
                  type="button"
                  className={`save-toggle${saved ? " is-saved" : ""}`}
                  aria-pressed={saved}
                  aria-label={saved ? `Remove ${h.name} from saved homes` : `Save ${h.name}`}
                  onClick={() => onToggleSave(h)}
                >
                  <Heart size={20} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {resultPage && (
        <>
          {resultPage.more && (
            <button type="button" className="show-more-homes" disabled={busy} onClick={onNext}>
              Show more homes
            </button>
          )}
          {/* A ranked recommendation list and a list matched to one home keep their own scope: no type filter. */}
          {resultPage.mode ? null : (
            <div className="type-filter" role="group" aria-label="Property type">
              <span className="type-filter-label">Property type:</span>
              {TYPE_PILLS.filter(([value], i) => i < 4 || value === resultPage.type).map(([value, label]) => (
                <button key={label} type="button" disabled={busy} aria-pressed={resultPage.type === value} onClick={() => onFilter(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {notice ? (
            <p className="browse-notice" role="status">
              {notice}
            </p>
          ) : null}
        </>
      )}
      {dismissed > 0 && onRestore ? (
        <p className="hidden-homes" role="status">
          {dismissed} {dismissed === 1 ? "home" : "homes"} hidden from this list.{" "}
          <button type="button" className="text-button" onClick={onRestore}>
            Show {dismissed === 1 ? "it" : "them"} again
          </button>
        </p>
      ) : null}
      {hidden > 0 ? (
        <button type="button" className="show-more-homes" onClick={() => setAll(true)}>
          Show {hidden} more {hidden === 1 ? "home" : "homes"}
        </button>
      ) : null}
    </div>
  );
}
