import type { ResultAction } from "../../src/presentation/result-page.js";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  FileText,
  Heart,
  House,
  Menu,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { copyText } from "./copy-text";
import { ListingDescription } from "./listing-description.js";
import { RichReply } from "./rich-reply.js";
import { AnswerView } from "./answers.js";
import { HomeCards, HomeImage } from "./home-cards.js";
import { homeStatus, loadSaved, storeSaved, toggleSaved, type SavedHome } from "./saved.js";
import { SavedDrawer } from "./saved-drawer.js";
import { ListingPhoto } from "./photo-gallery.js";
import { chatClient } from "./client.js";
import { scenarios } from "./demo.js";
import { appendReply, loadChats, patchMessage, saveChats } from "./store.js";
import type { ChatMessage, Conversation, Home, MessageHome, ReplyAction, SourceCard } from "./types.js";
import "./style.css";
import { Landing } from "./landing.js";
import { NotFound, PrimerLesson, PrimerOverview } from "./primer.js";
import { PromptGuide } from "./prompt-guide.js";
import { linkMessage, readChatLink, routeFor } from "./routes.js";
import { lessonBySlug } from "./content/primer.js";

import { BrandMark } from "./brand.js";

const uid = () => crypto.randomUUID();

/** The chip a user bubble shows for a card action (D173). */
function chip(h: Home, action: string): MessageHome {
  return { id: h.id, name: h.name, city: h.city, action, ...(h.photoUrl ? { photoUrl: h.photoUrl } : {}), ...(h.kind ? { kind: h.kind } : {}) };
}
function savedChip(h: SavedHome, action: string): MessageHome {
  return { id: h.id, name: h.name, city: h.city, action, ...(h.photo ? { photoUrl: h.photo } : {}), ...(h.kind ? { kind: h.kind } : {}) };
}
const ACTION_WORDS: Partial<Record<ResultAction["kind"], string>> = { why: "Why this home?", negotiate: "Can I offer less?", hide: "Hide this home" };
/** Issues-3 D198: what the bubble says a details button did, beside the home's photo and address. */
const DETAIL_WORDS = { similar: "More like this", negotiate: "Can I offer less?", sales: "Sales like it", market: "Market summary" } as const;
/**
 * A follow-up button bound to one card's listing shows that home in the bubble too. A button on one home's details
 * (Issues-3 D198) takes the home from that details view and its photo.
 */
function actionChip(a: ReplyAction, m: Pick<ChatMessage, "homes" | "view" | "photo">): MessageHome | undefined {
  const bound = a.resultAction && "home" in a.resultAction ? a.resultAction : undefined;
  if (!bound) return undefined;
  if (bound.kind === "homeAsk") {
    const detail = m.view?.kind === "homeDetail" && m.view.id === bound.home ? m.view : undefined;
    if (!detail) return undefined;
    const action = bound.ask === "similar" && bound.status === "Sold" ? "Homes for sale like it" : DETAIL_WORDS[bound.ask];
    return { id: detail.id, name: detail.address, city: detail.place.split(",")[0]!.trim(), action, kind: detail.homeKind, ...(m.photo?.url ? { photoUrl: m.photo.url } : {}) };
  }
  const home = m.homes?.find((h) => h.id === bound.home);
  return home ? chip(home, ACTION_WORDS[bound.kind] ?? a.label) : undefined;
}

