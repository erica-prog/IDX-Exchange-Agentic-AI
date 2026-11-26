// The outbox: every email is a row that moves pending_approval -> approved ->
// sending -> sent | failed (or cancelled). The draft id is the idempotency
// key and each move is conditional on the state before it, so a duplicate
// "send", a retry, or a crash between steps cannot produce a second email
// (D40-A). Nothing is ever retried: a row left in `sending` means the
// outcome is unknown (a timeout, or a crash mid-send) and it stays that way.
// Rows hold the recipient and both bodies because sending needs them; they
// are purged after 30 days and never copied into a log.

import { createHash, randomBytes } from "node:crypto";

import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";

import { getPool } from "../data/db.js";
import type { EmailDraft } from "./draft.js";

// "summary" remains readable only so pre-removal rows can be refused.
export type EmailKind = "summary" | "report" | "listing";
export type OutboxStatus = "pending_approval" | "approved" | "sending" | "sent" | "failed" | "cancelled";

export interface OutboxRow {
  draftId: string;
  /** Hash of the sender who asked for the email; only they can approve it. */
  owner: string;
  kind: EmailKind;
  draft: EmailDraft;
  hash: string;
  status: OutboxStatus;
  attempts: number;
  createdAt: number;
  sentAt: number | null;
}

export const OUTBOX_RETENTION_DAYS = 30;
/** Rows one purge statement may delete. */
export const PURGE_BATCH = 50;

export function contentHash(draft: EmailDraft): string {
  return createHash("sha256").update(JSON.stringify([draft.to, draft.subject, draft.body, draft.text ?? ""])).digest("hex");
}

export function newDraftId(): string {
  return `em_${randomBytes(6).toString("hex")}`;
}

export interface OutboxStore {
  create(row: OutboxRow): Promise<void>;
  get(draftId: string): Promise<OutboxRow | null>;
  /** Moves the row from one status to another only if it is still in `from`; true when it moved. */
  transition(draftId: string, from: OutboxStatus, to: OutboxStatus, now: number, extra?: { attempt?: boolean; error?: string }): Promise<boolean>;
  /**
   * Emails handed to the provider since `since`: sent, or still `sending` (outcome unknown, counted to be safe).
   * For one sender, or for everyone when `owner` is null (the daily limits).
   */
  countSentSince(owner: string | null, since: number): Promise<number>;
  /** Drafts this sender had prepared since `since`, whatever became of them. */
  countCreatedSince(owner: string, since: number): Promise<number>;
  /** Deletes at most PURGE_BATCH rows created before `cutoff`; returns how many. */
  purgeOlderThan(cutoff: number): Promise<number>;
}

export class MemoryOutbox implements OutboxStore {
  readonly rows = new Map<string, OutboxRow & { error?: string; updatedAt?: number }>();

  async create(row: OutboxRow): Promise<void> {
    this.rows.set(row.draftId, { ...row, draft: { ...row.draft } });
  }

  async get(draftId: string): Promise<OutboxRow | null> {
    const row = this.rows.get(draftId);
    return row ? { ...row, draft: { ...row.draft } } : null;
  }

  async transition(draftId: string, from: OutboxStatus, to: OutboxStatus, now: number, extra: { attempt?: boolean; error?: string } = {}): Promise<boolean> {
    const row = this.rows.get(draftId);
    if (!row || row.status !== from) return false;
    row.status = to;
    if (extra.attempt) row.attempts += 1;
    if (extra.error) row.error = extra.error;
    row.updatedAt = now;
    if (to === "sent") row.sentAt = now;
    return true;
  }

  async countSentSince(owner: string | null, since: number): Promise<number> {
    return [...this.rows.values()].filter((r) => (owner === null || r.owner === owner) && ((r.status === "sent" && (r.sentAt ?? 0) >= since) || (r.status === "sending" && r.createdAt >= since))).length;
  }

  async countCreatedSince(owner: string, since: number): Promise<number> {
    return [...this.rows.values()].filter((r) => r.owner === owner && r.createdAt >= since).length;
  }

  async purgeOlderThan(cutoff: number): Promise<number> {
    let removed = 0;
    for (const [id, row] of this.rows) {
      if (removed >= PURGE_BATCH) break;
      if (row.createdAt < cutoff) {
        this.rows.delete(id);
        removed++;
      }
    }
    return removed;
  }
}

