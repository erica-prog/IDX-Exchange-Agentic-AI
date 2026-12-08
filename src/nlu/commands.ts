// Conversation commands and follow-up language, independent of any agent.

import type { Reference, Refinement } from "./interpretation.js";
import type { PropertyFilters } from "./property-filters.js";

export const RESET_PATTERN = /^\s*(?:reset|start\s+(?:over|again|fresh)|new\s+search|clear)\b/i;

export const HELP_PATTERN =
  /^\s*(?:help(?:\s+me)?|what can you do|what do you do|how does this work|what can i ask(?: you)?|menu|how do i (?:get )?start(?:ed)?|how do i use (?:this|you)|what are my options|get started|instructions)\s*[?!.]*$/i;

export const GREETING_PATTERN =
  /^\s*(?:(?:hi|hello|hey|yo|howdy|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|cheers|ok(?:ay)?|cool|great|nice|perfect|got\s+it|sounds\s+good|awesome|sweet|bye|good\s*bye)\b[\s!.,]*){1,3}$/i;

// Anchored at both ends: "more bedrooms" is a refinement, never pagination.
export const CONTINUE_PATTERN =
  /^\s*(?:(?:show|give|send)\s+(?:me\s+)?)?(?:more|next(?:\s+(?:page|five|5|ones?|batch))?|what\s+else|any(?:thing)?\s+else|(?:any\s+)?others?|another\s+(?:page|five|5|batch)|keep\s+going|continue|more\s+(?:listings|homes|houses|results|options|matches|like\s+these|of\s+(?:these|those|them))|(?:the\s+)?rest)(?:\s+please)?\s*[.!?]*$/i;

const EMAIL_ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

/** The first email address in the message, as typed, without trailing punctuation. */
export function findEmailAddress(text: string): string | null {
  const match = EMAIL_ADDRESS.exec(text);
  return match ? match[0].replace(/[.,;:]+$/, "") : null;
}

// Email requests in two parts (D74): does the message ask for something to be delivered by email, and what?
// Delivery always needs an email word or an address (D77): "sent over" or "share" alone is not email.
const MAIL_ADDRESS = String.raw`[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}`;
const SEND_VERB = String.raw`(?:send|forward|share|deliver|shoot)`;
/** The things a market report is called (D75). "Market" alone counts: "email me how the market is doing". */
const REPORT_WORD = String.raw`(?:report|analysis|breakdown|snapshot|overview|stats|statistics|numbers|figures|data|insights?|market)`;
export const EMAIL_REQUEST = new RegExp(
  [
    // "email me ...", "email it/this/that", "mail us the report"
    String.raw`\b(?:e-?mail|mail)\s+(?:me|us|it|this|that)\b`,
    // "email the Pasadena market report", "email a full analysis" (at most three words before the noun)
    String.raw`\b(?:e-?mail|mail)\s+(?:(?:a|an|the|my|our|this|that|some)\s+)?(?:[\w'-]+\s+){0,3}?(?:${REPORT_WORD}|summary|recap)\b`,
    // "send this report to my email", "forward this to my inbox", "share the data via email"
    String.raw`\b${SEND_VERB}\b[^?]{0,80}?\b(?:to|into|in|by|via|through|over|as)\s+(?:my\s+|your\s+|an?\s+)?(?:e-?mail|inbox)\b`,
    // "send me an email with the breakdown", "shoot me an email"
    String.raw`\b${SEND_VERB}\s+(?:(?:me|us)\s+)?(?:an?\s+|the\s+)?e-?mail\b`,
    // "I want this report emailed to me" (not "the seller mailed me the disclosures")
    String.raw`\b(?:want|like|love|need|get|have)\b[^?]{0,60}?\b(?:e-?mailed|mailed)\b|\b(?:e-?mailed|mailed)\s+(?:to\s+(?:me|us)|over)\b`,
    // "a market report by email", "can I get the snapshot via email" (not "the agent told me by email")
    String.raw`\b(?:${REPORT_WORD}|summary|recap|listings?|homes?|copy|this|that|it|send|get|want|like|need)\b[^?]{0,40}?\b(?:by|via|through|over)\s+e-?mail\b`,
    // "send the report to pat@example.com"
    String.raw`\b(?:${SEND_VERB}|e-?mail|mail)\b[^?]{0,80}?\bto\s+${MAIL_ADDRESS}`,
  ].join("|"),
  "i",
);
/** Someone else emailing, or a document this assistant does not have, is not a request for a summary. */
export const EMAIL_NOT_OURS =
  /\b(?:agent|realtor|broker|seller|owner|landlord|lender|lister|they|he|she|someone|anyone)\s+(?:(?:can|could|will|would|should|might|may|to)\s+)?(?:e-?mail(?:ed)?|mail(?:ed)?|sen[dt])\b|\b(?:e-?mail|mail|send)\s+(?:me|us)\s+(?:the\s+|a\s+|any\s+|some\s+)?(?:[\w-]+\s+)?(?:disclosures?|documents?|docs|contracts?|paperwork|photos?|pictures?|floor\s*plans?|brochures?|flyers?|applications?|forms?|records?|history)\b|\b(?:can|could|should|do|may)\s+(?:i|we)\s+(?:e-?mail|mail|contact)\b|\b(?:e-?mail|mail|contact)\s+(?:them|him|her|(?:this|that|the|their)\s+(?:listing\s+)?(?:agent|realtor|broker|seller|owner|lister))\b/i;
