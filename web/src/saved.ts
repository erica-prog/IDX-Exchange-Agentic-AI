// Saved Homes (plan chat-ux-refresh, D147): a shortlist kept in this browser only, like the conversations. It
// holds what the card showed when the home was saved, with the date, so the drawer can say how old a price is.
// Storage can be missing or full (private windows): every read and write is guarded and the page still works.

import type { Home } from "./types.js";

export const SAVED_KEY = "idx-saved-homes-v1";
const MAX_SAVED = 50;

export interface SavedHome {
  id: string;
  name: string;
  city: string;
  price: number;
  /** "asking price" or "sale price", as the card said. */
  priceLabel: string;
  status: "Active" | "Sold";
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  /** ISO date the home was saved. */
  savedAt: string;
  /** Which illustration the drawer shows when there is no photo, or it no longer loads (D150). */
  kind?: "condo" | "townhouse" | "house" | "other";
  /** The card's first MLS photo (Issues-2 D170). Feed links expire, so the drawer falls back to the illustration. */
  photo?: string;
}

const httpsUrl = (v: unknown): v is string => typeof v === "string" && v.length <= 2048 && /^https:\/\/[^\s"'<>]+$/.test(v);

export function homeStatus(home: Pick<Home, "priceLabel">): "Active" | "Sold" {
  return home.priceLabel === "sale price" ? "Sold" : "Active";
}

export function toSaved(home: Home, now = new Date()): SavedHome {
  return {
    id: home.id,
    name: home.name,
    city: home.city,
    price: home.askingPrice,
    priceLabel: home.priceLabel ?? "asking price",
    status: homeStatus(home),
    beds: home.beds,
    baths: home.baths,
    sqft: home.sqft,
    ...(home.kind ? { kind: home.kind } : {}),
    ...(httpsUrl(home.photoUrl) ? { photo: home.photoUrl } : {}),
    // The visitor's own calendar day, not UTC (a California evening is already tomorrow in UTC).
    savedAt: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`,
  };
}

function valid(v: unknown): v is SavedHome {
  if (typeof v !== "object" || v === null) return false;
  const h = v as Record<string, unknown>;
  const n = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
  return (
    typeof h.id === "string" && typeof h.name === "string" && typeof h.city === "string" &&
    typeof h.price === "number" && Number.isFinite(h.price) && typeof h.priceLabel === "string" &&
    (h.status === "Active" || h.status === "Sold") && n(h.beds) && n(h.baths) && n(h.sqft) &&
    typeof h.savedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(h.savedAt) &&
    (h.kind === undefined || ["condo", "townhouse", "house", "other"].includes(String(h.kind))) &&
    // Entries saved before D170 have no photo and still load.
    (h.photo === undefined || httpsUrl(h.photo))
  );
}

export function loadSaved(storage: Pick<Storage, "getItem"> | undefined): SavedHome[] {
  try {
    const raw = storage?.getItem(SAVED_KEY);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? value.filter(valid).slice(0, MAX_SAVED) : [];
  } catch {
    return [];
  }
}

/** False when the browser would not keep it (the list still works for this visit). */
export function storeSaved(storage: Pick<Storage, "setItem"> | undefined, homes: SavedHome[]): boolean {
  try {
    storage?.setItem(SAVED_KEY, JSON.stringify(homes.slice(0, MAX_SAVED)));
    return Boolean(storage);
  } catch {
    return false;
  }
}

export function toggleSaved(list: SavedHome[], home: Home, now = new Date()): SavedHome[] {
  return list.some((s) => s.id === home.id) ? list.filter((s) => s.id !== home.id) : [toSaved(home, now), ...list].slice(0, MAX_SAVED);
}
