// Shared by the web page and the server (Issues-2 D163); it imports nothing, so the page build can copy it alone.
// The Real Estate Data Analyst Primer as eleven web lessons (D89, D95). Each lesson follows one numbered section
// of the primer (knowledge/raw/Real_Estate_Data_Analys_Primer.pdf), in plain language and in the primer's order;
// field notes quote the Trestle Property field list (knowledge/raw/Trestle Property MetaData.pdf) with its page.
// Example values are the primer's own illustrations, never current listings. test/ui/guides-content.test.ts checks
// every lesson against the indexed chunks of both documents, so a lesson cannot cite a section or field that is not
// there.

export type Block =
  | { kind: "p"; text: string }
  /** A left-to-right flow of steps ("Agents enter listings → ..."). */
  | { kind: "flow"; id?: string; nav?: string; steps: string[] }
  /** The primer's green call-outs: "Analyst note", "Why this matters", "When deals fall through". */
  | { kind: "note"; label: string; text: string }
  | { kind: "table"; id?: string; nav?: string; columns: [string, string, string]; rows: [string, string, string][]; caption?: string }
  | { kind: "list"; items: { term: string; text: string }[] }
  | { kind: "example"; label: string; lines: string[] }
  /** A Trestle field definition: "Read the field definition, not just the name." */
  | { kind: "field"; id?: string; nav?: string; title: string; text: string; field: string; page: number }
  /** How this assistant's own numbers use the concept, where it differs from the general definition. */
  | { kind: "assistant"; text: string };

export interface LessonSection {
  id: string;
  title: string;
  /** Label in "On this page"; defaults to the title. */
  nav?: string;
  blocks: Block[];
  /** The primer passages this section explains: chunk slugs after "primer:<n>:", a trailing "*" matching a prefix.
   * Passages not listed belong to the lesson's first section (Issues-2 R2; checked against the chunk files). */
  chunks?: string[];
}

export interface Lesson {
  number: number;
  slug: string;
  title: string;
  /** Shorter title for the lesson navigation ("List vs. close price"). */
  navTitle: string;
  /** One line under the title on the overview. */
  summary: string;
  group: GroupId;
  intro: string;
  /** The primer section this lesson follows: its number and its heading in the PDF. */
  primerSection: number;
  primerHeading: string;
  sections: LessonSection[];
  takeaway: string;
  /** The question "Ask the primer" puts in the chat's message box (D94); it routes as a definition question. */
  ask: string;
}

export type GroupId = "foundations" | "market" | "reference" | "toolkit";

export const GROUPS: { id: GroupId; number: string; label: string; heading: string }[] = [
  { id: "foundations", number: "01", label: "Foundations", heading: "Where records begin." },
  { id: "market", number: "02", label: "Market concepts", heading: "Understand the business behind the numbers." },
  { id: "reference", number: "03", label: "Data reference", heading: "Choose the right fields and filters." },
  { id: "toolkit", number: "04", label: "Analyst toolkit", heading: "Turn domain knowledge into better analysis." },
];

export const PRIMER_TITLE = "Real Estate Data Analyst Primer";
export const TRESTLE_TITLE = "Trestle Property Metadata";