/** Alerts when new homes are listed: something this assistant cannot do (the listing feed is a snapshot). */
export const EMAIL_ALERT =
  /\b(?:e-?mail|notify|alert|text|ping|tell|let)\s+(?:me|us)\s+(?:know\s+)?(?:when(?:ever)?|if|once|as\s+soon\s+as)\b|\b(?:set\s+up|create|turn\s+on|sign\s+(?:me\s+)?up\s+for)\s+(?:an?\s+)?(?:e-?mail\s+)?alerts?\b|\be-?mail\s+alerts?\b/i;
/** The report words that outweigh a listing word ("email me the home price analysis" is a report). */
export const STRONG_REPORT = /\b(?:report|analysis|breakdown|snapshot|overview|stats|statistics|insights?)\b/i;
/** What to send: a market report (D75). Checked only on a message that asks for email. */
export const EMAIL_REPORT = new RegExp(String.raw`\b${REPORT_WORD}\b`, "i");
/** The removed conversation summary (D75): a summary or recap that is not of a market. */
export const EMAIL_SUMMARY = /\b(?:summary|recap|conversation|chat|transcript|notes)\b/i;
/** The approval. It always contains the word "send": a bare "yes" approves nothing (ADR-0009). */
export const EMAIL_SEND = /^\s*(?:(?:yes|yeah|yep|ok(?:ay)?|sure|please|looks\s+good)[,.!]?\s+)?(?:please\s+)?send(?:\s+(?:it|that|the\s+(?:e-?mail|summary|report)))?(?:\s+(?:now|please))?\s*[.!]*$/i;
export const EMAIL_CANCEL = /^\s*(?:cancel(?:\s+(?:it|that|the\s+e-?mail))?|(?:do\s+not|don'?t)\s+send(?:\s+(?:it|that|anything))?|never\s*mind|stop|discard(?:\s+it)?)\s*(?:please)?\s*[.!]*$/i;
/** A whole message that cancels the email by name ("cancel the email", "don't email me a summary"): understood at any point, and never part of a longer question. */
export const EMAIL_CANCEL_NAMED =
  /^\s*(?:please\s+)?(?:cancel|forget(?:\s+about)?|never\s*mind|skip|(?:do\s+not|don'?t)\s+(?:send|e-?mail)(?:\s+(?:me|us))?|no\s+need\s+(?:for|to\s+(?:send|e-?mail)(?:\s+(?:me|us))?))(?:\s+(?:the|my|that|this|a|any))?(?:\s+(?:(?:market\s+)?(?:e-?mail|summary|recap|report)(?:\s+e-?mail)?|anything))?\s*(?:please)?\s*[.!]*$/i;
/** The noun that makes a cancellation about the email. */
export const EMAIL_NOUN = /\b(?:e-?mail|summary|recap|report)\b/i;
/** "Yes, that's right" to the address read-back. */
export const ADDRESS_YES = /^\s*(?:(?:yes|yeah|yep|yup|correct|right)[,.!]?\s*)?(?:(?:that'?s|that\s+is|it'?s|it\s+is|looks?)\s+(?:right|correct|good|it|fine)|it\s+is|correct|right)\s*[.!]*$/i;
export const ADDRESS_NO = /^\s*(?:(?:no|nope)[,.!]?\s*)?(?:(?:that'?s|that\s+is|it'?s|it\s+is)\s+(?:wrong|not\s+right|incorrect|not\s+it|not\s+correct)|wrong|incorrect|not\s+right|change\s+it)\s*[.!]*$/i;
/** An address said aloud ("pat at example dot com"): never taken, because a transcript mangles it. */
export const SPOKEN_ADDRESS = /\b[\w.]+\s+at\s+[\w.]+\s+dot\s+[a-z]{2,}\b/i;

/** "What's the agent's email?", "who is the listing agent?", "how do I contact the seller?" */
export const AGENT_CONTACT =
  /\b(?:listing\s+agent(?:'s)?|agent'?s|realtor'?s|broker'?s|seller'?s|lister'?s)\s+(?:e-?mail|phone|(?:phone\s+)?number|contact|cell|details)\b|\b(?:e-?mail|phone(?:\s+number)?|number|contact(?:\s+(?:info(?:rmation)?|details))?)\s+(?:of|for)\s+the\s+(?:listing\s+)?(?:agent|realtor|broker|seller)\b|\b(?:contact|call|reach|e-?mail|talk\s+to|speak\s+(?:to|with))\s+the\s+(?:listing\s+)?(?:agent|realtor|broker|seller)\b|\bwho(?:'s|\s+is)\s+the\s+(?:listing\s+)?(?:agent|realtor|broker)\b/i;
/** One listing by email ("email me the listing of 320 Bronze", "can you share an email of the listing?"), not a summary of the conversation. */
const LISTING_WORD = String.raw`(?:(?:the|this|that|these|those|both|my|our)\s+)?(?:(?:last|previous|selected|two|three|first|second|third)\s+)*(?:listings?|homes?|houses?|propert(?:y|ies)|#\s?\d)`;
export const LISTING_EMAIL = new RegExp(
  String.raw`\b(?:e-?mail|mail|send)\s+(?:me\s+|us\s+)?${LISTING_WORD}\b|\be-?mail\s+(?:of|for|about)\s+${LISTING_WORD}\b|\b(?:listings?|homes?|houses?|propert(?:y|ies)|#\s?\d)\b[^?]*\b(?:by|via|to\s+my)\s+e-?mail\b|^\s*send\s+(?:me\s+)?(?:both|them|these|those)(?:\s+(?:two|three))?\s*(?:please)?\s*[.!]*$`,
  "i",
);
/** Wanting to buy a home: "I want to buy #3", "we'd like to make an offer on 320 Bronze". */
export const BUY_INTENT = /\b(?:buy|purchase|make\s+an\s+offer\s+on|put\s+(?:in\s+)?an\s+offer\s+on)\b/i;
/** Questions this assistant has no data for. */
export const WEATHER = /\b(?:weather|forecast|temperature|how\s+(?:hot|cold|warm)\s+is\s+it|is\s+it\s+(?:raining|sunny|hot|cold))\b/i;

/** "Bye", "that's all": the conversation is over. */
export const CLOSE_HARD =
  /^\s*(?:(?:no[,.]?\s+)?(?:that'?s|that\s+is|that\s+will\s+be)\s+(?:all|it|everything)(?:\s+for\s+(?:now|today))?|(?:no[,.]?\s+)?nothing\s+else|i'?m\s+(?:done|all\s+set|finished)|all\s+set|(?:(?:ok(?:ay)?|thanks?|thank\s+you)[,.!]?\s+)?(?:bye(?:\s*bye)?|good\s*bye|see\s+you(?:\s+later)?|have\s+a\s+(?:good|nice|great)\s+(?:day|one|night|evening))|no[,.]?\s+(?:thanks?|thank\s+you)[,.]?\s+(?:that'?s\s+(?:all|it)|bye))(?:[,.!]?\s*(?:thanks?|thank\s+you))?\s*[.!]*$/i;
/** "Thanks" on its own: gets the closing message, and the conversation stays open. */
export const CLOSE_SOFT = /^\s*(?:(?:ok(?:ay)?[,.!]?\s+|great[,.!]?\s+|perfect[,.!]?\s+)?(?:thanks?|thank\s+you|thx|ty|cheers)(?:\s+(?:so\s+much|a\s+lot|very\s+much|again))?)\s*[.!]*$/i;

export type AudioCommand = "on" | "off" | "once" | "status";

const AUDIO_NOUN = String.raw`(?:audio|voice(?:\s+notes?)?|sound|speech)`;
const AUDIO_ON = new RegExp(
  String.raw`^\s*(?:(?:turn|switch)\s+(?:the\s+)?${AUDIO_NOUN}\s+on|(?:turn|switch)\s+on\s+(?:the\s+)?${AUDIO_NOUN}|${AUDIO_NOUN}\s+on|(?:enable|start|use)\s+(?:the\s+)?${AUDIO_NOUN}|(?:yes[,\s]+)?(?:send|i\s+want|i'd\s+like|give\s+me)\s+(?:me\s+)?(?:the\s+)?(?:audio|voice\s+notes?)|read\s+(?:everything|all|(?:the\s+|your\s+)?(?:answers|replies))\s+(?:aloud|out\s+loud|to\s+me)|speak\s+(?:to\s+me|the\s+answers|your\s+answers)|i\s+(?:can'?t|cannot|can\s+not)\s+read)\s*(?:please)?\s*[.!]*$`,
  "i",
);
const AUDIO_OFF = new RegExp(
  String.raw`^\s*(?:(?:turn|switch)\s+(?:the\s+)?${AUDIO_NOUN}\s+off|(?:turn|switch)\s+off\s+(?:the\s+)?${AUDIO_NOUN}|${AUDIO_NOUN}\s+off|(?:disable|stop|no|mute)\s+(?:the\s+)?${AUDIO_NOUN}|text\s+only|just\s+text|no\s+more\s+voice\s+notes?)\s*(?:please)?\s*[.!]*$`,
  "i",
);
const AUDIO_ONCE =
  /^\s*(?:read\s+(?:that|this|it)(?:\s+(?:aloud|out\s+loud|to\s+me|out))?|say\s+(?:that|it)(?:\s+(?:aloud|out\s+loud|again))?|(?:send|give)\s+(?:me\s+)?(?:that|this|it)\s+as\s+(?:audio|a\s+voice\s+note)|(?:audio|voice\s+note)\s+(?:for|of)\s+(?:that|this)|speak\s+(?:that|it))\s*(?:please)?\s*[.!?]*$/i;
const AUDIO_STATUS = /^\s*(?:is\s+(?:the\s+)?(?:audio|voice)\s+(?:on|off|enabled)|(?:audio|voice)\s*(?:status|\?))\s*[?.!]*$/i;
/** A bare answer to "Want these answers as voice notes too?". Narrower than YES_PATTERN: "ok" is not a choice. */
export const AUDIO_YES = /^\s*(?:yes|yeah|yep|yup|sure|please|yes\s+please|sure\s+thing)\s*[.!]*$/i;
export const AUDIO_NO = /^\s*(?:no|nope|nah|no\s+thanks?|no\s+thank\s+you|not\s+now)\s*[.!]*$/i;

/** "audio on", "audio off", "read that to me", "is audio on?": the user's choice about voice notes. */
export function parseAudioCommand(text: string): AudioCommand | null {
  if (AUDIO_STATUS.test(text)) return "status";
  if (AUDIO_ONCE.test(text)) return "once";
  if (AUDIO_OFF.test(text)) return "off";
  if (AUDIO_ON.test(text)) return "on";
  return null;
}

export const EXPLAIN_PATTERN =
  /^\s*(?:why\??|why(?:'s| is) that|how\s+(?:do|did|can)\s+you\s+(?:know|tell|get\s+that|figure)|what(?:'s| is|\s+are)\s+(?:that|those|these(?:\s+numbers)?)\s+based\s+on|where\s+(?:does|did|do)\s+(?:that|those(?:\s+numbers)?|these(?:\s+numbers)?|the\s+(?:data|numbers))\s+come\s+from|sources?\??|show\s+(?:me\s+)?(?:the\s+)?(?:data|numbers|evidence|sources?|math|workings?)|explain(?:\s+that)?|how\s+was\s+that\s+calculated)\s*[.!?]*$/i;

const UNDO_PATTERN =
  /^\s*(?:undo(?:\s+that)?|go\s+back|back|never\s?mind(?:\s+(?:the|that|about\s+the)\s+(?<slotA>[a-z][a-z\s]*?))?|forget\s+(?:the|that|about\s+the)\s+(?<slotB>[a-z][a-z\s]*?)|(?:drop|remove|scrap|lose|skip)\s+(?:the|that)\s+(?<slotC>[a-z][a-z\s]*?)(?:\s+(?:filter|limit|requirement|preference))?|without\s+the\s+(?<slotD>[a-z][a-z\s]*?)(?:\s+(?:filter|limit|requirement))?)\s*[.!?]*$/i;

const DECLINE_PATTERN =
  /^\s*(?:no\s+preference|no\s+pref|any(?:thing)?|whatever|doesn'?t\s+matter|don'?t\s+(?:care|mind)|not\s+sure|i'?m\s+flexible|flexible|skip|either|all\s+(?:of\s+them|types)|no\s+idea|dunno|you\s+(?:pick|choose|decide)|surprise\s+me|(?:just\s+)?show\s+me(?:\s+(?:a\s+few|some|what(?:'s| is)\s+available|(?:a\s+few\s+)?options|what\s+you\s+have))?|a\s+few\s+options(?:\s+first)?|not\s+really)\s*[.!?]*$/i;

export const YES_PATTERN = /^\s*(?:yes|yeah|yep|yup|correct|right|exactly|absolutely|definitely|that(?:'s| is)\s+(?:right|it|the\s+one)|sure|please|ok(?:ay)?|go\s+ahead|do\s+it|that\s+one|the\s+same|show\s+(?:me|them))(?:[,\s]+(?:please|thanks|thank\s+you|do|go\s+ahead|show\s+me|that\s+would\s+be\s+great))?\b[\s!.]*$/i;
export const NO_PATTERN = /^\s*(?:no|nope|nah|not\s+that\s+one|wrong\s+(?:one|city)|a\s+different\s+(?:one|city)|another\s+(?:one|city)|somewhere\s+else)\b(?!\s+(?:max|limit|cap|hoa|pool|preference|pref|idea))/i;

/** "#2" or "the second one" mentioned inside a longer sentence ("is there wiggle room on #2"). */
export function parseEmbeddedReference(message: string): Reference | null {
  const match = message.match(/#\s?(?<hash>[1-9]|10)\b|\bnumber\s+(?<num>[1-9]|10)\b|\bthe\s+(?<ord>first|second|third|fourth|fifth|last)\s+(?:one|listing|home|house|property)\b|\bthe\s+(?<word>[a-z][a-z'.-]*(?:\s+[a-z][a-z'.-]*)?)\s+(?:one|listing|home|house)\b/i);
  if (!match?.groups) return null;
  return referenceFromGroups(match.groups, false, true);
}

export const RECALL_PATTERN =
  /\b(?:what\s+(?:did|have)\s+we\s+(?:talk(?:ed)?\s+about|discuss(?:ed)?|cover(?:ed)?|look(?:ed)?\s+at)|what\s+was\s+(?:the|our|my)\s+(?:last|previous|earlier)\s+(?:conversation|chat|session|search)|(?:the\s+)?(?:last|previous|earlier)\s+(?:conversation|chat|session)|conversation\s+history|chat\s+history|what\s+did\s+we\s+(?:say|do)\s+last\s+time|summari[sz]e\s+(?:our|this|the)\s+(?:conversation|chat|session|search)|(?:a\s+)?(?:recap|summary)\s+(?:of\s+)?(?:our|this|the)?\s*(?:conversation|chat|session|search)?|where\s+(?:were|are)\s+we|what\s+(?:was|am)\s+i\s+looking\s+(?:at|for)|remind\s+me\s+(?:what|where|which)|what\s+have\s+i\s+(?:searched|asked|seen)|catch\s+me\s+up|what\s+do\s+you\s+remember|what\s+(?:did\s+i|have\s+i)\s+(?:say|said|tell\s+you|told\s+you))\b/i;

export const RESUME_PATTERN =
  /\b(?:pick\s+up\s+where\s+(?:we|i)\s+left\s+off|continue\s+(?:from\s+)?(?:last\s+time|where\s+we\s+(?:left\s+off|were))|resume|same\s+(?:search\s+)?as\s+last\s+time|what\s+i\s+was\s+looking\s+at\s+last\s+time|(?:go\s+)?back\s+to\s+my\s+(?:last|previous|earlier)\s+search|my\s+(?:last|previous)\s+search)\b/i;

export const RECOMMEND_PATTERN =
  /\b(?:recommend(?:ation)?s?|suggest(?:ion)?s?|what\s+(?:else\s+)?(?:would|might|do\s+you\s+think)\s+i(?:'d)?\s+like|what\s+should\s+i\s+(?:look\s+at|see|consider|check\s+out)|(?:good|best|top)\s+(?:options|picks|fits|matches|choices)|(?:your\s+)?picks?\s+for\s+me|anything\s+(?:else\s+)?(?:i(?:'d)?|you(?:'d)?)\s+(?:like|think\s+i(?:'d)?\s+like)|more\s+recommendations|other\s+(?:options|suggestions|recommendations)|similar\s+(?:homes?|places?|options?|listings?)\s+(?:to|but|with|under|in)|similar\s+to\s+(?:this|that|#\s?\d|the\s+\w+\s+one|number\s+\d)|(?:homes?|places?|something|anything|options?)\s+like\s+(?:this|that|#\s?\d|the\s+\w+\s+one)\b|like\s+(?:this|that|#\s?\d|the\s+\w+\s+one)\s+but\b)/i;

const ORDINAL_REF = "(?:#\\s?(?<hash>[1-9]|10)|number\\s+(?<num>[1-9]|10)|(?:the\\s+)?(?<ord>first|second|third|fourth|fifth|last)(?:\\s+one)?|(?<that>this|that)\\s+one|the\\s+(?<word>[a-z][a-z\\s'.-]*?)\\s+one)";
const DISLIKE_PATTERN = new RegExp(`^\\s*(?:not|no\\s+to|skip|drop|dislike|i\\s+don'?t\\s+like|remove|less\\s+like|fewer\\s+like)\\s+${ORDINAL_REF}`, "i");
const LIKE_PATTERN = new RegExp(`\\b(?:more\\s+like|i\\s+like|love|prefer)\\s+${ORDINAL_REF}`, "i");
const EXPLAIN_REF_PATTERN = new RegExp(`^\\s*why\\s+(?:did\\s+you\\s+(?:pick|choose|recommend|suggest)\\s+|is\\s+|was\\s+)?${ORDINAL_REF}\\s*(?:there|here|on\\s+the\\s+list|recommended)?\\s*[?!.]*$`, "i");
export const SAME_CITY_PATTERN = /\b(?:same\s+city\s+only|only\s+(?:in\s+)?(?:the\s+)?same\s+city|stay\s+in\s+(?:the\s+same\s+city|town)|nothing\s+outside\s+(?:the\s+)?(?:city|town))\b/i;

function refFrom(match: RegExpMatchArray | null): Reference | null {
  if (!match?.groups) return null;
  const g = match.groups;
  if (g.that) return { word: "this one", wantsSimilar: false, wantsDetails: false };
  return referenceFromGroups(g, false, false);
}

/** "more like #1, less like #3", "not this one", "why #3?", "same city only". */
export function parseFeedback(message: string): { like: Reference[]; dislike: Reference[]; sameCityOnly?: boolean; explain?: Reference } | null {
  const like: Reference[] = [];
  const dislike: Reference[] = [];
  const explain = refFrom(message.match(EXPLAIN_REF_PATTERN));
  // Split on "and" / "," so "more like #1 and less like #3" yields both.
  for (const part of message.split(/,|\band\b|\bbut\b/i)) {
    const d = refFrom(part.match(DISLIKE_PATTERN));
    if (d) dislike.push(d);
    const l = refFrom(part.match(LIKE_PATTERN));
    if (l) like.push(l);
  }
  const sameCityOnly = SAME_CITY_PATTERN.test(message) || undefined;
  if (!like.length && !dislike.length && !sameCityOnly && !explain) return null;
  return { like, dislike, ...(sameCityOnly ? { sameCityOnly } : {}), ...(explain ? { explain } : {}) };
}

/**
 * Issues-3 U3: "is it a good price?", "is this a fair price?", "is the price reasonable?" with no price named. About the
 * home in view this is its negotiating picture (asking price against comparable sales); the router checks the focus.
 */
export const HOME_PRICE_QUESTION =
  /\bis\s+(?:this|that|it)(?:\s+(?:home|house|one|listing|place|condo))?\s+(?:a\s+)?(?:good|fair|reasonable|decent|great|ok|okay|sensible)\s+(?:price|deal|buy)\b|\bis\s+(?:the|its|this|that)\s+(?:asking\s+)?price\s+(?:good|fair|reasonable|ok|okay|right|too\s+high)\b|\b(?:is\s+)?(?:this|that|it)\s+(?:priced\s+(?:right|fairly|well)|worth\s+the\s+(?:price|money))\b/i;

/** "Where is it?", "what's the address?", "show it on a map": where the home in view is. The whole message is the question. */
export const HOME_LOCATION =
  /^\s*(?:where(?:'s|\s+is)\s+(?:it|this|that|the)(?:\s+(?:one|home|house|place|listing|property|condo))?(?:\s+(?:located|exactly))?|where\s+(?:exactly\s+)?is\s+(?:it|this|that)\s+located|what(?:'s|\s+is)\s+(?:the|its|this\s+home's|the\s+home's)\s+(?:exact\s+|full\s+)?address|(?:show\s+(?:me\s+)?)?(?:it|this|that)\s+on\s+(?:a|the)\s+map|show\s+me\s+(?:the\s+)?map)\s*[?.!]*\s*$/i;

/** "Show me listing 1118375601": the message a web chat link sends, typed by hand or pasted. */
export const LISTING_BY_ID = /^\s*show\s+me\s+listing\s+([A-Za-z0-9_-]{1,40})\s*[.!?]*\s*$/i;

/** "MLS# 1118375601", "MLS number 1118375601": the number an email or a listing site shows for a home. */
export const MLS_NUMBER = /\bMLS\s*(?:#|number|no\.?|num\.?)?\s*:?\s*#?\s*(\d{6,12})\b/i;

export const NEGOTIATE_PATTERN =
  /\b(?:offer\s+(?:less|below|under|lower)|(?:less|lower)\s+than\s+(?:the\s+)?asking|below\s+asking|under\s+asking|negotiat|low\s*ball|wiggle\s+room|room\s+to\s+(?:negotiate|bargain|haggle)|haggle|(?:make\s+)?a\s+lower\s+offer|is\s+the\s+price\s+firm|would\s+they\s+(?:take|accept)\s+less|(?:can|could|should)\s+i\s+offer|what\s+should\s+i\s+offer|how\s+much\s+(?:should|could)\s+i\s+offer|overpaying|good\s+deal\s+on\s+(?:this|that|#)|is\s+(?:this|that|it)\s+overpriced)\b/i;

const SLOT_WORDS: ReadonlyArray<readonly [RegExp, keyof PropertyFilters]> = [
  [/\bpool\b/i, "pool"],
  [/\bview/i, "view"],
  [/\bhoa\b/i, "maxHoa"],
  [/\b(?:budget|price|max(?:imum)?|cap|limit)\b/i, "maxPrice"],
  [/\bmin(?:imum)?\b/i, "minPrice"],
  [/\b(?:beds?|bedrooms?)\b/i, "beds"],
  [/\b(?:baths?|bathrooms?)\b/i, "baths"],
  [/\b(?:lot|acre|acreage|land)\b/i, "minLotSqft"],
  [/\b(?:size|sq\s*ft|square\s+f(?:ee|oo)t|footage)\b/i, "sqft"],
  [/\bfireplaces?\b/i, "fireplace"],
  [/\b(?:waterfront|lakefront|oceanfront|beachfront)\b/i, "waterfront"],
  [/\bbasements?\b/i, "basement"],
  [/\b(?:new\s+(?:construction|builds?)|brand\s+new)\b/i, "newConstruction"],
  [/\b(?:year(?:\s+built)?|built|age|decade|older|newer)\b/i, "minYearBuilt"],
  [/\b(?:school|district)s?\b/i, "schoolDistrict"],
  [/\b(?:type|condo|townhome|townhouse|single\s*family|house)\b/i, "type"],
  [/\b(?:city|location|area|town)\b/i, "city"],
  [/\bgarage\b/i, "garage"],
  [/\b(?:listing\s+age|new\s+listings?|days\s+on\s+market|how\s+recent)\b/i, "maxDaysOnMarket"],
  [/\b(?:stor(?:y|ies|ey)|level|stairs)\b/i, "stories"],
];

export function filterFromWords(words: string | undefined): keyof PropertyFilters | null {
  if (!words) return null;
  for (const [pattern, field] of SLOT_WORDS) if (pattern.test(words)) return field;
  return null;
}

export interface UndoCommand {
  /** The one filter to drop, or null to pop the last change. */
  field: keyof PropertyFilters | null;
}

export function parseUndo(message: string): UndoCommand | null {
  const match = UNDO_PATTERN.exec(message);
  if (!match) return null;
  const words = match.groups?.slotA ?? match.groups?.slotB ?? match.groups?.slotC ?? match.groups?.slotD;
  if (words && !filterFromWords(words)) return null; // "forget the whole thing" is not an undo we understand
  return { field: filterFromWords(words) };
}

export function isDecline(message: string): boolean {
  return DECLINE_PATTERN.test(message);
}

const ORDINALS: Record<string, number> = {
  first: 1, "1st": 1, one: 1,
  second: 2, "2nd": 2, two: 2,
  third: 3, "3rd": 3, three: 3,
  fourth: 4, "4th": 4, four: 4,
  fifth: 5, "5th": 5, five: 5,
  sixth: 6, "6th": 6, seventh: 7, "7th": 7, eighth: 8, "8th": 8, ninth: 9, "9th": 9, tenth: 10, "10th": 10,
  last: -1,
};

const ORDINAL_WORDS = "first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th|last";
const ITEM_NOUN = "(?:\\s+(?:one|listing|home|house|property|place|option|result|match))?";
// "#2", "number 2", "the second one", "the Topanga one", "that cabin", "the cheapest"
const TARGET = `(?:#\\s?(?<hash>[1-9]|10)|(?:number|no\\.?|option|listing|result)\\s+(?<num>[1-9]|10)|(?:the\\s+)?(?<ord>${ORDINAL_WORDS})${ITEM_NOUN}|the\\s+(?<word>[a-z][a-z\\s'.-]*?)\\s+(?:one|listing|home|house|property|place)|(?:that|this)\\s+(?!(?:but|with|without|under|over|in|and|or|near)\\b)(?<that>[a-z][a-z'.-]*(?:\\s+(?!(?:but|with|without|under|over|in|and|or|near)\\b)[a-z][a-z'.-]*)?)(?:\\s+one)?|the\\s+(?<superl>cheapest|priciest|most\\s+expensive|biggest|largest|smallest|newest)${ITEM_NOUN})`;

const SIMILAR_PATTERN = new RegExp(
  `^\\s*(?:(?:show|find|get|give)\\s+(?:me\\s+)?)?(?:more|something|anything|homes?|houses?|listings?|places?|options?|others?|similar(?:\\s+ones)?)\\s+(?:like|similar\\s+to|along\\s+the\\s+lines\\s+of)\\s+(?:that|this|those|these|it|${TARGET})\\s*[.!?]*$`,
  "i",
);

const DETAILS_PATTERN = new RegExp(
  `^\\s*(?:(?:tell|show)\\s+me\\s+(?:more\\s+)?(?:about|on)|(?:more\\s+)?(?:details?|info(?:rmation)?|photos?|description)\\s+(?:on|for|about|of)|what\\s+about|open|describe|more\\s+on)\\s+${TARGET}\\s*[.!?]*$`,
  "i",
);

const BARE_PATTERN = new RegExp(`^\\s*${TARGET}\\s*[.!?]*$`, "i");

// Choosing or asking about one shown home in a sentence: "I want home #3", "No, I meant the second one",
// "Can you share more details on #1". Only a number or an ordinal counts here, so "I want the bigger one"
// stays a refinement.
const SELECT_PATTERN = new RegExp(
  `^\\s*(?:(?:no|nope|ok(?:ay)?|yes|actually)[,.!]?\\s+)?(?:i\\s+(?:want|like|choose|pick|prefer|mean|meant|will\\s+take|would\\s+like)|i'll\\s+take|i'd\\s+like|let'?s\\s+(?:go\\s+with|see|look\\s+at)|go\\s+with|select|choose|pick|show\\s+me|open|(?:i'?m\\s+)?interested\\s+in|(?:(?:i\\s+|we\\s+)?(?:want|would\\s+like|'d\\s+like)\\s+to\\s+)?(?:buy|purchase|make\\s+an\\s+offer\\s+on)|(?:(?:can|could|would)\\s+you\\s+)?(?:please\\s+)?(?:share|give|show|tell|send)\\s+(?:me\\s+)?(?:some\\s+)?(?:more\\s+)?(?:details?|info(?:rmation)?)\\s+(?:on|for|about|of))\\s+(?:(?:#\\s?|(?:home|house|listing|property|option|number|no\\.?)\\s+#?\\s?)(?<hash>[1-9]|10)(?:\\s+(?:one|home|house|listing|property))?|(?:the\\s+)?(?<ord>${ORDINAL_WORDS})(?:\\s+(?:one|home|house|listing|property|option))?)\\s*(?:please)?\\s*[.!?]*$`,
  "i",
);

function referenceFromGroups(groups: Record<string, string | undefined> | undefined, similar: boolean, details: boolean): Reference {
  const index = groups?.hash ?? groups?.num;
  const ord = groups?.ord?.toLowerCase();
  const word = groups?.word ?? groups?.that ?? groups?.superl;
  return {
    index: index ? Number(index) : ord ? ORDINALS[ord] : undefined,
    word: word?.trim().toLowerCase(),
    wantsSimilar: similar,
    wantsDetails: details,
  };
}

/** "#2", "the second one", "more like that", "tell me about the Topanga one". */
export function parseReference(message: string): Reference | null {
  const similar = SIMILAR_PATTERN.exec(message);
  if (similar) {
    const ref = referenceFromGroups(similar.groups, true, false);
    return ref;
  }
  const details = DETAILS_PATTERN.exec(message);
  if (details) return referenceFromGroups(details.groups, false, true);
  const bare = BARE_PATTERN.exec(message);
  if (bare) return referenceFromGroups(bare.groups, false, true);
  const selected = SELECT_PATTERN.exec(message);
  if (selected) return referenceFromGroups(selected.groups, false, true);
  return null;
}

const UNSUPPORTED: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:school|district)s?\b/i, "school quality"],
  [/\bcommute|close(?:r)? to (?:work|downtown|the beach|the ocean|transit|a train)|near (?:the )?(?:beach|ocean|transit|a train|downtown)\b/i, "distance to a place"],
  [/\b(?:lot|acre|acreage|yard size)\b/i, "lot size"],
  [/\b(?:parking|carport|driveway)\b(?!.*\bgarage\b)/i, "parking"],
  [/\bpet|dog|cat\b/i, "pet rules"],
  [/\b(?:newer|new(?:ly)? (?:built|construction)|built after|recent build)\b/i, "year built"],
  [/\b(?:quieter|quiet(?:er)? street|less traffic)\b/i, "noise level"],
  [/\b(?:safe(?:r|ty)?|crime)\b/i, "safety"],
  [/\b(?:walkable|walk score)\b/i, "walkability"],
];

/** Relative changes to a shown result set. Null when the message holds none. */
export function parseRefinement(message: string): Refinement | null {
  const refinement: Refinement = { remove: [], unsupported: [] };
  let found = false;

  if (/\b(?:cheaper|less\s+expensive|lower\s+price|more\s+affordable|less\s+money|lower\s+budget|something\s+cheaper)\b/i.test(message)) {
    refinement.price = "lower";
    found = true;
  } else if (/\b(?:pricier|more\s+expensive|nicer|fancier|higher\s+(?:end|budget)|upscale|bigger\s+budget)\b/i.test(message)) {
    refinement.price = "higher";
    found = true;
  }
  if (/\b(?:bigger|larger|more\s+(?:space|room|square\s+f(?:ee|oo)t|sq\s*ft)|roomier|more\s+spacious)\b/i.test(message)) {
    refinement.size = "bigger";
    found = true;
  } else if (/\b(?:smaller|less\s+space|cozier|more\s+compact|easier\s+to\s+maintain)\b/i.test(message)) {
    refinement.size = "smaller";
    found = true;
  }
  if (/\b(?:more\s+(?:bed(?:room)?s|beds)|an?\s+extra\s+(?:bed(?:room)?)|one\s+more\s+(?:bed(?:room)?)|another\s+bedroom)\b/i.test(message)) {
    refinement.beds = "more";
    found = true;
  } else if (/\b(?:fewer\s+(?:bed(?:room)?s|beds)|one\s+less\s+(?:bed(?:room)?)|smaller\s+(?:bed\s+count))\b/i.test(message)) {
    refinement.beds = "fewer";
    found = true;
  }
  const removal = message.match(/\b(?:no|without\s+(?:a|an|the)?|skip\s+the|drop\s+the|remove\s+the|forget\s+the)\s+(pool|views?|hoa\s+(?:limit|cap)|budget|price\s+limit|max(?:imum)?(?:\s+price)?|type\s+(?:filter|preference)|bed\s+requirement)\b/i);
  if (removal?.[1]) {
    const field = filterFromWords(removal[1]);
    if (field) {
      refinement.remove.push(field);
      found = true;
    }
  }
  for (const [pattern, label] of UNSUPPORTED) {
    if (pattern.test(message) && !refinement.unsupported.includes(label)) refinement.unsupported.push(label);
  }
  if (refinement.unsupported.length) found = true;

  return found ? refinement : null;
}
