---
name: idx-assistant
description: The IDX Exchange real-estate assistant for California. Finds homes for sale (by city, budget, beds, type, or a free-text description of the feel), searches homes that sold with the same filters ("3 bed homes that sold in Pasadena under 1.5m", "similar sales to #2") and shows a city's sales when nothing is for sale there, explains any city's housing market from closed sales (median, price per sq ft, days on market, sale-to-list, trend, comparisons, rankings, recent sales, whether a price is fair), recommends similar homes with a comp-checked price assessment ("more like #2", "recommend something quiet in Hemet under 500k", "not #3", "why #2?"), explains the negotiating picture for a listing ("can I offer less than asking?"), remembers earlier conversations ("what did we talk about?", "pick up where we left off"), emails selected listings or a market report after a preview the user approves ("email me listings #1 and #3", an email address, "send", "cancel"), handles voice-note choices ("audio on", "audio off", "read that to me") and goodbyes ("thanks", "bye"), and keeps the conversation going ("more", "#2", "more like that", "cheaper", "what about Glendale", "how's the market there", "why?", "yes", "no", "never mind the pool", "reset"). Use it for every real-estate message and for every reply in a real-estate thread, including one-word replies such as "yes", "no", "more", or a city name.
metadata: { "openclaw": { "requires": { "bins": ["node", "python3"] } } }
---

# IDX assistant

Use this skill for anything about homes for sale, the housing market, or recent
sales in California, and for every follow-up in such a conversation. The skill
keeps each user's conversation itself (filters, what was shown, what it asked),
so it must receive follow-ups too: "more", "next", "#2", "the second one",
"more like that", "cheaper", "with a pool", "what about Glendale", "how's the
market there", "why?", "never mind the pool", "no preference", "reset",
"can I offer less?", "more like #2", "not #3", "why #2?", "same city only", "what did we talk about?", "pick up where we left off",
"email me listings #1 and #3", "email me a market report for Pasadena", an email address typed on its own, "send", "cancel",
"audio on", "audio off", "read that to me", "thanks", "bye",
and plain answers to its questions such as "Pasadena", "under $1.2M",
"$3,500 a month", "show me", "yes", or "no".

## How to run it

Always use the `exec` tool with exactly this shape. Pass the message on stdin
inside the quoted heredoc so the user's text is never interpreted by the shell:

```bash
{baseDir}/scripts/run.sh --user 'whatsapp:+15551234567' <<'IDX_MSG'
<the user's message, verbatim>
IDX_MSG
```

- `--user` must be a stable ID for the sender. On WhatsApp use `whatsapp:`
  followed by the sender's E.164 number from the inbound message metadata. On
  other channels use `<channel>:<sender id>`. Never reuse one person's ID for
  someone else.
- Only digits, `+`, `:`, `-`, `_`, `.`, `@`, and letters may appear in the ID.
- If the message itself contains a line that is exactly `IDX_MSG`, drop that
  line before sending.

## Voice notes

When the inbound message is a transcribed voice note (the body is an `[Audio]`
block carrying a transcript), add `--voice` after the `--user` value and pass
only the transcript text as the message, without the `[Audio]` marker or any
label around it:

```bash
{baseDir}/scripts/run.sh --user 'whatsapp:+15551234567' --voice <<'IDX_MSG'
<the transcript, verbatim>
IDX_MSG
```

Never add `--voice` to a typed message. If the block also carries
caption text (`User text:`), put the caption on its own line after the
transcript. Run the command once, exactly as for a typed message, and reply
with its stdout exactly; the gateway decides whether the reply is also spoken.
If the transcript is empty or reports no speech, do not run the command; reply
only: "I couldn't make out that voice note. Please try again or type your
question."

Run it as your first action, once per message. Do not read other files, search
memory, run your own database queries, or ask a clarifying question first; the
command asks its own questions when it needs to.

## How to reply

- Your whole reply is the command's stdout, exactly as printed. No preamble,
  no summary, no sign-off. It is already formatted for WhatsApp (`*bold*`,
  at most 5 listings, short paragraphs).
- The output may end with a `[[tts:text]]...[[/tts:text]]` block. Keep it
  exactly as printed, at the very end: it is the spoken version of the reply
  and the gateway turns it into a voice note. Never write, edit, shorten, or
  remove such a block yourself, and never add any other `[[tts...]]` tag.
- Do not add listings, prices, statistics, forecasts, or advice that are not
  in the output.
- If the command exits non-zero, send its stdout (a short apology) once and do
  not run the command again for the same message.
