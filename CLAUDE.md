# IDX Exchange Agentic AI: instructions for Claude Code

A California real-estate conversational agent (TypeScript orchestrator and
agents, Python analytics and embeddings, MySQL) delivered over WhatsApp by
OpenClaw through one skill, `skills/idx-assistant`. Read
[.claude/workflow.md](.claude/workflow.md) for where every project authority
lives and which skill a task routes to.

## Workflow

For development tasks, use the installed `agent-engineering` skill that
matches the requested outcome: `plan-change` to plan, `deliver-change` for a
full implementation, `implement-change`, `verify-change`, `review-change`,
`remediate-findings`, or `publish-change` for one phase. Use the
`engineering` plugin's `code-review`, `debug`, `architecture`, and
`testing-strategy` skills for their named purposes. Project skills under
`.claude/skills/` hold this repository's own procedures (checks, live
conversations, test IDs, turn debugging, ADRs). Explicit task limits and the
rules below govern; a skill reference is not permission to install, commit,
or publish.

Working style for this repository:

- Plan with numbered decisions (D1, D2, ...) and discuss tradeoffs before
  building anything that changes behavior or structure. Routine choices
  already authorized by an accepted ADR or plan proceed without asking.
- Commit only when asked, on `main`, with a descriptive multi-paragraph
  message. Never push, merge, or open a PR without an explicit request.
- Finish behavior changes with the prompts a person can use to test them
  (`docs/test-prompts.md`) and a mapping to test IDs (`docs/test-cases.md`).
- Reproduce a reported defect through the real interface
  (`skills/idx-assistant/scripts/run.sh`) before fixing it, and add a
  regression test with a stable ID that fails before the fix.

## Rules that never change

- SQL is parameterized only, at most 50 rows per query, and never generated
  by a language model.
- Secrets live in `.env` (never read it into a reply or a log). Session
  files are named by a hash of the sender ID; the turn log holds resolved
  state and tool arguments, never message text, addresses, or phone numbers.
- Every reply names its source, geography, period, and data freshness, and
  tells asking prices from sale prices, estimates from verified facts, and
  "unavailable" from "no".
- Keep the handbook's named functions and the `db/` SQL dumps in place.

## Checks (working directory: repository root)

Commands are defined in `package.json`; `npm run typecheck`, `npm test`
(test-ID check plus the TypeScript suites), `npm run test:py`,
`npm run eval:semantic`, `npm run eval:recommend`. Live tests skip
themselves without MySQL. The `/verify-agent` skill says which checks need
MySQL, the Python venv, or an OpenAI key, and how to report results.

## Layout notes

- `skills/` is the OpenClaw skill the gateway runs; `.claude/skills/` are
  Claude Code skills for working on this repository. Do not mix them.
- `docs/` (architecture, ADRs, plans, test cases, test prompts) is kept
  locally and is not tracked since commit `2384448`. When a referenced doc
  is missing in a checkout, discover from code, tests, and this file instead
  of inventing its contents.
