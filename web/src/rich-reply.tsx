import { Fragment, type ReactNode } from "react";

/** Render the assistant's inline bold and HTTPS links as text nodes, never raw HTML. */
function inline(text: string): ReactNode {
  return text.split("\n").map((line, lineIndex) => (
    <Fragment key={lineIndex}>
      {lineIndex > 0 ? <br /> : null}
      {line.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/).map((part, i) => {
        if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
        if (/^\*[^*]+\*$/.test(part)) return <strong key={i}>{part.slice(1, -1)}</strong>;
        const link = /^\[([^\]]+)\]\((https:\/\/[^\s)]+)\)$/.exec(part);
        if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
        return part;
      })}
    </Fragment>
  ));
}

// UI formatting plan D175: a whole line "Label: value" is a labelled fact. The label is short (at most 40 characters),
// starts with a capital, and has no period, asterisk or colon of its own, so a time ("10:30"), a link ("https://…") or
// a sentence is never taken for one. A value of two sentences or more than 200 characters is prose ("Note: …. …"), and
// stays a paragraph. The label may be bold either side of the colon ("*Pool:* Yes", "**Pool**: Yes").
const LABEL_ROW = /^\*{0,2}([A-Z][^:.*\n]{0,39}?)(?::\*{0,2}|\*{0,2}:)\s+(\S.*)$/;
const BULLET = /^(?:\*|•|-)\s+(.+)$/;

export function labelRow(line: string): { label: string; value: string } | undefined {
  const m = LABEL_ROW.exec(line.trim());
  if (!m) return undefined;
  const [, label, value] = m as unknown as [string, string, string];
  if (/https?$/i.test(label) || value.length > 200 || /[.!?]\s+[A-Z"“]/.test(value)) return undefined;
  return { label: label.trim(), value };
}

type Block = { kind: "paragraph" | "list"; lines: string[] } | { kind: "rows"; rows: Array<{ label: string; value: string }> } | { kind: "rule" } | { kind: "source"; line: string };

// D177: the source line is the answer's caption, kept visible and word for word, not a labelled fact.
const SOURCE = /^Source:\s/;

/**
 * Retain legacy WhatsApp bold while supporting lists and dividers. Bullets ("* ", "• ", "- ") and "Label: value" lines
 * draw on the spec's indentation rail; everything else stays a paragraph, word for word.
 */
export function RichReply({ text }: { text: string }) {
  const blocks: Block[] = [];
  let current: Block | undefined;
  const flush = () => {
    if (current) blocks.push(current);
    current = undefined;
  };
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      flush();
      continue;
    }
    if (line.trim() === "---") {
      flush();
      blocks.push({ kind: "rule" });
      continue;
    }
    if (SOURCE.test(line.trim())) {
      flush();
      blocks.push({ kind: "source", line: line.trim() });
      continue;
    }
    const bullet = BULLET.exec(line.trim());
    const row = bullet ? undefined : labelRow(line);
    if (row) {
      if (current?.kind !== "rows") {
        flush();
        current = { kind: "rows", rows: [] };
      }
      current.rows.push(row);
      continue;
    }
    const kind = bullet ? "list" : "paragraph";
    if (current?.kind !== kind) {
      flush();
      current = { kind, lines: [] };
    }
    (current as { lines: string[] }).lines.push(bullet ? bullet[1]! : line);
  }
  flush();
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "rule" ? (
          <hr key={i} />
        ) : block.kind === "source" ? (
          <p className="answer-fine text-source" key={i}>
            {inline(block.line)}
          </p>
        ) : block.kind === "rows" ? (
          <dl className="text-rows" key={i}>
            {block.rows.map((r, j) => (
              <div key={j}>
                <dt>{r.label}:</dt>
                <dd className="spec-indented-group">{inline(r.value)}</dd>
              </div>
            ))}
          </dl>
        ) : block.kind === "list" ? (
          <ul className="spec-indented-group" key={i}>
            {block.lines.map((line, j) => (
              <li key={j}>{inline(line)}</li>
            ))}
          </ul>
        ) : (
          <p key={i}>{inline(block.lines.join("\n"))}</p>
        ),
      )}
    </>
  );
}
