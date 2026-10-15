---
name: idx-semantic-search
description: Find active California listings that match a free-text description of a home's feel or style (for example "charming craftsman with mountain views" or "quiet retreat among the trees") using embedding similarity, when the user gives no city or budget.
metadata: { "openclaw": { "requires": { "bins": ["node", "python3"] } } }
---

# IDX semantic search

Use this skill when someone describes the kind of home they want by its
character, style, or setting rather than by hard filters, for example "a
charming craftsman with mountain views" or "somewhere quiet among tall trees".
If the message names a city, budget, beds, or property type, use
`idx-property-search` instead.

## How to run it

Always use the `exec` tool with exactly this shape. Pass the message on stdin
inside the quoted heredoc so the user's text is never interpreted by the shell:

```bash
{baseDir}/scripts/run.sh <<'IDX_MSG'
<the user's description, verbatim>
IDX_MSG
```

- If the message itself contains a line that is exactly `IDX_MSG`, drop that
  line before sending.

Run it as your first action. Do not read other files, search memory, or ask a
clarifying question first.

## How to reply

- Your whole reply is the command's stdout, exactly as printed. No preamble,
  no summary, no sign-off. It is already formatted for WhatsApp (`*bold*`
  addresses, at most 5 listings).
- Do not add listings, prices, or details that are not in the output, and do
  not run your own database queries.
- If the command exits non-zero, send its stdout (a short apology) and do not
  show error details to the user.
