---
name: idx-assistant
description: 'The IDX Exchange real-estate assistant for California, on WhatsApp. It finds homes for sale by city, budget (a price or a monthly payment), beds, type, lot, year built, school district, or a description of the feel ("a quiet cabin among pines"); opens a listing from its number or an MLS number ("#2", "Tell me about 320 Bronze, Irvine (MLS# 1118375601)") with its details, location, schools and listing agent; finds homes that sold with the same filters ("3 bed homes that sold in Pasadena under 1.5m", "similar sales"); explains a city''s market from closed sales (median price, price per sq ft, days on market, sale-to-list, monthly trend, "give me the full analysis for Irvine", "what about condos?", "Pasadena vs Glendale", "which cities are selling fastest?", "what sold recently in La Jolla?", "is $950k fair for a 3 bed in Pasadena?"); says which cities have matching homes ("which cities have homes under 300k?"); recommends similar homes and says why ("more like that", "why?"); explains the negotiating picture ("can I offer less than asking?"); answers what terms and data fields mean ("what does DOM mean?", "which column holds the HOA fee?", "primer on"); remembers earlier conversations ("what did we talk about?", "pick up where we left off"); emails listings or a market report after a preview the user approves ("email me the first and third listings", an email address, "send", "cancel"); handles voice notes ("audio on", "read that to me"); and takes every follow-up ("more", "cheaper", "what about Glendale", "how''s the market there", "why?", "yes", "no", "never mind the pool", "reset", "thanks", "bye"). Use it for every real-estate message and every reply in a real-estate thread, including one-word replies such as "yes", "more", or a city name, and messages typed by an email''s "Open WhatsApp" button.'
metadata: { "openclaw": { "requires": { "bins": ["node", "python3"] } } }
---

# IDX assistant

Use this skill for anything about homes for sale, homes that sold, or the
housing market in California, and for every follow-up in such a conversation.
The skill keeps each user's conversation itself (filters, what was shown, what
it asked), so it must receive follow-ups too, for example:

- Results: "more", "next", "#2", "the second one", "more like that", "cheaper",
  "with a pool", "what about Glendale", "never mind the pool", "no preference",
  "reset".
- Questions about a home: "can I offer less?", "who is the agent for #1?",
  "more like #2", "not #3", "why #2?", "same city only", "similar sales".
- Market: "how's the market there", "what about condos?", "add Glendale",
  "why?", "what is that based on?".
- Its questions answered plainly: "Pasadena", "under $1.2M", "$3,500 a month",
  "show me", "yes", "no".
- Memory, email, and voice: "what did we talk about?", "pick up where we left
  off", "email me listings #1 and #3", "email me a market report for Pasadena",
  an email address typed on its own, "send", "cancel", "audio on", "audio off",
  "read that to me", "thanks", "bye".

Emails from the assistant end with an "Open WhatsApp" button that types a
message such as "Tell me about 320 Bronze, Irvine (MLS# 1118375601)" or "Give
me the full analysis for Irvine". Send those to the skill like any other
message.

The web chat runs the same assistant through its own server, not through this
skill, so the answers on both match.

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
