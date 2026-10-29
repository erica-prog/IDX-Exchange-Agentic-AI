// Requests for sold homes as homes (ADR-0007, D10-B): "3 bed homes that sold in
// Pasadena under $1.5M", "sold condos in Irvine", and "what did homes like #2
// sell for". A bare "what sold recently in La Jolla" stays a recent-sales list
// from the market agent, now numbered so "#2" opens the sale.

/** Explicitly about sold homes: a home noun next to "sold" or "closed". */
export const SOLD_HOMES_PATTERN =
  /\b(?:homes?|houses?|condos?|condominiums?|townhomes?|townhouses?|properties|places|ones|cabins?|lofts?|listings)\s+(?:(?:with|without|in|near|on|under|over|above|below|at|around|from|up\s+to)\b[^,.?!;]{0,40}?\s+)?(?:that\s+|which\s+)?(?:have\s+|has\s+|had\s+|were\s+|was\s+)?(?:recently\s+|just\s+|already\s+)?(?:sold|closed)\b(?!\s+for\b)|\b(?:recently\s+)?(?:sold|closed)\s+(?:\d+[\s-]*(?:bd|br|beds?|bedrooms?)\s+)?(?:(?:single[\s-]*family|detached|luxury|new|cheap|affordable|waterfront)\s+)?(?:homes?|houses?|condos?|townhomes?|townhouses?|properties|listings)\b/i;

/** Sales like one home: comps for a specific listing rather than a whole city. */
export const SIMILAR_SALES_PATTERN =
  /\b(?:similar|comparable)\s+(?:sales|closings|sold\s+homes)\b|\bsales\s+like\b|\bcomps?\s+(?:for|on|of)\s+(?:#|number|this|that|the)|\bwhat\s+(?:did|have|do)\s+(?:homes?|houses?|ones?|places?|condos?)\s+like\s+.+?\s+(?:sell|sold|go|gone)\s+for\b|\b(?:homes?|houses?|ones?)\s+like\s+(?:this|that|it|#\s?\d+)\s+(?:that\s+)?(?:sold|have\s+sold)\b/i;

/** Statistics words: "average price of homes that sold" is a market question, not a list. */
export const SOLD_STATISTICS_PATTERN =
  /\b(?:median|average|avg|typical|trend(?:s|ing)?|per\s+sq|price\s+per|days\s+on\s+market|sale[- ]to[- ]list|how\s+many|count|percent(?:age)?|share|market\b|(?:over|above|below)\s+asking|rising|falling|dropping|climbing|going\s+(?:up|down)|compare|comparison|\bvs\.?\b|versus|fastest|slowest|quickest|how\s+(?:fast|quickly|long)|good\s+time|buyer'?s|seller'?s|most\s+homes|most\s+of\s+them)\b/i;
