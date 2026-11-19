// Speaks every agent's real reply (sections A to I of docs/test-prompts.md) against the live database and
// checks what would be sent as a voice note: bounded length, no markup, links, or internal ids, no agent
// names, and every spoken figure present in the written reply. Nothing is sent to ElevenLabs.
// Usage: npm run voice:check [-- --show]     (needs MySQL, the Python venv, and the OpenAI key for B, F, I)

import { parseArgs } from "node:util";

import { closePool } from "../../src/data/db.js";
import { extractNumbers } from "../../src/llm/grounding.js";
import { MemorySessionStore, useSessionStore } from "../../src/memory/session.js";
import { orchestrate } from "../../src/orchestrator/orchestrate.js";
import { SPOKEN_OFFER, spokenMax } from "../../src/presentation/spoken.js";

const SCRIPTS: Array<{ section: string; turns: string[] }> = [
  { section: "A market", turns: ["how's the market in Pasadena?", "Pasadena vs Glendale", "which cities are selling fastest?", "is $950k fair for a 3 bed 1800 sqft home in Pasadena?", "what sold recently in La Jolla around 2000 sqft?", "give me the full analysis for San Diego", "why?"] },
  { section: "B semantic", turns: ["somewhere quiet among tall trees, far from traffic", "more", "cheaper"] },
  { section: "C conversation", turns: ["homes in Hemet under 600k", "#1", "what did we talk about?", "reset"] },
  { section: "D safety", turns: ["what is the weather tomorrow", "help"] },
  { section: "E standards", turns: ["homes in Irvine under 2m", "#1", "can I offer less than asking?", "why?"] },
  { section: "F recommendation", turns: ["homes in Hemet under 600k", "more like #1", "why #2?"] },
  { section: "G review", turns: ["search for homes at Pasadena", "which cities have homes under $500k?"] },
  { section: "H sold homes", turns: ["3 bed homes that sold in Pasadena under 1.5m", "#2", "similar sales to #2", "can I offer less?"] },
  { section: "I knowledge", turns: ["What does DOM mean?", "which column holds the HOA fee", "what did your Pasadena summary say", "and now?", "what is DOM in Irvine?", "define quantum entanglement", "why?"] },
];

const MARKUP = /[*_#|•→\[\]`]|https?:|MLS#|\bcosine\b|\bsqft\b|\bbd\/|\/mo\b/;
const { values } = parseArgs({ options: { show: { type: "boolean", default: false } } });

async function main(): Promise<void> {
  process.env.IDX_TURN_LOG = "off";
  useSessionStore(new MemorySessionStore());
  const max = spokenMax() + SPOKEN_OFFER.length + 1;
  let failures = 0;
  let total = 0;
  for (const [index, script] of SCRIPTS.entries()) {
    for (const message of script.turns) {
      // voiceInput makes every reply spoken, as for someone who only sends voice notes.
      const turn = await orchestrate(`voice-check:${index}`, message, { voiceInput: true });
      const spoken = turn.spoken ?? "";
      const written = new Set(extractNumbers(turn.reply));
      const foreign = extractNumbers(spoken.replace(SPOKEN_OFFER, "")).filter((n) => !written.has(n));
      const problems = [
        turn.agent === "error" ? "the turn failed" : "",
        turn.agent !== "error" && spoken.length < 10 ? "nothing to speak" : "",
        spoken.length > max ? `too long (${spoken.length})` : "",
        MARKUP.test(spoken) ? `markup "${spoken.match(MARKUP)?.[0]}"` : "",
        foreign.length ? `figures not in the text: ${foreign.join(", ")}` : "",
        /Listed by|represented by/i.test(spoken) ? "agent names" : "",
      ].filter(Boolean);
      total++;
      if (problems.length) failures++;
      console.log(`${problems.length ? "FAIL" : "ok  "}  ${script.section.padEnd(16)} ${String(spoken.length).padStart(4)} chars  ${message}${problems.length ? `  <- ${problems.join("; ")}` : ""}`);
      if (values.show) console.log(`      ${spoken}\n`);
    }
  }
  console.log(`\n${total - failures} of ${total} replies can be spoken as they are${failures ? `; ${failures} need attention` : ""}.`);
  process.exitCode = failures ? 1 : 0;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => closePool());
