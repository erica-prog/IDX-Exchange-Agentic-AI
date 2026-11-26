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

/** Retain legacy WhatsApp bold while supporting the sold-card Markdown list and divider. */
export function RichReply({ text }: { text: string }) {
  const blocks: Array<{ kind: "paragraph" | "list" | "rule"; lines: string[] }> = [];
  let current: { kind: "paragraph" | "list"; lines: string[] } | undefined;
  const flush = () => { if (current) blocks.push(current); current = undefined; };
  for (const line of text.split("\n")) {
    if (!line.trim()) { flush(); continue; }
    if (line.trim() === "---") { flush(); blocks.push({ kind: "rule", lines: [] }); continue; }
    const bullet = /^\*\s+(.+)$/.exec(line);
    const kind = bullet ? "list" : "paragraph";
    if (current?.kind !== kind) { flush(); current = { kind, lines: [] }; }
    current!.lines.push(bullet ? bullet[1]! : line);
  }
  flush();
  return <>{blocks.map((block, i) => block.kind === "rule" ? <hr key={i} /> : block.kind === "list"
    ? <ul key={i}>{block.lines.map((line, j) => <li key={j}>{inline(line)}</li>)}</ul>
    : <p key={i}>{inline(block.lines.join("\n"))}</p>)}</>;
}
