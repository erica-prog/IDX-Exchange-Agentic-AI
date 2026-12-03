// D150: which illustration a home without a photo gets, from a property type code in either table.

export type HomeKind = "condo" | "townhouse" | "house" | "other";

export function homeKindOf(type: string | null | undefined): HomeKind {
  const t = (type ?? "").toLowerCase();
  if (/condo/.test(t)) return "condo";
  if (/town/.test(t)) return "townhouse";
  if (/single|detached|residence|cabin|house/.test(t)) return "house";
  return "other";
}
