// A web result action names a page held in this conversation's server session.
export const RESULT_TYPES = ["Condominium", "Townhouse", "SingleFamilyResidence", "MultiFamily", "Land"] as const;
export type ResultType = typeof RESULT_TYPES[number] | null;
export interface ResultPage {
  id: string;
  type: ResultType;
  more: boolean;
}
export type ResultAction =
  | { page: string; kind: "next" }
  | { page: string; kind: "filter"; type: ResultType }
  | { page: string; kind: "open" | "similar"; home: string };

function validType(value: unknown): value is ResultType {
  return value === null || RESULT_TYPES.some(t => t === value);
}

export function isResultPage(value: unknown): value is ResultPage {
  if (!value || typeof value !== "object") return false;
  return "id" in value && typeof value.id === "string" && /^[a-f0-9-]{36}$/.test(value.id)
    && "type" in value && validType(value.type) && "more" in value && typeof value.more === "boolean";
}

export function isResultAction(value: unknown): value is ResultAction {
  if (!value || typeof value !== "object" || !("page" in value) || typeof value.page !== "string"
    || !/^[a-f0-9-]{36}$/.test(value.page) || !("kind" in value)) return false;
  if (value.kind === "next") return true;
  if (value.kind === "filter") return "type" in value && validType(value.type);
  return (value.kind === "open" || value.kind === "similar") && "home" in value && typeof value.home === "string" && value.home.length <= 100;
}
