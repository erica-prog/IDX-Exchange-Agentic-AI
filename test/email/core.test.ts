// The two-step email tool and its approval gate (ADR-0009; handbook Week 11 items 48 and 50).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { inlineAttachments, LOGO_CID, LOGO_PATH } from "../../src/email/assets.js";
import { draftEmail } from "../../src/email/draft.js";
import { contentHash, MemoryOutbox, useOutbox } from "../../src/email/outbox.js";
import { EmailNotApprovedError, sendApprovedEmail, useEmailTransport, type MailMessage } from "../../src/email/send.js";
import { approveAndSend, cancelDraft, createDraft, DAILY_DRAFT_LIMIT, limitReached, provesNotSent, purgeOutbox, sentInLastDay } from "../../src/email/workflow.js";

export class RecordingTransport {
  readonly sent: MailMessage[] = [];
  failWith: Error | null = null;

  async sendMail(message: MailMessage): Promise<unknown> {
    if (this.failWith) throw this.failWith;
    this.sent.push(message);
    return { accepted: [message.to] };
  }
}

let transport: RecordingTransport;
let store: MemoryOutbox;

const INPUT = { owner: "owner0000001", kind: "listing" as const, to: "pat@example.com", subject: "Selected listing details", html: "<p>Hello</p>", text: "Hello" };

