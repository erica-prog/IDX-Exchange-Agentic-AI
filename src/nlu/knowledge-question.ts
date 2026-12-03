// Definitional questions (ADR-0008, D18-A): "what does DOM mean?", "define
// escrow", "which column holds the HOA fee?", "how do you compute the
// trend?", "what did your Pasadena summary say?". The router runs this before
// the market rules, because "days on market" words would otherwise make a
// definition question a snapshot; a question that also names a city and a
// metric becomes mixed (definition plus the live number).

import { collapseRepeatedWords, isKnownTerm, normalizeTerm } from "./known-terms.js";

const SUBJECT = String.raw`(.+?)`;

/** Forms that are definitional whatever the subject. */
export const DEFINITION_CUE =
  /^\s*(?:what(?:'s| is| are| does| do)\s+(?:a |an )?(?:the\s+(?:term|phrase|field|column|word|acronym|abbreviation|metric|status)\s+)?(?<term>.+?)\s+(?:mean|means|stand for|stands for|refer to|refers to)|define\s+(?<def>.+?)|(?:the\s+)?(?:definition|meaning)\s+of\s+(?<meaning>.+?)|explain\s+(?:the\s+(?:term|phrase|field|column|metric)\s+|what\s+(?:a |an )?|to\s+me\s+)?(?<explain>.+?)(?:\s+means?)?|what(?:'s| is)\s+the\s+difference\s+between\s+(?<diff>.+?)|which\s+(?:field|column|table)s?\s+(?<field>.+?)|what\s+(?:fields|columns)\s+(?<columns>.+?)|how\s+(?:do|does|did|would)\s+(?:you|the\s+assistant|it)\s+(?:compute|calculate|measure|count|decide|define|figure\s+out|work\s+out|get|pick|determine)\s+(?<method>.+?)|what\s+did\s+your\s+(?<summary>.+?)\s+summary\s+say|what\s+did\s+you\s+say\s+about\s+(?<sayabout>[A-Z].*?)|your\s+(?<summary2>.+?)\s+summary)\s*[?.!]*$/i;

/** "What is X?" / "what are X?" with no article "the": a term, not a figure ("what is the median price in Pasadena" is a market question). */
export const WHAT_IS = /^\s*what(?:'s| is| are)\s+(?:a |an )?(?!the\b|there\b|it\b|that\b|this\b|my\b|your\b|homes?\b|houses?\b|condos?\b|listings?\b|prices?\b|available\b|for sale\b)(?<term>[a-z][\w\s\-/'.&()]*?)\s*[?.!]*$/i;