export const LESSONS: Lesson[] = [
  {
    number: 1,
    slug: "mls-fundamentals",
    title: "MLS fundamentals",
    navTitle: "MLS fundamentals",
    summary: "Where MLS data comes from and the fields it carries.",
    group: "foundations",
    intro: "Understand where real estate data comes from—and what the fields in a listing actually represent.",
    primerSection: 1,
    primerHeading: "Where the Data Comes From: The MLS",
    ask: "What is an MLS?",
    sections: [
      {
        id: "what-is-an-mls",
        title: "What is an MLS?",
        blocks: [
          {
            kind: "p",
            text: "A Multiple Listing Service (MLS) is a private, cooperative database operated by a regional association of real estate brokers. Agents use it to share listing information—a centralized marketplace for properties.",
          },
          {
            kind: "p",
            text: "There is no single national MLS. This primer uses CRMLS, the California Regional Multiple Listing Service, which covers much of Southern California.",
          },
          {
            kind: "flow",
            id: "from-source-to-analysis",
            nav: "From source to analysis",
            steps: ["Agents enter listings", "Regional MLS stores data", "Analysts add context"],
          },
          {
            kind: "note",
            label: "Analyst note",
            text: "Consumer sites such as Zillow and Redfin obtain MLS feeds through licensed agreements. Working directly with CRMLS data puts you closer to the source.",
          },
        ],
      },
      {
        id: "key-data-fields",
        chunks: ["key-data-fields-you-will-encounter", "row-*"],
        title: "Key data fields you’ll encounter",
        nav: "Key data fields",
        blocks: [
          { kind: "p", text: "Each listing is a structured record. Start with these identifiers, dates, prices, and property details." },
          {
            kind: "table",
            columns: ["Field name", "Example", "What it means"],
            rows: [
              ["ListingKey", "547863987", "Unique identifier for the listing record."],
              ["ListingContractDate", "2024-03-01", "Date the listing agreement was signed."],
              ["ListPrice", "$875,000", "Seller’s asking price at time of listing."],
              ["ClosePrice", "$862,500", "Final agreed sale price."],
              ["PurchaseContractDate", "2024-03-31", "Date both parties signed the purchase agreement."],
              ["CloseDate", "2024-04-15", "Date the transaction officially closed."],
              ["LivingArea", "1,850", "Interior square footage."],
              ["BedroomsTotal", "3", "Number of bedrooms."],
              ["BathroomsTotalInteger", "2", "Total bathroom count, expressed as an integer."],
              ["Latitude / Longitude", "33.9425 / −118.4", "Geographic coordinates for mapping."],
              ["UnparsedAddress", "123 Main St, LA", "Full address as entered by the agent."],
            ],
            caption: "Illustrative values from the primer, not current property listings.",
          },
          {
            kind: "field",
            id: "read-the-field-definition",
            nav: "Read the field definition",
            title: "Read the field definition, not just the name.",
            text: "Trestle defines BathroomsTotalInteger as a simple bathroom count: two full baths plus one half bath equals 3, not 2.5. Check the metadata before interpreting a field.",
            field: "BathroomsTotalInteger",
            page: 3,
          },
        ],
      },
    ],
    takeaway: "Every field represents part of a real business process. Understand who entered it, when it was recorded, and what it can—and cannot—tell you.",
  },
  {
    number: 2,
    slug: "transaction-lifecycle",
    title: "The transaction lifecycle",
    navTitle: "Transaction lifecycle",
    summary: "From listing and offers to escrow and close.",
    group: "foundations",
    intro: "Real estate data captures a business process in order. Each field maps to a stage, from listing to close.",
    primerSection: 2,
    primerHeading: "The Transaction Lifecycle",
    ask: "What is the transaction lifecycle?",
    sections: [
      {
        id: "four-stages",
        title: "Four stages, in order",
        blocks: [
          {
            kind: "p",
            text: "Real estate data is not just a snapshot. Analysts who know which stage produced a field avoid the misreadings that come from treating the data as abstract rows and columns.",
          },
          { kind: "flow", steps: ["Listing", "Preapproval and offers", "Purchase agreement and escrow", "Close"] },
        ],
      },
      {
        id: "listing",
        chunks: ["stage-1-listing"],
        title: "Stage 1 — Listing",
        blocks: [
          {
            kind: "p",
            text: "The seller signs a listing agreement with a licensed agent, who enters the property into the MLS. ListPrice, LivingArea, BedroomsTotal, and the address fields are populated, and the property becomes part of active market supply.",
          },
        ],
      },
      {
        id: "offers",
        chunks: ["stage-2-buyer-preapproval-offers", "why-this-matters-for-analysis"],
        title: "Stage 2 — Buyer preapproval and offers",
        blocks: [
          {
            kind: "p",
            text: "Buyers usually get a mortgage preapproval before making an offer. The lender’s letter confirms borrowing capacity from income, credit score, and debt-to-income ratio; sellers often require it before accepting an offer.",
          },
          {
            kind: "note",
            label: "Why this matters for analysis",
            text: "Listings with many competing offers in a short window often close above list price—visible when you compare ListPrice with ClosePrice alongside days on market. A large downward gap can signal an overpriced listing or a weakening market.",
          },
        ],
      },
      {
        id: "escrow",
        chunks: ["stage-3-purchase-agreement-escrow", "when-deals-fall-through"],
        title: "Stage 3 — Purchase agreement and escrow",
        blocks: [
          {
            kind: "p",
            text: "When an offer is accepted, both parties sign a purchase agreement that sets the price, the contingencies, and a closing date—often 30 to 45 days out, though that is negotiable. The status changes to Pending, and escrow, a neutral account held by a title company or escrow officer, holds the funds until every condition is met.",
          },
          {
            kind: "list",
            items: [
              { term: "Inspection contingency", text: "The buyer can cancel or renegotiate if the inspection finds significant issues." },
              { term: "Appraisal contingency", text: "Protects the buyer if the lender’s appraisal comes in below the agreed price." },
              { term: "Financing contingency", text: "Lets the buyer exit if the loan falls through." },
            ],
          },
          {
            kind: "p",
            text: "The closing window allows for the home inspection, the appraisal, loan underwriting, a title search, and the final paperwork: signing, funding, and recording the deed.",
          },
          {
            kind: "note",
            label: "When deals fall through",
            text: "If a contingency is not met, the deal can be cancelled and the status returns to Active, often labelled Back on Market. A property with several listing records or status changes is not a data error; it reflects a transaction that failed to close.",
          },
          {
            kind: "field",
            title: "The contract date is the agent’s entry, not a system timestamp.",
            text: "Trestle defines PurchaseContractDate as the date an offer was accepted and the listing was no longer on market, entered by the agent for when the change happened contractually—not when it was recorded in the MLS.",
            field: "PurchaseContractDate",
            page: 29,
          },
        ],
      },
      {
        id: "close",
        chunks: ["stage-4-close"],
        title: "Stage 4 — Close",
        blocks: [
          {
            kind: "p",
            text: "When all contingencies are cleared, escrow closes: funds move, the deed is recorded, and ownership changes hands. CloseDate and ClosePrice are recorded then. They exist only in sold records—an active listing that never sells never has them, which is the key structural difference between the listings and sold datasets.",
          },
        ],
      },
    ],
    takeaway: "Read each field as the output of a stage. A missing ClosePrice on an active listing is expected, not an error, and a relisted home is a real event, not a duplicate.",
  },
  {
    number: 3,
    slug: "list-price-vs-close-price",
    title: "List price vs. close price",
    navTitle: "List vs. close price",
    summary: "Read the sale-to-list ratio in context.",
    group: "market",
    intro: "The asking price reflects the seller’s expectations; the close price is what the market paid. Knowing which one you are reading is one of the most important habits for an analyst.",
    primerSection: 3,
    primerHeading: "List Price vs. Close Price: Why the Difference Matters",
    ask: "What is List Price vs. Close Price?",
    sections: [
      {
        id: "two-prices",
        chunks: ["list-price-vs-close-price-why-the-difference-matters", "row-*"],
        title: "Two prices, two meanings",
        blocks: [
          {
            kind: "table",
            columns: ["Field name", "Example", "What it means"],
            rows: [
              ["ListPrice", "What the seller wants", "Marketing price; reflects seller expectations and agent strategy."],
              ["ClosePrice", "What the market will pay", "The true transaction value; use this for price trend analysis."],
            ],
          },
        ],
      },
      {
        id: "sale-to-list",
        chunks: ["list-price-vs-close-price-why-the-difference-matters-2", "example-calculation"],
        title: "The sale-to-list ratio",
        blocks: [
          {
            kind: "p",
            text: "ClosePrice divided by ListPrice—the sale-to-list ratio—is a key market health indicator. Above 1.0 signals a competitive seller’s market, often from several buyers bidding at once; below 1.0 signals buyer leverage or an overpriced listing.",
          },
          {
            kind: "example",
            label: "Example calculation",
            lines: ["ListPrice: $875,000  |  ClosePrice: $901,000", "Sale-to-list ratio: $901,000 ÷ $875,000 = 1.030 → sold 3% over asking"],
          },
          {
            kind: "p",
            text: "In a bidding war, buyers may also waive contingencies. That detail is not in the price fields, but it shows up in days-on-market patterns. Aggregated across ZIP codes and periods, the ratio is a useful proxy for local market momentum.",
          },
          {
            kind: "assistant",
            text: "This assistant’s market statistics compute sale-to-list from each sale’s closed price as a percentage of its final list price, averaged across sales; above 100% means homes sold over asking on average.",
          },
          {
            kind: "field",
            title: "Check which list price a field holds.",
            text: "Trestle defines ListPrice as the current price set by the seller and the seller’s broker, and OriginalListPrice as the price on the initial agreement. A ratio built on one is not the same as a ratio built on the other.",
            field: "ListPrice",
            page: 22,
          },
        ],
      },
    ],
    takeaway: "Use ClosePrice for what homes sold for and ListPrice for what sellers asked. Their ratio tells you about competition, not about any single home’s value.",
  },
  {
    number: 4,
    slug: "commissions-and-agents",
    title: "Commissions and agent fields",
    navTitle: "Commissions and agents",
    summary: "Understand agent roles and brokerage relationships.",
    group: "market",
    intro: "Agents and brokerages appear on both sides of a sale. Their fields support brokerage-level analysis, and their pay depends on the deal closing.",
    primerSection: 4,
    primerHeading: "Commission Structure and Agent Fields",
    ask: "Explain the commission structure and agent fields",
    sections: [
      {
        id: "commissions",
        title: "How commissions work",
        blocks: [
          {
            kind: "p",
            text: "Commissions are typically 5–6% of the sale price, historically split between the listing agent (the seller’s side) and the buyer’s agent. Since the 2024 NAR settlement changes, buyer-agent fees are negotiated separately instead of being offered automatically through the MLS.",
          },
          {
            kind: "note",
            label: "How agent fees are actually paid",
            text: "Neither side pays agent fees upfront. The seller’s commission comes out of the sale proceeds at closing, and the buyer’s payment also happens at closing. Commissions depend on the deal closing: if it falls through, neither agent is paid.",
          },
        ],
      },
      {
        id: "agent-fields",
        title: "Agent fields in the data",
        blocks: [
          {
            kind: "list",
            items: [
              { term: "Listing agent", text: "ListAgentFirstName, ListAgentLastName, ListOfficeName" },
              { term: "Buyer’s agent", text: "BuyerAgentFirstName, BuyerAgentLastName, BuyerOfficeName" },
            ],
          },
          {
            kind: "p",
            text: "These fields make brokerage-level analysis possible: which offices close the most volume, which agents have the highest sale-to-list ratios, and how market share is spread across brokerages in an area.",
          },
          {
            kind: "field",
            title: "An office is a legal brokerage name.",
            text: "Trestle defines BuyerOfficeName as the legal name of the brokerage representing the buyer. Group by the office field, not by the agent’s name, when you measure brokerage share.",
            field: "BuyerOfficeName",
            page: 6,
          },
        ],
      },
    ],
    takeaway: "Agent and office fields describe who represented each side. They support performance analysis, and the payment model explains why agents work to see deals close.",
  },
  {
    number: 5,
    slug: "home-financing",
    title: "Home financing basics",
    navTitle: "Home financing",
    summary: "Down payments, interest rates, and buying power.",
    group: "market",
    intro: "Most buyers finance with a mortgage. How loans work explains affordability, buyer behaviour, and why prices react to interest rates.",
    primerSection: 5,
    primerHeading: "Home Financing Basics",
    ask: "What are the home financing basics?",
    sections: [
      {
        id: "down-payment",
        title: "Down payment",
        blocks: [
          { kind: "p", text: "The down payment is the part of the price the buyer pays upfront; the lender finances the rest." },
          {
            kind: "list",
            items: [
              { term: "Low: 3–5%", text: "The minimum for conventional loans; requires private mortgage insurance (PMI)." },
              { term: "Mid: 10%", text: "Removes some PMI requirements, depending on the lender." },
              { term: "Standard: 20%", text: "The traditional benchmark; removes PMI and signals a strong buyer." },
              { term: "High: 25%+", text: "Common in investor purchases and jumbo loans." },
            ],
          },
          { kind: "p", text: "On a $500,000 home, 20% down is $100,000, leaving a loan balance (principal) of $400,000." },
        ],
      },
      {
        id: "rate-and-term",
        chunks: ["interest-rate-loan-term", "monthly-payment-example", "why-this-matters-for-analysis"],
        title: "Interest rate and loan term",
        blocks: [
          {
            kind: "p",
            text: "The interest rate sets what the buyer pays each year to borrow the principal. The 30-year fixed-rate mortgage is the most common structure in the U.S.: the rate is locked and payments are spread over 360 months. Rates move with Federal Reserve policy, inflation, and bond markets—roughly 3% in 2021 and over 7% in 2023–2024.",
          },
          {
            kind: "table",
            columns: ["Interest rate", "Monthly payment", "Total interest paid"],
            rows: [
              ["3.0%", "$1,686", "$207,110"],
              ["6.0%", "$2,398", "$463,353"],
              ["7.5%", "$2,797", "$607,024"],
            ],
            caption: "The primer’s example: a $400,000 loan (a $500,000 home with 20% down), principal and interest only.",
          },
          {
            kind: "note",
            label: "Why this matters for analysis",
            text: "Buyers qualify for a monthly payment, not a price. From 3% to 7.5%, the payment on the same $400,000 loan rises by over $1,100, which compresses buying power and slows transaction volume. When ClosePrice trends flatten or dip, rising rates are often the cause.",
          },
        ],
      },
    ],
    takeaway: "Price data sits on top of financing. When rates change, the same budget buys a different home, and sales volume and prices follow.",
  },
  {
    number: 6,
    slug: "listings-vs-sold",
    title: "Listings vs. sold datasets",
    navTitle: "Listings vs. sold",
    summary: "Supply analysis versus completed transactions.",
    group: "reference",
    intro: "Two related datasets answer different questions: one describes what was offered, the other what actually sold.",
    primerSection: 6,
    primerHeading: "Listings Dataset vs. Sold Dataset",
    ask: "What is the listings dataset vs. sold dataset?",
    sections: [
      {
        id: "two-datasets",
        title: "Two datasets, two uses",
        blocks: [
          {
            kind: "table",
            columns: ["Dataset", "Contains", "Use it for"],
            rows: [
              ["Listings dataset", "All properties entered into the MLS", "Includes active, expired, withdrawn, and sold listings. Use for supply analysis."],
              ["Sold dataset", "Properties that completed a transaction", "A subset of listings that always has ClosePrice and CloseDate. Use for price and volume analysis."],
            ],
          },
          {
            kind: "assistant",
            text: "This assistant follows the same split: home searches read the listings feed and show asking prices; market statistics read closed sales and show sale prices. Every answer says which one it used.",
          },
        ],
      },
    ],
    takeaway: "Ask about supply with listings and about prices with sales. Mixing them blends what sellers asked with what buyers paid.",
  },
  {
    number: 7,
    slug: "mls-status-codes",
    title: "MLS status codes",
    navTitle: "MLS status codes",
    summary: "Active, Pending, Closed, and other statuses.",
    group: "reference",
    intro: "StandardStatus tracks where each listing is in its lifecycle. Filtering on it correctly is one of the most important steps in any analysis.",
    primerSection: 7,
    primerHeading: "MLS Status Codes",
    ask: "What are MLS status codes?",
    sections: [
      {
        id: "statuses",
        title: "What each status means",
        blocks: [
          {
            kind: "table",
            columns: ["Status", "Meaning", "Analyst use"],
            rows: [
              ["Active", "Live and available", "Current inventory and supply analysis. Days on market is accumulating."],
              ["Pending", "Under contract, not yet closed", "Offer accepted and agreement signed. Excluded from active supply; ClosePrice not yet set."],
              ["Closed", "Transaction completed", "ClosePrice and CloseDate are populated. Use for price trend and volume analysis."],
              ["Back on Market", "Returned to Active after Pending", "The deal fell through. Watch for these in DOM analysis—the clock may have reset."],
              ["Expired", "Listing term ended without a sale", "The seller did not renew. Useful for studying overpriced or hard-to-sell homes."],
              ["Withdrawn", "Seller pulled the listing before expiry", "The seller left the market; may reflect a change in circumstances."],
            ],
          },
          {
            kind: "note",
            label: "Analyst note",
            text: "For price trends, filter to StandardStatus = Closed. For active inventory, filter to Active. Including Pending records in a price analysis is a common error, because they do not yet have a confirmed ClosePrice.",
          },
          {
            kind: "field",
            title: "The status describes the contract.",
            text: "Trestle defines StandardStatus as the state of the contract between the listing agent and seller or an agreement with a buyer, with values such as Active, Active Under Contract, Canceled, Closed, Expired, Pending, and Withdrawn.",
            field: "StandardStatus",
            page: 31,
          },
        ],
      },
    ],
    takeaway: "Filter by status before you aggregate. The right status is part of the question you are asking.",
  },
  {
    number: 8,
    slug: "days-on-market",
    title: "Days on market",
    navTitle: "Days on market",
    summary: "DOM, cumulative DOM, and relisting context.",
    group: "reference",
    intro: "Days on market measures how long a home is listed before it goes under contract or sells—a direct signal of demand.",
    primerSection: 8,
    primerHeading: "Days on Market (DOM)",
    ask: "What does days on market mean?",
    sections: [
      {
        id: "how-it-is-calculated",
        title: "How it is calculated",
        blocks: [
          {
            kind: "p",
            text: "DOM is usually the calendar days between ListingContractDate and either the change to Pending or the CloseDate, depending on the platform. Some MLS systems also track cumulative days on market (CDOM) across listing periods for the same property.",
          },
          {
            kind: "table",
            columns: ["Measure", "Name", "What it means"],
            rows: [
              ["DOM", "Days on Market", "Days from listing date to Pending or Close for a single listing period."],
              ["CDOM", "Cumulative Days on Market", "Total days across all listing periods for the same property; resets only on ownership change."],
            ],
          },
          {
            kind: "assistant",
            text: "This assistant’s market statistics count days from listing to an accepted contract. The market snapshot gives the median first; a city comparison uses the median when every city has one, and trend lines use the average.",
          },
        ],
      },
      {
        id: "how-to-interpret",
        chunks: ["how-to-interpret-dom"],
        title: "How to interpret DOM",
        blocks: [
          {
            kind: "list",
            items: [
              { term: "Very low: 1–7 days", text: "Extremely competitive; likely multiple offers quickly." },
              { term: "Low: 8–30 days", text: "Healthy demand; normal for most active markets." },
              { term: "Average: 31–60 days", text: "Moderate; may reflect a seasonal slowdown or slight overpricing." },
              { term: "High: 60+ days", text: "Weak demand; the home may be overpriced, have condition issues, or face low interest." },
            ],
          },
          {
            kind: "field",
            title: "DOM follows each MLS’s business rules.",
            text: "Trestle defines DaysOnMarket as the number of days the listing is on market, as defined by the MLS business rules, and CumulativeDaysOnMarket as the days the property is on market under the same rules. Check how a source counts before comparing figures.",
            field: "DaysOnMarket",
            page: 13,
          },
        ],
      },
    ],
    takeaway: "Low DOM signals strong demand, high DOM soft demand or overpricing—but a relisted home can reset the clock, so check CDOM and status history.",
  },
  {
    number: 9,
    slug: "property-types",
    title: "Property types",
    navTitle: "Property types",
    summary: "Compare like with like before aggregating.",
    group: "reference",
    intro: "Different kinds of homes behave differently in the market. PropertyType and PropertySubType keep them apart.",
    primerSection: 9,
    primerHeading: "Property Types",
    ask: "What are the property types?",
    sections: [
      {
        id: "types",
        title: "The main property types",
        blocks: [
          {
            kind: "table",
            columns: ["Type", "What it is", "What it means for analysis"],
            rows: [
              ["Single Family", "Detached home on its own lot", "The most common type; the owner controls the land. Typically the highest price per unit and the benchmark for most market analyses."],
              ["Condo", "Unit within a multi-unit building", "The owner holds the interior unit; common areas are shared. Subject to HOA fees; price per sq ft differs significantly from single-family homes."],
              ["Townhouse", "Attached home, usually multi-story", "Shares one or two walls; may have a small yard. A hybrid between single-family and condo in pricing and ownership."],
              ["Multi-Family", "2–4 unit residential property", "Investor-oriented and priced on income potential as much as comparable sales. Analyze separately from owner-occupied types."],
              ["Manufactured", "Factory-built home on leased or owned land", "Often lower price points; may not qualify for conventional financing. Separate market dynamics from site-built homes."],
            ],
          },
          {
            kind: "note",
            label: "Analyst note",
            text: "Filter by PropertyType before calculating median price, price per sq ft, or DOM. A ZIP code median that mixes condos and single-family homes moves with the mix of what sold that month, not just with prices. Single-family residential is the usual benchmark for trend dashboards.",
          },
          {
            kind: "field",
            title: "Type and subtype are two fields.",
            text: "Trestle defines PropertyType as a list of broad types such as Residential, Lease, Income, and Land, and PropertySubType as the subtypes within them, such as Single Family Residence, Condominium, Townhouse, and Manufactured on Land.",
            field: "PropertySubType",
            page: 28,
          },
        ],
      },
    ],
    takeaway: "Compare like with like. Choose the property type first, then measure prices or days on market within it.",
  },
  {
    number: 10,
    slug: "analytics-workflow",
    title: "The analytics workflow",
    navTitle: "Analytics workflow",
    summary: "Raw API data → Python → datasets → Tableau.",
    group: "toolkit",
    intro: "The pipeline used at companies such as Zillow, Redfin, CoStar, and regional brokerages has four stages, from raw MLS pulls to dashboards.",
    primerSection: 10,
    primerHeading: "The Analytics Workflow",
    ask: "What is the analytics workflow?",
    sections: [
      {
        id: "pipeline",
        title: "Four stages",
        blocks: [
          { kind: "flow", steps: ["Raw API data", "Python cleaning", "Structured datasets", "Tableau dashboards"] },
          {
            kind: "list",
            items: [
              { term: "Raw API data", text: "JSON or CSV pulls from CRMLS or data vendors. Fields may be inconsistent, have nulls, or need type coercion." },
              { term: "Python cleaning", text: "Standardize types, handle missing values, deduplicate, treat outliers, and engineer features such as price per sq ft and days on market." },
              { term: "Structured datasets", text: "Clean, analysis-ready tables organized by business object—listings, transactions, agents, offices—that feed downstream tools." },
              { term: "Tableau dashboards", text: "Price trend charts, heat maps by ZIP, agent leaderboards, and days-on-market distributions." },
            ],
          },
        ],
      },
    ],
    takeaway: "The goal is an end-to-end workflow, not just a dataset: from raw MLS data, through cleaning and structure, to a dashboard someone can use.",
  },
  {
    number: 11,
    slug: "analyst-mindset",
    title: "The analyst mindset",
    navTitle: "Analyst mindset",
    summary: "Ask better questions about context and purpose.",
    group: "toolkit",
    intro: "SQL, Python, and Tableau are table stakes. Domain knowledge—where the data comes from and what it can answer—is what makes an analyst strong.",
    primerSection: 11,
    primerHeading: "The Analyst Mindset",
    ask: "What is the analyst mindset?",
    sections: [
      {
        id: "three-questions",
        title: "Three questions to keep asking",
        blocks: [
          {
            kind: "list",
            items: [
              { term: "Context", text: "What does this field actually represent in the real world?" },
              { term: "Skepticism", text: "Why does this value look the way it does—and when might it be wrong?" },
              { term: "Purpose", text: "What decision or insight does answering this question enable?" },
            ],
          },
        ],
      },
    ],
    takeaway: "Understand the business process behind the data before you trust a number, and know what decision the analysis is for.",
  },
];

