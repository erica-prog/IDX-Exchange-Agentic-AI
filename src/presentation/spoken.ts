// The spoken version of a reply, for a voice note sent beside the written
// one (docs/plans/guidance-documents-voice-plan.md, D31-A). Built from the
// written reply itself, deterministically: the same figures in the same
// order, with the markup, list numbers, links, and internal ids a listener
// cannot use taken out, cut to a short length at a sentence end. Works on the
// text every agent already produces, so every reply type can be spoken.

/** Characters spoken per reply; one ElevenLabs credit per character on Multilingual v2. */
export const DEFAULT_SPOKEN_MAX = 600;
export const SPOKEN_CLOSING = "The full details are in the text message.";
export const SPOKEN_HELP =
  'I can find homes for sale, describe a city\'s housing market, show recent sales, recommend similar homes, and explain real-estate terms. For example, say: homes in Irvine, or: how\'s the market in Pasadena. Say "audio off" any time for text only.';
export const SPOKEN_OFFER = 'Would you like a voice note with every answer? Say "audio on", or "audio off".';

export function spokenMax(): number {
  const configured = Number(process.env.IDX_SPOKEN_MAX);
  return Number.isFinite(configured) && configured >= 120 && configured <= 1500 ? Math.round(configured) : DEFAULT_SPOKEN_MAX;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CARD_HEADING = /^#(\d+)\s+\*(.+?)\*(.*)$/;
// Follow-up hints ("Say "more" ...") are for the eyes; the spoken closing covers them.
const HINT_LINE = /^(?:Say|Reply|Ask|Ask for|Try|Tell me)\s+["“]/;
// An agent is named in the text but never spoken (IDX-VOICE-018), on a sale ("Representation") or a listing ("Listed by").
const DROPPED_LINE = /^(?:MLS#|\*?Map:|\*Representation:\*|Listed by )/;
const SOURCE_LINE = /^Source:/;

/** Inline cleanup: markup, units, symbols, links, ids. Digits are never changed. */
export function cleanForSpeech(text: string): string {
  return (
    text
      // an email address is never spoken: speech goes to a third party, so the listener is sent to the text to check it
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "the address in the text message")
      // links and internal identifiers
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\b(?:primer|trestle|schema|method|metric|summary):[\w:.\-]+\s*\(cosine [^)]*\)(?:, shown)?:?\s*/g, "")
      // retrieval diagnostics ("cosine 0.49", "floors abs 0.27") mean nothing to a listener
      .replace(/\s*\([^()]*\b(?:cosine|floors?)\b[^()]*\)/g, "")
      .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (_m, y: string, mo: string, d: string) => `${MONTHS[Number(mo) - 1] ?? mo} ${Number(d)}, ${y}`)
      .replace(/\[\[|\]\]/g, "")
      .replace(/\[\d+\]/g, "")
      .replace(/MLS#\s*\S+/g, "")
      // WhatsApp markup
      .replace(/\*([^*\n]+)\*/g, "$1")
      .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,;:!?])/g, "$1$2")
      .replace(/`([^`\n]+)`/g, "$1")
      // identifiers: "rets_property" is heard as two words, never as "underscore"
      .replace(/(?<=[A-Za-z0-9])_+(?=[A-Za-z0-9])/g, " ")
      // units and shorthand
      .replace(/(\d+)\s*bd\s*\/\s*(\d+(?:\.\d+)?)\s*ba\b/gi, "$1 bedrooms, $2 bathrooms")
      .replace(/\bper\s+sq\.?\s*ft\b/gi, "per square foot")
      .replace(/\/\s*sq\.?\s*ft\b/gi, " per square foot")
      .replace(/\bsq\.?\s*ft\b|\bsqft\b/gi, "square feet")
      .replace(/\/\s*mo\b/gi, " a month")
      .replace(/\$\s?(\d+(?:\.\d+)?)\s?M\b/g, "$1 million dollars")
      .replace(/\$\s?(\d+(?:\.\d+)?)\s?k\b/gi, "$1 thousand dollars")
      .replace(/\$X\b/g, "a price")
      .replace(/(\d)\+(?=\s|$|[.,;:)])/g, "$1 or more")
      .replace(/#(\d+)/g, "number $1")
      .replace(/\bvs\.?(?=\s)/gi, "versus")
      .replace(/\bavg\b\.?/gi, "average")
      // symbols
      .replace(/\s*\|\s*/g, ", ")
      .replace(/\s*[→➜]\s*/g, ", ")
      .replace(/[•▪◦]\s*/g, "")
      .replace(/\s+[—–]\s+/g, ", ")
      .replace(/\p{Extended_Pictographic}/gu, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/\(\s*\)/g, "")
      .trim()
  );
}

function sentence(text: string): string {
  const cleaned = cleanForSpeech(text).replace(/[,;:]\s*$/, "");
  if (!cleaned) return "";
  const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return /[.!?]["”']?$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

/** The asking-or-sale label and the data date, without the parenthetical asides. */
function shortSource(line: string): string {
  return sentence(line.replace(/\s*\([^)]*\)/g, "").replace(/\s{2,}/g, " "));
}

interface Piece {
  text: string;
  /** A numbered list item: when some do not fit, the listener is told how many are left. */
  card?: boolean;
}

function pieces(reply: string): { body: Piece[]; source: string | null; dropped: boolean } {
  const body: Piece[] = [];
  let source: string | null = null;
  let dropped = false;
  // Normalize Markdown sold cards to the existing spoken-card format before privacy filtering.
  const normalized = reply
    .replace(/^\* \*\*(Sale|Home|Location|Map|Representation):\*\*/gm, "*$1:*")
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/^\*(#\d+ )([^*]+)\*/gm, "$1*$2*")
    .replace(/^---$/gm, "")
    .replace(/^(Say) \*(["“])/gm, "$1 $2");
  const blocks = normalized.split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!lines.length) continue;
    const heading = CARD_HEADING.exec(lines[0]!);
    const labelled = lines.some((l) => /^\*[A-Z][\w ]*:\*/.test(l));
    if (heading && !labelled) {
      // A list card: the address and its first facts line (price or sale, beds, baths, size).
      const facts = lines[1] && !DROPPED_LINE.test(lines[1]) ? lines[1].replace(/\s*\([^)]*\)/g, "") : "";
      body.push({ text: sentence(`Number ${heading[1]}: ${heading[2]}${heading[3] ?? ""}${facts ? `. ${facts}` : ""}`), card: true });
      if (lines.length > 2) dropped = true;
      continue;
    }
    for (const raw of lines) {
      // A details card keeps its number as a spoken label ("Number 2: 49 N Parkwood ...").
      const line = raw.replace(CARD_HEADING, "Number $1: $2$3");
      if (SOURCE_LINE.test(line)) {
        source = shortSource(line);
        continue;
      }
      if (HINT_LINE.test(line) || DROPPED_LINE.test(line)) {
        dropped = true;
        continue;
      }
      const spoken = sentence(line.replace(/^\*([A-Z][\w ]*):\*\s*/, "$1: "));
      if (spoken.replace(/[^A-Za-z0-9]/g, "").length < 2) continue;
      body.push({ text: spoken });
    }
  }
  return { body, source, dropped };
}

/** Splits a long paragraph so the cut can land on a sentence end. */
function sentences(text: string): string[] {
  return text.split(/(?<=[.!?]["”']?)\s+(?=[A-Z0-9"“$])/).filter(Boolean);
}

export interface SpokenOptions {
  max?: number;
  /** A fixed script for replies whose written form is a menu of examples. */
  override?: string;
}

/**
 * The script to speak for a written reply. Every figure in it appears in the
 * written reply; nothing is summarized by a model.
 */
export function toSpoken(reply: string, options: SpokenOptions = {}): string {
  const max = options.max ?? spokenMax();
  if (options.override) return options.override.slice(0, max);
  const { body, source, dropped } = pieces(reply);
  const tail = source ? ` ${source}` : "";
  const out: string[] = [];
  let used = 0;
  let cut = dropped;
  let cardsLeft = 0;
  const MORE_CARDS = "And 99 more in the text.";
  const hasCards = body.some((p) => p.card);
  const budget = max - tail.length - SPOKEN_CLOSING.length - 1 - (hasCards ? MORE_CARDS.length + 1 : 0);
  outer: for (let i = 0; i < body.length; i++) {
    const piece = body[i]!;
    const units = piece.card ? [piece.text] : sentences(piece.text);
    for (const unit of units) {
      if (used + unit.length + 1 > budget) {
        cut = true;
        cardsLeft = body.slice(i).filter((p) => p.card).length;
        break outer;
      }
      out.push(unit);
      used += unit.length + 1;
    }
  }
  if (!out.length && body[0]) {
    // One very long sentence: speak its start rather than nothing.
    const first = body[0].text.slice(0, Math.max(60, budget));
    out.push(first.replace(/\s+\S*$/, "").replace(/[,;:]$/, "") + ".");
    cut = true;
  }
  if (cardsLeft > 0) out.push(`And ${cardsLeft} more in the text.`);
  let script = out.join(" ") + tail;
  if (cut) script += ` ${SPOKEN_CLOSING}`;
  return script.replace(/\s{2,}/g, " ").trim();
}
