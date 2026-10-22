# ADR-0005: Answer first, ask at most one question

Status: accepted (2026-10-21)

## Context

The week 4 agent asked for the city, then the budget, then the property type
before running any search. "Find homes in Irvine" produced a question, never
a result, and a description such as "cozy craftsman with mountain views"
had no slot to fill. Each clarification cost a WhatsApp round trip of
several seconds.

## Decision

A request is searched as soon as it is searchable: a known city, or a
description worth embedding. The reply shows results and ends with one
invitation to refine. The budget question is asked at most once per search
(as the parser plan already decided), as a footer on real results rather than
a gate; the type question likewise. The agent asks a blocking question only
when the request is unconstrained (no city and no description) or when the
city is unknown (with spelling suggestions).

Zero results are relaxed one constraint at a time, least important first
(HOA cap, size, baths, view, pool, one fewer bed, type, budget +15% and
+30%, then city only), and the reply says exactly which relaxation produced
the listings.

## Alternatives

- Keep the fixed sequence. Rejected: it is the rigidity the project set out
  to remove, and it cannot coexist with semantic search.
- Fixed sequence only for a bare city name. Considered as a fallback; not
  needed.

## Consequences

The handbook's five-message transcript changes shape: the first reply now
contains listings plus the budget question. Results are cheapest-first, so
"cheaper" on a first page is answered honestly ("those were already the
cheapest; the lowest is $X") instead of re-running the same query.
