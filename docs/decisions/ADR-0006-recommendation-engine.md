# ADR-0006: Recommendations scored in Python, seeded by a listing or by criteria

Status: accepted (2026-10-22)

## Context

Week 7 asks for a recommendation skill: the top five similar active
listings by a hybrid score (structured facts plus embedding similarity),
each with a comp-validated price assessment. "More like #2" already ranked
by cosine similarity alone, with no structured part and no comp check, and
the orchestrator had no agent registry.

## Decisions

- **D6-A: the score is computed in Python next to the vectors.**
  `python/idx/recommend/` holds the handbook's `calculate_similarity_score`
  and `validate_with_comps` verbatim, loads candidates' facts with one
  parameterized query, scores them against the seed vector from the cache,
  checks the strongest candidates against comps, and returns JSON. The
  TypeScript agent resolves the seed, formats, remembers, and explains.
  Rejected: scoring in TypeScript, which would copy the handbook functions
  and still need the vectors for feedback re-ranking.
- **D7-B: a seed can be the user's criteria.** When no listing is in play,
  the remembered filters plus any description are embedded once and scored
  with the same rubric. Rejected: refusing until a listing is in focus, which
  turned the most natural opening message into a detour.
- **D8 (routine): two weight profiles.** The handbook rubric is the default;
  a tuned profile moves the "same city" points to region and size and docks
  homes priced well above comps. `npm run eval:recommend` scores both
  against 20 hand-written pairwise judgments (0.95 each on this sample).
- **Registry.** `src/agents/registry.ts` exports `propertySearchAgent`,
  `marketStatsAgent`, `recommendationAgent`, and `semanticSearchAgent`, each
  with its intents; the orchestrator dispatches by intent through it, while
  follow-up handling stays in the orchestrator because it spans agents.

## Consequences

"More like #2" now carries comp validation. Feedback ("not #3", "more like
#1, less like #3", "same city only") re-ranks without new embedding calls.
Comp checks are one SQL query each, so only the top 20 candidates are
checked; a full ranking for evaluation keeps uncchecked candidates' scores.
Hard filters from the conversation are applied in SQL before ranking; the
city stays a bonus unless the user asks for the same city only.
