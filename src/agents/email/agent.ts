// The email agent ("emailDraftAgent" in the registry, ADR-0009). It drafts a
// selected listings or a market report, shows a preview, and sends only
// when the person who asked says "send" to that preview. The address is
// asked for, read back, and confirmed first; it is kept for the conversation
// only and never logged.

import { getListingDetails, getListingsAsOf, type ActiveListing, type ListingDetails } from "../../data/listings.js";
import { getLastSales, isSoldHome, isSoldId, type LastSale } from "../../data/sold-homes.js";
import { listingAsk, marketAsk, type Channel, webHomeLink, webMarketLink, whatsappLink } from "../../config/channels.js";
import { renderListingEmail, renderMarketReport } from "../../email/templates.js";
import { approveAndSend, cancelDraft, createDraft, DAILY_EMAIL_LIMIT, limitReached, type EmailLimit } from "../../email/workflow.js";
import { type EmailState, type UserSession } from "../../memory/session.js";
import type { EmailAsk, Interpretation } from "../../nlu/interpretation.js";
import { closedAfterListing, formatDateLabel } from "../../presentation/property-cards.js";
import { provenanceFromFacts } from "../../presentation/market-facts.js";
import { computeMarketFacts, type MarketDeps } from "../market-analytics/agent.js";
import { type AgentReply } from "../property-search/agent.js";
import { withInlineHint, type InlineHint, type ReplyAction } from "../../presentation/follow-up.js";

export const CLOSING_THANKS = "Thank you for reaching out. I'm glad I could help. If you have more questions about homes or the California housing market, please don't hesitate to ask.";
export const DELIVERY_FAILED = "I couldn't send your email, so nothing was sent. You can try again in a little while.";
export const DELIVERY_UNCONFIRMED = "I couldn't confirm that your email was sent: the mail service didn't answer in time. Please check the inbox before asking for another.";
export const SEND_WORD = 'To email it, reply "send". To drop it, reply "cancel".';

/** UI formatting F5 (D179): a typed hint in an email reply; the web shows `web` (or nothing) and buttons instead. */
function hint(text: string, web?: string, actions: ReplyAction[] = []): Partial<AgentReply> {
  return { followUp: withInlineHint(undefined, { text, ...(web ? { web } : {}) }, actions) };
}
/** The preview's approval: two buttons, each good for this preview only. */
const SEND_HINT = () => hint(SEND_WORD, undefined, [{ label: "Send", message: "send", once: true }, { label: "Cancel", message: "cancel", once: true }]);
const OPEN_TO_EMAIL = "Open a home and choose Email me this listing to prepare one.";
const PREPARE_HINT = 'Say "email me listings #1 and #3" to prepare one.';
/** Homes one listing email may hold: a short list, not a search result. */
export const MAX_LISTING_EMAIL_HOMES = 5;

export interface EmailDeps {
  /** Hash of the sender: the only one who can approve what they asked for. */
  owner: string;
  now: number;
  /** Where the request came from: only a WhatsApp request gets an "Open chat" link (D69). */
  channel?: Channel;
  /** The homes on screen, so "include #1 and #3" resolves. */
  shown: ActiveListing[];
  asOf?: () => Promise<string | null>;
  market?: MarketDeps;
  /** The homes a listing email is about, as the orchestrator resolved them ("#2", addresses, the home just opened). */
  listings?: ActiveListing[];
  /** Addresses the person named that matched no home they were shown. */
  unmatched?: number;
  details?: (listingId: string) => Promise<ListingDetails | null>;
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
}

const ADDRESS = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

