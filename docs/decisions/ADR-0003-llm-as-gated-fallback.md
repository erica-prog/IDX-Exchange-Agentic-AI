# ADR-0003: Deterministic first, the model as a gated fallback

Status: accepted (2026-10-21)

## Context

Everything through week 6 was deterministic. The semantic upgrade needs
language ability in three places: classifying unusual phrasings, extracting
slots from them, and writing analysis summaries that read well.

## Decision

Rules handle every turn first and classify the large majority at zero cost
and sub-millisecond latency. A model is consulted only:

- for intent and slots when the rule confidence is below 0.6
  (`IDX_LLM=fallback` or `on`), returning the same `Interpretation` shape and
  never overriding a parsed filter with a guess;
- to narrate a market snapshot or comparison (`IDX_LLM=on`), from the facts
  record the agent computed. Every number in the narrative must appear in the
  facts (`src/llm/grounding.ts`); otherwise the deterministic template is sent
  and the mismatch is logged.

The model never generates SQL and never sees raw replies or phone numbers:
the router fallback is given turn summaries and the focus, the narrator is
given the facts JSON. A stub provider (`src/llm/stub.ts`) makes every path
testable offline. The default is `IDX_LLM=off`.

## Alternatives

- Model everywhere. Rejected: cost and latency on every WhatsApp turn, and no
  way to unit test the conversation.
- No model at all. Rejected: unusual phrasings would fall to "I'm not sure",
  and the analysis summary would stay a fixed template.

## Consequences

Token usage per turn is recorded in the turn log. During the live check the
grounding guard rejected a narrative that invented a $12,000,000 figure and
sent the template instead, which is the behavior this decision buys.
