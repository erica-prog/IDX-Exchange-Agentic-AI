// Draft, approve, send: the three moves around the two handbook functions.
// `createDraft` stores what `draftEmail` returned; `approveAndSend` is the
// explicit re-submission of that draft by the person who asked for it, and
// the only caller of `sendApprovedEmail`. Nothing here retries a send.

import { draftEmail } from "./draft.js";
import { contentHash, newDraftId, outbox, OUTBOX_RETENTION_DAYS, type EmailKind } from "./outbox.js";
import { sendApprovedEmail, type ApprovedEmailDraft } from "./send.js";

/** Emails one sender may have sent in a day. */
export const DAILY_EMAIL_LIMIT = 3;
/** Drafts one sender may prepare in a day (every preview is a stored draft). */
export const DAILY_DRAFT_LIMIT = 20;
const DEFAULT_DAILY_TOTAL = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Emails all senders together may have sent in a day (`EMAIL_DAILY_TOTAL`, default 20). */
export function dailyTotalLimit(): number {
  const configured = Number(process.env.EMAIL_DAILY_TOTAL);
  return Number.isInteger(configured) && configured >= 1 && configured <= 500 ? configured : DEFAULT_DAILY_TOTAL;
}

export type EmailLimit = "sender" | "total" | "drafts";

/** Which daily limit, if any, stops this sender now. Checked when an email is asked for and again when it is approved. */
export async function limitReached(owner: string, now = Date.now(), includeDrafts = true): Promise<EmailLimit | null> {
  const since = now - DAY_MS;
  if ((await outbox().countSentSince(owner, since)) >= DAILY_EMAIL_LIMIT) return "sender";
  if ((await outbox().countSentSince(null, since)) >= dailyTotalLimit()) return "total";
  if (includeDrafts && (await outbox().countCreatedSince(owner, since)) >= DAILY_DRAFT_LIMIT) return "drafts";
  return null;
}

