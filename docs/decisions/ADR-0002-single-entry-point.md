# ADR-0002: One OpenClaw skill, routing in our own process

Status: accepted (2026-10-21)

## Context

Three OpenClaw skills (`idx-property-search`, `idx-market-stats`,
`idx-semantic-search`) each ran their own process. The OpenClaw model chose
between them per message. Only property search had session memory, so "show
me more" after a market or semantic reply had nothing to continue, and a city
named in a market question was forgotten on the next turn. Mixed questions
needed the model to call two skills and stitch the replies itself.

## Decision

One skill, `idx-assistant`, runs `src/app/cli.ts` for every real-estate
message. Inside, `src/orchestrator/router.ts` classifies the intent by rules
(with an optional model fallback, ADR-0003) and `orchestrate.ts` dispatches to
the agents, runs mixed intents in parallel, and keeps one session per user
with the discourse state that follow-ups resolve against. The OpenClaw model's
job is reduced to calling the skill and relaying its output verbatim.

## Alternatives

- Keep three skills and let the model route. Rejected: routing decisions would
  stay untestable and unlogged, and cross-agent memory would need each skill
  to re-implement the discourse logic.
- Three skills that all call the single entry point with a hint flag.
  Considered as a fallback if routing accuracy had been poor; not needed, the
  router passes 100+ fixtures.

## Consequences

Classification errors are now ours to own. They are measured by
`test/orchestrator/router.test.ts` and logged per turn in
`data/logs/turns.jsonl` (intent, confidence, source, agent, timings, tokens;
never message text or phone numbers). The old skills were removed; the
gateway must be restarted so OpenClaw reloads `skills/`.
