import type { HomeAskAction, PageAction } from "./result-page.js";

// What a reply invites next (plan chat-ux-refresh, D139). An agent returns its follow-up hint apart from the
// answer: WhatsApp shows the hint as one closing line, the web chat shows the actions as buttons and leaves
// the line out, so no answer body carries typed-command instructions on a surface that has buttons.

/** A button: its label, and the message it sends as the next turn. */
export interface ReplyAction {
  label: string;
  message: string;
  /** The message only means this when it answers this reply (a bare "yes" to its question): the web hides the button
   * once a newer reply exists, so an old one can never confirm a different question. */
  once?: true;
  /**
   * F5 (D179): the button stands for a card's ask on the page the home was shown on ("Sales like 320 Bronze"); or, on
   * one home's details (Issues-3 D198), the ask bound to that home by its ID.
   */
  resultAction?: PageAction | HomeAskAction;
}

export interface FollowUp {
  /** The closing line for a text channel, e.g. 'Say "tell me more" for the full passage.' */
  text: string;
  /** The same invitations as buttons. Empty when the web already shows them another way (the source disclosure). */
  actions: ReplyAction[];
  /** What the web shows in place of the line when a button cannot carry the invitation (a plain sentence, no "Say"). */
  web?: string;
  /** The line already sits inside the reply, before its source line (UI formatting D178: WhatsApp keeps its order), so
   * it is not appended again; the web still takes it out of the text, buttons replacing it. */
  inReply?: true;
  /** UI formatting F5 (D179): typed hints inside the reply's own text (a question's "or say "show me"…" sentence) that
   * the web replaces where they stand, by the plain sentence or by nothing; WhatsApp keeps them as written. */
  replace?: InlineHint[];
}

/** A typed hint inside a reply, and what the web says in its place (nothing when the buttons carry it). */
export interface InlineHint {
  text: string;
  web?: string;
}

export function followUp(text: string, actions: ReplyAction[] = [], web?: string, extra: Pick<FollowUp, "replace"> = {}): FollowUp {
  return { text, actions, ...(web ? { web } : {}), ...(extra.replace?.length ? { replace: extra.replace } : {}) };
}

/**
 * A follow-up whose line the agent placed inside the reply itself: a closing line before the source line, or the hint
 * sentence of a question ("…, or say "show me" to see a few options first."). WhatsApp keeps the reply as written; the
 * web takes the line out where it stands and puts `web` there, if given, with the actions as buttons (UI formatting F5,
 * D179).
 */
export function inlineFollowUp(text: string, actions: ReplyAction[], web?: string): FollowUp {
  return { text, actions, inReply: true, ...(web ? { web } : {}) };
}

/** One closing line from two (a search and a market answer in one reply): both invitations, buttons from both. */
export function mergeFollowUps(...parts: Array<FollowUp | undefined>): FollowUp | undefined {
  const present = parts.filter((p): p is FollowUp => Boolean(p));
  if (!present.length) return undefined;
  const web = present.map((p) => p.web).filter(Boolean).join(" ");
  const replace = present.flatMap((p) => p.replace ?? []);
  return { text: present.map((p) => p.text).filter(Boolean).join(" "), actions: present.flatMap((p) => p.actions), ...(web ? { web } : {}), ...(replace.length ? { replace } : {}) };
}

/**
 * F5 (D179): a typed hint that sits inside the reply, added to the reply's follow-up (or to none): its answer buttons
 * come first, and the web replaces the hint's words with `web` (or nothing). The text channel is unchanged.
 */
/** The buttons the page shows under one reply (web/src/client.ts MAX_ACTIONS). */
export const WEB_MAX_ACTIONS = 4;

/**
 * `aside`: the hint is a side note (the welcome's Help), so its buttons come after the reply's own and are the ones the
 * page leaves out when there are too many. `reserve`: a side note whose sentence the web removes and only its buttons
 * carry (a returning visitor's line, an email set aside), so the reply's own last buttons give way to keep them shown.
 */
export function withInlineHint(base: FollowUp | undefined, hint: InlineHint, actions: ReplyAction[] = [], options: { aside?: boolean; reserve?: boolean } = {}): FollowUp {
  const own = base?.actions ?? [];
  const kept = options.reserve ? own.slice(0, Math.max(0, WEB_MAX_ACTIONS - actions.length)) : own;
  return {
    text: base?.text ?? "",
    actions: options.aside || options.reserve ? [...kept, ...actions] : [...actions, ...own],
    ...(base?.web ? { web: base.web } : {}),
    ...(base?.inReply ? { inReply: true as const } : {}),
    replace: [...(base?.replace ?? []), hint],
  };
}
