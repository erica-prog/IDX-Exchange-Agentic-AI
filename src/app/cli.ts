// The entry point OpenClaw executes once per incoming message:
//   skills/idx-assistant/scripts/run.sh --user 'whatsapp:+1555...' <<'IDX_MSG'
//   <message>
//   IDX_MSG
// Prints the reply on stdout. Errors go to stderr; the user sees a short apology.

import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { composeOutput } from "../channels/whatsapp/voice.js";
import { closePool } from "../data/db.js";
import { installNarrators } from "../llm/narrators.js";
import { createLlmFromEnv } from "../llm/openai.js";
import { llmMode } from "../llm/provider.js";
import { FileSessionStore, useSessionStore } from "../memory/session.js";
import { orchestrate } from "../orchestrator/orchestrate.js";

const FALLBACK_REPLY = "Sorry, I hit an issue with that one. Please try again in a moment.";

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

const { values } = parseArgs({
  options: {
    user: { type: "string" },
    message: { type: "string" },
    debug: { type: "boolean", default: false },
    // The inbound message was a voice note (set by the skill): the reply is spoken too unless audio is off.
    voice: { type: "boolean", default: false },
  },
});

const userId = values.user?.trim();
const message = (values.message ?? (await readStdin())).replace(/\s+/g, " ").trim().slice(0, 1000);

if (!userId || !message) {
  console.error('Usage: idx-assistant --user "<sender id>" [--message "<text>"] [--voice] [--debug] (or pipe the message on stdin)');
  process.exit(2);
}

if (!/^[\w+:.@-]{1,128}$/.test(userId)) {
  console.error("Invalid --user value: use letters, digits, and + : . @ - _ only.");
  process.exit(2);
}

useSessionStore(new FileSessionStore(process.env.IDX_SESSION_DIR ?? fileURLToPath(new URL("../../.sessions", import.meta.url))));

if (llmMode() === "on") installNarrators();

try {
  const { reply, welcome, audioOffer, spoken, interpretation, agent, trace } = await orchestrate(userId, message, { llm: createLlmFromEnv(), voiceInput: values.voice });
  if (values.debug) {
    console.error(`[idx-assistant] intent=${interpretation.intent} confidence=${interpretation.confidence} source=${interpretation.source} agent=${agent} (${interpretation.reasoning})`);
    // The same sanitized record that goes to the turn log: context before/after and every tool call.
    console.error(`[idx-assistant] trace=${JSON.stringify({ context: trace.context, tools: trace.tools, audio: trace.audio })}`);
  }
  // The written reply in full, then the spoken block the gateway turns into a voice note (tagged Auto-TTS).
  console.log(composeOutput({ welcome, reply, audioOffer, spoken }));
} catch (error) {
  console.error("idx-assistant error:", error);
  console.log(FALLBACK_REPLY);
  process.exitCode = 1;
} finally {
  await closePool();
}
