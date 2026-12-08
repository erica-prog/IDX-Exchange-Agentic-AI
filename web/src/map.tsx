// Google Maps for homes (plan chat-ux-refresh, D151-D154, D161, AC-W15, AC-W16, AC-W18). Nothing is requested from
// Google until the visitor chooses "Show map" (remembered in this browser; "Hide map" forgets it). The page then asks
// the server for the browser key (/api/config) and loads the Maps JavaScript API once, resolving the Maps and Marker
// libraries via importLibrary (required under loading=async) and drawing slate price pins (Advanced Markers) that
// highlight with their cards. Without a key, or if Google fails to load or rejects the key, the page says the map is
// unavailable and lists "Open in Google Maps" links instead; it never suggests there are no homes nearby.

import { X } from "lucide-react";
import { Component, useEffect, useId, useRef, useState, type ErrorInfo, type ReactNode } from "react";

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  /** "$910k" */
  label: string;
  /** "111 S De Lacey Avenue 417, Pasadena" */
  title: string;
}

const OPT_IN_KEY = "idx-map-optin";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Google = any;
interface LoadedMaps {
  MapCtor: any;
  LatLngBoundsCtor: any;
  AdvancedMarkerElement: any;
  mapId: string;
}

declare global {
  interface Window {
    google?: Google;
    __idxMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

let loading: Promise<LoadedMaps | null> | null = null;
let authFailed = false;
const authListeners = new Set<() => void>();

/** Loads the key from the server and the Maps + Marker libraries from Google, once per page. Null when unavailable. */
export function loadMaps(): Promise<LoadedMaps | null> {
  if (loading) return loading;
  authFailed = false;
  loading = (async () => {
    let maps: { key?: unknown; mapId?: unknown } | null = null;
    try {
      const res = await fetch("/api/config", { credentials: "same-origin" });
      const body = res.ok ? ((await res.json()) as { maps?: { key?: unknown; mapId?: unknown } | null }) : {};
      maps = body.maps ?? null;
    } catch {
      maps = null;
    }
    if (!maps || typeof maps.key !== "string" || typeof maps.mapId !== "string") return null;
    window.gm_authFailure = () => {
      authFailed = true;
      loading = null;
      for (const listener of authListeners) listener();
    };
    if (!window.google?.maps) {
      const ready = new Promise<boolean>((resolve) => {
        window.__idxMapsReady = () => resolve(true);
        const script = document.createElement("script");
        script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(maps!.key as string)}&v=weekly&libraries=marker&loading=async&callback=__idxMapsReady`;
        script.async = true;
        script.onerror = () => resolve(false);
        document.head.appendChild(script);
        setTimeout(() => resolve(Boolean(window.google?.maps)), 15_000);
      });
      if (!(await ready) || !window.google?.maps || authFailed) return null;
    }
    try {
      const gm = window.google.maps;
      const [mapsLib, markerLib, coreLib] =
        typeof gm.importLibrary === "function"
          ? await Promise.all([
              gm.importLibrary("maps"),
              gm.importLibrary("marker"),
              Promise.resolve(gm.importLibrary("core")).catch(() => null),
            ])
          : [gm, gm.marker, gm];
      if (authFailed) return null;
      const MapCtor = mapsLib?.Map ?? gm.Map;
      const LatLngBoundsCtor = coreLib?.LatLngBounds ?? mapsLib?.LatLngBounds ?? gm.LatLngBounds;
      const AdvancedMarkerElement = markerLib?.AdvancedMarkerElement ?? gm.marker?.AdvancedMarkerElement;
      if (typeof MapCtor !== "function" || typeof AdvancedMarkerElement !== "function") return null;
      return { MapCtor, LatLngBoundsCtor, AdvancedMarkerElement, mapId: maps.mapId };
    } catch {
      return null;
    }
  })();
  const pending = loading;
  // A failed load can be tried again on the next "Show map".
  void pending.then((result) => {
    if (!result) loading = null;
  });
  return pending;
}

function readOptIn(): boolean {
  try {
    return window.localStorage.getItem(OPT_IN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOptIn(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(OPT_IN_KEY, "1");
    else window.localStorage.removeItem(OPT_IN_KEY);
  } catch {
    // The choice then lasts for this visit only.
  }
}

export function mapsLink(pin: Pick<MapPin, "lat" | "lng">): string {
  return `https://www.google.com/maps/search/?api=1&query=${pin.lat.toFixed(6)},${pin.lng.toFixed(6)}`;
}

/** "$910k", "$1.25M": the pin label for a price. */
export function pinLabel(price: number): string {
  return price >= 1_000_000 ? `$${(price / 1_000_000).toFixed(price >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, "")}M` : `$${Math.round(price / 1000)}k`;
}

/** The links every map card offers, also the fallback when the map itself fails. */
function MapLinks({ pins }: { pins: MapPin[] }) {
  return (
    <ul className="map-links">
      {pins.map((p) => (
        <li key={p.id}>
          <a href={mapsLink(p)} target="_blank" rel="noopener noreferrer">
            Open {p.title} in Google Maps<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

type Fact = { label: string; value: string };

/**
 * Issues-3 D199 (AC-I6): one home's map that cannot load becomes a location card: what the record says about where the
 * home is, and one secondary link so the visitor still has a map.
 */
function LocationFacts({ facts, pin }: { facts: Fact[]; pin: MapPin }) {
  return (
    <div className="location-card">
      <p className="map-note" role="status">
        The map is unavailable right now. Here is where this home is, from its record.
      </p>
      <dl className="location-facts">
        {facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      <a className="map-link-secondary" href={mapsLink(pin)} target="_blank" rel="noopener noreferrer">
        Open in Google Maps<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </div>
  );
}

/**
 * A map failure stays inside the map card (AC-W16): any error thrown while drawing or tearing down the map is caught
 * here, and the card shows "unavailable" with the Google Maps links instead of taking the whole chat down.
 */
class MapBoundary extends Component<{ pins: MapPin[]; title: string; facts?: Fact[]; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  componentDidCatch(_error: unknown, _info: ErrorInfo): void {
    // The error is Google's or the map's; the card already says the map is unavailable. Nothing is logged.
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const { facts, pins } = this.props;
    if (facts?.length && pins.length === 1) {
      return (
        <section className="map-card" aria-label={this.props.title}>
          <LocationFacts facts={facts} pin={pins[0]!} />
        </section>
      );
    }
    return (
      <section className="map-card" aria-label={this.props.title}>
        <p className="map-note" role="status">
          The map is unavailable right now. Each home can still be opened in Google Maps below.
        </p>
        <MapLinks pins={this.props.pins} />
      </section>
    );
  }
}

export function MapCard(props: Parameters<typeof MapCardInner>[0]) {
  return (
    <MapBoundary pins={props.pins} title={props.title} facts={props.facts}>
      <MapCardInner {...props} />
    </MapBoundary>
  );
}

function MapCardInner({
  pins,
  total,
  activeId,
  onActivate,
  onOpen,
  title,
  onRemove,
  facts,
}: {
  pins: MapPin[];
  /** Homes in the reply, with or without coordinates. */
  total: number;
  activeId?: string | null;
  onActivate?: (id: string | null) => void;
  onOpen?: (id: string) => void;
  title: string;
  /** F7: a detail view's map card can be removed from the reply. */
  onRemove?: () => void;
  /** Issues-3 D199: one home's location from its record, shown in place of the map when it cannot load. */
  facts?: Fact[];
}) {
  const [state, setState] = useState<"off" | "loading" | "ready" | "unavailable">(() => (readOptIn() ? "loading" : "off"));
  const box = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<string, HTMLElement>());
  const instance = useRef<{ map: any; LatLngBoundsCtor: any; AdvancedMarkerElement: any; markerNodes: any[] } | null>(null);
  const onActivateRef = useRef(onActivate);
  const onOpenRef = useRef(onOpen);
  onActivateRef.current = onActivate;
  onOpenRef.current = onOpen;
  const headingId = useId();
  const pinsKey = pins.map((p) => `${p.id}:${p.lat}:${p.lng}:${p.label}`).join("|");

  useEffect(() => {
    const onAuthFailure = () => setState((current) => (current === "off" ? "off" : "unavailable"));
    authListeners.add(onAuthFailure);
    return () => {
      authListeners.delete(onAuthFailure);
    };
  }, []);

  useEffect(() => {
    if (state !== "loading") {
      if (state !== "ready") {
        if (instance.current) {
          // Google can throw while detaching markers after it rejected the key (it reads the map's root node);
          // a failure here must never escape into React and blank the page.
          for (const node of instance.current.markerNodes) {
            try {
              node.map = null;
            } catch {
              // The marker is already gone with its map.
            }
          }
          instance.current = null;
        }
        markers.current.clear();
      }
      return;
    }
    let cancelled = false;
    void loadMaps().then((loaded) => {
      if (cancelled) return;
      if (!loaded || !box.current || !pins.length || authFailed) {
        setState("unavailable");
        return;
      }
      try {
        const { MapCtor, LatLngBoundsCtor, AdvancedMarkerElement, mapId } = loaded;
        // Commercial POI density is configured in the Cloud Console Map Style linked to mapId (client-side `styles`
        // cannot be combined with `mapId` in Maps JS API); `clickableIcons: false` suppresses default POI popups.
        const map = new MapCtor(box.current, {
          mapId,
          center: { lat: pins[0]!.lat, lng: pins[0]!.lng },
          zoom: 14,
          clickableIcons: false,
          streetViewControl: false,
          mapTypeControl: false,
        });
        instance.current = { map, LatLngBoundsCtor, AdvancedMarkerElement, markerNodes: [] };
        setState("ready");
      } catch {
        setState("unavailable");
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  useEffect(() => {
    if (state !== "ready" || !instance.current || !pins.length) return;
    const inst = instance.current;
    try {
      for (const node of inst.markerNodes) node.map = null;
      inst.markerNodes = [];
      markers.current.clear();
      if (pins.length === 1) {
        inst.map.setCenter?.({ lat: pins[0]!.lat, lng: pins[0]!.lng });
      } else if (typeof inst.LatLngBoundsCtor === "function") {
        const bounds = new inst.LatLngBoundsCtor();
        for (const p of pins) bounds.extend({ lat: p.lat, lng: p.lng });
        inst.map.fitBounds(bounds, 48);
      }
      for (const p of pins) {
        const content = document.createElement("div");
        content.className = "map-pin";
        if (p.id === activeId) content.classList.add("is-active");
        content.textContent = p.label;
        const marker = new inst.AdvancedMarkerElement({
          map: inst.map,
          position: { lat: p.lat, lng: p.lng },
          content,
          title: `${p.title}, ${p.label}`,
          gmpClickable: true,
        });
        marker.addEventListener("gmp-click", () => {
          onActivateRef.current?.(p.id);
          onOpenRef.current?.(p.id);
        });
        inst.markerNodes.push(marker);
        markers.current.set(p.id, content);
      }
    } catch {
      setState("unavailable");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, pinsKey]);

  useEffect(() => {
    for (const [id, el] of markers.current) el.classList.toggle("is-active", id === activeId);
  }, [activeId, state, pinsKey]);

  const missing = total - pins.length;
  const located = Boolean(facts?.length) && pins.length === 1;
  return (
    <section className="map-card" aria-labelledby={headingId}>
      <header className="map-head">
        <div>
          <h4 id={headingId}>{title}</h4>
          <p className="answer-fine">
            {pins.length} of {total} {total === 1 ? "home has" : "homes have"} a location on record
            {missing > 0 ? "; the rest have no pin" : ""}.
          </p>
        </div>
        {state === "off" || state === "unavailable" ? (
          <button
            type="button"
            className="map-toggle"
            onClick={() => {
              writeOptIn(true);
              setState("loading");
            }}
          >
            Show map
          </button>
        ) : (
          <button
            type="button"
            className="map-toggle"
            onClick={() => {
              writeOptIn(false);
              setState("off");
            }}
          >
            Hide map
          </button>
        )}
        {onRemove ? (
          <button type="button" className="map-remove" onClick={onRemove} aria-label="Remove the map card" title="Remove the map card">
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        ) : null}
      </header>
      {state === "off" ? (
        <p className="answer-fine map-note">Showing the map loads Google Maps, which then sees your IP address and these homes' public locations.</p>
      ) : null}
      {/* The box stays mounted once used: Google keeps references to it and may still touch it after an error. */}
      <div ref={box} className="map-box" role="region" aria-label={`Map: ${title}`} hidden={state !== "loading" && state !== "ready"} />
      {state === "loading" ? <p className="answer-fine">Loading Google Maps…</p> : null}
      {state === "unavailable" && located ? <LocationFacts facts={facts!} pin={pins[0]!} /> : null}
      {state === "unavailable" && !located ? (
        <p className="map-note" role="status">
          The map is unavailable right now. Each home can still be opened in Google Maps below.
        </p>
      ) : null}
      {state !== "ready" && !(state === "unavailable" && located) ? <MapLinks pins={pins} /> : null}
    </section>
  );
}
