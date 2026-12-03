// The agent registry the orchestrator dispatches through, with the
// semantic-search agent alongside. The orchestrator dispatches by intent
// through this table; follow-up handling (more, #2, why, undo) stays in
// src/orchestrator because it spans every agent.

import type { Channel } from "../config/channels.js";
import type { ActiveListing, CityListingCount, ListingCoverage, ListingDetails } from "../data/listings.js";
import type { LastSale } from "../data/sold-homes.js";
import type { SoldDeps } from "./property-search/sold.js";
import type { UserSession } from "../memory/session.js";
import type { PropertyFilters } from "../nlu/property-filters.js";
import type { Intent, Interpretation } from "../nlu/interpretation.js";
import { emailAgent } from "./email/agent.js";
import { ragAgent } from "./knowledge/agent.js";
import type { KnowledgeFn } from "./knowledge/python-bridge.js";
import { marketAgent, type MarketDeps } from "./market-analytics/agent.js";
import { propertySearchAgent, type AgentReply, type SearchFn } from "./property-search/agent.js";
import { recommendationAgent, type RecommendationDeps } from "./recommendation/agent.js";
import { semanticAgent, type SemanticFn } from "./semantic-search/agent.js";

export interface AgentDeps {
  search?: SearchFn;
  cities?: (filters: Partial<PropertyFilters>, limit?: number) => Promise<CityListingCount[]>;
  semantic?: SemanticFn;
  market?: MarketDeps;
  recommendation?: RecommendationDeps;
  asOf?: () => Promise<string | null>;
  coverage?: (city: string | null) => Promise<ListingCoverage>;
  sold?: SoldDeps;
  lastSales?: (ids: readonly string[]) => Promise<Map<string, LastSale>>;
  byIds?: (ids: readonly string[]) => Promise<ActiveListing[]>;
  details?: (listingId: string) => Promise<ListingDetails | null>;
  webGrid?: boolean;
  /** Retrieval over the knowledge index (ADR-0008). */
  knowledge?: KnowledgeFn;
  /** Who is asking and what is on screen, for the email workflow (ADR-0009). */
  email?: { owner: string; now: number; channel?: Channel; shown: ActiveListing[]; listings?: ActiveListing[]; unmatched?: number };
}

export interface RegisteredAgent {
  name: string;
  description: string;
  intents: Intent[];
  run(session: UserSession, interp: Interpretation, deps: AgentDeps): Promise<AgentReply>;
}

export const AGENT_REGISTRY = {
  propertySearchAgent: {
    name: "propertySearchAgent",
    description: "Searches homes for sale with structured filters (answer-first, relaxes on zero results), and homes that sold with the same filters plus a time window; a city with no listings pivots to its sales.",
    intents: ["search", "sold_search"],
    run: (session, interp, deps) =>
      propertySearchAgent(session, interp, {
        search: deps.search,
        asOf: deps.asOf,
        cities: deps.cities,
        coverage: deps.coverage,
        sold: deps.sold,
        lastSales: deps.lastSales,
        ...(deps.webGrid ? { webGrid: true } : {}),
        ...(deps.byIds ? { activeByIds: deps.byIds } : {}),
      }),
  },
  marketStatsAgent: {
    name: "marketStatsAgent",
    description: "Aggregates closed sales: snapshots, comparisons, rankings, recent sales, price checks.",
    intents: ["market", "comps", "price_check"],
    run: (session, interp, deps) => marketAgent(session, interp, deps.market),
  },
  recommendationAgent: {
    name: "recommendationAgent",
    description: "Surfaces similar active listings by hybrid score with comp validation (Weeks 6-7).",
    intents: ["recommend"],
    run: (session, interp, deps) => recommendationAgent(session, interp, { ...deps.recommendation, asOf: deps.recommendation?.asOf ?? deps.asOf }),
  },
  semanticSearchAgent: {
    name: "semanticSearchAgent",
    description: "Ranks listings by how their descriptions read, with SQL pre-filters for hybrid requests.",
    intents: ["describe", "hybrid"],
    run: (session, interp, deps) => semanticAgent(session, interp, { semantic: deps.semantic, asOf: deps.asOf }),
  },
  emailDraftAgent: {
    name: "emailDraftAgent",
    description: "Drafts selected listings or a market report as an email, shows a preview, and sends only on the requester's explicit approval (Week 11, ADR-0009).",
    intents: ["email"],
    run: (session, interp, deps) =>
      emailAgent(session, interp, {
        owner: deps.email?.owner ?? "",
        now: deps.email?.now ?? Date.now(),
        ...(deps.email?.channel ? { channel: deps.email.channel } : {}),
        shown: deps.email?.shown ?? [],
        ...(deps.email?.listings ? { listings: deps.email.listings } : {}),
        ...(deps.email?.unmatched ? { unmatched: deps.email.unmatched } : {}),
        details: deps.details,
        lastSales: deps.lastSales,
        asOf: deps.asOf,
        market: deps.market,
      }),
  },
  ragAgent: {
    name: "ragAgent",
    description: "Answers definitional questions (terms, metrics, statuses, fields, columns, this assistant's methods, its saved summaries) from indexed source documents, with citations (Week 8, ADR-0008).",
    intents: ["knowledge"],
    run: (session, interp, deps) => ragAgent(session, interp, { knowledge: deps.knowledge }),
  },
} as const satisfies Record<string, RegisteredAgent>;

export type AgentName = keyof typeof AGENT_REGISTRY;

export function agentFor(intent: Intent): RegisteredAgent | undefined {
  return Object.values(AGENT_REGISTRY).find((agent) => (agent.intents as readonly Intent[]).includes(intent));
}