export const OUTBOX_DDL = `
CREATE TABLE IF NOT EXISTS email_outbox (
  draft_id VARCHAR(24) NOT NULL,
  owner CHAR(12) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  recipient VARCHAR(254) NOT NULL,
  subject VARCHAR(255) NOT NULL,
  body MEDIUMTEXT NOT NULL,
  body_text MEDIUMTEXT NULL,
  content_hash CHAR(64) NOT NULL,
  status ENUM('pending_approval','approved','sending','sent','failed','cancelled') NOT NULL,
  attempts TINYINT NOT NULL DEFAULT 0,
  last_error VARCHAR(64) NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  sent_at BIGINT NULL,
  PRIMARY KEY (draft_id),
  KEY idx_owner_sent (owner, status, sent_at),
  KEY idx_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

interface OutboxRecord extends RowDataPacket {
  draft_id: string;
  owner: string;
  kind: string;
  recipient: string;
  subject: string;
  body: string;
  body_text: string | null;
  content_hash: string;
  status: OutboxStatus;
  attempts: number;
  created_at: number;
  sent_at: number | null;
}

function toRow(r: OutboxRecord): OutboxRow {
  return {
    draftId: r.draft_id,
    owner: r.owner,
    kind: r.kind === "report" || r.kind === "listing" ? r.kind : "summary",
    draft: { to: r.recipient, subject: r.subject, body: r.body, ...(r.body_text ? { text: r.body_text } : {}) },
    hash: r.content_hash,
    status: r.status,
    attempts: Number(r.attempts),
    createdAt: Number(r.created_at),
    sentAt: r.sent_at == null ? null : Number(r.sent_at),
  };
}

const COLUMNS = "draft_id, owner, kind, recipient, subject, body, body_text, content_hash, status, attempts, created_at, sent_at";

/** The MySQL outbox. Every statement is parameterized and touches one row, or at most 50. */
export class MySqlOutbox implements OutboxStore {
  private ready: Promise<unknown> | null = null;

  private async ensure(): Promise<void> {
    this.ready ??= getPool().query(OUTBOX_DDL);
    await this.ready;
  }

  async create(row: OutboxRow): Promise<void> {
    await this.ensure();
    await getPool().execute(
      `INSERT INTO email_outbox (${COLUMNS}, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [row.draftId, row.owner, row.kind, row.draft.to, row.draft.subject.slice(0, 255), row.draft.body, row.draft.text ?? null, row.hash, row.status, row.attempts, row.createdAt, row.sentAt, row.createdAt],
    );
  }

  async get(draftId: string): Promise<OutboxRow | null> {
    await this.ensure();
    const [rows] = await getPool().execute<OutboxRecord[]>(`SELECT ${COLUMNS} FROM email_outbox WHERE draft_id = ? LIMIT 1`, [draftId]);
    return rows[0] ? toRow(rows[0]) : null;
  }

  async transition(draftId: string, from: OutboxStatus, to: OutboxStatus, now: number, extra: { attempt?: boolean; error?: string } = {}): Promise<boolean> {
    await this.ensure();
    const [result] = await getPool().execute<ResultSetHeader>(
      "UPDATE email_outbox SET status = ?, updated_at = ?, attempts = attempts + ?, last_error = ?, sent_at = IF(? = 'sent', ?, sent_at) WHERE draft_id = ? AND status = ?",
      [to, now, extra.attempt ? 1 : 0, extra.error?.slice(0, 64) ?? null, to, now, draftId, from],
    );
    return result.affectedRows === 1;
  }

  async countSentSince(owner: string | null, since: number): Promise<number> {
    await this.ensure();
    const handed = "((status = 'sent' AND sent_at >= ?) OR (status = 'sending' AND created_at >= ?))";
    const [rows] = owner === null
      ? await getPool().execute<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM email_outbox WHERE ${handed}`, [since, since])
      : await getPool().execute<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM email_outbox WHERE owner = ? AND ${handed}`, [owner, since, since]);
    return Number(rows[0]?.n ?? 0);
  }

  async countCreatedSince(owner: string, since: number): Promise<number> {
    await this.ensure();
    const [rows] = await getPool().execute<RowDataPacket[]>("SELECT COUNT(*) AS n FROM email_outbox WHERE owner = ? AND created_at >= ?", [owner, since]);
    return Number(rows[0]?.n ?? 0);
  }

  async purgeOlderThan(cutoff: number): Promise<number> {
    await this.ensure();
    const [result] = await getPool().query<ResultSetHeader>("DELETE FROM email_outbox WHERE created_at < ? ORDER BY created_at LIMIT ?", [cutoff, PURGE_BATCH]);
    return result.affectedRows;
  }
}

let store: OutboxStore | null = null;

export function useOutbox(next: OutboxStore | null): void {
  store = next;
}

export function outbox(): OutboxStore {
  store ??= new MySqlOutbox();
  return store;
}
