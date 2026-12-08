---
name: write-adr
description: Record a significant architecture or product decision as an ADR in this repository's format under docs/decisions/, after the tradeoffs were discussed and a choice accepted. Use for decisions that later work must not silently reverse; not for routine choices.
---

# Write an ADR

Decisions live in `docs/decisions/ADR-NNNN-<slug>.md` (local, untracked
since commit `2384448`; still the project's decision owner). Numbering is
sequential; the nine existing ones cover the layout, the single entry point,
the gated model use, vector storage, the answer-first conversation policy,
the recommendation engine, sold homes searched like homes for sale, the
knowledge agent, and the approval step before an email is sent. List
`docs/decisions/` for the next number.

Use the `engineering` plugin's `architecture` skill to evaluate the options
first when the tradeoff is not already settled; this skill only records an
accepted decision. In this repository a decision is proposed to the user as
a numbered item (D1, D2, ...) with alternatives and a recommendation, and
becomes an ADR only after they accept it.

## Format (match the existing files)

```markdown
# ADR-NNNN: <imperative title>

Status: accepted (<YYYY-MM-DD>)

## Context
What forced the decision: the observed behavior, the constraint, the data.

## Decision
What was chosen, in observable terms. Name the alternatives considered
(the D-items) and why they lost.

## Consequences
What becomes easier, what becomes harder, what later work must preserve,
and which tests or documents enforce it.
```

Keep it under a page. Link the plan that proposed it (`docs/plans/`) and
the test IDs that enforce it. Do not write an ADR for a choice that an
existing ADR already covers; amend that ADR's consequences instead, and
never renumber.
