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
