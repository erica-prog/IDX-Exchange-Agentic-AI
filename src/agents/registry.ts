// The agent registry the handbook's orchestrator names (Week 9), with the
// semantic-search agent alongside. The orchestrator dispatches by intent
// through this table; follow-up handling (more, #2, why, undo) stays in
// src/orchestrator because it spans every agent.

import type { CityListingCount } from "../data/listings.js";
import type { UserSession } from "../memory/session.js";
import type { PropertyFilters } from "../nlu/property-filters.js";
import type { Intent, Interpretation } from "../nlu/interpretation.js";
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
    description: "Queries rets_property with structured filters; answer-first, relaxes on zero results.",
    intents: ["search"],
    run: (session, interp, deps) => propertySearchAgent(session, interp, { search: deps.search, asOf: deps.asOf, cities: deps.cities }),
  },
  marketStatsAgent: {
    name: "marketStatsAgent",
    description: "Aggregates california_sold: snapshots, comparisons, rankings, comps, price checks.",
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
} as const satisfies Record<string, RegisteredAgent>;

export type AgentName = keyof typeof AGENT_REGISTRY;

export function agentFor(intent: Intent): RegisteredAgent | undefined {
  return Object.values(AGENT_REGISTRY).find((agent) => (agent.intents as readonly Intent[]).includes(intent));
}
