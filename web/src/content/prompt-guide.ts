// The IDX Exchange User Prompt Guide as a web page (D90; Figma "User prompt guide"). The source text is
// docs/user-prompt-guide.md, which is kept locally and not tracked, so the page carries its own copy.
// test/ui/guides-content.test.ts sends every copyable prompt through the router and checks it reaches the feature
// this guide promises (`expect`), so the page cannot advertise a prompt the assistant does not understand.

/** The router intent a standalone prompt must reach; follow-ups that need an earlier list are not checked. */
export type ExpectedIntent = "search" | "market" | "knowledge" | "help" | "describe" | "sold_search" | "email" | "reference" | "recommend" | "comps";

export type GuideBlock =
  | { kind: "prompt"; text: string; expect?: ExpectedIntent }
  /** Short follow-ups in two columns: what to say, what it does. */
  | { kind: "follow"; items: { say: string; does: string }[]; boxed?: boolean }
  /** The green "helpful context" panel. */
  | { kind: "context"; text: string }
  | { kind: "p"; text: string }
  /** A grey panel with a label: numbered steps, an optional example chip, and a note. */
  | { kind: "panel"; label: string; steps?: string[]; chip?: string; text?: string; note?: string }
  | { kind: "steps"; items: { title: string; text: string }[] }
  | { kind: "example"; number: number; title: string; steps: string[]; note: string };

export interface GuideSection {
  id: string;
  number: number;
  title: string;
  navTitle: string;
  lead: string;
  blocks: GuideBlock[];
}

