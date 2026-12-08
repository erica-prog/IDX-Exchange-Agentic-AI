// Definitional questions (ADR-0008, D18-A): "what does DOM mean?", "define
// escrow", "which column holds the HOA fee?", "how do you compute the
// trend?", "what did your Pasadena summary say?". The router runs this before
// the market rules, because "days on market" words would otherwise make a
// definition question a snapshot; a question that also names a city and a
// metric becomes mixed (definition plus the live number).

import { collapseRepeatedWords, isKnownTerm, normalizeTerm } from "./known-terms.js";

const SUBJECT = String.raw`(.+?)`;

/**
 * Forms that are definitional whatever the subject. "What does DOM mean in Irvine?" and "… mean there?" may name a place
 * after "mean" (Issues-3 U2 follow-up): the router pairs a known city with the figure. "For …" is left out, so "what does
 * the market mean for buyers" stays a market question.
 */
export const DEFINITION_CUE =
  /^\s*(?:what(?:'s| is| are| does| do)\s+(?:a |an )?(?:the\s+(?:term|phrase|field|column|word|acronym|abbreviation|metric|status)\s+)?(?<term>.+?)\s+(?:mean|means|stand for|stands for|refer to|refers to)(?:\s+(?:in|around)\s+[^?.!]+?|\s+there)?|define\s+(?<def>.+?)|(?:the\s+)?(?:definition|meaning)\s+of\s+(?<meaning>.+?)|explain\s+(?:the\s+(?:term|phrase|field|column|metric)\s+|what\s+(?:a |an )?|to\s+me\s+)?(?<explain>.+?)(?:\s+means?)?|how\s+(?:do|does)\s+(?:an?\s+|the\s+)?(?<works>.+?)\s+work|what(?:'s| is)\s+the\s+difference\s+between\s+(?<diff>.+?)|which\s+(?:field|column|table)s?\s+(?<field>.+?)|what\s+(?:fields|columns)\s+(?<columns>.+?)|how\s+(?:do|does|did|would)\s+(?:you|the\s+assistant|it)\s+(?:compute|calculate|measure|count|decide|define|figure\s+out|work\s+out|get|pick|determine)\s+(?<method>.+?)|what\s+did\s+your\s+(?<summary>.+?)\s+summary\s+say|what\s+did\s+you\s+say\s+about\s+(?<sayabout>[A-Z].*?)|your\s+(?<summary2>.+?)\s+summary)\s*[?.!]*$/i;

/** "What is X?" / "what are X?" with no article "the": a term, not a figure ("what is the median price in Pasadena" is a market question). */
export const WHAT_IS = /^\s*what(?:'s| is| are)\s+(?:a |an )?(?!the\b|there\b|it\b|that\b|this\b|my\b|your\b|homes?\b|houses?\b|condos?\b|listings?\b|prices?\b|available\b|for sale\b)(?<term>[a-z][\w\s\-/'.&()]*?)\s*[?.!]*$/i;

/**
 * Issues-2 R1: "what is price per square foot?", "what is home financing?". Like WHAT_IS without its data-word guard
 * (homes, prices, listings): accepted only when the subject is a term the reference material names, so "what are homes
 * in Irvine" stays a search. "The" still goes through WHAT_IS_THE, where metric names stay figures (D80).
 */
const WHAT_IS_NAMED = /^\s*what(?:'s| is| are)\s+(?:a |an )?(?!the\b|there\b|it\b|that\b|this\b|my\b|your\b)(?<term>[a-z][\w\s\-/'.&()]*?)\s*[?.!]*$/i;

/** "How does it work?", "how does the search work?": questions about this assistant, not a term (help answers them). */
const ABOUT_THE_ASSISTANT = /^(?:you|it|this|that|these|those|everything|things|(?:this\s+)?(?:assistant|app|chat|bot|site|tool)|search(?:es|ing)?|primer|guides?|map|email|audio|voice(?:\s+notes?)?|sav(?:e|ed|ing)(?:\s+homes?)?|filters?)\b/i;

