# Prompting guide

Three prompts shape the assistant, and one principle governs all of them:
**compute first, then write**. The model never produces a number the code did
not compute, never writes SQL, and never sees raw replies or phone numbers.

## 1. The OpenClaw skill prompt (`skills/idx-assistant/SKILL.md`)

The OpenClaw model's job is to call the skill once per message and relay its
output. The prompt therefore:

- names every kind of message the skill handles, including one-word
  follow-ups ("more", "#2", "why?", "Pasadena"), so the model keeps calling
  it mid-conversation;
- fixes the exact `exec` shape (quoted heredoc on stdin, a stable
  `--user` ID per sender);
- forbids preamble, added facts, own database queries, and re-running after
  an error.

If the model starts answering on its own or stops calling the skill for short
replies, the fix is in this file, not in the code.

## 2. Intent and slots (`prompts/intent-and-slots.md`)

Used only when the rules are unsure (`IDX_LLM=fallback` or `on`). The model
receives the discourse summary (pending question, focus, remembered filters,
the last six turns as one-line summaries), the rule-based guess with its
reasoning, and the message. It returns JSON matching `INTENT_SCHEMA`
(`src/llm/intent.ts`): intent, optional secondary intent, confidence, the
descriptive text, unsupported requirements, reasoning.

Design choices:

- The schema is strict JSON with an enum of intents; anything else is
  discarded and the rule result kept.
- The model may override the intent and add a description or unsupported
  list, but never a parsed filter: a wrong "$1.2M" is worse than no filter.
- Few-shot examples cover the hard cases: continuation words, comparatives,
  references, mixed messages, unsupported requirements.
- `confidence < 0.6` means "guessing"; the router logs the source so routing
  quality can be measured from `data/logs/turns.jsonl`.

## 3. The data-analysis summary (`prompts/analysis-summary.md`)

Used when `IDX_LLM=on` for market snapshots and comparisons. The model
receives the facts JSON (section "The facts record" in
`docs/market-analytics.md`) and must write at most 120 words in a fixed
shape: a bold headline verdict, two or three evidence sentences that tie a
number to its meaning, a caveat with the window and sample size, and one
suggested next question.

What makes this safe to run on a small model:

- the prompt says "use only numbers that appear in FACTS; leave a number out
  rather than estimate";
- `src/llm/grounding.ts` extracts every number from the reply
  ($950,000, 950k, $1.2M, 2.8%, 27 days) and checks it against the facts
  within rounding. One foreign number sends the deterministic template
  instead. During the first live run the model invented a $12,000,000 figure
  and the guard caught it;
- the narrated reply ends with a provenance tail ("3,517 closed sales, data
  through 2026-08-14. Say 'why?' for the details"), and "why?" prints the
  definitions and the window.

To get a different style, edit the prompt file; the structure (facts in,
grounding out) does not change.

## How to ask the assistant (for users and testers)

The assistant understands intent, not keywords, so natural phrasings work.
Patterns that work well:

- **Start anywhere**: a city, a budget, a description, or a market question.
- **Refine in fragments**: "cheaper", "with a pool", "what about Glendale",
  "how about condos", "no HOA limit".
- **Point at results**: "#2", "the Topanga one", "more like that".
- **Pivot with pronouns**: "how's the market there", "show me homes there".
- **Ask for depth**: "give me the full analysis", "break it down".
- **Ask for the basis**: "why?", "what's that based on?".
- **Combine**: "homes in Pasadena under $1M and are prices rising?".

See `docs/test-prompts.md` for a full test script.
