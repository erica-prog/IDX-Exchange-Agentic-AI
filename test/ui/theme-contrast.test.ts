// AC-W1 of docs/plans/chat-ux-refresh-plan.md (D149): the web theme's text and control colours meet WCAG AA.
// The ratios are computed here with the WCAG 2 formula, an oracle independent of the stylesheet's own comments.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const CSS_FILES = ["web/src/style.css", "web/src/guides.css", "web/src/landing.css", "web/src/lesson-blocks.css"];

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

// Issues-2 R3: the lesson card's call-outs. Each tone's label and body colour, read from the stylesheet's own rules
// and resolved through the theme tokens, against that tone's background.
test("IDX-UI-057 the lesson card's call-outs (assistant, note, document) meet 4.5:1 for their label and their text", () => {
  const t = rootTokens();
  const css = readFileSync("web/src/style.css", "utf8");
  const rule = (selector: string, prop: string): string | undefined => {
    const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&").replace(/\s+/g, "\\s*");
    const body = new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
    const value = body ? new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`).exec(body)?.[1]?.trim() : undefined;
    const token = value && /^var\(--([a-z0-9-]+)\)$/.exec(value)?.[1];
    return token ? t[token] : value;
  };
  for (const tone of ["assistant", "note", "document"]) {
    const sel = `.ref-callout.tone-${tone}`;
    const bg = rule(sel, "background");
    const text = rule(sel, "color");
    const label = rule(`${sel} > span`, "color");
    assert.ok(bg && text && label, `${sel} sets a background, a text colour and a label colour from the tokens`);
    assert.ok(contrast(text, bg) >= 4.5, `${tone} text: ${contrast(text, bg).toFixed(2)}:1`);
    assert.ok(contrast(label, bg) >= 4.5, `${tone} label: ${contrast(label, bg).toFixed(2)}:1`);
  }
  // The marked stage on the stepper is drawn on the stepper's own background.
  assert.ok(contrast(t["accent-text"]!, t["canvas-2"]!) >= 4.5, "the current stage's colour on the stepper");
});

test("IDX-UI-068 UI formatting D185, AC-U14: the brief's tinted cards, status pills and indentation rail use the tokens, and every text on a tint meets 4.5:1", () => {
  const t = rootTokens();
  const css = readFileSync("web/src/style.css", "utf8");
  const body = (selector: string): string => {
    const esc = selector.replace(/[.*+?^${}()|[\]\\>]/g, "\\$&").replace(/\s+/g, "\\s*");
    return new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
  };
  const token = (selector: string, prop: string): string | undefined => {
    const value = new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`).exec(body(selector))?.[1]?.trim();
    const name = value && /^var\(--([a-z0-9-]+)\)$/.exec(value)?.[1];
    return name ? t[name] : undefined;
  };
  // Tinted cards: the spec's emerald and coral tints are the existing tokens, with ink text on them.
  for (const [tone, tint] of [["strength", "positive-tint"], ["alert", "danger-tint"]] as const) {
    assert.equal(token(`.brief-card.${tone}`, "background"), t[tint], `.brief-card.${tone} is tinted with --${tint}`);
    for (const ink of ["ink", "ink-2", "ink-3"]) assert.ok(contrast(t[ink]!, t[tint]!) >= 4.5, `--${ink} on --${tint}`);
  }
  // Status pills: their text colour on their own tint.
  for (const [tone, text, tint] of [["positive", "positive-text", "positive-tint"], ["alert", "danger", "danger-tint"]] as const) {
    assert.equal(token(`.brief-status.${tone}`, "color"), t[text]);
    assert.equal(token(`.brief-status.${tone}`, "background"), t[tint]);
    assert.ok(contrast(t[text]!, t[tint]!) >= 4.5, `${tone} status text on its tint`);
  }
  // The spec's indentation token: 14px padding and a 2px rail in the subtle border colour, values in ink-2.
  const rail = body(".spec-indented-group");
  assert.match(rail, /padding-left:\s*14px;/);
  assert.match(rail, /border-left:\s*2px solid var\(--border-subtle\);/);
  assert.match(rail, /color:\s*var\(--ink-2\);/);
  // Labels are bold display type in ink (the spec's bold colon prefix).
  for (const sel of [".brief-rows dt", ".text-rows dt"]) {
    assert.match(body(sel), /font-family:\s*var\(--font-display\);/, `${sel} uses the display face`);
    assert.match(body(sel), /font-weight:\s*700;/, `${sel} is bold`);
    assert.equal(token(sel, "color"), t["ink"], `${sel} is ink`);
  }
});