function allowedRecipient(address: string): boolean {
  const list = (process.env.EMAIL_ALLOWED_RECIPIENTS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return list.length === 0 || list.includes(address.toLowerCase());
}

function localDate(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function say(session: UserSession, text: string, summary: string, email: EmailState | undefined, extra: Partial<AgentReply> = {}): AgentReply {
  return { reply: text, summary, provenance: [], pendingQuestion: null, sessionChanges: { discourse: { ...session.discourse, email } }, ...extra };
}

const LIMIT_TEXT: Record<EmailLimit, string> = {
  sender: `I can send up to ${DAILY_EMAIL_LIMIT} emails a day, and that limit has been reached. Please try again tomorrow.`,
  total: "Email has reached its limit for today, so I can't send another one. Please try again tomorrow.",
  drafts: "I've prepared as many emails as I can for you today. Please try again tomorrow.",
};

/** No step open: the address and what is due are kept, the draft on screen is forgotten. */
function clearStep(state: EmailState): EmailState {
  return { ...state, stage: "idle", draftId: undefined, draftHash: undefined, redraft: undefined };
}

function what(state: Pick<EmailState, "kind" | "city" | "listingLabel" | "listingIds">): string {
  if (state.kind === "listing") return `the ${(state.listingIds?.length ?? 1) > 1 ? "listings" : "listing"} for ${state.listingLabel}`;
  return `the ${state.city} market report`;
}

function notSent(state: Pick<EmailState, "kind" | "city" | "listingLabel" | "listingIds">): string {
  const named = what(state);
  return `${named.charAt(0).toUpperCase()}${named.slice(1)} was not sent.`;
}

/**
 * A read-back or a preview that the next message did not answer is set aside: the draft can no longer be
 * approved, and a later "yes" or "send" finds nothing waiting. Returns the state to keep and what to tell the user.
 */
export async function setAsideEmailStep(state: EmailState, owner: string, now: number): Promise<{ email: EmailState; note: string; hint?: InlineHint & { actions: ReplyAction[] } } | null> {
  if (state.stage !== "preview" && state.stage !== "confirm_address") return null;
  // If this fails the draft is still unreachable: approving needs the id and hash the session is about to forget.
  if (state.draftId) await safely(() => cancelDraft(state.draftId!, owner, now));
  if (state.stage === "confirm_address" && state.confirmedTo) {
    // An address was confirmed earlier: the unanswered new one is dropped and the confirmed one stays.
    return { email: { ...clearStep(state), to: state.confirmedTo, confirmed: true }, note: "I haven't changed your email address: it is still the one you confirmed." };
  }
  if (state.stage === "confirm_address") {
    return { email: { ...clearStep(state), stage: "address", to: undefined, confirmed: false }, note: "I still need a confirmed email address before I can send anything. Type the address when you're ready." };
  }
  const ask = state.kind === "listing" ? 'Open it and say "email me this listing" to see it again.' : `Say "email me a market report for ${state.city}" to see it again.`;
  const note = state.kind === "listing" ? `I haven't sent the listing for ${state.listingLabel}. ${ask}` : `I haven't sent the ${state.city} market report. ${ask}`;
  // F5: the web shows the report's ask as a button, and the listing's as the detail view's own button.
  const hint: InlineHint & { actions: ReplyAction[] } = state.kind === "listing"
    ? { text: ask, web: "Open it and choose Email me this listing to see it again.", actions: [] }
    : { text: ask, actions: [{ label: `Email the ${state.city} report`, message: `email me a market report for ${state.city}` }] };
  return { email: clearStep(state), note, hint };
}

async function safely<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

async function previewReport(session: UserSession, state: EmailState, deps: EmailDeps, note = ""): Promise<AgentReply> {
  const city = state.city!;
  const limit = await limitReached(deps.owner, deps.now);
  if (limit) return say(session, `${note}${LIMIT_TEXT[limit]}`, "daily email limit reached", clearStep(state));
  const facts = await computeMarketFacts({ metrics: [], scope: { cities: [city] }, depth: "analysis" }, city, deps.market);
  const c = facts?.cities[0];
  if (!facts || !c || c.n === 0) {
    return say(session, `${note}I don't have closed sales for ${city}, so there is no market report to send.`, `no report for ${city}`, clearStep(state));
  }
  const links = { whatsapp: whatsappLink(marketAsk(city)), web: webMarketLink(city) };
  const email = renderMarketReport({ facts, provenance: provenanceFromFacts(facts), generatedOn: localDate(deps.now), links });
  if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
  const stored = await createDraft({ owner: deps.owner, kind: "report", to: state.to!, subject: email.subject, html: email.html, text: email.text }, deps.now);
  const median = c.metrics.median_price != null ? `, median sale price $${Math.round(c.metrics.median_price).toLocaleString("en-US")}` : "";
  const preview = [
    `${note}*Ready to send to ${state.to}*`,
    `Subject: ${email.subject}`,
    `Inside: the ${city} market report: ${c.n.toLocaleString("en-US")} closed sales${median}, data through ${formatDateLabel(facts.window.dataThrough) ?? facts.window.dataThrough} (sale prices, not asking prices), with buttons to carry on in WhatsApp or on the web.`,
    SEND_WORD,
  ].join("\n");
  return say(session, preview, `showed the ${city} market report email for approval`, { ...state, kind: "report", stage: "preview", draftId: stored.draftId, draftHash: stored.hash, redraft: undefined }, SEND_HINT());
}

async function previewListing(session: UserSession, state: EmailState, deps: EmailDeps, note = ""): Promise<AgentReply> {
  const limit = await limitReached(deps.owner, deps.now);
  if (limit) return say(session, `${note}${LIMIT_TEXT[limit]}`, "daily email limit reached", clearStep(state));
  const ids = state.listingIds ?? [];
  const found = (await Promise.all(ids.map((id) => (deps.details ?? getListingDetails)(id)))).filter((h): h is ListingDetails => h != null);
  if (!found.length) return say(session, `${note}${state.listingLabel} ${ids.length > 1 ? "are" : "is"} no longer in the listing feed, so there is no listing to send.`, "listing no longer active", clearStep(state));
  const [sales, asOf] = await Promise.all([safely(() => (deps.lastSales ?? getLastSales)(found.map((h) => h.listingId))), safely(deps.asOf ?? getListingsAsOf)]);
  const entries = found.map((h) => ({ home: h, lastSale: sales?.get(h.listingId) ?? null }));
  const home = found[0]!;
  // Both buttons start with the first home, whichever channel the request came from.
  const links = { whatsapp: whatsappLink(listingAsk(home)), web: webHomeLink(home.listingId) };
  const email = renderListingEmail({ homes: entries, asOf, generatedOn: localDate(deps.now), links });
  if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
  const stored = await createDraft({ owner: deps.owner, kind: "listing", to: state.to!, subject: email.subject, html: email.html, text: email.text }, deps.now);
  const lineFor = ({ home: h, lastSale }: { home: ListingDetails; lastSale: LastSale | null }) => {
    const facts = [h.beds != null ? `${h.beds} bd` : null, h.baths != null ? `${h.baths} ba` : null, h.sqft != null ? `${h.sqft.toLocaleString("en-US")} sq ft` : null].filter(Boolean).join(", ");
    const status = closedAfterListing(lastSale, h)
      ? `sold ${formatDateLabel(lastSale.closeDate) ?? lastSale.closeDate} for $${Math.round(lastSale.closePrice).toLocaleString("en-US")} (sale price); $${Math.round(h.price).toLocaleString("en-US")} is an old asking price`
      : `asking $${Math.round(h.price).toLocaleString("en-US")} (asking price)`;
    return `${status}${facts ? `, ${facts}` : ""}, MLS# ${h.displayId}`;
  };
  const missing = ids.length - found.length;
  const inside = entries.length === 1
    ? [`Inside: ${lineFor(entries[0]!)}, the listing feed date, the agent's description, and buttons to carry on in WhatsApp or on the web. No photos.`]
    : [`Inside: exactly these ${entries.length} homes, each with its status, facts, MLS number and the agent's description, the listing feed date, and buttons to carry on in WhatsApp or on the web. No photos.`, ...entries.map((e, i) => `${i + 1}. ${e.home.address || `MLS# ${e.home.displayId}`}, ${e.home.city}: ${lineFor(e)}`)];
  const preview = [
    `${note}*Ready to send to ${state.to}*`,
    `Subject: ${email.subject}`,
    ...inside,
    ...(missing > 0 ? [`${missing} of the homes is no longer in the listing feed and is left out.`] : []),
    SEND_WORD,
  ].join("\n");
  return say(session, preview, `showed the listing email for ${found.map((h) => h.listingId).join(",")} for approval`, { ...state, kind: "listing", stage: "preview", draftId: stored.draftId, draftHash: stored.hash, redraft: undefined }, SEND_HINT());
}

/** What happens once the address is known and confirmed. */
async function proceed(session: UserSession, state: EmailState, deps: EmailDeps, note = ""): Promise<AgentReply> {
  if (state.kind === "report") return previewReport(session, state, deps, note);
  if (state.kind === "listing") return previewListing(session, state, deps, note);
  return say(session, SUMMARY_EMAIL_REMOVED, "conversation-summary email unavailable", undefined, SUMMARY_HINT());
}

function takeAddress(session: UserSession, state: EmailState, ask: Pick<EmailAsk, "address" | "problem">, note = ""): AgentReply {
  const address = ask.address ?? "";
  const retry: EmailState = { ...state, stage: "address" };
  if (ask.problem === "spoken") {
    return say(session, `${note}I can't take an email address from a voice note or spelled out in words. Please type it, for example name@example.com.`, "asked for the address to be typed", retry);
  }
  if (ask.problem === "malformed" || !ADDRESS.test(address) || address.length > 254) {
    return say(session, `${note}That doesn't look like an email address. Please type it again, for example name@example.com.`, "asked for the address again", retry);
  }
  if (!allowedRecipient(address)) {
    return say(session, `${note}During this pilot I can only send to approved addresses, and that one isn't on the list. Nothing will be sent to it.`, "refused an address off the allowlist", { ...retry, to: undefined, confirmed: false });
  }
  const next: EmailState = { ...state, to: address, confirmed: false, stage: "confirm_address", redraft: state.stage === "preview" || state.redraft ? true : undefined };
  return say(session, `${note}I'll send ${what(state)} to ${address}. Is that address right?`, "read the address back for confirmation", next);
}

export const EMAIL_WHICH = 'What should I email? I can send a market report (say "email me a market report for Pasadena") or a listing (open the home, for example "#2", then say "email me this listing").';
export const SUMMARY_EMAIL_REMOVED = 'Conversation summaries by email are no longer available. I can email the listings you select (for example "email me listings #1 and #3") or a market report. Say "what did we talk about?" for a recap in this chat.';
const EMAIL_WHICH_HINT = 'I can send a market report (say "email me a market report for Pasadena") or a listing (open the home, for example "#2", then say "email me this listing").';
const SUMMARY_HINT = () => hint('I can email the listings you select (for example "email me listings #1 and #3") or a market report. Say "what did we talk about?" for a recap in this chat.', "I can email a listing you open or a market report.", [{ label: "Recap this chat", message: "what did we talk about?" }]);

export async function emailAgent(session: UserSession, interp: Interpretation, deps: EmailDeps): Promise<AgentReply> {
  const ask: EmailAsk = interp.email ?? { action: "request" };
  const state = session.discourse.email;

  // D76: "email me this" with nothing on screen to say what "this" is.
  if (ask.action === "clarify") {
    const aside = state ? await setAsideEmailStep(state, deps.owner, deps.now) : null;
    // F5 review: the set-aside note's own typed ask is replaced on the web too, and its button (the email set aside)
    // stands in for the example report button.
    const which = hint(EMAIL_WHICH_HINT, "A market report for a city, or a listing: open a home and choose Email me this listing.", aside?.hint?.actions.length ? [] : [{ label: "Email a Pasadena market report", message: "email me a market report for Pasadena" }]);
    const followUp = aside?.hint ? withInlineHint(which.followUp, { text: aside.hint.text, ...(aside.hint.web ? { web: aside.hint.web } : {}) }, aside.hint.actions) : which.followUp;
    return say(session, `${aside?.note ? `${aside.note} ` : ""}${EMAIL_WHICH}`, "asked what to email", aside?.email ?? state, { followUp });
  }

  if (ask.action === "unsupported" || (!ask.kind && ask.action === "request")) {
    const aside = state ? await setAsideEmailStep(state, deps.owner, deps.now) : null;
    return say(session, SUMMARY_EMAIL_REMOVED, "conversation-summary email unavailable", aside?.email ?? state, SUMMARY_HINT());
  }

  if (state?.kind === "summary") return say(session, SUMMARY_EMAIL_REMOVED, "conversation-summary email unavailable", undefined, SUMMARY_HINT());

  switch (ask.action) {
    case "request": {
      const kind = ask.kind!;
      const limit = await limitReached(deps.owner, deps.now);
      if (limit) return say(session, LIMIT_TEXT[limit], "daily email limit reached", state);
      // A draft on screen is not what the user is asking about any more.
      let note = "";
      if (state?.stage === "preview") {
        if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
        note = `${notSent(state)} `;
      }
      const kept = state ? clearStep(state) : undefined;
      // The city comes from this message or the market on screen, never from an earlier report.
      const city = ask.city;
      if (kind === "report" && !city) return say(session, `${note}Which California city should the market report cover? For example "email me a market report for Pasadena".`, "asked which city the report covers", kept, hint('For example "email me a market report for Pasadena".', undefined, [{ label: "Pasadena", message: "email me a market report for Pasadena" }]));
      const picked = kind === "listing" ? (deps.listings ?? []) : [];
      // Closed-sale records (from a sold search) have no listing to send; listings that later sold are kept and labelled.
      const homes = picked.filter((h) => !isSoldHome(h) && !isSoldId(h.listingId)).slice(0, MAX_LISTING_EMAIL_HOMES);
      const skipped = picked.length - homes.length;
      if (kind === "listing" && !homes.length) {
        return say(
          session,
          picked.length
            ? `${note}${picked.length === 1 ? `${picked[0]!.address || "That home"}, ${picked[0]!.city} is a closed sale, not a listing` : "Those are closed sales, not listings"}, so there is no listing to email.`
            : `${note}Which home should I email? Open one first ("#2"), or name it by its address, then say "email me this listing".`,
          picked.length ? "the homes are closed sales" : "asked which home to email",
          kept,
          picked.length ? {} : hint('Open one first ("#2"), or name it by its address, then say "email me this listing".', "Open one and choose Email me this listing, or name it by its address."),
        );
      }
      if (deps.unmatched) note += `I couldn't match ${deps.unmatched === 1 ? "one of the addresses" : `${deps.unmatched} of the addresses`} you named to a home I've shown, so ${deps.unmatched === 1 ? "it is" : "they are"} not included. `;
      if (skipped) note += `${skipped === 1 ? "One home is a closed sale, not a listing, and is" : `${skipped} homes are closed sales or past the limit and are`} left out. `;
      const label = (h: ActiveListing) => `${h.address || `MLS# ${h.displayId}`}, ${h.city}`;
      const next: EmailState = {
        ...(kept ?? {}),
        kind,
        stage: "address",
        ...(kind === "report" ? { city } : {}),
        ...(kind === "listing" ? { listingIds: homes.map((h) => h.listingId), listingLabel: homes.length === 1 ? label(homes[0]!) : `${homes.slice(0, -1).map(label).join(", ")} and ${label(homes.at(-1)!)}` } : {}),
      };
      // An address given earlier and never confirmed is read back again, not silently trusted.
      const address = ask.address ?? (next.to && !next.confirmed ? next.to : undefined);
      if (address) return takeAddress(session, next, { address }, note);
      if (next.to && next.confirmed) return proceed(session, next, deps, note);
      return say(session, `${note}Sure. What email address should I use?`, `asked for an email address for ${what(next)}`, next);
    }
    case "address":
      if (!state) return say(session, 'Say "email me listings #1 and #3" first, and I\'ll ask for the address.', "an address with nothing to send", state, hint('Say "email me listings #1 and #3" first, and I\'ll ask for the address.', "Open a home and choose Email me this listing first, and I'll ask for the address."));
      return takeAddress(session, state, ask);
    case "confirm_yes":
      if (!state?.to) return say(session, "What email address should I use?", "asked for the address", state ? { ...state, stage: "address" } : state);
      return proceed(session, { ...state, confirmed: true, confirmedTo: state.to }, deps);
    case "confirm_no":
      if (!state) return say(session, "Okay.", "nothing to confirm", state);
      return say(session, "No problem. What email address should I use?", "asked for the address again", { ...state, to: undefined, confirmed: false, stage: "address" });
    case "close": {
      if (!state) return say(session, CLOSING_THANKS, "said goodbye", state, { endsConversation: true });
      // A goodbye approves nothing: whatever was waiting is dropped, and the user is told so.
      let note = "";
      let current = state;
      if (state.stage === "preview") {
        if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
        note = `${notSent(state)} `;
        current = clearStep(state);
      } else if (state.stage === "address" || state.stage === "confirm_address") {
        if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
        note = "No email was sent, because the address wasn't confirmed. ";
        current = { ...clearStep(state), confirmed: false };
      }
      return say(session, `${note}${CLOSING_THANKS}`, "said goodbye", current, { endsConversation: true });
    }
    case "nudge":
      if (state?.stage !== "preview") return say(session, `There's no email waiting to be sent. ${PREPARE_HINT}`, "nothing to send", state, hint(PREPARE_HINT, OPEN_TO_EMAIL));
      return say(session, SEND_WORD, "asked for the word send", state, hint(SEND_WORD, "Send the email or drop it with the buttons below.", [{ label: "Send", message: "send", once: true }, { label: "Cancel", message: "cancel", once: true }]));
    case "cancel": {
      const open = state && state.stage !== "idle";
      if (!state || !open) return say(session, "There's no email being prepared, so nothing will be sent.", "nothing to cancel", state);
      if (state.draftId) await cancelDraft(state.draftId, deps.owner, deps.now);
      return say(session, 'Okay, nothing was sent. Ask me anything else, or say "bye" when you\'re done.', "cancelled the email", clearStep(state), hint('Ask me anything else, or say "bye" when you\'re done.', "Ask me anything else."));
    }

    case "send": {
      if (!state?.draftId || !state.draftHash || state.stage !== "preview") return say(session, `There's no email waiting to be sent. ${PREPARE_HINT}`, "nothing to send", state, hint(PREPARE_HINT, OPEN_TO_EMAIL));
      const outcome = await approveAndSend(state.draftId, deps.owner, state.draftHash, deps.now);
      const idle = clearStep(state);
      switch (outcome) {
        case "sent":
          if (state.kind === "listing") return say(session, `${what(state).charAt(0).toUpperCase()}${what(state).slice(1)} ${(state.listingIds?.length ?? 1) > 1 ? "were" : "was"} accepted for delivery to your confirmed email address.`, `sent the listing email for ${(state.listingIds ?? []).join(",")}`, idle);
          return say(session, `Your ${state.city} market report is on its way to your confirmed email address.`, `sent the ${state.city} market report`, idle);
        case "failed":
          return say(session, DELIVERY_FAILED, "email delivery failed", idle);
        case "unconfirmed":
          return say(session, DELIVERY_UNCONFIRMED, "email delivery could not be confirmed", idle);
        case "in_progress":
          return say(session, "That email was already approved and handed off for sending, so I won't send it again. If it doesn't arrive, ask for a new one.", "the email was already being sent", idle);
        case "already_sent":
          return say(session, "That email was already sent; I won't send it twice.", "the email was already sent", idle);
        case "limit":
          return say(session, `${LIMIT_TEXT[(await limitReached(deps.owner, deps.now, false)) ?? "sender"]} Nothing was sent.`, "daily email limit reached", idle);
        default:
          {
            const again = state.kind === "listing" ? "email me this listing" : `email me a market report for ${state.city}`;
            return say(session, `That draft is no longer current, so nothing was sent. Say "${again}" to prepare a new one.`, "the draft was not current", idle, hint(`Say "${again}" to prepare a new one.`, undefined, [{ label: "Prepare a new one", message: again }]));
          }
      }
    }
    default:
      return say(session, "Sure. What email address should I use?", "asked for an email address", state);
  }
}
