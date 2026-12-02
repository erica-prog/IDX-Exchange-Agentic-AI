// AC-W1 of docs/plans/chat-ux-refresh-plan.md (D149): the web theme's text and control colours meet WCAG AA.
// The ratios are computed here with the WCAG 2 formula, an oracle independent of the stylesheet's own comments.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const CSS_FILES = ["web/src/style.css", "web/src/guides.css", "web/src/landing.css"];

function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

function rootTokens(): Record<string, string> {
  const css = readFileSync("web/src/style.css", "utf8");
  const root = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
  return Object.fromEntries([...root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{3,6})\s*;/g)].map((m) => [m[1]!, m[2]!]));
}

test("IDX-UI-043 AC-W1: every text token meets 4.5:1 on every surface, control boundaries meet 3:1, and no stylesheet sets a lighter text colour", () => {
  const t = rootTokens();
  for (const name of ["canvas", "canvas-2", "canvas-3", "border-subtle", "border-control", "ink", "ink-2", "ink-3", "brand", "accent-text", "focus", "positive-text", "danger"]) {
    assert.ok(t[name], `token --${name} is defined as a hex colour`);
  }
  const surfaces = ["canvas", "canvas-2", "canvas-3"];
  for (const text of ["ink", "ink-2", "ink-3", "accent-text", "positive-text"]) {
    for (const surface of surfaces) {
      assert.ok(contrast(t[text]!, t[surface]!) >= 4.5, `--${text} on --${surface}: ${contrast(t[text]!, t[surface]!).toFixed(2)}:1`);
    }
  }
  // Tinted badges: their text colour on their own tint.
  assert.ok(contrast(t["positive-text"]!, t["positive-tint"]!) >= 4.5, "positive text on its tint");
  assert.ok(contrast(t["accent-text"]!, t["accent-tint"]!) >= 4.5, "accent text on its tint");
  assert.ok(contrast(t["danger"]!, t["danger-tint"]!) >= 4.5, "danger text on its tint");
  // White text on the filled buttons.
  for (const fill of ["brand", "brand-hover", "danger", "focus"]) {
    assert.ok(contrast("#ffffff", t[fill]!) >= 4.5, `white on --${fill}: ${contrast("#ffffff", t[fill]!).toFixed(2)}:1`);
  }
  // Essential boundaries and the focus ring: 3:1 against the surfaces they sit on.
  for (const surface of surfaces) {
    assert.ok(contrast(t["border-control"]!, t[surface]!) >= 3, `--border-control on --${surface}`);
    assert.ok(contrast(t["focus"]!, t[surface]!) >= 3, `--focus on --${surface}`);
  }
  // The review's corrections: the spec's own emerald on tint and coral on white fail, so neither is a token.
  assert.ok(contrast("#10B981", "#ECFDF5") < 4.5 && contrast("#EF4444", "#FFFFFF") < 4.5, "the oracle agrees with the 2 Dec review");
  // No rule outside the tokens sets a text colour lighter than the lightest token.
  for (const file of CSS_FILES) {
    const css = readFileSync(file, "utf8");
    for (const m of css.matchAll(/(?<![-\w])color:\s*(#[0-9a-fA-F]{3,6})\b/g)) {
      const hex = m[1]!;
      if (/^#f{3}(?:f{3})?$/i.test(hex)) continue; // white text sits on a filled control
      assert.ok(contrast(hex, "#ffffff") >= 4.5, `${file}: text colour ${hex} is ${contrast(hex, "#ffffff").toFixed(2)}:1 on white`);
    }
  }
});