export const GUIDE_UPDATED = "November 25, 2026";

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "start",
    number: 1,
    title: "Start with your goal",
    navTitle: "Start with your goal",
    lead: "Everyday questions work in web chat and WhatsApp. Choose an opening message, then adapt it to your needs.",
    blocks: [
      { kind: "prompt", text: "Find three-bedroom homes in Irvine under $1.2 million.", expect: "search" },
      { kind: "prompt", text: "How is the market in Pasadena?", expect: "market" },
      { kind: "prompt", text: "What does days on market mean?", expect: "knowledge" },
      { kind: "prompt", text: "Help.", expect: "help" },
      {
        kind: "context",
        text: "For home searches, include a California city, budget, and must-have features. Not sure about your budget? Start with the city or say “show me”. Read the source date: a listing snapshot does not confirm availability today.",
      },
    ],
  },
  {
    id: "find",
    number: 2,
    title: "Find homes and refine your search",
    navTitle: "Find and refine homes",
    lead: "Be practical or describe the kind of place you want. Then adjust one requirement at a time.",
    blocks: [
      { kind: "prompt", text: "Single-family homes in Hemet with a garage and no HOA.", expect: "search" },
      { kind: "prompt", text: "Somewhere quiet among tall trees, far from traffic.", expect: "describe" },
      {
        kind: "follow",
        items: [
          { say: "More", does: "Request the next results, when available." },
          { say: "Under $800,000", does: "Change the price cap." },
          { say: "What about Glendale?", does: "Change the location." },
          { say: "How about condos?", does: "Change the property type." },
          { say: "Never mind the pool", does: "Remove a requirement." },
          { say: "Go back", does: "Restore the previous search, when available." },
        ],
      },
      {
        kind: "context",
        text: "Check the new search heading after each change. “HOA not reported” means unknown, not no fee. Description matches do not verify noise, views, neighborhood conditions, or school quality. Review any requirement the assistant relaxes.",
      },
    ],
  },
  {
    id: "compare",
    number: 3,
    title: "Open a home and compare alternatives",
    navTitle: "Open and compare homes",
    lead: "Use a home number from the latest list. If several lists have appeared, use the address and city of a home already shown.",
    blocks: [
      { kind: "prompt", text: "Tell me about #2." },
      { kind: "prompt", text: "More like #2 and less like #3." },
      {
        kind: "follow",
        items: [
          { say: "Why #1?", does: "Inspect the comparison criteria." },
          { say: "Same city only.", does: "Keep alternatives in the same city." },
          { say: "Cheaper.", does: "Refine the alternatives by price." },
          { say: "Similar sales to #2.", does: "Explore recorded sale evidence." },
          { say: "Who is the listing agent?", does: "Request listing contact details." },
        ],
      },
      {
        kind: "context",
        text: "A similarity score is a match within the available data, not a guarantee of suitability. Asking “Can I offer less than asking?” can surface price changes and comparable sales; the assistant cannot see every factor or act on your behalf.",
      },
    ],
  },
  {
    id: "market",
    number: 4,
    title: "Understand a California housing market",
    navTitle: "Understand a market",
    lead: "Name a city and, when useful, a property type, measure, and reporting period.",
    blocks: [
      { kind: "prompt", text: "Give me the full analysis for Pasadena.", expect: "market" },
      { kind: "prompt", text: "Median price for three-bedroom condos in San Diego over the last three months.", expect: "market" },
      { kind: "prompt", text: "Compare Irvine and Pasadena on days on market.", expect: "market" },
      {
        kind: "follow",
        items: [
          { say: "The full analysis", does: "Expand a city-specific answer." },
          { say: "Give me the short version", does: "Condense the answer." },
          { say: "Why?", does: "Inspect sources, geography, period, and freshness." },
        ],
      },
      {
        kind: "context",
        text: "Market statistics describe recorded closed sales. A change in the average sale price can reflect which homes sold—not the value change of an individual home. If a requested period is unavailable, the answer should explain the gap rather than invent a comparison.",
      },
    ],
  },
  {
    id: "sold",
    number: 5,
    title: "Explore homes that sold",
    navTitle: "Explore sold homes",
    lead: "Say “sold” explicitly to distinguish completed sales from homes listed for sale.",
    blocks: [
      { kind: "prompt", text: "Three-bedroom homes that sold in Pasadena under $1.5 million in the last three months.", expect: "sold_search" },
      { kind: "prompt", text: "What sold recently in La Jolla around 2,000 square feet?", expect: "comps" },
      {
        kind: "context",
        text: "Ask “more” for additional records or “#2” for details. Sale prices describe completed transactions. Sold homes are not automatically available to buy.",
      },
    ],
  },
  {
    id: "primer",
    number: 6,
    title: "Learn with the real estate data primer",
    navTitle: "Ask the primer",
    lead: "The primer explains real estate concepts. Choose how you want to use it for your channel.",
    blocks: [
      {
        kind: "panel",
        label: "Web chat · Document-only source",
        steps: [
          "Select Ask the primer beside the message input.",
          "Check that the source chip appears.",
          "Ask your explanation question.",
          "Select Clear to return to listing or market-data questions.",
        ],
        chip: "Source: Real Estate Data Analyst Primer · Clear",
        note: "While selected, answers are restricted to the primer. Topics outside it should be identified as not covered; current homes or market figures may require clearing the source first.",
      },
      { kind: "prompt", text: "What is the transaction lifecycle?", expect: "knowledge" },
      { kind: "prompt", text: "What is List Price vs. Close Price?", expect: "knowledge" },
      {
        kind: "panel",
        label: "WhatsApp · Primer preference",
        text: "Send “enable the primer always.” Read the explanation, then reply “yes” to enable it or “no” to leave it off. Send “primer off” to turn the preference off.",
        note: "This puts the primer first for explanations. It is different from web chat’s document-only source selection.",
      },
      {
        kind: "context",
        text: "Ask “tell me more” immediately after a definition, or “why?” for supporting sources. The assistant’s calculation rules can differ from general definitions in the primer. Ask “How do you compute days on market?” and check the named source.",
      },
    ],
  },
  {
    id: "email",
    number: 7,
    title: "Email selected homes or a market report",
    navTitle: "Email homes or reports",
    lead: "Choose the information first, then confirm the recipient and preview before approving delivery.",
    blocks: [
      { kind: "prompt", text: "Email me listings #1 and #3." },
      { kind: "prompt", text: "Email me listings: 27190 Columbia Street, Hemet, 40258 Narrow Lane, Big Bear Lake and 13679 Calle Romano, Tijuana"},
      { kind: "prompt", text: "Email me a market report for Pasadena.", expect: "email" },
      {
        kind: "p",
        text: "Select up to five homes per listing email. For an open home, say “email me this listing.” If you have moved between lists, use the addresses instead of earlier numbers.",
      },
      {
        kind: "steps",
        items: [
          { title: "Type the recipient address", text: "Use a standard address, such as name@example.com." },
          { title: "Confirm the address", text: "Check the address read back. Reply “yes” if correct or “no” to correct it." },
          { title: "Review the preview", text: "Check recipient, subject, selected homes or city, and data dates." },
          { title: "Approve or cancel", text: "Reply “send” immediately after the preview, or “cancel” to discard it." },
        ],
      },
      {
        kind: "context",
        text: "“Yes” confirms the address—it does not approve sending. An unrelated next question sets the draft aside; request a new preview before sending later. If delivery is unconfirmed, check your inbox and spam before requesting another email.",
      },
      {
        kind: "p",
        text: "Listing emails include selected details and source dates; photos and full descriptions stay in chat. WhatsApp-origin listing emails link back to WhatsApp; local web-origin emails omit that button.",
      },
      {
        kind: "p",
        text: "Conversation-summary emails and automatic new-listing alerts are not available. Use “what did we talk about?” for a recap inside chat.",
      },
    ],
  },
  {
    id: "voice",
    number: 8,
    title: "Use spoken replies on WhatsApp",
    navTitle: "WhatsApp spoken replies",
    lead: "WHATSAPP ONLY · Where voice is enabled, these commands control spoken replies.",
    blocks: [
      {
        kind: "follow",
        boxed: true,
        items: [
          { say: "Audio on", does: "Request spoken replies alongside written answers." },
          { say: "Audio off", does: "Return to written replies only." },
          { say: "Read that to me", does: "Hear the previous answer once." },
          { say: "Is audio on?", does: "Check your preference." },
        ],
      },
      {
        kind: "context",
        text: "Spoken replies may be shorter. Read the text for complete figures, sources, and contact information. Type email addresses rather than dictating them. These controls apply to WhatsApp; browser speech is separate.",
      },
    ],
  },
  {
    id: "track",
    number: 9,
    title: "Keep your conversation on track",
    navTitle: "Manage your conversation",
    lead: "Continue, recap, or start again. Keep your goal and city explicit if the conversation changes direction.",
    blocks: [
      {
        kind: "follow",
        boxed: true,
        items: [
          { say: "What did we talk about?", does: "Review the conversation in chat." },
          { say: "Pick up where we left off.", does: "Resume the conversation." },
          { say: "Reset.", does: "Start again." },
          { say: "Bye.", does: "Finish the conversation." },
        ],
      },
      {
        kind: "context",
        text: "Memory is limited: a recap or resumed search may not reproduce every earlier detail. In web chat, New chat starts a separate conversation, so previous home numbers do not carry over. Answer a yes-or-no question before moving to a different topic.",
      },
    ],
  },
  {
    id: "examples",
    number: 10,
    title: "Try a complete conversation",
    navTitle: "Example conversations",
    lead: "Follow one path from the first question to a useful next step. Adapt cities, budgets, and home numbers to the results actually shown.",
    blocks: [
      {
        kind: "example",
        number: 1,
        title: "Search and email selected homes",
        steps: [
          "Find three-bedroom homes in Los Angeles under $1.5 million.",
          "Tell me about #2.",
          "Can I offer less than asking?",
          "Email me listings #1 and #2.",
        ],
        note: "Type and confirm your email address, review the preview, then reply “send” or “cancel”. Matching homes must be available in the feed.",
      },
      {
        kind: "example",
        number: 2,
        title: "Understand a market and email its report",
        steps: ["How is the market in Pasadena?", "Give me the full analysis.", "Why?", "Email me a market report for Pasadena."],
        note: "Confirm the recipient, review the report preview and data dates, then reply “send” or “cancel”.",
      },
      {
        kind: "example",
        number: 3,
        title: "Read the primer, then return to searching",
        steps: [
          "Select Ask the primer in web chat.",
          "What does days on market mean?",
          "Tell me more.",
          "What are the property types?",
          "Select Clear.",
          "Find condos in San Diego under $800,000.",
        ],
        note: "Clear the document-only source before switching back to a home search.",
      },
    ],
  },
];

export const BEFORE_RELYING = [
  "Check whether a price is an asking price, completed sale price, or estimate. Check the location, reporting period, and date of the underlying data—not just when the answer was prepared.",
  "Missing information means unknown, not zero or no. Verify availability and important property details with the listing contact before making decisions.",
];
