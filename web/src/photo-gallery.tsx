import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { ListingPhotoData } from "./types.js";

function PhotoImage({ url, alt, eager = false }: { url: string; alt: string; eager?: boolean }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <div className="photo-unavailable" role="img" aria-label="Photo unavailable">
      Photo unavailable
    </div>
  ) : (
    <img src={url} alt={alt} loading={eager ? "eager" : "lazy"} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
  );
}

// D109: the MLS photo server deletes most of a listing's photos once the listing changes or leaves the market (it
// answers "Media record not found"), while our feed snapshot still lists them. The browser tries each link once per
// visit and the page shows only the photos that load. Nothing is guessed: a photo is shown only from its own feed link.
const checks = new Map<string, Promise<boolean>>();
const CHECK_TIMEOUT_MS = 10_000;

function checkPhoto(url: string): Promise<boolean> {
  let check = checks.get(url);
  if (!check) {
    check = new Promise<boolean>((resolve) => {
      const image = new Image();
      image.referrerPolicy = "no-referrer";
      const timer = setTimeout(() => resolve(false), CHECK_TIMEOUT_MS);
      image.onload = () => { clearTimeout(timer); resolve(true); };
      image.onerror = () => { clearTimeout(timer); resolve(false); };
      image.src = url;
    });
    checks.set(url, check);
  }
  return check;
}

/** Whether each link loads, in order; null until every check has finished. */
function usePhotoChecks(urls: string[], active: boolean): boolean[] | null {
  const key = urls.join("\n");
  const [result, setResult] = useState<{ key: string; loads: boolean[] } | null>(null);
  useEffect(() => {
    if (!active) return;
    let current = true;
    void Promise.all(urls.map(checkPhoto)).then((loads) => {
      if (current) setResult({ key, loads });
    });
    return () => {
      current = false;
    };
    // The links are compared by `key`, so a new array with the same links does not check them again.
  }, [key, active]);
  return result?.key === key ? result.loads : null;
}

/** True once the element has come near the screen, so a long saved chat does not check every home's photos at once. */
function useSeen(ref: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setSeen(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

/** A modal gallery of the photos that load (D110), without generating or guessing additional URLs. */
function PhotoGallery({ urls, total, title, onClose }: { urls: string[]; total: number; title: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(0);
  const missing = total - urls.length;
  const move = (delta: number) => setIndex((current) => (current + delta + urls.length) % urls.length);
  useEffect(() => {
    const element = dialog.current!;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  function close() {
    dialog.current?.close();
    onClose();
  }
  return (
    <dialog
      ref={dialog}
      className="photo-gallery"
      aria-label={`Photos of ${title}`}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onKeyDown={(event) => {
        if (event.key === "Tab") {
          const controls = dialog.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
          const first = controls?.[0];
          const last = controls?.[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
        if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
        if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
      }}
    >
      <div className="photo-gallery-inner">
        <header className="photo-gallery-header">
          <div><h2>{title}</h2><p>Home photos · MLS listing feed</p></div>
          <button type="button" className="photo-gallery-close" onClick={close} autoFocus>Close <X size={16} aria-hidden="true" /></button>
        </header>
        <div className="photo-gallery-stage">
          <PhotoImage key={urls[index]} url={urls[index]!} alt={`${title}, photo ${index + 1} of ${urls.length}`} eager />
          <button type="button" className="photo-gallery-arrow photo-gallery-previous" aria-label="Previous photo" onClick={() => move(-1)}><ChevronLeft aria-hidden="true" /></button>
          <button type="button" className="photo-gallery-arrow photo-gallery-next" aria-label="Next photo" onClick={() => move(1)}><ChevronRight aria-hidden="true" /></button>
        </div>
        <div className="photo-gallery-bottom">
          <div className="photo-gallery-thumbnails" role="group" aria-label="Choose a photo">
            {urls.map((url, i) => (
              <button type="button" key={url} aria-label={`Show photo ${i + 1}`} aria-pressed={index === i} onClick={() => setIndex(i)}>
                <PhotoImage url={url} alt="" />
              </button>
            ))}
          </div>
          <div className="photo-gallery-meta">
            <p className="photo-gallery-count" role="status" aria-live="polite" aria-atomic="true">Photo {index + 1} of {urls.length}</p>
            {missing > 0 ? (
              <p className="photo-gallery-missing">
                {missing} of the listing’s {total} photos {missing === 1 ? "is" : "are"} no longer available from the MLS.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** The caption under the large photo: the real count once the links are checked (D111). */
function photoCaption(count: number, total: number, loads: boolean[] | null, checked: boolean): string {
  if (!checked) return `Photo 1 of ${count} · from the MLS listing feed`;
  if (!loads) return "Photo 1 · from the MLS listing feed";
  const available = loads.filter(Boolean).length;
  const missing = total - available;
  if (missing === 0) return `Photo 1 of ${total} · from the MLS listing feed`;
  if (available === 0) return `The MLS no longer has this listing’s ${total} photos.`;
  return loads[0]
    ? `Photo 1 of ${available} available · ${missing} no longer on the MLS`
    : `${available} of ${total} photos available · ${missing} no longer on the MLS`;
}

export function ListingPhoto({ photo }: { photo: ListingPhotoData }) {
  const [open, setOpen] = useState(false);
  const figure = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const urls = [...new Set([photo.url, ...(photo.urls ?? [])].filter((url) => /^https:\/\/[^\s"'<>]+$/i.test(url)))];
  const title = photo.title ?? photo.alt.replace(/^Listing photo of /, "");
  // A one-photo home, or an older saved chat with only the first link, has no set to check: it reads as before.
  const checked = photo.count > 1 && urls.length > 1;
  const seen = useSeen(figure);
  const loads = usePhotoChecks(urls, checked && seen);
  const available = loads ? urls.filter((_, i) => loads[i]) : [];
  return (
    <figure className="listing-photo" ref={figure}>
      <div className="listing-photo-frame">
        <PhotoImage key={photo.url} url={photo.url} alt={photo.alt} />
        {available.length > 1 ? (
          <button ref={trigger} type="button" className="listing-view-photos" onClick={() => setOpen(true)} aria-haspopup="dialog">
            View photos ({available.length}) <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <figcaption>{photoCaption(photo.count, urls.length, loads, checked)}</figcaption>
      {open ? <PhotoGallery urls={available} total={urls.length} title={title} onClose={() => { setOpen(false); trigger.current?.focus(); }} /> : null}
    </figure>
  );
}
