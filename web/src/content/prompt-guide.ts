// The User prompt guide page. Its source, docs/user-prompt-guide.md, is kept locally and not tracked, so the page
// carries its own copy. test/ui/guides-content.test.ts sends every copyable prompt that has an `expect` through the
// router, so the page cannot advertise a prompt the assistant does not understand.

/** The router intent a standalone prompt must reach; follow-ups that need an earlier answer are not checked. */
export type ExpectedIntent = "search" | "market" | "knowledge" | "help" | "describe" | "sold_search" | "email" | "reference" | "recommend" | "comps";

export type GuideBlock =
  | { kind: "prompt"; text: string; expect?: ExpectedIntent }
  /** Two columns: what to say (or which button to press, when `buttons` is set) and what it does. */
  | { kind: "follow"; items: { say: string; does: string }[]; boxed?: boolean; buttons?: boolean }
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

export const GUIDE_UPDATED = "December 7, 2026";

export const GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "start",
    number: 1,
    title: "Start with your goal",
    navTitle: "Start with your goal",
    lead: "Say what you want to do first, then the details that matter: the California city, your budget, and anything you can't do without. The same questions work in web chat and on WhatsApp.",
    blocks: [
      { kind: "prompt", text: "Find three-bedroom homes in Irvine under $1.2 million.", expect: "search" },
      { kind: "prompt", text: "How is the market in Pasadena?", expect: "market" },
      { kind: "prompt", text: "What does days on market mean?", expect: "knowledge" },
      { kind: "prompt", text: "Help.", expect: "help" },
      {
        kind: "follow",
        items: [
          { say: "Give me the full analysis for Pasadena", does: "Ask for more detail up front." },
          { say: "Pasadena in short", does: "Ask for the short read." },
          { say: "Compare Irvine and Pasadena", does: "Ask for a side-by-side answer." },
        ],
      },
      {
        kind: "context",
        text: "Not sure of your budget yet? Start with the city, or say “show me”. You don't need perfect wording: start broad and narrow it down as you go. Every answer names its source and date. A listing snapshot does not confirm a home is still for sale today.",
      },
    ],
  },
  {
    id: "find",
    number: 2,
    title: "Find homes and refine your search",
    navTitle: "Find and refine homes",
    lead: "Ask for the practical things, or describe the kind of place you want. Then change one thing at a time, so you can see what each change does.",
    blocks: [
      { kind: "prompt", text: "Single-family homes in Hemet with a garage and no HOA.", expect: "search" },
      { kind: "prompt", text: "Somewhere quiet among tall trees, far from traffic.", expect: "describe" },
      { kind: "prompt", text: "Which cities have homes under $400,000?", expect: "search" },
      {
        kind: "follow",
        items: [
          { say: "More", does: "Show the next results, if there are any." },
          { say: "Under $800,000", does: "Change the price cap." },
          { say: "What about Glendale?", does: "Same search in another city." },
          { say: "How about condos?", does: "Change the property type." },
          { say: "Never mind the pool", does: "Drop a requirement." },
          { say: "Go back", does: "Return to the previous search." },
        ],
      },
      { kind: "p", text: "In web chat, each home card has buttons, so you don't have to type:" },
      {
        kind: "follow",
        buttons: true,
        items: [
          { say: "View details", does: "Open the home's full details." },
          { say: "More like this", does: "Find homes similar to this one." },
          { say: "♡", does: "Save the home. Saved homes stay in the Saved list at the top of the chat." },
          { say: "×", does: "Hide the home from this list." },
          { say: "Condo · Townhome · Single-family", does: "Show one property type from the same list." },
        ],
      },
      {
        kind: "context",
        text: "Check the heading after each change: it says what was searched. “HOA not reported” means unknown, not no fee. A description match does not confirm noise, views, the neighborhood or school quality. If nothing matches exactly, the answer says which requirement it relaxed.",
      },
    ],
  },
  {
    id: "compare",
    number: 3,
    title: "Open a home and compare alternatives",
    navTitle: "Open and compare homes",
    lead: "Use a home's number from the latest list. If you've seen several lists, use the address and city instead.",
    blocks: [
      { kind: "prompt", text: "Tell me about #2." },
      { kind: "prompt", text: "Is it a good price?" },
      { kind: "prompt", text: "More like #2 and less like #3." },
      {
        kind: "follow",
        items: [
          { say: "Where is it?", does: "The address, ZIP, county and school district." },
          { say: "Why #1?", does: "See why a home was suggested." },
          { say: "Same city only", does: "Keep suggestions in the same city." },
          { say: "Cheaper", does: "Lower the price of the suggestions." },
          { say: "Similar sales to #2", does: "See what homes like it sold for." },
          { say: "Who is the listing agent?", does: "Get the listing agent's name and office." },
        ],
      },
      { kind: "p", text: "A home's details in web chat show the facts in groups, the agent's description, and these:" },
      {
        kind: "follow",
        buttons: true,
        items: [
          { say: "Where this home is", does: "A map of the home. Hide map closes it." },
          { say: "Email me this listing", does: "Start an email of this home. You see a preview first." },
          { say: "Can I offer less on …?", does: "Buttons under the details carry the home's address, so they always ask about this home." },
        ],
      },
      {
        kind: "context",
        text: "“Is it a good price?” and “Can I offer less than asking?” compare the asking price with recent sales of similar homes nearby. The range they give is an estimate, not an appraisal, and they cannot see the home's condition or other offers.",
      },
    ],
  },
  {
    id: "market",
    number: 4,
    title: "Understand a California housing market",
    navTitle: "Understand a market",
    lead: "Name a city and, when it helps, a property type, a measure, and a period.",
    blocks: [
      { kind: "prompt", text: "Give me the full analysis for Pasadena.", expect: "market" },
      { kind: "prompt", text: "Median price for three-bedroom condos in San Diego over the last three months.", expect: "market" },
      { kind: "prompt", text: "Compare Irvine and Pasadena on days on market.", expect: "market" },
      { kind: "prompt", text: "Which cities have the lowest days on market?", expect: "market" },
      {
        kind: "follow",
        items: [
          { say: "What about condos?", does: "The same answer for one property type." },
          { say: "Give me the short version", does: "Just the main read." },
          { say: "Add Glendale", does: "Add a city to a comparison." },
          { say: "Why?", does: "See the source, area, period and data date." },
        ],
      },
      {
        kind: "context",
        text: "Market figures come from recorded closed sales. A change in the average sale price can come from which homes sold, not from any one home gaining value. In web chat the full analysis draws a monthly chart.",
      },
    ],
  },
  {
    id: "sold",
    number: 5,
    title: "Explore homes that sold",
    navTitle: "Explore sold homes",
    lead: "Say “sold” so the assistant knows you mean finished sales, not homes for sale.",
    blocks: [
      { kind: "prompt", text: "Three-bedroom homes that sold in Pasadena under $1.5 million in the last three months.", expect: "sold_search" },
      { kind: "prompt", text: "What sold recently in La Jolla around 2,000 square feet?", expect: "comps" },
      {
        kind: "context",
        text: "Ask “more” for more sales or “#2” for one sale's details. Sale prices are what buyers paid. A home that sold is not for sale.",
      },
    ],
  },
  {
    id: "primer",
    number: 6,
    title: "Learn with the real estate data primer",
    navTitle: "Ask the primer",
    lead: "Ask what a term means at any time. To answer only from the Real Estate Data Analyst Primer, choose it as the source.",
    blocks: [
      { kind: "prompt", text: "What is supply?", expect: "knowledge" },
      { kind: "prompt", text: "Which column holds the HOA fee?", expect: "knowledge" },
      {
        kind: "panel",
        label: "Web chat · Primer only",
        steps: [
          "Select Ask the primer beside the message box.",
          "Check that the source chip appears.",
          "Ask your question.",
          "Select Clear to go back to homes and market figures.",
        ],
        chip: "Source: Real Estate Data Analyst Primer · Clear",
        note: "While the primer is selected, answers come only from it, and a topic it doesn't cover is named as not covered. Clear it before asking about homes or market figures.",
      },
      { kind: "prompt", text: "What is the transaction lifecycle?", expect: "knowledge" },
      { kind: "prompt", text: "What is List Price vs. Close Price?", expect: "knowledge" },
      {
        kind: "panel",
        label: "WhatsApp · Primer first",
        text: "Send “enable the primer always”, read the explanation, then reply “yes” to turn it on or “no” to leave it off. Send “primer off” to turn it off.",
        note: "This puts the primer first for explanations. It is not the same as web chat's primer-only source.",
      },
      {
        kind: "context",
        text: "Say “tell me more” right after a definition, or “why?” for its sources. The assistant's own rule for a figure can differ from a textbook definition: ask “How do you compute days on market?” and check the named source.",
      },
    ],
  },
  {
    id: "email",
    number: 7,
    title: "Email selected homes or a market report",
    navTitle: "Email homes or reports",
    lead: "Pick what to send, give the address, check the preview, then approve it.",
    blocks: [
      { kind: "prompt", text: "Email me listings #1 and #3." },
      { kind: "prompt", text: "Email me this listing." },
      { kind: "prompt", text: "Email me a market report for Pasadena.", expect: "email" },
      {
        kind: "p",
        text: "A listing email holds up to five homes. With a home open, say “email me this listing”. If you have moved on to another list, name homes by address and city instead of by number.",
      },
      {
        kind: "steps",
        items: [
          { title: "Type the address", text: "A standard email address, such as name@example.com." },
          { title: "Confirm it", text: "Check the address read back. Reply “yes” if it is right, or “no” to fix it." },
          { title: "Check the preview", text: "The recipient, the subject, the homes or the city, and the data dates." },
          { title: "Send or cancel", text: "Reply “send” right after the preview, or “cancel” to drop it." },
        ],
      },
      {
        kind: "context",
        text: "“Yes” confirms the address; it does not send. If you ask about something else first, the draft is set aside and you'll need a new preview. If no email arrives, check spam before asking again.",
      },
      {
        kind: "p",
        text: "A listing email has each home's details and the agent's description, but no photos. A market report has the figures and the assistant's read. Both end with two buttons: Open WhatsApp starts a WhatsApp chat about that home or city, and Open web opens web chat with the home's details or the city's analysis and chart, ready for your next question.",
      },
      {
        kind: "p",
        text: "Emails of a whole conversation and alerts for new listings are not available. Ask “what did we talk about?” for a recap in chat.",
      },
    ],
  },
  {
    id: "voice",
    number: 8,
    title: "Use spoken replies on WhatsApp",
    navTitle: "WhatsApp spoken replies",
    lead: "WHATSAPP ONLY · Where voice is on, these control spoken replies.",
    blocks: [
      {
        kind: "follow",
        boxed: true,
        items: [
          { say: "Audio on", does: "Get a voice note with each written answer." },
          { say: "Audio off", does: "Written answers only." },
          { say: "Read that to me", does: "Hear the last answer once." },
          { say: "Is audio on?", does: "Check the setting." },
        ],
      },
      {
        kind: "context",
        text: "Spoken replies can be shorter, so read the text for full figures, sources and contact details. Type email addresses rather than saying them.",
      },
    ],
  },
  {
    id: "track",
    number: 9,
    title: "Keep your conversation on track",
    navTitle: "Manage your conversation",
    lead: "Carry on, recap, or start again. When you change topic, name the city again.",
    blocks: [
      {
        kind: "follow",
        boxed: true,
        items: [
          { say: "What did we talk about?", does: "A recap of this conversation." },
          { say: "Pick up where we left off", does: "Go back to your last search." },
          { say: "Reset", does: "Start over." },
          { say: "Bye", does: "End the conversation." },
        ],
      },
      {
        kind: "context",
        text: "A recap may not keep every detail. In web chat, New chat starts a separate conversation, which is the cleanest way to switch to a new subject; home numbers from the old chat don't carry over. Answer a yes-or-no question before you move on.",
      },
    ],
  },
  {
    id: "examples",
    number: 10,
    title: "Try a complete conversation",
    navTitle: "Example conversations",
    lead: "Follow one path from a first question to a useful next step. Swap in your own city, budget and the home numbers you actually see.",
    blocks: [
      {
        kind: "example",
        number: 1,
        title: "Search, check a price, and email homes",
        steps: [
          "Find homes in Los Angeles under $1.5 million.",
          "Tell me about #1.",
          "Is it a good price?",
          "Email me listings #1 and #2.",
        ],
        note: "Type and confirm your email address, check the preview, then reply “send” or “cancel”. Homes must be in the listing feed to show up.",
      },
      {
        kind: "example",
        number: 2,
        title: "Understand a market and email its report",
        steps: ["How is the market in Pasadena?", "Give me the full analysis.", "What about condos?", "Why?", "Email me a market report for Pasadena."],
        note: "Confirm the address, check the report preview and its data dates, then reply “send” or “cancel”.",
      },
      {
        kind: "example",
        number: 3,
        title: "Read the primer, then go back to searching",
        steps: [
          "Select Ask the primer in web chat.",
          "What does days on market mean?",
          "Tell me more.",
          "What are the property types?",
          "Select Clear.",
          "Find condos in San Diego under $800,000.",
        ],
        note: "Clear the primer before you search for homes again.",
      },
    ],
  },
];

export const BEFORE_RELYING = [
  "Check whether a price is an asking price, a sale price or an estimate, and check the place, the period and the date of the data, not just when the answer was written.",
  "Missing information means unknown, not zero or no. Confirm availability and anything important with the listing agent before you decide.",
];
