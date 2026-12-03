// The Saved Homes drawer (plan chat-ux-refresh, D147, AC-W8): opens from the header, lists the shortlist with each
// home's status, price type and the day it was saved, and closes with Escape or its close button, returning focus
// to the button that opened it. It exists in the page only while open, so a closed drawer is never tabbable.

import { X } from "lucide-react";
import { useEffect, useRef } from "react";

import { HomeArt } from "./home-art.js";
import type { SavedHome } from "./saved.js";

function savedOn(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function SavedDrawer({
  homes,
  onClose,
  onRemove,
  persisted,
}: {
  homes: SavedHome[];
  onClose: () => void;
  onRemove: (id: string) => void;
  persisted: boolean;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      // A modal drawer keeps Tab inside it until it closes.
      if (e.key === "Tab" && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="saved-scrim" aria-hidden="true" onClick={onClose} />
      <aside ref={panel} className="saved-drawer" role="dialog" aria-modal="true" aria-labelledby="saved-title">
        <header className="saved-head">
          <h2 id="saved-title">
            Saved homes <span className="tabular">({homes.length})</span>
          </h2>
          <button ref={close} type="button" className="icon-button" aria-label="Close saved homes" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <p className="saved-intro">Keep a shortlist without leaving your conversation.</p>
        {homes.length ? (
          <ul className="saved-list">
            {homes.map((h) => (
              <li key={h.id} className="saved-item">
                <HomeArt id={h.id} kind={h.kind} compact />
                <div className="saved-body">
                <div className="saved-top">
                  <strong className="tabular">${h.price.toLocaleString()}</strong>
                  <span className={`status-pill ${h.status.toLowerCase()}`}>{h.status}</span>
                </div>
                <p className="saved-name">{h.name}</p>
                <p className="saved-meta">
                  {[`${h.city}, CA`, h.beds != null ? `${h.beds} bd` : null, h.baths != null ? `${h.baths} ba` : null, h.sqft != null ? `${h.sqft.toLocaleString()} sqft` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="saved-meta">
                  {h.status === "Sold" ? "Sale price, not for sale" : "Asking price"} · saved {savedOn(h.savedAt)}; check the listing source for today's status.
                </p>
                <div className="saved-actions">
                  <button type="button" onClick={() => onRemove(h.id)} aria-label={`Remove ${h.name} from saved homes`}>
                    Remove
                  </button>
                </div>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="saved-empty">
            <p>No saved homes yet.</p>
            <p>Use the heart on a home card to keep it here.</p>
          </div>
        )}
        <p className="saved-foot">
          {persisted ? "Saved homes stay in this browser only (up to 50; the oldest is dropped first)." : "This browser isn't keeping data, so the list lasts for this visit only."} To
          ask about a home, open it from the conversation where it was shown.
        </p>
      </aside>
    </>
  );
}