/** "What does that mean?" after a reply: the term comes from the focus. */
export const DEICTIC_TERM = /^\s*(?:what(?:'s| is| does)\s+(?:that|this|it)(?:\s+(?:mean|means|stand for))?|what\s+do(?:es)?\s+(?:that|this|it)\s+(?:mean|refer to)|meaning\s*\??|define\s+(?:that|it|this))\s*[?.!]*$/i;

/** "What did your Pasadena summary say?": a saved summary, not a recap of this conversation (the recall rule would otherwise take "summary"). */
export const SAVED_SUMMARY = /\b(?:your\s+(?:[A-Za-z][\w.'-]*\s+){1,3}summary|what\s+did\s+you\s+say\s+about|summary\s+(?:of|for)\s+[A-Z][\w.'-]*)\b/;

/** Things that read like "what is X" but ask for data, listings, an opinion, or a recap, not a definition. */
const NOT_A_TERM =
  /\b(?:market|cheapest|most expensive|priciest|best|worst|hottest|fastest|slowest|going for|sell(?:ing)? for|available|for sale|inventory|listed|weather|time|date|today|tomorrow|news|good|fair|typical|reasonable|happening|going on|new|up|like|trending|hot|worth)\b|^(?:why|this|these|those|that|me|here|there)\b/i;

/** "And now?" after a saved summary or a snapshot: the live numbers for the city in focus. */
export const NOW_QUESTION = /^\s*(?:and|what about|how about|but)?\s*(?:now|today|currently|right now|at the moment|the (?:current|live|latest) (?:numbers?|figures?|picture|read|data))\s*[?.!]*$/i;

export interface KnowledgeQuestion {
  /** The subject as written. */
  subject: string;
  /** Which form matched. */
  form: "cue" | "what_is" | "deictic";
}

/** "What is the transaction lifecycle?", "what are the property types?": "the" before a named term (D80). */
const WHAT_IS_THE = /^\s*what(?:'s| is| are)\s+the\s+(?<term>[a-z][\w\s\-/'.&()]*?)\s*[?.!]*$/i;

/**
 * D80: a subject the reference material explains by name. Multi-word terms and acronyms only ("days on market", "DOM",
 * "property types"): single words like "trend" or "condos" also start ordinary data questions.
 */
function namedTerm(subject: string, titled = false): boolean {
  const words = normalizeTerm(subject).split(" ");
  const acronym = /^[A-Z]{2,5}s?$/.test(subject.trim());
  return (words.length >= 2 || acronym) && words.length <= 8 && isKnownTerm(subject, titled);
}

/**
 * D141: broad questions about a whole section of the primer ("what are the main property types?", "show all property
 * types", "what types of homes are there?"). They read the section in full instead of ranking one passage, which would
 * answer with a single type. The router applies them only with no city, price, or other filter: "condos in Irvine" and
 * "3 bed homes of any type in Irvine" stay searches.
 */
const SECTION_QUESTIONS: ReadonlyArray<{ section: string; subject: string; pattern: RegExp }> = [
  {
    section: "primer:9",
    subject: "property types",
    pattern: /\b(?:(?:property|home|house|housing|residential|listing|real[\s-]estate)\s+(?:types?|categories|kinds)|(?:types?|kinds?|categories)\s+of\s+(?:homes?|houses?|housing|propert(?:y|ies)|real\s+estate|residential\s+propert(?:y|ies)|dwellings?))\b/i,
  },
];

/** A question or a request to list, not a search ("show me condos" has no "types"). */
const SECTION_ASK = /^\s*(?:what|which|how\s+many|show(?:\s+me)?\s+(?:all|the|every)|list|name|tell\s+me\s+(?:about|the|all)|explain|give\s+me\s+(?:all|the|a\s+list))\b/i;

export interface SectionQuestion {
  section: string;
  subject: string;
}

export function parseSectionQuestion(raw: string): SectionQuestion | null {
  const text = collapseRepeatedWords(raw);
  if (!SECTION_ASK.test(text)) return null;
  const hit = SECTION_QUESTIONS.find((q) => q.pattern.test(text));
  return hit ? { section: hit.section, subject: hit.subject } : null;
}

export function parseKnowledgeQuestion(raw: string): KnowledgeQuestion | null {
  const text = collapseRepeatedWords(raw);
  if (DEICTIC_TERM.test(text)) return { subject: "", form: "deictic" };
  const cue = DEFINITION_CUE.exec(text);
  if (cue?.groups) {
    const subject = Object.values(cue.groups).find((g) => g)?.trim() ?? "";
    // "How do you decide it's a seller's market" asks about a method whatever words follow; only a recap-like start is refused.
    const methodForm = Boolean(cue.groups.method);
    if (subject && (methodForm ? !/^(?:why|this|these|those|that|me|here|there)\b/i.test(subject) : !NOT_A_TERM.test(subject) || namedTerm(subject))) return { subject, form: "cue" };
  }
  const whatIs = WHAT_IS.exec(text);
  if (whatIs?.groups?.term) {
    const subject = whatIs.groups.term.trim();
    if (subject.split(/\s+/).length <= 6 && (!NOT_A_TERM.test(subject) || namedTerm(subject))) return { subject, form: "what_is" };
  }
  const whatIsThe = WHAT_IS_THE.exec(text);
  if (whatIsThe?.groups?.term && namedTerm(whatIsThe.groups.term, true)) return { subject: whatIsThe.groups.term.trim(), form: "what_is" };
  return null;
}
