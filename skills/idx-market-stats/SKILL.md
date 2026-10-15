---
name: idx-market-stats
description: Answer California housing market questions (is it a good time to buy, median or average sale price, price per square foot, days on market, sale-to-list ratio, price trend) for a city using closed MLS sales (california_sold).
metadata: { "openclaw": { "requires": { "bins": ["node", "python3"] } } }
---

# IDX market stats

Use this skill when someone asks how a city's housing market is doing, for
example "Is now a good time to buy in San Diego?", "What's the price per square
foot in Pasadena?", or "How fast are homes selling in San Jose?". For finding
specific homes for sale, use `idx-property-search` instead.

## How to run it

Always use the `exec` tool with exactly this shape. Pass the message on stdin
inside the quoted heredoc so the user's text is never interpreted by the shell:

```bash
{baseDir}/scripts/run.sh <<'IDX_MSG'
<the user's message, verbatim>
IDX_MSG
```

- If the message itself contains a line that is exactly `IDX_MSG`, drop that
  line before sending.
- If the user is answering your earlier "which city?" question with only a
  city name, send that city name as the message.

Run it as your first action. Do not read other files, search memory, or ask a
clarifying question first; the command asks for the city itself when needed.

## How to reply

- Your whole reply is the command's stdout, exactly as printed. No preamble,
  no summary, no sign-off. It is already formatted for WhatsApp.
- Do not add numbers, trends, forecasts, or advice that are not in the output,
  and do not run your own database queries.
- If the command exits non-zero, send its stdout (a short apology) and do not
  show error details to the user.
