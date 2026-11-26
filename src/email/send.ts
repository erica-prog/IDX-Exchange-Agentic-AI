// STEP 2 of the two-step email tool: the only code that can send. It sends
// one thing: a draft the outbox shows as approved and claimed for sending,
// whose content still matches what was approved. Handing it any other draft
// throws before the transport is touched (ADR-0009, D37-A).

import "../config/env.js";

import nodemailer from "nodemailer";

import { inlineAttachments, type InlineAttachment } from "./assets.js";
import { contentHash, outbox } from "./outbox.js";
import type { EmailDraft } from "./draft.js";

export interface MailMessage {
  from: string | undefined;
  to: string;
  subject: string;
  html: string;
  text?: string;
  /** Images the HTML refers to by content ID (the logo, D68). */
  attachments?: InlineAttachment[];
}

export interface MailTransport {
  sendMail(message: MailMessage): Promise<unknown>;
}

let transport: MailTransport | null = null;

/** Tests install a recording transport; production builds the Gmail one on first use. */
export function useEmailTransport(next: MailTransport | null): void {
  transport = next;
}

function transporter(): MailTransport {
  transport ??= nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASSWORD },
    // A turn must not hang on the mail service (D40): connect, greet, and each socket wait are bounded.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transport;
}

export class EmailNotApprovedError extends Error {
  constructor(reason: string) {
    super(`email not approved: ${reason}`);
    this.name = "EmailNotApprovedError";
  }
}

/** A draft as the approval step hands it over: the draft plus proof of which approval it carries. */
export interface ApprovedEmailDraft extends EmailDraft {
  approval: { draftId: string; hash: string };
}

// STEP 2: Send only after explicit human confirmation
export async function sendApprovedEmail(draft: EmailDraft): Promise<void> {
  const approval = (draft as Partial<ApprovedEmailDraft>).approval;
  if (!approval) throw new EmailNotApprovedError("the draft carries no approval");
  const row = await outbox().get(approval.draftId);
  if (!row) throw new EmailNotApprovedError("no such draft");
  if (row.kind === "summary") throw new EmailNotApprovedError("conversation-summary email has been removed");
  if (row.status !== "sending") throw new EmailNotApprovedError(`the draft is ${row.status}, not approved for sending`);
  const { approval: _approval, ...content } = draft as ApprovedEmailDraft;
  void _approval;
  if (row.hash !== approval.hash || contentHash(content) !== row.hash) throw new EmailNotApprovedError("the draft changed after it was approved");
  const attachments = inlineAttachments(draft.body);
  await transporter().sendMail({ from: process.env.EMAIL_USER, to: draft.to, subject: draft.subject, html: draft.body, ...(draft.text ? { text: draft.text } : {}), ...(attachments.length ? { attachments } : {}) });
}