describe("email: draft, approve, send", () => {
  beforeEach(() => {
    transport = new RecordingTransport();
    store = new MemoryOutbox();
    useEmailTransport(transport);
    useOutbox(store);
    process.env.EMAIL_USER = "sender@example.com";
  });

  test("IDX-EML-001 draftEmail alone never sends: it returns a pending draft and its module cannot reach a transport", async () => {
    const result = await draftEmail("pat@example.com", "Subject", "<p>Body</p>");
    assert.deepEqual(result, { draft: { to: "pat@example.com", subject: "Subject", body: "<p>Body</p>" }, status: "pending_approval" });
    const stored = await createDraft(INPUT, 1_000);
    assert.equal((await store.get(stored.draftId))?.status, "pending_approval");
    assert.equal(transport.sent.length, 0, "drafting and storing a draft sends nothing");
    const source = readFileSync(fileURLToPath(new URL("../../src/email/draft.ts", import.meta.url)), "utf8");
    assert.ok(!/^import /m.test(source), "the draft module imports nothing, so it is structurally unable to send");
  });

  test("IDX-EML-002 sendApprovedEmail refuses anything that is not an approved, claimed, unchanged draft", async () => {
    const { draftId, hash } = await createDraft(INPUT, 1_000);
    const row = (await store.get(draftId))!;
    await assert.rejects(sendApprovedEmail(row.draft), EmailNotApprovedError, "a bare draft");
    await assert.rejects(sendApprovedEmail({ ...row.draft, approval: { draftId: "em_missing", hash } } as never), /no such draft/);
    await assert.rejects(sendApprovedEmail({ ...row.draft, approval: { draftId, hash } } as never), /pending_approval, not approved for sending/);
    await store.transition(draftId, "pending_approval", "approved", 1_001);
    await assert.rejects(sendApprovedEmail({ ...row.draft, approval: { draftId, hash } } as never), /approved, not approved for sending/, "approved but not yet claimed");
    await store.transition(draftId, "approved", "sending", 1_002);
    await assert.rejects(sendApprovedEmail({ ...row.draft, to: "someone@else.example", approval: { draftId, hash } } as never), /changed after it was approved/);
    await assert.rejects(sendApprovedEmail({ ...row.draft, body: "<p>Edited</p>", approval: { draftId, hash } } as never), /changed after it was approved/);
    assert.equal(transport.sent.length, 0, "none of the refusals reached the transport");
    await sendApprovedEmail({ ...row.draft, approval: { draftId, hash } } as never);
    assert.deepEqual(transport.sent, [{ from: "sender@example.com", to: "pat@example.com", subject: "Selected listing details", html: "<p>Hello</p>", text: "Hello" }]);
  });

  test("IDX-EML-003 an approval sends once: the same sender and the content they saw, never a replay, another sender, or a changed draft", async () => {
    const { draftId, hash } = await createDraft(INPUT, 1_000);
    assert.equal(await approveAndSend(draftId, "someoneelse01", hash, 1_001), "not_owner");
    assert.equal(await approveAndSend(draftId, INPUT.owner, contentHash({ to: "x@example.com", subject: "s", body: "b" }), 1_001), "changed");
    assert.equal(await approveAndSend("em_missing", INPUT.owner, hash, 1_001), "not_found");
    assert.equal(transport.sent.length, 0);
    assert.equal(await approveAndSend(draftId, INPUT.owner, hash, 1_002), "sent");
    assert.equal(transport.sent.length, 1);
    assert.equal((await store.get(draftId))?.status, "sent");
    assert.equal(await approveAndSend(draftId, INPUT.owner, hash, 1_003), "already_sent", "a replayed approval");
    assert.equal(transport.sent.length, 1, "still one email");
    const cancelled = await createDraft(INPUT, 1_004);
    assert.equal(await cancelDraft(cancelled.draftId, "someoneelse01", 1_005), false);
    assert.equal(await cancelDraft(cancelled.draftId, INPUT.owner, 1_005), true);
    assert.equal(await approveAndSend(cancelled.draftId, INPUT.owner, cancelled.hash, 1_006), "cancelled");
    assert.equal(transport.sent.length, 1);
  });

  test("IDX-EML-004 two approvals at once and a provider refusal never produce two emails; nothing is retried; the failure log carries a code only", async () => {
    const first = await createDraft(INPUT, 1_000);
    const outcomes = await Promise.all([approveAndSend(first.draftId, INPUT.owner, first.hash, 1_001), approveAndSend(first.draftId, INPUT.owner, first.hash, 1_001)]);
    assert.deepEqual([...outcomes].sort(), ["in_progress", "sent"]);
    assert.equal(transport.sent.length, 1);

    const second = await createDraft(INPUT, 2_000);
    transport.failWith = Object.assign(new Error("550 mailbox pat@example.com unavailable"), { code: "EENVELOPE" });
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    try {
      assert.equal(await approveAndSend(second.draftId, INPUT.owner, second.hash, 2_001), "failed");
    } finally {
      console.error = original;
    }
    assert.deepEqual(logged, ["email: delivery failed (EENVELOPE)"]);
    assert.equal((await store.get(second.draftId))?.status, "failed");
    transport.failWith = null;
    assert.equal(await approveAndSend(second.draftId, INPUT.owner, second.hash, 2_002), "failed", "a failed draft cannot be re-triggered");
    assert.deepEqual(await purgeOutbox(2_003), { purged: 0 }, "the operator command purges; it never sends");
    assert.equal(transport.sent.length, 1, "the refused email was never sent later");
  });

  test("IDX-EML-005 the daily count sees only that sender's handed-over emails, and old rows are purged in bounded batches", async () => {
    const a = await createDraft(INPUT, 10_000);
    await createDraft(INPUT, 10_001);
    const other = await createDraft({ ...INPUT, owner: "someoneelse01" }, 10_002);
    await approveAndSend(a.draftId, INPUT.owner, a.hash, 10_003);
    await approveAndSend(other.draftId, "someoneelse01", other.hash, 10_004);
    assert.equal(await sentInLastDay(INPUT.owner, 10_005), 1);
    assert.equal(await sentInLastDay(INPUT.owner, 10_003 + 25 * 60 * 60 * 1000), 0);
    for (let i = 0; i < 60; i++) await createDraft(INPUT, 10_010 + i);
    const late = 10_000 + 31 * 24 * 60 * 60 * 1000;
    assert.equal(await store.purgeOlderThan(late), 50, "one statement removes at most 50 rows");
    assert.deepEqual(await purgeOutbox(late), { purged: 13 });
    assert.equal(store.rows.size, 0);
  });

  test("IDX-EML-020 a timeout after hand-over is reported as unconfirmed, never as 'nothing was sent', and is never retried", async () => {
    const { draftId, hash } = await createDraft(INPUT, 1_000);
    transport.failWith = Object.assign(new Error("Timeout"), { code: "ETIMEDOUT", command: "CONN" });
    const logged: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    try {
      assert.equal(await approveAndSend(draftId, INPUT.owner, hash, 1_001), "unconfirmed");
    } finally {
      console.error = original;
    }
    assert.deepEqual(logged, ["email: delivery unconfirmed (ETIMEDOUT)"]);
    assert.equal((await store.get(draftId))?.status, "sending", "the row keeps the unknown outcome");
    transport.failWith = null;
    assert.equal(await approveAndSend(draftId, INPUT.owner, hash, 1_002), "in_progress", "a second send does not try again");
    assert.equal(transport.sent.length, 0);
    assert.equal(await sentInLastDay(INPUT.owner, 1_003), 1, "an unknown outcome counts against the daily limit");
    // Which errors prove that nothing left: a rejection, or a failure before the message was handed over.
    assert.equal(provesNotSent({ code: "EAUTH" }), true);
    assert.equal(provesNotSent({ code: "ECONNREFUSED" }), true);
    assert.equal(provesNotSent({ code: "ETIMEDOUT", command: "CONN" }), false, "the library labels a timeout CONN even after the body was sent");
    assert.equal(provesNotSent({ code: "ECONNECTION", command: "CONN" }), false);
    assert.equal(provesNotSent({ responseCode: 550 }), true);
    assert.equal(provesNotSent({ code: "ETIMEDOUT", command: "DATA" }), false);
    assert.equal(provesNotSent({ code: "ESOCKET" }), false);
    assert.equal(provesNotSent(new Error("unknown")), false);
  });

  test("IDX-EML-021 the limits hold when an email is approved: per sender, for everyone together, and for drafts", async () => {
    const now = 50_000_000;
    const drafts = [];
    for (let i = 0; i < 4; i++) drafts.push(await createDraft(INPUT, now + i));
    for (const d of drafts.slice(0, 3)) assert.equal(await approveAndSend(d.draftId, INPUT.owner, d.hash, now + 10), "sent");
    assert.equal(await approveAndSend(drafts[3]!.draftId, INPUT.owner, drafts[3]!.hash, now + 11), "limit", "a draft prepared before the limit does not get around it");
    assert.equal(transport.sent.length, 3);
    assert.equal(await limitReached(INPUT.owner, now + 12), "sender");
    process.env.EMAIL_DAILY_TOTAL = "4";
    try {
      const b = await createDraft({ ...INPUT, owner: "someoneelse01" }, now + 13);
      assert.equal(await approveAndSend(b.draftId, "someoneelse01", b.hash, now + 14), "sent");
      const c = await createDraft({ ...INPUT, owner: "thirdsender01" }, now + 15);
      assert.equal(await limitReached("thirdsender01", now + 16), "total");
      assert.equal(await approveAndSend(c.draftId, "thirdsender01", c.hash, now + 16), "limit");
      assert.equal(transport.sent.length, 4);
    } finally {
      delete process.env.EMAIL_DAILY_TOTAL;
    }
    for (let i = 0; i < DAILY_DRAFT_LIMIT; i++) await createDraft({ ...INPUT, owner: "drafter000001" }, now + 20 + i);
    assert.equal(await limitReached("drafter000001", now + 100), "drafts");
  });
  test("IDX-EML-037 even a claimed legacy summary is refused before the mail transport is touched", async () => {
    const draft = { to: "pat@example.com", subject: "Legacy summary", body: "<p>Old answers</p>" };
    const hash = contentHash(draft);
    await store.create({ draftId: "legacy-claimed", owner: "owner0000001", kind: "summary", draft, hash, status: "sending", attempts: 1, createdAt: 1000, sentAt: null });
    await assert.rejects(sendApprovedEmail({ ...draft, approval: { draftId: "legacy-claimed", hash } } as Parameters<typeof sendApprovedEmail>[0]), /conversation-summary email has been removed/);
    assert.equal(transport.sent.length, 0);
  });

  test("IDX-EML-046 the logo travels inside the email as an inline attachment, only when the body refers to it, and approval still gates the send", async () => {
    const html = `<img src="cid:${LOGO_CID}" width="197" height="83" alt="IDX Exchange" />`;
    const { draftId, hash } = await createDraft({ ...INPUT, html }, 2_000);
    assert.equal(transport.sent.length, 0, "drafting attaches and sends nothing");
    assert.equal(await approveAndSend(draftId, INPUT.owner, hash, 2_001), "sent");
    assert.deepEqual(transport.sent[0]!.attachments, [{ filename: "idx-exchange-logo.png", path: LOGO_PATH, cid: LOGO_CID, contentType: "image/png", contentDisposition: "inline" }]);
    const png = readFileSync(LOGO_PATH);
    assert.ok(png.length > 1_000 && png.subarray(1, 4).toString() === "PNG", "the logo file is a real PNG");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [394, 166], "Figma's 2x export of the 197x83 logo");
    assert.deepEqual(inlineAttachments("<p>No images</p>"), []);
    // A changed body is still refused, attachment or not.
    const other = await createDraft({ ...INPUT, html }, 2_002);
    assert.equal(await approveAndSend(other.draftId, INPUT.owner, contentHash({ to: INPUT.to, subject: INPUT.subject, body: "<p>changed</p>" }), 2_003), "changed");
    assert.equal(transport.sent.length, 1);
  });
});