export interface NewDraft {
  owner: string;
  kind: Exclude<EmailKind, "summary">;
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface StoredDraft {
  draftId: string;
  hash: string;
}

export async function createDraft(input: NewDraft, now = Date.now()): Promise<StoredDraft> {
  if (input.kind !== "listing" && input.kind !== "report") throw new Error("Unsupported email kind");
  const { draft, status } = await draftEmail(input.to, input.subject, input.html);
  const full = { ...draft, text: input.text };
  const hash = contentHash(full);
  const draftId = newDraftId();
  await outbox().create({ draftId, owner: input.owner, kind: input.kind, draft: full, hash, status, attempts: 0, createdAt: now, sentAt: null });
  // Old rows leave as new ones arrive, one bounded batch at a time; the operator command clears a backlog.
  await outbox().purgeOlderThan(now - OUTBOX_RETENTION_DAYS * DAY_MS).catch(() => 0);
  return { draftId, hash };
}

/**
 * `failed`: the provider refused it or was never reached, so nothing was sent. `unconfirmed`: it was handed over
 * and no answer came back, so it may or may not arrive. `in_progress`: another approval of the same draft is
 * sending it, or was interrupted while doing so.
 */
export type SendOutcome = "sent" | "failed" | "unconfirmed" | "already_sent" | "not_found" | "not_owner" | "changed" | "cancelled" | "in_progress" | "limit";

function errorCode(error: unknown): string {
  const e = error as { code?: unknown; responseCode?: unknown; name?: unknown };
  return String(e?.code ?? e?.responseCode ?? e?.name ?? "error").slice(0, 40);
}

// Codes that can only arise before a connection exists or before the message is handed over.
const REFUSED_CODES = new Set(["EAUTH", "EENVELOPE", "EDNS", "ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ENETUNREACH", "EAI_AGAIN"]);

/**
 * True when the error proves nothing was sent: our own approval check refused, the provider answered with a
 * rejection, or the failure can only have come before the message was handed over. Anything else is unknown.
 * A timeout, a socket error, or a dropped connection is never proof: the mail library reports them the same
 * way (command "CONN") whether they happen while connecting or after the message body went out.
 */
export function provesNotSent(error: unknown): boolean {
  const e = error as { name?: unknown; code?: unknown; responseCode?: unknown; command?: unknown };
  if (e?.name === "EmailNotApprovedError") return true;
  if (typeof e?.responseCode === "number" && e.responseCode >= 400) return true;
  if (typeof e?.code === "string" && REFUSED_CODES.has(e.code)) return true;
  return typeof e?.command === "string" && /^(?:EHLO|HELO|STARTTLS|AUTH|MAIL FROM|RCPT TO)/i.test(e.command);
}

/**
 * The approval. `owner` must be the sender who asked for the draft and `hash`
 * the content they were shown; each succeeds once. Never throws for a delivery
 * failure: the row records what happened and the caller tells the user.
 */
export async function approveAndSend(draftId: string, owner: string, hash: string, now = Date.now()): Promise<SendOutcome> {
  const row = await outbox().get(draftId);
  if (!row) return "not_found";
  if (row.owner !== owner) return "not_owner";
  if (row.kind === "summary") {
    await cancelDraft(draftId, owner, now);
    return "cancelled";
  }
  if (row.status === "sent") return "already_sent";
  if (row.status === "cancelled") return "cancelled";
  if (row.status === "approved" || row.status === "sending") return "in_progress";
  if (row.status === "failed") return "failed";
  if (row.hash !== hash) return "changed";
  // The limits again: a draft prepared earlier does not get around them.
  if (await limitReached(owner, now, false)) return "limit";
  if (!(await outbox().transition(draftId, "pending_approval", "approved", now))) return "in_progress";
  // Claiming the row is what makes a second "send", in this process or another, do nothing.
  if (!(await outbox().transition(draftId, "approved", "sending", now, { attempt: true }))) return "in_progress";
  const claimed = await outbox().get(draftId);
  if (!claimed) return "not_found";
  try {
    const approved: ApprovedEmailDraft = { ...claimed.draft, approval: { draftId, hash: claimed.hash } };
    await sendApprovedEmail(approved);
  } catch (error) {
    const code = errorCode(error);
    const refused = provesNotSent(error);
    // A code only: the provider's message can quote the recipient.
    console.error(`email: delivery ${refused ? "failed" : "unconfirmed"} (${code})`);
    if (refused) {
      await outbox().transition(draftId, "sending", "failed", now, { error: code }).catch(() => false);
      return "failed";
    }
    // The row stays in `sending`: outcome unknown, never retried, counted against the limits.
    await outbox().transition(draftId, "sending", "sending", now, { error: `unconfirmed:${code}` }).catch(() => false);
    return "unconfirmed";
  }
  // The provider accepted it. If recording that fails, the email is still sent: say so, and leave the row as it is.
  try {
    await outbox().transition(draftId, "sending", "sent", now);
  } catch (error) {
    console.error(`email: sent, but the outbox was not updated (${errorCode(error)})`);
  }
  return "sent";
}

export async function cancelDraft(draftId: string, owner: string, now = Date.now()): Promise<boolean> {
  const row = await outbox().get(draftId);
  if (!row || row.owner !== owner) return false;
  return outbox().transition(draftId, "pending_approval", "cancelled", now);
}

export async function sentInLastDay(owner: string, now = Date.now()): Promise<number> {
  return outbox().countSentSince(owner, now - DAY_MS);
}

/** The operator's purge (`npm run email:flush`): removes outbox rows older than 30 days, in bounded batches. It sends nothing. */
export async function purgeOutbox(now = Date.now(), maxBatches = 200): Promise<{ purged: number }> {
  const cutoff = now - OUTBOX_RETENTION_DAYS * DAY_MS;
  let purged = 0;
  for (let i = 0; i < maxBatches; i++) {
    const removed = await outbox().purgeOlderThan(cutoff);
    purged += removed;
    if (removed === 0) break;
  }
  return { purged };
}
