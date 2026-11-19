// Per-user conversation memory: remembered filters plus the discourse state
// that lets "more", "#2", and "what about Glendale" make sense.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { ActiveListing } from "../data/listings.js";
import type { Intent, Interpretation, MarketQuestion, QuestionSlot } from "../nlu/interpretation.js";
import type { PropertyFilters } from "../nlu/property-filters.js";

// Version 3: shown items may be sold homes (`sold:<ListingKey>` ids) and a focus may be a sold search.
export const SESSION_VERSION = 3;

// An idle conversation older than this starts over, so yesterday's budget
// does not silently leak into today's search.
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

export type FocusKind = "listings" | "market" | "comps";

/** What a recommendation list was built from, so feedback and "why #3?" can work. */
export interface RecommendationState {
  seedId?: string;
  seedLabel: string;
  criteria?: Record<string, unknown>;
  like: string[];
  dislike: string[];
  profile: string;
  /** Per listing: the score notes and the comp verdict, for explanations. */
  items: Record<string, { score: number; notes: string[]; why: string | null; comps: { verdict: string; compCount: number; compPrice: number | null; deltaPct: number | null } }>;
}

export interface Focus {
  kind: FocusKind;
  /** How the listings were produced; "sold" lists closed sales (`sold:<ListingKey>` ids). */
  mode?: "search" | "describe" | "hybrid" | "similar" | "recommend" | "sold";
  /** Sold search: how many months back from the latest sale. */
  windowMonths?: number;
  /** Sold search seeded by one home ("similar sales to #2"): kept so "more" pages the same comparison. */
  similar?: { label: string; sqftRange?: [number, number]; excludeKeys: number[] };
  recommendation?: RecommendationState;
  /** The text that produced this focus. */
  query: string;
  filters?: Partial<PropertyFilters>;
  description?: string;
  /** The listing that seeded a "more like this" search. */
  seedId?: string;
  city?: string;
  market?: MarketQuestion;
  /** What was shown, in order, so "#2" and paging resolve. */
  itemIds: string[];
  page: number;
}

export interface TurnSummary {
  user: string;
  summary: string;
}

/** What survives when a conversation expires: enough to recall and resume it. */
export interface PriorConversation {
  startedAt: string;
  endedAt: string;
  city?: string;
  filters: Partial<PropertyFilters>;
  focusKind?: FocusKind;
  focusMode?: Focus["mode"];
  description?: string;
  lastQuery?: string;
  shownCount: number;
  turns: TurnSummary[];
}

export interface PendingConfirmation {
  kind: "city" | "comps";
  /** The interpretation to run when the user says yes. */
  interpretation: Interpretation;
  city?: string;
}

export interface Discourse {
  lastIntent?: Intent;
  focus?: Focus;
  /** The listing the user last opened ("#2"), for "can I offer less?". */
  lastReferencedId?: string;
  lastReferencedCity?: string;
  /** The last listings focus, kept when the focus moves to a market snapshot, so "#2" still resolves. */
  lastListings?: Focus;
  pendingConfirmation?: PendingConfirmation;
  /** Every ID shown in this conversation, across pages and agents. */
  shownIds: string[];
  pendingQuestion?: { slot: QuestionSlot; askedTurn: number };
  /** Where the last reply's numbers and listings came from, for "why?". */
  provenance?: string[];
  /** Earlier focus states, newest last, for "undo". */
  history: Array<{ focus?: Focus; filters: Partial<PropertyFilters> }>;
  /** Last few turns as one-line summaries (never full replies, never phone numbers). */
  turns: TurnSummary[];
  /** Earlier conversations with this user, newest first (at most MAX_PRIOR_CONVERSATIONS). */
  prior: PriorConversation[];
  startedAt?: string;
  /** The last reply ended with the audio offer, so a bare "yes" or "no" answers it. */
  audioOffered?: boolean;
  /** The spoken script of the last reply, for "read that to me" (never agent names or links). */
  lastSpoken?: string;
}

/** What a user chose once and keeps across conversations and resets. */
export interface UserPrefs {
  /** Voice notes beside the written reply: on, off, or not chosen yet. */
  audio?: "on" | "off";
  /** The audio offer was shown; it is made once. */
  audioAsked?: boolean;
}

export interface UserSession extends Partial<PropertyFilters> {
  version: number;
  typeAsked?: boolean;
  budgetAsked?: boolean;
  /** The user declined an upper price limit, so the budget question is answered. */
  noMaxPrice?: boolean;
  lastQuestion?: string;
  page?: number;
  lastResults?: ActiveListing[];
  conversationStep: number;
  updatedAt?: number;
  discourse: Discourse;
  prefs?: UserPrefs;
}

export const MAX_TURN_SUMMARIES = 12;
export const MAX_SHOWN_IDS = 200;
export const MAX_HISTORY = 10;
export const MAX_PRIOR_CONVERSATIONS = 3;

const FILTER_KEYS = [
  "city", "minPrice", "maxPrice", "beds", "maxBeds", "baths", "sqft", "type", "pool", "view", "maxHoa", "garage", "maxDaysOnMarket", "stories",
  "minLotSqft", "minYearBuilt", "maxYearBuilt", "schoolDistrict", "fireplace", "waterfront", "basement", "newConstruction",
] as const;

