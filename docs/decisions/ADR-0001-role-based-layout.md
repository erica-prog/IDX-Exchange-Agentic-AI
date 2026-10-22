# ADR-0001: Fold the code by role, not by training week

Status: accepted (2026-10-21)

## Context

The repository grew one folder per handbook week (`src/week1` … `src/week6`,
`python/week5`, `python/week6`). The week boundary never matched the
dependency structure: week 4 imported weeks 2 and 3, week 6 imported weeks 3
and 5, and the Python modules reached each other through `sys.path` edits.

## Decision

Lay the code out by its role in the agent, using the handbook's own building
blocks as the top-level names:

| Folder | Role |
| --- | --- |
| `src/channels/` | channel formatting (WhatsApp) |
| `src/orchestrator/` | intent classification, dispatch, follow-up resolution |
| `src/nlu/` | deterministic language understanding shared by every agent |
| `src/agents/` | property-search, market-analytics, semantic-search (room for recommendation, knowledge, email) |
| `src/data/` | typed, parameterized database access ("tools") |
| `src/memory/` | per-user session and discourse state |
| `src/llm/` | the optional model provider, prompts, grounding |
| `src/presentation/` | cards and summaries |
| `src/observability/` | per-turn log |
| `python/idx/` | an importable package: `db`, `analytics`, `embeddings`, `cli` |
| `test/`, `python/tests/` | mirror the source tree |
| `eval/`, `prompts/`, `docs/`, `db/`, `skills/`, `scripts/` | data, prompts, docs, dumps, OpenClaw manifest, utilities |

## Alternatives

- Feature-first folders (`features/search`, `features/market`), each with its
  own nlu, data, and formatting. Rejected: the agents share those layers.
- Keep week folders behind an `index.ts` facade. Rejected: keeps the problem.

## Consequences

The handbook deliverables map to the new paths in
`docs/handbook-deliverables.md`. Python entry points run as
`python -m idx.cli.<name>` with `PYTHONPATH=python`.
