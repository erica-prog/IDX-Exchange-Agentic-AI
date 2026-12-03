// What a reply invites next (plan chat-ux-refresh, D139). An agent returns its follow-up hint apart from the
// answer: WhatsApp shows the hint as one closing line, the web chat shows the actions as buttons and leaves
// the line out, so no answer body carries typed-command instructions on a surface that has buttons.

/** A button: its label, and the message it sends as the next turn. */
export interface ReplyAction {
  label: string;
  message: string;
}

export interface FollowUp {
  /** The closing line for a text channel, e.g. 'Say "tell me more" for the full passage.' */
  text: string;
  /** The same invitations as buttons. Empty when the web already shows them another way (the source disclosure). */
  actions: ReplyAction[];
  /** What the web shows in place of the line when a button cannot carry the invitation (a plain sentence, no "Say"). */
  web?: string;
}

export function followUp(text: string, actions: ReplyAction[] = [], web?: string): FollowUp {
  return { text, actions, ...(web ? { web } : {}) };
}

/** One closing line from two (a search and a market answer in one reply): both invitations, buttons from both. */
export function mergeFollowUps(...parts: Array<FollowUp | undefined>): FollowUp | undefined {
  const present = parts.filter((p): p is FollowUp => Boolean(p));
  if (!present.length) return undefined;
  const web = present.map((p) => p.web).filter(Boolean).join(" ");
  return { text: present.map((p) => p.text).join(" "), actions: present.flatMap((p) => p.actions), ...(web ? { web } : {}) };
}