export function freshSession(now = Date.now(), prior: PriorConversation[] = [], prefs?: UserPrefs): UserSession {
  return {
    version: SESSION_VERSION,
    conversationStep: 0,
    updatedAt: now,
    discourse: { shownIds: [], history: [], turns: [], prior: prior.slice(0, MAX_PRIOR_CONVERSATIONS), startedAt: new Date(now).toISOString() },
    ...(prefs && Object.keys(prefs).length ? { prefs } : {}),
  };
}

export function sessionFilters(session: Partial<PropertyFilters>): Partial<PropertyFilters> {
  const filters: Partial<PropertyFilters> = {};
  for (const key of FILTER_KEYS) if (session[key] != null) Object.assign(filters, { [key]: session[key] });
  return filters;
}

/** Condenses an expired conversation into what is worth remembering. */
export function summarizeConversation(session: UserSession): PriorConversation | null {
  if (session.conversationStep === 0 && session.discourse.turns.length === 0) return null;
  const focus = session.discourse.focus;
  return {
    startedAt: session.discourse.startedAt ?? new Date(session.updatedAt ?? Date.now()).toISOString(),
    endedAt: new Date(session.updatedAt ?? Date.now()).toISOString(),
    ...(focus?.city ?? session.city ? { city: focus?.city ?? session.city ?? undefined } : {}),
    filters: sessionFilters(session),
    ...(focus ? { focusKind: focus.kind, focusMode: focus.mode, lastQuery: focus.query } : {}),
    ...(focus?.description ? { description: focus.description } : {}),
    shownCount: session.discourse.shownIds.length,
    turns: session.discourse.turns.slice(-4),
  };
}

export interface SessionStore {
  load(userId: string): UserSession | undefined;
  save(userId: string, session: UserSession): void;
  delete(userId: string): void;
}

export class MemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, UserSession>();

  load(userId: string): UserSession | undefined {
    return this.sessions.get(userId);
  }

  save(userId: string, session: UserSession): void {
    this.sessions.set(userId, session);
  }

  delete(userId: string): void {
    this.sessions.delete(userId);
  }
}

// Each OpenClaw skill invocation is a new process, so an in-memory Map would
// forget the conversation between WhatsApp messages. File names are hashed so
// phone numbers never appear on disk.
export class FileSessionStore implements SessionStore {
  constructor(private readonly directory: string) {
    mkdirSync(directory, { recursive: true });
  }

  private pathFor(userId: string): string {
    const hash = createHash("sha256").update(userId).digest("hex");
    return join(this.directory, `${hash}.json`);
  }

  load(userId: string): UserSession | undefined {
    try {
      return JSON.parse(readFileSync(this.pathFor(userId), "utf8")) as UserSession;
    } catch {
      return undefined;
    }
  }

  save(userId: string, session: UserSession): void {
    writeFileSync(this.pathFor(userId), JSON.stringify(session, null, 2));
  }

  delete(userId: string): void {
    rmSync(this.pathFor(userId), { force: true });
  }
}

let store: SessionStore = new MemorySessionStore();

export function useSessionStore(nextStore: SessionStore): void {
  store = nextStore;
}

function isCompatible(session: UserSession | undefined): session is UserSession {
  // Version-1 sessions (no discourse) are dropped rather than migrated: they
  // expire within two hours anyway, and a fresh start is safer than guessing.
  return session != null && session.version === SESSION_VERSION && session.discourse != null;
}

function isCurrent(session: UserSession | undefined, now: number): session is UserSession {
  return isCompatible(session) && (session.updatedAt ?? now) > now - SESSION_TTL_MS;
}

export function getSession(userId: string, now = Date.now()): UserSession {
  const existing = store.load(userId);
  if (isCurrent(existing, now)) return existing;

  // An expired conversation is condensed and carried forward, so the next one
  // can recall it ("what did we talk about?") or resume it.
  const carried: PriorConversation[] = [];
  let prefs: UserPrefs | undefined;
  if (isCompatible(existing)) {
    const expired: UserSession = existing;
    // Preferences outlive the conversation: nobody should have to turn audio on again every two hours.
    prefs = expired.prefs;
    const summary = summarizeConversation(expired);
    if (summary) carried.push(summary);
    carried.push(...(expired.discourse.prior ?? []));
  }
  const fresh = freshSession(now, carried, prefs);
  store.save(userId, fresh);
  return fresh;
}

export function updateSession(userId: string, changes: Partial<UserSession>, now = Date.now()): UserSession {
  const updated = { ...getSession(userId, now), ...changes, updatedAt: now };
  store.save(userId, updated);
  return updated;
}

export function updateDiscourse(userId: string, changes: Partial<Discourse>, now = Date.now()): UserSession {
  const session = getSession(userId, now);
  return updateSession(userId, { discourse: { ...session.discourse, ...changes } }, now);
}

export function clearSession(userId: string): void {
  store.delete(userId);
}

/** Remembers what was shown so later references and paging can resolve. */
export function rememberShown(discourse: Discourse, ids: readonly string[]): string[] {
  const merged = [...discourse.shownIds, ...ids.filter((id) => !discourse.shownIds.includes(id))];
  return merged.slice(-MAX_SHOWN_IDS);
}

export function pushTurn(discourse: Discourse, user: string, summary: string): TurnSummary[] {
  const safeUser = user.replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]").slice(0, 120);
  return [...discourse.turns, { user: safeUser, summary: summary.slice(0, 160) }].slice(-MAX_TURN_SUMMARIES);
}

export function pushHistory(discourse: Discourse, filters: Partial<PropertyFilters>): Discourse["history"] {
  return [...discourse.history, { focus: discourse.focus, filters }].slice(-MAX_HISTORY);
}
