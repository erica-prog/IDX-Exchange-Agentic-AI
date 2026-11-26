# Project workflow guide

Scope: this repository. Purpose: find the current project authorities and
the skill a task routes to. This map grants no execution permission; the
rules in [CLAUDE.md](../CLAUDE.md) and the user's explicit limits govern.

`docs/` is kept locally and is not tracked (commit `2384448`). Rows that
point there resolve only in a checkout that has the folder; when a source is
missing, discover from code and tests and say the source was unavailable.

| Concern | Read when | Authoritative source |
| --- | --- | --- |
| Instructions and rules | Every task | [CLAUDE.md](../CLAUDE.md) |
| Purpose, modules, request flow | Touching more than one module | `docs/architecture.md`; else `README.md` "Project structure" and `src/agents/registry.ts` |
| Conversation behavior | Router, orchestrator, agents, reply text | `docs/conversation-design.md`, ADR-0005; else `test/orchestrator/*.test.ts` |
| Market statistics | `src/data/sold.ts`, `src/agents/market-analytics/`, `src/presentation/market-*` | `docs/market-analytics.md`, `docs/data-schema.md`; else `src/agents/market-analytics/metrics.ts` |
| Embeddings and recommendations | `python/idx/`, `src/agents/semantic-search/`, `src/agents/recommendation/` | `docs/semantic-search.md`, `docs/recommendation.md`, ADR-0004, ADR-0006 |
| Email with an approval gate | `src/email/`, `src/agents/email/`, `db/migrations/004_email_outbox.sql`, `scripts/email/` | `docs/email.md`, ADR-0009, `docs/plans/email-summary-plan.md` |
| Knowledge agent (RAG) | `python/idx/knowledge/`, `src/agents/knowledge/`, `src/nlu/knowledge-question.ts`, `src/llm/knowledge-narrator.ts`, `knowledge/`, `eval/knowledge/` | `docs/knowledge-agent.md`, ADR-0008, `docs/plans/knowledge-rag-plan.md` |
| Data and quirks | Any SQL or data mapping | `docs/data-schema.md`; `db/` dumps and `db/migrations/` |
| Requirements and plans | Planning, acceptance criteria | `docs/plans/<topic>-plan.md` (AC-ids), `docs/debug.md` for the reviewed brief |
| Decisions | Significant tradeoffs | `docs/decisions/ADR-000N-*.md`; write with `/write-adr` |
| Checks and test identity | Verification, adding tests | `package.json` scripts (cwd: repo root), `scripts/test-ids.ts`, `docs/test-cases.md`; `/verify-agent`, `/add-test-case` |
| Real interface | Reproducing or verifying conversations | `skills/idx-assistant/SKILL.md`, `/live-conversation-check`, `docs/test-prompts.md` |
| Environment | Setup, flags, logs, OpenClaw registration | `docs/operations.md`; `.env.example` if present; flags listed in `src/app/cli.ts` and `src/llm/provider.ts` |
| Commit and publication | Any git write | `CLAUDE.md` working style: commit on `main` only when asked; no push, PR, or merge without a request |

## Task routing

| Requested outcome | Skill |
| --- | --- |
| Plan a change, discuss decisions | `agent-engineering:plan-change` |
| Full implementation of an accepted plan | `agent-engineering:deliver-change` |
| Implement one accepted slice | `agent-engineering:implement-change` |
| Verify a candidate | `agent-engineering:verify-change` with `/verify-agent`, `live-verifier` agent |
| Review a change or a pasted review brief | `agent-engineering:review-change` or `engineering:code-review`, plus the specialist agents below |
| Correct validated findings | `agent-engineering:remediate-findings` |
| Commit, push, draft PR (only when asked) | `agent-engineering:publish-change` |
| A reported wrong reply | `/debug-turn` (with `engineering:debug`) |
| A new test | `/add-test-case` |
| A significant decision | `engineering:architecture`, then `/write-adr` |

Specialist reviewers (`.claude/agents/`): `conversation-reviewer` for
reply behavior and the six standards, `market-stats-reviewer` for metric
definitions and wording, `data-safety-reviewer` for SQL, logs, sessions,
and shell boundaries. They are read-only and never run tests; `live-verifier`
runs checks and the real interface and never edits.

## Adoption record

Approach: preserve and complement existing standards (the ADRs, plans, and
docs written while building the agent remain the owners).
Workflow selection: default routing for development tasks, as recorded in
`CLAUDE.md` (selected by the user on 2026-10-23 when asking for this setup).

| Practice | Disposition | Source or decision | Scope and rationale |
| --- | --- | --- | --- |
| Decisions discussed before building | Established | `CLAUDE.md` working style; every plan under `docs/plans/` | The user is learning AI engineering; the reasoning matters as much as the code |
| Stable test IDs with a generated catalog | Established | `scripts/test-ids.ts`, `docs/test-cases.md` | Catalog runs first in `npm test` and after every test-file edit (hook) |
| Original-failure evidence for bug fixes | Established | shared workflow contract; `/debug-turn` | Reproduce through `run.sh` before fixing |
| Sanitized diagnostics per turn | Established | `src/observability/turn-log.ts`, `IDX-LOG-001` | Context and tool arguments, never text |
| Commit only on request, no publication | Established | `CLAUDE.md`; settings `ask` rules for git writes | Matches how the project has been run since 2026-10-21 |
| Independent specialist review | Accepted | this guide, `.claude/agents/` | Conversation, statistics, and data-safety reviewers for the three risk areas |
| Tracked `docs/` | Declined | commit `2384448` "Stop tracking docs/" | The user chose to keep docs local; pointers above degrade to code and tests |
| Hooks beyond the test-ID check | Proposed | none | A pre-commit typecheck could be added later; nothing blocked |