function initial() {
  try {
    return loadChats(window.localStorage);
  } catch {
    return {
      chats: [] as Conversation[],
      warning:
        "Browser storage is unavailable. Chats will last only for this visit.",
    };
  }
}
/** The sidebar's collapsed state, remembered in this browser (D86). Storage can be missing; the default is expanded. */
const SIDEBAR_KEY = "idx-sidebar-collapsed";
function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch {
    return false;
  }
}
function writeCollapsed(value: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, value ? "1" : "0");
  } catch {
    // Not remembered on this visit; the toggle still works.
  }
}
/** Phones keep the slide-in drawer; the icon rail is for wider screens. */
function useWide(): boolean {
  const query = "(min-width: 761px)";
  const [wide, setWide] = useState(() => (typeof window.matchMedia === "function" ? window.matchMedia(query).matches : true));
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const update = () => setWide(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}
/** A link from a lesson, the guide or an email. Read once, then the address is cleaned so a reload does not start
 * another new chat. */
function takeChatLink() {
  const link = readChatLink(window.location.search);
  if (link) window.history.replaceState(null, "", "/chat");
  return link;
}
function App() {
  const [loaded] = useState(initial);
  const [link] = useState(takeChatLink);
  const wide = useWide();
  const [collapsedPref, setCollapsedPref] = useState(readCollapsed);
  const collapsed = wide && collapsedPref;
  function toggleSidebar() {
    setCollapsedPref((v) => {
      writeCollapsed(!v);
      return !v;
    });
  }
  // "Ask the primer" for a chat not started yet; a started chat keeps its own setting (D84).
  const [newPrimer, setNewPrimer] = useState(link?.primer ?? false);
  const [chats, setChats] = useState<Conversation[]>(loaded.chats);
  const [activeId, setActiveId] = useState<string | null>(
    link ? null : (loaded.chats[0]?.id ?? null),
  );
  const [draft, setDraft] = useState(link?.ask ?? "");
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [warning, setWarning] = useState(loaded.warning);
  // Saved Homes (D147): kept in this browser, with the drawer's trigger remembered so focus returns to it.
  const [saved, setSaved] = useState<SavedHome[]>(() => {
    try {
      return loadSaved(window.localStorage);
    } catch {
      return [];
    }
  });
  const [savedPersisted, setSavedPersisted] = useState(true);
  const [savedOpen, setSavedOpen] = useState(false);
  const savedTrigger = useRef<HTMLButtonElement>(null);
  const updateSaved = (next: SavedHome[]) => {
    setSaved(next);
    let ok = false;
    try {
      ok = storeSaved(window.localStorage, next);
    } catch {
      ok = false;
    }
    setSavedPersisted(ok);
  };
  const closeSaved = React.useCallback(() => {
    setSavedOpen(false);
    savedTrigger.current?.focus();
  }, []);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const pendingRef = useRef(new Set<string>());
  const [browsing, setBrowsing] = useState<Set<string>>(new Set());
  const [browseNotes, setBrowseNotes] = useState<Record<string, string>>({});
  const [source, setSource] = useState<SourceCard | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const navigation = useRef<HTMLElement>(null);
  const active = chats.find((c) => c.id === activeId);
  const primerOn = active ? Boolean(active.primer) : newPrimer;
  function setPrimer(on: boolean) {
    if (active) setChats((all) => all.map((c) => (c.id === active.id ? { ...c, primer: on } : c)));
    else setNewPrimer(on);
    setNotice(on ? "Answers now come from the Real Estate Data Analyst Primer." : "The primer source is cleared.");
    composer.current?.focus();
  }
  const sending = activeId !== null && pending.has(activeId) && !browsing.has(activeId);
  const busy = activeId !== null && pending.has(activeId);
  const modal = Boolean(source || editId || confirmClear);
  useEffect(() => {
    try {
      const problem = saveChats(window.localStorage, chats);
      if (problem) setWarning(problem);
    } catch {
      setWarning(
        "Browser storage is unavailable. Chats will last only for this visit.",
      );
    }
  }, [chats]);
  useEffect(() => {
    // AC-W10: a script's smooth scroll ignores the CSS rule, so the preference is read here too.
    // Inline paging/filtering keeps the visitor at the cards they are reading rather than scrolling to the bottom.
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottom.current?.scrollIntoView({ behavior: still ? "auto" : "smooth" });
  }, [activeId, active?.messages.length, sending]);
  useEffect(() => {
    if (modal && !dialog.current?.open) {
      previousFocus.current = document.activeElement as HTMLElement;
      dialog.current?.showModal();
    }
    if (!modal && dialog.current?.open) {
      dialog.current.close();
      previousFocus.current?.focus();
    }
  }, [modal]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDrawer(false);
        setMenuId(null);
      }
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  useEffect(() => {
    if (!drawer) return;
    const trigger = document.activeElement as HTMLElement | null;
    navigation.current
      ?.querySelector<HTMLButtonElement>(".mobile-close")
      ?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = [
        ...(navigation.current?.querySelectorAll<HTMLElement>(
          "a,button:not(:disabled),input",
        ) ?? []),
      ].filter((el) => el.offsetWidth > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener("keydown", trap);
    return () => {
      window.removeEventListener("keydown", trap);
      trigger?.focus();
    };
  }, [drawer]);
  function closeModal() {
    setSource(null);
    setEditId(null);
    setConfirmClear(false);
  }
  function openChat(id: string | null) {
    setActiveId(id);
    setNewPrimer(false);
    setDrawer(false);
    setMenuId(null);
    setDraft("");
    setNotice("");
  }
  function removeChat(id: string) {
    setChats((all) => all.filter((c) => c.id !== id));
    void chatClient.forget?.(id);
    if (activeId === id) openChat(null);
    setMenuId(null);
  }
  async function browse(message: ChatMessage, action: ResultAction) {
    const id = activeId;
    if (!id || pendingRef.current.has(id)) return;
    pendingRef.current.add(id);
    setPending(new Set(pendingRef.current));
    setBrowsing((prev) => new Set(prev).add(id));
    setBrowseNotes((prev) => {
      const next = { ...prev };
      delete next[message.id];
      return next;
    });
    setNotice("");
    try {
      const result = await chatClient.reply(action.kind === "next" ? "Show more homes" : "Filter by property type", [], id, { resultAction: action });
      if (!result.resultPage) {
        setNotice(result.text);
        setBrowseNotes((prev) => ({ ...prev, [message.id]: result.text }));
        return;
      }
      setChats((all) =>
        all.map((chat) =>
          chat.id !== id
            ? chat
            : {
                ...chat,
                updatedAt: Date.now(),
                messages: chat.messages.map((old) => {
                  if (old.id !== message.id) return old;
                  if (action.kind === "filter") return { ...result, homes: result.homes ?? [], id: old.id, role: old.role };
                  const incoming = result.homes ?? [];
                  const existing = new Set(old.homes?.map((home) => home.id));
                  const added = incoming.filter((home) => !existing.has(home.id));
                  const after =
                    incoming.length === 0
                      ? old.after?.includes("That's all of them.")
                        ? old.after
                        : ["That's all of them.", old.after].filter(Boolean).join("\n\n")
                      : (result.after ?? old.after);
                  return {
                    ...old,
                    homes: [...(old.homes ?? []), ...added],
                    resultPage: result.resultPage,
                    ...(after ? { after } : {}),
                    ...(result.sourceLines ? { sourceLines: result.sourceLines } : {}),
                  };
                }),
              },
        ),
      );
    } catch {
      const msg = "The homes could not be loaded. Try again.";
      setNotice(msg);
      setBrowseNotes((prev) => ({ ...prev, [message.id]: msg }));
    } finally {
      pendingRef.current.delete(id);
      setPending(new Set(pendingRef.current));
      setBrowsing((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }
  async function send(value = draft, resultAction?: ResultAction, home?: MessageHome) {
    const text = value.trim();
    if (!text) return;
    const id = activeId ?? uid();
    if (pendingRef.current.has(id)) return;
    const history = active?.messages ?? [];
    const message: ChatMessage = { id: uid(), role: "user", text, ...(home ? { home } : {}) };
    setChats((all) =>
      activeId
        ? all.map((c) =>
            c.id === id
              ? {
                  ...c,
                  updatedAt: Date.now(),
                  messages: [...c.messages, message],
                }
              : c,
          )
        : [
            {
              id,
              title: text.slice(0, 48),
              updatedAt: Date.now(),
              messages: [message],
              ...(newPrimer ? { primer: true } : {}),
            },
            ...all,
          ],
    );
    setActiveId(id);
    // The new chat now carries the primer choice itself.
    if (!activeId) setNewPrimer(false);
    setDraft("");
    setNotice("");
    pendingRef.current.add(id);
    setPending(new Set(pendingRef.current));
    try {
      const answer = await chatClient.reply(text, history, id, resultAction ? { resultAction } : primerOn ? { source: "primer" } : undefined);
      setChats((all) =>
        appendReply(all, id, { ...answer, id: uid(), role: "assistant" }),
      );
    } catch {
      setChats((all) =>
        appendReply(all, id, {
          id: uid(),
          role: "assistant",
          text: "Your reply could not be loaded. Please try your question again.",
          suggestions: scenarios.map((s) => s.prompt),
        }),
      );
    } finally {
      pendingRef.current.delete(id);
      setPending(new Set(pendingRef.current));
    }
  }
  // An email's "Open web" button: the new chat asks for that home or that city's market straight away.
  const linkSent = useRef(false);
  useEffect(() => {
    if (!link || linkSent.current) return;
    const text = linkMessage(link);
    if (!text) return;
    linkSent.current = true;
    void send(text, link.home ? { kind: "openHome", home: link.home, status: "Active" } : undefined);
    // Runs once, on the first render, with the link read at start-up.
  }, []);
  async function copy(message: ChatMessage) {
    try {
      await navigator.clipboard.writeText(copyText(message));
      setCopied(message.id);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setNotice(
        "Copy is unavailable in this browser. You can select and copy the answer text.",
      );
    }
  }
  const visible = [...chats]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((c) =>
      `${c.title} ${c.messages.map((m) => m.text).join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase()),
    );
  return (
    <div className="app-shell">
      {drawer && (
        <button
          className="drawer-backdrop"
          aria-label="Close navigation"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside
        ref={navigation}
        className={`sidebar ${drawer ? "is-open" : ""} ${collapsed ? "is-collapsed" : ""}`}
        aria-label="Chat navigation"
      >
        {wide && (
          <button
            className="sidebar-toggle icon-button"
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            {collapsed ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </button>
        )}
        <a className="brand" href="/" aria-label="IDXExchange home">
          <span className="brand-symbol">
            <BrandMark size={52} />
          </span>
          <span>
            IDX EXCHANGE
            <small>REAL ESTATE AGENT</small>
          </span>
        </a>
        <button
          className="mobile-close icon-button"
          aria-label="Close navigation"
          onClick={() => setDrawer(false)}
        >
          <X size={19} />
        </button>
        <div className="nav-main">
          <button
            className="new-chat"
            aria-label={collapsed ? "New chat" : undefined}
            title={collapsed ? "New chat" : undefined}
            onClick={() => {
              openChat(null);
              composer.current?.focus();
            }}
          >
            <Plus size={17} />
            <span className="nav-label">New chat</span>
            <span className="key-hint">↗</span>
          </button>
          <button
            className={`nav-item ${searching ? "selected" : ""}`}
            aria-label={collapsed ? "Search conversations" : undefined}
            title={collapsed ? "Search conversations" : undefined}
            onClick={() => {
              if (collapsed) toggleSidebar();
              setSearching(!searching);
              setQuery("");
            }}
          >
            <Search size={17} />
            <span className="nav-label">Search conversations</span>
          </button>
        </div>
        {searching && (
          <div className="search-box">
            <Search size={14} />
            <input
              autoFocus
              aria-label="Search conversations"
              placeholder="Search your chats…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button
              aria-label="Clear search"
              className="icon-button"
              onClick={() => setQuery("")}
            >
              <X size={13} />
            </button>
          </div>
        )}
        <div className="section-label">
          YOUR CONVERSATIONS{" "}
          <span>
            {chats.length ? String(chats.length).padStart(2, "0") : ""}
          </span>
        </div>
        <nav className="chat-list" aria-label="Recent conversations">
          {visible.length ? (
            visible.map((c) => (
              <div
                className={`chat-row ${activeId === c.id ? "active" : ""}`}
                key={c.id}
              >
                <button
                  className="chat-link"
                  title={collapsed ? c.title : undefined}
                  aria-label={collapsed ? c.title : undefined}
                  onClick={() => openChat(c.id)}
                  aria-current={activeId === c.id ? "page" : undefined}
                >
                  <MessageSquare size={14} />
                  <span>{c.title}</span>
                </button>
                <button
                  className="chat-menu-button icon-button"
                  aria-label={`Actions for ${c.title}`}
                  aria-expanded={menuId === c.id}
                  onClick={() => setMenuId(menuId === c.id ? null : c.id)}
                >
                  <MoreHorizontal size={16} />
                </button>
                {menuId === c.id && (
                  <div className="chat-menu">
                    <button
                      onClick={() => {
                        setEditId(c.id);
                        setTitleDraft(c.title);
                        setMenuId(null);
                      }}
                    >
                      Rename chat
                    </button>
                    <button onClick={() => removeChat(c.id)}>
                      Delete chat
                    </button>
                  </div>
                )}
              </div>
            ))
          ) : (
            <p className="sidebar-empty">
              {query
                ? "No matching conversations."
                : "Your conversations will appear here."}
            </p>
          )}
        </nav>
        <a
          className="primer-entry"
          href="/primer"
          aria-label={collapsed ? "Data primer: read the guide" : undefined}
          title={collapsed ? "Data primer" : undefined}
        >
          <img src="/icons/primer-book.svg" width={18} height={18} alt="" />
          <span className="nav-label">
            <strong>Data primer</strong>
            <small>Read the guide →</small>
          </span>
        </a>
        <div className="sidebar-bottom">
          <button
            className="nav-item clear-history"
            aria-label={collapsed ? "Clear history" : undefined}
            title={collapsed ? "Clear history" : undefined}
            disabled={!chats.length}
            onClick={() => setConfirmClear(true)}
          >
            <Trash2 size={15} />
            <span className="nav-label">Clear history</span>
          </button>
          <div className="profile">
            <div className="avatar">G</div>
            <div className="profile-text">
              <strong>Guest workspace</strong>
              <small>Your conversations</small>
            </div>
          </div>
        </div>
      </aside>
      <main className="main" aria-hidden={drawer || undefined}>
        <header className="topbar">
          <div className="topbar-title">
            <button
              className="mobile-menu icon-button"
              aria-label="Open navigation"
              aria-expanded={drawer}
              onClick={() => setDrawer(true)}
            >
              <Menu size={20} />
            </button>
            <span className="desktop-header-icon">
              <MessageSquare size={16} />
            </span>
            <span>{active?.title ?? "Your real estate assistant"}</span>
          </div>
          <button
            ref={savedTrigger}
            type="button"
            className="saved-trigger"
            aria-haspopup="dialog"
            aria-expanded={savedOpen}
            onClick={() => setSavedOpen(true)}
          >
            <Heart size={18} strokeWidth={1.5} aria-hidden="true" />
            Saved <span className="tabular">({saved.length})</span>
          </button>
        </header>
        {savedOpen ? (
          <SavedDrawer
            homes={saved}
            persisted={savedPersisted}
            onClose={closeSaved}
            onRemove={(id) => updateSaved(saved.filter((s) => s.id !== id))}
            busy={busy}
            // D170: by the home's ID, not a result page, because the shortlist outlives the server's pages.
            onOpen={(h) => {
              closeSaved();
              void send(`View details for ${h.name}`, { kind: "openHome", home: h.id, status: h.status }, savedChip(h, h.status === "Sold" ? "View sale details" : "View details"));
            }}
            onEmail={(h) => {
              closeSaved();
              void send(`Email me the listing for ${h.name}`, { kind: "openHome", home: h.id, status: h.status, email: true }, savedChip(h, "Email me this listing"));
            }}
          />
        ) : null}
        {warning && (
          <div className="storage-warning" role="status">
            {warning}
            <button
              className="icon-button"
              aria-label="Dismiss storage notice"
              onClick={() => setWarning(undefined)}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div className="conversation-scroll">
          {!active?.messages.length ? (
            <section className="welcome">
              <div className="welcome-mark">
                <House size={29} strokeWidth={1.5} />
              </div>
              <div className="eyebrow">A LITTLE CLARITY FOR YOUR NEXT MOVE</div>
              <h1>
                Find your place.
                <br />
                <span>Understand the possibilities.</span>
              </h1>
              <p>
                Homes, market insights, and the details in between.
                <br />
                Start with a question. We’ll take it from there.
              </p>
              <div className="starter-list">
                {scenarios.map((s, i) => (
                  <button key={s.id} onClick={() => void send(s.prompt)}>
                    <span className="starter-number">0{i + 1}</span>
                    <span>
                      <strong>{s.title}</strong>
                      <small>{s.prompt}</small>
                    </span>
                    <ArrowUpRight size={18} />
                  </button>
                ))}
              </div>
              <div className="welcome-footnote">
                California homes, market insights, and answers to your
                questions.
              </div>
            </section>
          ) : (
            <div className="thread">
              <div className="conversation-date">YOUR CONVERSATION</div>
              {active.messages.map((m) => (
                <article
                  className={`message ${m.role}`}
                  key={m.id}
                  aria-label={
                    m.role === "user" ? "Your message" : "Assistant response"
                  }
                >
                  {m.role === "user" ? (
                    m.home ? (
                      // D173: the home the visitor acted on, by its photo and address, never "#N".
                      <div className="user-bubble with-home">
                        <span className="bubble-thumb" aria-hidden="true">
                          <HomeImage home={m.home} bare />
                        </span>
                        <span className="bubble-home">
                          <small>{m.home.action}</small>
                          <strong>
                            {m.home.name}, {m.home.city}
                          </strong>
                        </span>
                      </div>
                    ) : (
                      <div className="user-bubble">{m.text}</div>
                    )
                  ) : (
                    <>
                      <div className="assistant-label">
                        <span className="assistant-mark">
                          <House size={13} />
                        </span>
                        IDX Exchange
                      </div>
                      {m.photo ? <ListingPhoto photo={m.photo} /> : null}
                      {m.view ? (
                        // D138: the answer as components; its text stays for Copy.
                        <AnswerView
                          view={m.view}
                          onSend={(message) => void send(message)}
                          busy={busy}
                          mapRemoved={m.mapRemoved}
                          onMapRemoved={(removed) => active && setChats(all => patchMessage(all, active.id, m.id, { mapRemoved: removed }))}
                        />
                      ) : (
                      <div className="answer-text">
                        {m.live
                          ? <RichReply text={m.text} />
                          : m.text
                              .split("\n\n")
                              .map((paragraph, i) =>
                                i === 0 ? (
                                  <h2 key={i}>{paragraph}</h2>
                                ) : (
                                  <p key={i}>{paragraph}</p>
                                ),
                              )}
                      </div>
                      )}
                      {(m.resultPage || Boolean(m.homes?.length)) && (
                        <HomeCards
                          homes={m.homes ?? []}
                          resultPage={m.resultPage}
                          notice={browseNotes[m.id]}
                          onNext={() => m.resultPage && void browse(m, { kind: "next", page: m.resultPage.id })}
                          onFilter={type => m.resultPage && type !== m.resultPage.type && void browse(m, { kind: "filter", type, page: m.resultPage.id })}
                          onSimilar={h => h.pageId && void send(`More like ${h.name}`, { kind: "similar", page: h.pageId, home: h.id }, chip(h, "More like this"))}
                          onHide={h => h.pageId && void send(`Hide ${h.name}`, { kind: "hide", page: h.pageId, home: h.id }, chip(h, "Hide this home"))}
                          hiddenIds={m.hiddenHomes}
                          onDismiss={h => active && setChats(all => patchMessage(all, active.id, m.id, { hiddenHomes: [...(m.hiddenHomes ?? []), h.id] }))}
                          onRestore={() => active && setChats(all => patchMessage(all, active.id, m.id, { hiddenHomes: [] }))}
                          busy={busy}
                          isSaved={(id) => saved.some((s) => s.id === id)}
                          onToggleSave={(home) => updateSaved(toggleSaved(saved, home))}
                          // D173: every card click carries the listing's ID: by its result page, or by ID alone (as Saved Homes does).
                          onOpen={(h) => {
                            const label = homeStatus(h) === "Sold" ? "View sale details" : "View details";
                            void send(`View details for ${h.name}`, h.pageId ? { kind: "open", page: h.pageId, home: h.id } : { kind: "openHome", home: h.id, status: homeStatus(h) }, chip(h, label));
                          }}
                        />
                      )}
                      {m.description ? <ListingDescription key={m.id} description={m.description} /> : null}
                      {m.after ? (
                        <div className="answer-text">
                          <RichReply text={m.after} />
                        </div>
                      ) : null}
                      {m.sources?.length ? (
                        <details className="sources" open>
                          <summary>
                            <FileText size={14} />
                            {m.sources.length} source
                            {m.sources.length > 1 ? "s" : ""}
                            <ChevronDown size={14} />
                          </summary>
                          <div className="source-list">
                            {m.sources.map((s) => (
                              <button key={s.id} onClick={() => setSource(s)}>
                                <span className={`source-icon ${s.kind}`}>
                                  <FileText size={15} />
                                </span>
                                <span>
                                  <strong>{s.title}</strong>
                                  <small>{s.priceType}</small>
                                </span>
                                <span className="source-date">Nov 1, 2026</span>
                                <ArrowUpRight size={15} />
                              </button>
                            ))}
                          </div>
                        </details>
                      ) : null}
                      {m.sourceLines?.length ? (
                        <details className="activity source-lines">
                          <summary>
                            <FileText size={12} />
                            Where this came from
                            <ChevronDown size={12} />
                          </summary>
                          <ul>
                            {m.sourceLines.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                      {m.activity && (
                        <details className="activity">
                          <summary>
                            <Sparkles size={12} />
                            View activity
                            <ChevronDown size={12} />
                          </summary>
                          <ul>
                            {m.activity.map((a) => (
                              <li key={a}>{a}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                      <div className="answer-actions">
                        <button
                          className="icon-button"
                          onClick={() => void copy(m)}
                          aria-label="Copy answer"
                        >
                          {copied === m.id ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}
                        </button>
                        <span>
                          {m.live
                            ? "MLS listings and closed sales · information, not advice"
                            : "Sample data · not verified MLS records"}
                        </span>
                      </div>
                      {/* A "once" button answers only its own message's question, so it shows on the latest answer only. */}
                      {m.actions?.some((a) => !a.once || m === active.messages.at(-1)) ? (
                        <div className="reply-actions" role="group" aria-label="Follow-up actions">
                          {m.actions.filter((a) => !a.once || m === active.messages.at(-1)).map((a) => (
                            <button
                              type="button"
                              disabled={busy}
                              key={a.message}
                              onClick={() => void send(a.message, a.resultAction, actionChip(a, m))}
                            >
                              {a.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      {m.suggestions && (
                        <div className="suggestions">
                          {m.suggestions.map((s) => (
                            <button
                              disabled={busy}
                              key={s}
                              onClick={() => void send(s)}
                            >
                              {s}
                              <ArrowUpRight size={13} />
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </article>
              ))}
              {sending && (
                <div className="processing" role="status">
                  <span className="thinking-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                  Preparing your response
                </div>
              )}
              <div ref={bottom} />
            </div>
          )}
        </div>
        <div className="composer-area">
          {primerOn && (
            <div className="primer-chip-row">
              <div className="primer-chip" role="status">
                <span>Source: Real Estate Data Analyst Primer</span>
                <span className="primer-chip-dot" aria-hidden="true">·</span>
                <button type="button" className="primer-clear" onClick={() => setPrimer(false)}>
                  Clear
                </button>
              </div>
            </div>
          )}
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <label className="sr-only" htmlFor="chat-input">
              Ask about homes or the market
            </label>
            <textarea
              id="chat-input"
              ref={composer}
              placeholder="Ask about a home, a neighborhood, or the market…"
              value={draft}
              maxLength={2000}
              rows={2}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <div className="composer-bottom">
              <span>
                <span className="composer-spark">
                  <Sparkles size={13} />
                </span>
                IDX Assistant
                <button
                  type="button"
                  className="primer-toggle"
                  aria-pressed={primerOn}
                  title="Answer from the Real Estate Data Analyst Primer"
                  onClick={() => setPrimer(!primerOn)}
                >
                  Ask the primer
                </button>
              </span>
              <button
                className="send-button"
                type="submit"
                disabled={!draft.trim() || busy}
                aria-label="Send message"
              >
                <ArrowUp size={18} />
              </button>
            </div>
          </form>
          <div className="composer-disclaimer">
            Verify listing availability and market information before making a
            decision.
          </div>
        </div>
        <div className="sr-only" role="status" aria-live="polite">
          {notice ||
            (busy
              ? "Preparing your response"
              : active?.messages.at(-1)?.role === "assistant"
                ? "Response ready"
                : "")}
        </div>
      </main>
      <dialog
        ref={dialog}
        className="modal"
        aria-labelledby="dialog-title"
        onCancel={(e) => {
          e.preventDefault();
          closeModal();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
      >
        <div className="modal-inner">
          <button
            className="modal-close icon-button"
            autoFocus
            aria-label="Close dialog"
            onClick={closeModal}
          >
            <X size={20} />
          </button>
          {source ? (
            <>
              <div className="eyebrow">DATA SOURCE</div>
              <h2 id="dialog-title">{source.title}</h2>
              <dl>
                {[
                  ["Geography", source.geography],
                  ["Period", source.period],
                  ["Data freshness", source.freshness],
                  ["Price type", source.priceType],
                ].map(([label, value]) => (
                  <React.Fragment key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </React.Fragment>
                ))}
              </dl>
              <p className="source-detail">{source.detail}</p>
            </>
          ) : editId ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!titleDraft.trim()) return;
                setChats((all) =>
                  all.map((c) =>
                    c.id === editId ? { ...c, title: titleDraft.trim() } : c,
                  ),
                );
                closeModal();
              }}
            >
              <h2 id="dialog-title">Rename conversation</h2>
              <label htmlFor="rename">Conversation name</label>
              <input
                id="rename"
                value={titleDraft}
                maxLength={80}
                onChange={(e) => setTitleDraft(e.target.value)}
              />
              <button className="primary-button" disabled={!titleDraft.trim()}>
                Save name
              </button>
            </form>
          ) : (
            <>
              <h2 id="dialog-title">Clear your chat history?</h2>
              <p>
                This removes all conversations and saved homes kept in this
                browser. This can’t be undone.
              </p>
              <div className="modal-actions">
                <button className="secondary-button" onClick={closeModal}>
                  Keep chats
                </button>
                <button
                  className="primary-button"
                  onClick={() => {
                    for (const c of chats) void chatClient.forget?.(c.id);
                    setChats([]);
                    updateSaved([]);
                    openChat(null);
                    closeModal();
                  }}
                >
                  Clear history
                </button>
              </div>
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
const lessonTitle = (slug: string) => lessonBySlug(slug)?.title ?? "Lesson not found";
const route = routeFor(window.location.pathname);
const TITLES: Record<string, string> = {
  landing: "IDXExchange · Your real estate AI assistant",
  chat: "IDXExchange · Web chat",
  primer: "IDXExchange · Real estate data primer",
  prompts: "IDXExchange · User prompt guide",
  "not-found": "IDXExchange · Page not found",
};
function page() {
  switch (route.page) {
    case "chat":
      return <App />;
    case "primer":
      return <PrimerOverview />;
    case "lesson":
      return <PrimerLesson slug={route.slug} />;
    case "prompts":
      return <PromptGuide />;
    case "not-found":
      return <NotFound />;
    default:
      return <Landing />;
  }
}
document.title = route.page === "lesson" ? `IDXExchange · ${lessonTitle(route.slug)}` : TITLES[route.page]!;
createRoot(document.getElementById("root")!).render(page());
