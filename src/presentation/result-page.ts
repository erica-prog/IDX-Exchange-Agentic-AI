// A web result action names a page held in this conversation's server session.
export const RESULT_TYPES = ["Condominium", "Townhouse", "SingleFamilyResidence", "MultiFamily", "Land"] as const;
export type ResultType = typeof RESULT_TYPES[number] | null;
export interface ResultPage {
  id: string;
  type: ResultType;
  more: boolean;
  /**
   * Issues-2 D173: what kind of list the page holds, when it is not a search. "recommend" cards can be hidden and
   * have no type filter; "matched" (sales most like one home) is complete, with no paging or type filter.
   */
  mode?: "recommend" | "matched";
}
/**
 * The card-level asks a text channel types with a number (D173): "not #3" (hide), "why #2?" and "can I offer less on
 * #1?". On the web each is bound to the listing's ID and resolved against the page it was shown on.
 */
// UI formatting F5 (D179): "sales" is "similar sales to #N", the answer buttons of "Sales like which home?".
export const HOME_ASKS = ["hide", "why", "negotiate", "sales"] as const;
export type HomeAsk = typeof HOME_ASKS[number];
/** A control on a result page held in this conversation's server session. */
export type PageAction =
  | { page: string; kind: "next" }
  | { page: string; kind: "filter"; type: ResultType }
  | { page: string; kind: "open" | "similar" | HomeAsk; home: string };
/**
 * A Saved Homes button (Issues-2 D170): one home by its ID, not tied to a page, because the shortlist outlives the
 * server's pages. "View details" opens it; `email` starts the listing email (address, preview, "send": ADR-0009).
 * The status is the drawer's label only: the server decides by the ID and the database.
 */
export interface SavedHomeAction {
  kind: "openHome";
  home: string;
  status: "Active" | "Sold";
  email?: true;
}
/**
 * Issues-3 D198: a button on one home's details ("Can I offer less on 320 Bronze?") names that home by its ID, not by a
 * page or by the conversation's focus, so it acts on that home after another was opened, and in a chat opened from
 * Saved Homes. The server reads the home again by ID and runs the typed ask the button stands for.
 */
export const DETAIL_ASKS = ["similar", "negotiate", "sales", "market"] as const;
export type DetailAsk = typeof DETAIL_ASKS[number];
export interface HomeAskAction {
  kind: "homeAsk";
  ask: DetailAsk;
  home: string;
  status: "Active" | "Sold";
}
export type ResultAction = PageAction | SavedHomeAction | HomeAskAction;

/** An active listing's MLS ID, or a closed sale's "sold:<key>". */
export const HOME_ID = /^(?:sold:)?[A-Za-z0-9_-]{1,40}$/;

function validType(value: unknown): value is ResultType {
  return value === null || RESULT_TYPES.some(t => t === value);
}

export function isResultPage(value: unknown): value is ResultPage {
  if (!value || typeof value !== "object") return false;
  return "id" in value && typeof value.id === "string" && /^[a-f0-9-]{36}$/.test(value.id)
    && "type" in value && validType(value.type) && "more" in value && typeof value.more === "boolean"
    && (!("mode" in value) || value.mode === undefined || value.mode === "recommend" || value.mode === "matched");
}

export function isSavedHomeAction(value: unknown): value is SavedHomeAction {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.kind === "openHome" && typeof v.home === "string" && HOME_ID.test(v.home) && (v.status === "Active" || v.status === "Sold")
    && (v.email === undefined || v.email === true) && !("page" in v);
}

export function isHomeAskAction(value: unknown): value is HomeAskAction {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return v.kind === "homeAsk" && DETAIL_ASKS.some((a) => a === v.ask) && typeof v.home === "string" && HOME_ID.test(v.home)
    && (v.status === "Active" || v.status === "Sold") && !("page" in v) && Object.keys(v).length === 4;
}

export function isResultAction(value: unknown): value is ResultAction {
  if (isSavedHomeAction(value) || isHomeAskAction(value)) return true;
  if (!value || typeof value !== "object" || !("page" in value) || typeof value.page !== "string"
    || !/^[a-f0-9-]{36}$/.test(value.page) || !("kind" in value)) return false;
  if (value.kind === "next") return true;
  if (value.kind === "filter") return "type" in value && validType(value.type);
  return (value.kind === "open" || value.kind === "similar" || HOME_ASKS.some((k) => k === value.kind)) && "home" in value && typeof value.home === "string" && value.home.length <= 100;
}