export function lessonBySlug(slug: string): Lesson | undefined {
  return LESSONS.find((l) => l.slug === slug);
}

export function groupOf(lesson: Lesson) {
  return GROUPS.find((g) => g.id === lesson.group)!;
}

export const pad = (n: number) => String(n).padStart(2, "0");

/** "primer:2:stage-3-purchase-agreement-escrow" -> lesson 2 and its "Stage 3" section (Issues-2 R2). */
export function lessonForChunk(chunkId: string): { lesson: Lesson; section: LessonSection } | null {
  const m = /^primer:(\d+):(.+)$/.exec(chunkId);
  if (!m) return null;
  const lesson = LESSONS.find((l) => l.primerSection === Number(m[1]));
  if (!lesson || !lesson.sections.length) return null;
  const slug = m[2]!;
  const matches = (pattern: string) => (pattern.endsWith("*") ? slug.startsWith(pattern.slice(0, -1)) : slug === pattern);
  const section = lesson.sections.find((s) => s.chunks?.some(matches)) ?? lesson.sections[0]!;
  return { lesson, section };
}

/** The lesson after this one, for the "Next" pill; none after the last. */
export function nextLesson(lesson: Lesson): Lesson | undefined {
  return LESSONS.find((l) => l.number === lesson.number + 1);
}

/** A primer section heading the question names ("explain the commission structure and agent fields" -> lesson 4). */
export function lessonNamedIn(question: string): Lesson | undefined {
  const norm = (t: string) => t.toLowerCase().replace(/\bvs\.?(?=\s)/g, "vs").replace(/[^a-z0-9\s-]+/g, " ").replace(/\s+/g, " ").trim();
  const asked = ` ${norm(question)} `;
  return LESSONS.find((l) => {
    const heading = norm(l.primerHeading.split(":")[0]!);
    return heading.split(" ").length >= 2 && asked.includes(` ${heading} `);
  });
}
