---
name: live-conversation-check
description: Drive the real WhatsApp interface locally by running the OpenClaw skill script for a multi-turn conversation with one user ID, with the per-turn diagnostic trace. Use to reproduce a reported conversation defect, to verify a conversation change, or to run the presentation scripts in docs/test-prompts.md.
---

# Live conversation check

The gateway runs `skills/idx-assistant/scripts/run.sh --user <id>` once per
message with the text on stdin. Running the same command locally exercises
the real interface: parsing, routing, session memory, the agents, MySQL,
and the Python workers. Nothing is mocked.

## Run a script

```bash
.claude/skills/live-conversation-check/scripts/converse.sh test:la-1 \
  "I am searching for homes in Los Angeles." \
  "My budget is under \$3M." \
  "I am buying and would like 1–3 bedrooms."
```

The script prints each reply and, after it, the `trace=` line: the city,
filters, and open question before and after the turn, and every data tool
called with its arguments. Pick a **fresh user ID** per script
(`test:<topic>-<n>`); sessions live two hours and a reused ID carries state
into your check. Prefix with `IDX_LLM=off` (the default) unless the check is
about the model fallback or narration.

## What to compare against

- `docs/test-prompts.md` (local, untracked) holds the scripts and expected
  results by section: A market, B embeddings, C conversation, E the six
  standards, F recommendations, G the review and debug-brief conversations.
  When the file is missing, state the expected reply from the acceptance
  criterion or ADR instead.
- Read the trace, not only the reply: the heading, `filtersAfter`, and the
  tool arguments must agree (requested geography = tool argument = heading).

## Reproducing a defect

1. Run the reported conversation verbatim with a fresh ID and keep the
   output as the original-failure evidence.
2. Find the first turn whose trace diverges (wrong `cityAfter`, a filter
   dropped, a tool argument that does not match the heading, an unexpected
   `pendingAfter`). That turn names the code path: parser
   (`src/nlu/`), router (`src/orchestrator/router.ts`), handler
   (`src/orchestrator/orchestrate.ts`), agent (`src/agents/`), or renderer
   (`src/presentation/`).
3. After the fix, re-run the same script and add the conversation as an
   `IDX-REV-NNN` test with the injected harness in
   `test/orchestrator/review-regressions.test.ts` (`/add-test-case`).

## Clean up

Session files under `.sessions/` are named by a hash of the user ID and
expire after two hours; the turn log under `data/logs/` is evidence and is
ignored by git. Do not commit either.
