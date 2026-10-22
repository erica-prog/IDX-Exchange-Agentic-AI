// Every number in a generated narrative must exist in the facts it was written
// from. If one does not, the deterministic template is sent instead.

// A unit letter only counts when it ends the token: "12 months" is 12, not 12M.
const NUMBER_PATTERN = /\$?\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|million|thousand|%|days?)(?![a-z]))?/gi;

/** Numbers in free text, normalized: "$1.2M" -> 1200000, "950k" -> 950000, "2.8%" -> 2.8. */
export function extractNumbers(text: string): number[] {
  const out: number[] = [];
  for (const raw of text.match(NUMBER_PATTERN) ?? []) {
    const token = raw.trim().toLowerCase();
    const digits = token.replace(/[$,\s]/g, "").replace(/(k|m|million|thousand|%|days?)$/, "");
    let value = Number(digits);
    if (!Number.isFinite(value)) continue;
    if (/(?:^|\d)(?:k|thousand)$/.test(token.replace(/[$,\s]/g, ""))) value *= 1_000;
    if (/(?:^|\d)(?:m|million)$/.test(token.replace(/[$,\s]/g, ""))) value *= 1_000_000;
    out.push(value);
  }
  return out;
}

/** True when `value` matches some fact within rounding (0.5% relative, or to the nearest unit). */
export function isGrounded(value: number, facts: readonly number[]): boolean {
  if (value <= 1 && value >= 0) return true; // ordinals and "1 sale" style counts
  if (Number.isInteger(value) && value <= 31) return true; // days of month, small counts, "3 months"
  const year = value >= 2000 && value <= 2100 && Number.isInteger(value);
  if (year) return true;
  return facts.some((fact) => {
    if (Number.isInteger(value) && Math.round(fact) === value) return true; // "$726" for 726.4, "27 days" for 27.1
    if (Math.round(fact * 10) / 10 === value) return true; // "2.8%" for 2.84
    return Math.abs(fact - value) <= Math.max(0.05, Math.abs(fact) * 0.005);
  });
}

export interface GroundingResult {
  ok: boolean;
  ungrounded: number[];
}

export function checkGrounding(narrative: string, facts: readonly number[]): GroundingResult {
  const ungrounded = extractNumbers(narrative).filter((n) => !isGrounded(n, facts));
  return { ok: ungrounded.length === 0, ungrounded };
}
