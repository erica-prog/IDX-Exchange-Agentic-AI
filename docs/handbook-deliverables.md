# Handbook deliverables, mapped to the new layout

The training handbook's week-by-week deliverables are all still here; the
code is folded by role instead of by week (ADR-0001).

| Week | Deliverable | Where it lives now | How to run or check |
| --- | --- | --- | --- |
| 1 | Architecture notes, flow diagram, time-tool example | `docs/architecture.md`; `examples/time-tool.ts` | `npx tsx examples/time-tool.ts`; `test/examples/` |
| 2 | Free-text to structured filters, 10+ test queries | `src/nlu/property-filters.ts` | `npm run demo -- parser`; `test/nlu/property-filters.test.ts` |
| 3 | Parameterized `searchActiveListings`, `getSoldComps`, cards, pagination | `src/data/listings.ts`, `src/data/sold.ts`, `src/presentation/property-cards.ts` | `npm run demo -- search`; `test/data/listings.test.ts` |
| 4 | Multi-turn conversation with session memory | `src/memory/session.ts`, `src/agents/property-search/agent.ts`, `src/orchestrator/` | `npm run demo -- conversation`; `test/orchestrator/conversation.test.ts` |
| 5 | Market statistics skill: SQL aggregates, Python trend, plain-English summary | `src/data/sold.ts`, `python/idx/analytics/trend.py`, `src/agents/market-analytics/` | `npm run chat -- "Is now a good time to buy in San Diego?"`; `test/agents/market-analytics.test.ts` |
| 6 | Embeddings and semantic search | `python/idx/embeddings/`, `src/agents/semantic-search/` | `npm run index:embeddings`; `npm run chat -- "charming craftsman with mountain views"`; `npm run eval:semantic` |
| 7 | Recommendation engine: hybrid score, comp validation, top 5 by seed | `python/idx/recommend/`, `src/agents/recommendation/`, `src/agents/registry.ts` | `npm run chat -- "more like #2"` after a search; `npm run eval:recommend`; `python/tests/test_recommend.py` (items 32-35), `test/agents/recommendation.test.ts` |
| 9 (early) | Agent registry: propertySearchAgent, marketStatsAgent, recommendationAgent | `src/agents/registry.ts` | `test/agents/recommendation.test.ts` IDX-REC-010 |
| OpenClaw | WhatsApp skill, latency tuning | `skills/idx-assistant/`, `scripts/openclaw/`, `scripts/latency/` | `docs/operations.md` |

Two behaviors changed on purpose:

- Week 4's conversation no longer asks city, budget, and type before
  searching; it answers first and asks at most one question (ADR-0005).
  The budget question is still asked at most once per search.
- Week 5's windows are measured back from the latest closed sale rather than
  from today's date (`docs/data-schema.md`).

Everything the handbook asked to implement "exactly as shown" is still
present under its original name: `parsePropertyQuery`, `searchActiveListings`,
`getSoldComps`, `getSession`/`updateSession`/`clearSession`,
`CITY_MARKET_SUMMARY_SQL`, `get_price_trend`, `get_embedding`,
`build_listing_embedding`, `find_similar_listings`.
