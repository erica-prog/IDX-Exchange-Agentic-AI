---
name: verify-agent
description: Run and report this repository's checks (typecheck, test IDs, TypeScript and Python suites, semantic and recommendation evaluations, live conversation scripts). Use for the verification phase of a change or when asked "does everything still pass". Says what each check needs and how to report pass, fail, unavailable, or inconclusive.
---

# Verify the agent

Working directory: the repository root. Commands come from `package.json`;
do not copy them into other documents.

| Check | Command | Needs | Covers |
| --- | --- | --- | --- |
| Types | `npm run typecheck` | node_modules | the whole TypeScript tree |
| Test IDs | `npm run test:ids` | node_modules | one `IDX-<AREA>-<NNN>` per behavioral test, no duplicates |
| TypeScript suites | `npm test` | node_modules; MySQL for `IDX-LIVE` and `IDX-MKT-02x` (they self-skip without it) | router, conversations, agents, memory, parsers, LLM grounding |
| Python suites | `npm run test:py` | `venv/` | trend analytics, embeddings search, recommendation engine |
| Semantic evaluation | `npm run eval:semantic` | MySQL, `venv/`, embeddings cache or OpenAI key | hit@5, MRR on `eval/semantic/golden.jsonl` |
| Recommendation evaluation | `npm run eval:recommend` | MySQL, `venv/` | pairwise agreement on `eval/recommend/pairs.jsonl` |
| Live conversation | `/live-conversation-check` | MySQL, `venv/` | the real interface, one script per criterion |

## Procedure

1. Note the revision and dirty state: `git rev-parse --short HEAD` and
   `git status --short`.
2. Run typecheck, test IDs, and the suites. Run the evaluations only when the
   change touches `python/idx/embeddings`, `python/idx/recommend`,
   `src/agents/semantic-search`, or `src/agents/recommendation`.
3. For a behavior change, run the matching live scripts (see
   `docs/test-prompts.md` when present) with a fresh user ID.
4. For a bug fix, show the original failure first: the test or live turn
   that fails on the previous revision (`git stash` or a worktree) and
   passes on the candidate.

## Reporting

For each check: command, result, and the output lines that prove it. Use
exactly these words:

- **pass**: the command exited 0 and the expected lines appeared.
- **fail**: quote the failing assertion or reply.
- **unavailable**: the environment lacked MySQL, the venv, or a key; say
  which. Never report a skipped live test as pass.
- **inconclusive**: it ran but the evidence does not settle the criterion.

Map each acceptance criterion to its checks. Test counts are context, not
acceptance. Do not fix anything in this phase; hand failures back with the
evidence.