/** "What does that mean?" after a reply: the term comes from the focus. A place after it ("… mean in Irvine?") changes nothing. */
export const DEICTIC_TERM = /^\s*(?:what(?:'s| is| does)\s+(?:that|this|it)(?:\s+(?:mean|means|stand for)(?:\s+(?:in|around)\s+[^?.!]+?|\s+there)?)?|what\s+do(?:es)?\s+(?:that|this|it)\s+(?:mean|refer to)(?:\s+(?:in|around)\s+[^?.!]+?|\s+there)?|meaning\s*\??|define\s+(?:that|it|this))\s*[?.!]*$/i;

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
  {
    // F8 (Issues-3 R1): "what are the stages of a home sale?", "steps in buying a home", "the transaction process".
    // "What is the transaction lifecycle?" stays a term question: its definition card and its own "tell me more".
    section: "primer:2",
    subject: "the transaction lifecycle",
    pattern: /\b(?:(?:stages?|steps?|phases?|process|life\s*cycle)\s+(?:of|in|for)\s+(?:a\s+|the\s+)?(?:home\s+|house\s+|property\s+|real[\s-]estate\s+)?(?:sale|purchase|transaction|deal|closing|buying(?:\s+a\s+(?:home|house))?|selling(?:\s+a\s+(?:home|house))?)|transaction\s+(?:stages|process|steps)|how\s+(?:does|do)\s+(?:a\s+)?(?:home|house|real[\s-]estate)\s+(?:sale|purchase|transaction)s?\s+work)\b/i,
  },
];

/** A question or a request to list, not a search ("show me condos" has no "types"). */
const SECTION_ASK = /^\s*(?:what|which|how\s+many|how\s+(?:does|do)|show(?:\s+me)?\s+(?:all|the|every)|list|name|tell\s+me\s+(?:about|the|all)|explain|give\s+me\s+(?:all|the|a\s+list))\b/i;

export interface SectionQuestion {
  section: string;
  subject: string;
  /** The words that named the section ("stages of a home sale"), so their "sale" is not read as a sales question. */
  phrase: string;
}

export function parseSectionQuestion(raw: string): SectionQuestion | null {
  const text = collapseRepeatedWords(raw);
  if (!SECTION_ASK.test(text)) return null;
  for (const q of SECTION_QUESTIONS) {
    const m = q.pattern.exec(text);
    if (m) return { section: q.section, subject: q.subject, phrase: m[0] };
  }
  return null;
}

/**
 * UI formatting F4 (owner-approved follow-up): a request for a table's whole column list ("what columns are in the
 * dataset?", "list the columns of the sold homes table", "what fields does rets_property have?"). The retriever ranks
 * the schema's column notes below other schema passages on these words, so the router sends them straight to the
 * notes' "columns of <table>" passage. A question about one column ("which column holds the HOA fee?") is not one.
 */
const COLUMN_LIST =
  /^\s*(?:(?:what|which)\s+(?:columns|fields)\s+(?:are\s+(?:there\s+)?(?:in|on)\s+(?<t1>.+?)|are\s+there(?:\s+in\s+(?<t2>.+?))?|does\s+(?<t3>.+?)\s+(?:have|hold|contain|include)|do\s+(?:you|the\s+(?<t4>.+?))\s+have)|what\s+are\s+(?:all\s+)?the\s+(?:columns|fields)(?:\s+(?:of|in|on)\s+(?<t5>.+?))?|(?:can\s+you\s+)?(?:list|show(?:\s+me)?|give\s+me|name|tell\s+me)\s+(?:all\s+)?(?:of\s+)?(?:the\s+)?(?:columns|fields)(?:\s+(?:of|in|on|for)\s+(?<t6>.+?))?|(?:can\s+you\s+)?(?:list|show(?:\s+me)?)\s+(?:all\s+)?(?:of\s+)?(?:the\s+)?(?<t7>.+?)(?:'s)?\s+(?:columns|fields))\s*(?:please)?\s*[?.!]*$/i;

/** What "the dataset" means with no table named: the sales table the market numbers are computed from. */
export const DEFAULT_COLUMNS_TABLE = "california_sold";

const ACTIVE_TABLE = /\b(?:rets_property|rets|active|listings?|for\s+sale|on\s+the\s+market)\b/i;
const SOLD_TABLE = /\b(?:california_sold|sold|sales?|closed|transactions?)\b/i;
const ANY_TABLE = /^(?:(?:the|your|this|our)\s+)?(?:data\s*set|data|database|db|tables?|schema|mls(?:\s+data)?|idx(?:\s+data)?)$/i;

export interface ColumnsQuestion {
  table: string;
  /** False when the user named no table ("the dataset"): the default table is shown and the other one offered. */
  named: boolean;
}

export function parseColumnsQuestion(raw: string): ColumnsQuestion | null {
  const m = COLUMN_LIST.exec(collapseRepeatedWords(raw));
  if (!m?.groups) return null;
  const target = Object.values(m.groups).find((g) => g)?.trim() ?? "";
  const active = ACTIVE_TABLE.test(target);
  const sold = SOLD_TABLE.test(target);
  if (active !== sold) return { table: active ? "rets_property" : "california_sold", named: true };
  if (!target || ANY_TABLE.test(target)) return { table: DEFAULT_COLUMNS_TABLE, named: false };
  return null;
}

export function parseKnowledgeQuestion(raw: string): KnowledgeQuestion | null {
  const text = collapseRepeatedWords(raw);
  if (DEICTIC_TERM.test(text)) return { subject: "", form: "deictic" };
  const cue = DEFINITION_CUE.exec(text);
  if (cue?.groups) {
    const subject = Object.values(cue.groups).find((g) => g)?.trim() ?? "";
    // "How do you decide it's a seller's market" asks about a method whatever words follow; only a recap-like start is refused.
    const methodForm = Boolean(cue.groups.method);
    const aboutAssistant = Boolean(cue.groups.works) && ABOUT_THE_ASSISTANT.test(subject);
    if (subject && !aboutAssistant && (methodForm ? !/^(?:why|this|these|those|that|me|here|there)\b/i.test(subject) : !NOT_A_TERM.test(subject) || namedTerm(subject))) return { subject, form: "cue" };
  }
  const whatIs = WHAT_IS.exec(text);
  if (whatIs?.groups?.term) {
    const subject = whatIs.groups.term.trim();
    if (subject.split(/\s+/).length <= 6 && (!NOT_A_TERM.test(subject) || namedTerm(subject))) return { subject, form: "what_is" };
  }
  const whatIsNamed = WHAT_IS_NAMED.exec(text);
  if (whatIsNamed?.groups?.term && namedTerm(whatIsNamed.groups.term)) return { subject: whatIsNamed.groups.term.trim(), form: "what_is" };
  const whatIsThe = WHAT_IS_THE.exec(text);
  if (whatIsThe?.groups?.term && namedTerm(whatIsThe.groups.term, true)) return { subject: whatIsThe.groups.term.trim(), form: "what_is" };
  return null;
}
