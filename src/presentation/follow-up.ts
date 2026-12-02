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
}

export function followUp(text: string, actions: ReplyAction[] = []): FollowUp {
  return { text, actions };
}
