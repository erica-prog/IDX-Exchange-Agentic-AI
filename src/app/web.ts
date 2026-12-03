// Starts the web chat on this machine:  npm run web
// The page (web/dist) and the chat API share one address, http://127.0.0.1:8787 by default.
// The team deployment runs the same file in a container with the settings in src/config/web-server.ts.

import { fileURLToPath } from "node:url";

import { createWebServer } from "../channels/web/server.js";
import { webServerSettings, type WebServerSettings } from "../config/web-server.js";
import { closePool } from "../data/db.js";
import { installNarrators } from "../llm/narrators.js";
import { createLlmFromEnv } from "../llm/openai.js";
import { llmMode } from "../llm/provider.js";
import { FileSessionStore, useSessionStore } from "../memory/session.js";

// A browser has no voice notes: the audio offer and spoken scripts belong to WhatsApp.
process.env.IDX_VOICE = "off";

let settings: WebServerSettings;
try {
  settings = webServerSettings();
} catch (error) {
  console.error((error as Error).message);
  process.exit(2);
}
const { host, port } = settings;

useSessionStore(new FileSessionStore(process.env.IDX_SESSION_DIR ?? fileURLToPath(new URL("../../.sessions", import.meta.url))));
if (llmMode() === "on") installNarrators();
const llm = createLlmFromEnv();

const server = createWebServer({
  deps: () => ({ llm }),
  staticDir: fileURLToPath(new URL("../../web/dist", import.meta.url)),
  secureCookie: settings.secureCookie,
  trustPersonHeader: settings.trustPersonHeader,
  dailyLimit: settings.dailyLimit,
  maps: settings.maps,
});
server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} is already in use. Stop the other server, or set IDX_WEB_PORT.` : `web server: ${error.code ?? error.name}`);
  process.exit(1);
});
// The app has no sign-in of its own: it listens beyond this machine only behind the sign-in proxy (webServerSettings refuses otherwise).
server.listen(port, host, () => console.log(`IDX Exchange web chat: http://${host}:${port}  (Control-C stops it)`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => void closePool().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 2_000).unref();
  });
}
