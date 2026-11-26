// STEP 1 of the two-step email tool: a draft, never a send. This module has
// no transport and imports none, so nothing reachable from `draftEmail` can
// put a message on the wire, whatever calls it (ADR-0009, D37-A).

export interface EmailDraft {
  to: string;
  subject: string;
  /** The HTML body. */
  body: string;
  /** The plain-text alternative, when one was rendered. */
  text?: string;
}

export interface DraftResult {
  draft: EmailDraft;
  status: "pending_approval";
}

// STEP 1: Draft — never send without approval
export async function draftEmail(to: string, subject: string, body: string): Promise<DraftResult> {
  return { draft: { to, subject, body }, status: "pending_approval" };
}
