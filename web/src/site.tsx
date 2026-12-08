// The website's shared header and footer (D92): the landing page, the primer, and the prompt guide use the same
// navigation, with a Guides menu that opens the two guides. The chat has its own sidebar instead.

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Menu, MessageCircle, X } from "lucide-react";
import { BrandMark } from "./brand.js";
import "./landing.css";
import "./lesson-blocks.css";
import "./guides.css";

// Public business contact supplied for the landing page. This link opens a
// draft in WhatsApp; visitors still choose whether to send their message.
export const WHATSAPP_URL = `https://wa.me/12029148570?text=${encodeURIComponent("Hi IDXExchange, I'd like help finding a home in California.")}`;

export const GUIDES = [
  { href: "/guides/prompts", title: "User prompt guide", caption: "What to ask and how to follow up" },
  { href: "/primer", title: "Real estate data primer", caption: "Understand the concepts behind the data" },
] as const;

export function WhatsAppLink({
  className = "",
  children = "Chat on WhatsApp",
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <a
      className={className}
      href={WHATSAPP_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${typeof children === "string" ? children : "Chat on WhatsApp"} (opens in a new tab)`}
    >
      <MessageCircle size={18} aria-hidden="true" />
      {children}
    </a>
  );
}

export function Brand() {
  return (
    <a className="landing-brand" href="/" aria-label="IDXExchange home">
      <span className="landing-brand-mark">
        <BrandMark size={52} />
      </span>
      <span>
        <strong>IDX EXCHANGE</strong>
        <small>REAL ESTATE AGENT</small>
      </span>
    </a>
  );
}

/** The Guides disclosure menu: Escape or a click outside closes it and returns focus to the button. */
function GuidesMenu({ current }: { current: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div className="guides-menu" ref={root}>
      <button
        ref={button}
        className={`guides-trigger ${current ? "is-current" : ""}`}
        aria-expanded={open}
        aria-controls="guides-menu-panel"
        onClick={() => setOpen(!open)}
      >
        Guides <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="guides-panel" id="guides-menu-panel">
          {GUIDES.map((guide, index) => (
            <Fragment key={guide.href}>
              {index > 0 ? <span className="guides-divider" aria-hidden="true" /> : null}
              <a href={guide.href}>
                <strong>{guide.title}</strong>
                <span>{guide.caption}</span>
              </a>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** `onLanding` keeps the section links as in-page anchors; elsewhere they lead back to the landing page. */
export function SiteHeader({ current, onLanding = false }: { current?: "guides"; onLanding?: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const base = onLanding ? "" : "/";
  const sections = [
    { href: `${base}#assistant`, label: "The assistant" },
    { href: `${base}#how-it-works`, label: "How it works" },
  ];
  return (
    // "Back to top" in the footer leads here, on every page that has this header (D108).
    <header className="landing-header" id="top">
      <div className="landing-nav-shell">
        <Brand />
        <nav className="landing-desktop-nav" aria-label="Main navigation">
          {sections.map((s) => (
            <a key={s.href} href={s.href}>
              {s.label}
            </a>
          ))}
          <a href={`${base}#whatsapp`}>WhatsApp</a>
          <GuidesMenu current={current === "guides"} />
        </nav>
        <a className="landing-button landing-button-dark header-chat" href="/chat">
          Open web chat
        </a>
        <button
          className="landing-mobile-toggle"
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}
          aria-controls="landing-mobile-nav"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuOpen ? <X size={23} /> : <Menu size={23} />}
        </button>
      </div>
      {menuOpen && (
        <nav
          id="landing-mobile-nav"
          className="landing-mobile-nav"
          aria-label="Mobile navigation"
          onKeyDown={(e) => {
            if (e.key === "Escape") setMenuOpen(false);
          }}
        >
          {sections.map((s) => (
            <a key={s.href} href={s.href} onClick={() => setMenuOpen(false)}>
              {s.label}
            </a>
          ))}
          <a href={`${base}#whatsapp`} onClick={() => setMenuOpen(false)}>
            WhatsApp
          </a>
          <span className="mobile-nav-group">Guides</span>
          {GUIDES.map((guide) => (
            <a key={guide.href} className="mobile-nav-sub" href={guide.href} onClick={() => setMenuOpen(false)}>
              {guide.title}
            </a>
          ))}
          <a href="/chat">Open web chat</a>
        </nav>
      )}
    </header>
  );
}

/** The website footer, the same on the landing page and every guide page (D105-D107). */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-shell">
        <div className="site-footer-main">
          <Brand />
          <div className="site-footer-text">
            <p>California real estate, one question at a time.</p>
            <small>Educational content · Not financial or legal advice.</small>
          </div>
          <nav className="site-footer-links" aria-label="Footer">
            <a href="/primer">Data primer</a>
            <a href="/guides/prompts">Prompt guide</a>
            <a className="site-footer-chat" href="/chat">
              Open web chat
            </a>
          </nav>
        </div>
        <div className="site-footer-legal">
          <span>© {new Date().getFullYear()} IDXExchange</span>
          <a href="#top">Back to top</a>
        </div>
      </div>
    </footer>
  );
}

/** A guide page: skip link, shared header, the page, the footer. */
export function SitePage({ children }: { children: ReactNode }) {
  return (
    <div className="landing site-page">
      <a className="landing-skip" href="#site-main">
        Skip to content
      </a>
      <SiteHeader current="guides" />
      <main id="site-main">{children}</main>
      <SiteFooter />
    </div>
  );
}
