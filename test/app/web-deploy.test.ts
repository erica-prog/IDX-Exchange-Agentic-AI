// The web chat as deployed for the team (D125-D127): where the server listens, the HTTPS cookie, and the
// per-person limits behind the sign-in proxy. The orchestrator is stubbed: these cases are about the server.
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";

import { webServerSettings } from "../../src/config/web-server.js";
import { createWebServer, PERSON_HEADER, TURNS_PER_MINUTE, type WebServerOptions } from "../../src/channels/web/server.js";
import type { TurnResult } from "../../src/orchestrator/orchestrate.js";

const CHAT = "33333333-cccc-4ccc-8ccc-cccccccccccc";
const turn = async (): Promise<TurnResult> => ({ reply: "ok", provenance: [] }) as unknown as TurnResult;

/** Starts a server with these options and returns a sender; every server is closed after the suite. */
const servers: ReturnType<typeof createWebServer>[] = [];
async function start(options: WebServerOptions) {
  const server = createWebServer({ turn, ...options });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return async (headers: Record<string, string> = {}) => {
    const response = await fetch(`${base}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ conversationId: CHAT, message: "help" }) });
    const body = (await response.json()) as { error?: string };
    return { status: response.status, error: body.error ?? "", setCookie: response.headers.get("set-cookie") ?? "" };
  };
}

describe("web chat deployment settings", () => {
  before(() => undefined);
  after(() => Promise.all(servers.map((s) => new Promise<void>((resolve) => void s.close(() => resolve())))));

  test("IDX-WEB-012 D125: the server listens on this machine only unless IDX_WEB_HOST says otherwise, and bad settings are refused", () => {
    assert.deepEqual(webServerSettings({}), { host: "127.0.0.1", port: 8787, secureCookie: false, trustPersonHeader: false, dailyLimit: null, maps: null });
    assert.deepEqual(
      webServerSettings({ IDX_WEB_HOST: "0.0.0.0", IDX_WEB_PORT: "8080", IDX_WEB_SECURE_COOKIE: "1", IDX_WEB_TRUST_PROXY_USER: "1", IDX_WEB_DAILY_MESSAGES: "100" }),
      { host: "0.0.0.0", port: 8080, secureCookie: true, trustPersonHeader: true, dailyLimit: 100, maps: null },
    );
    assert.throws(() => webServerSettings({ IDX_WEB_HOST: "example.com; rm" }), /IDX_WEB_HOST/);
    assert.throws(() => webServerSettings({ IDX_WEB_HOST: "0.0.0.0" }), /sign-in proxy/, "never on the network without the sign-in proxy");
    assert.throws(() => webServerSettings({ IDX_WEB_PORT: "80" }), /IDX_WEB_PORT/);
    assert.throws(() => webServerSettings({ IDX_WEB_DAILY_MESSAGES: "lots" }), /IDX_WEB_DAILY_MESSAGES/);
    // D152: a Maps key needs its Map ID; a malformed value stops the server with its name, never echoing it.
    assert.deepEqual(webServerSettings({ GOOGLE_MAPS_BROWSER_KEY: "AIzaTEST_key-0123456789abcdef", GOOGLE_MAPS_MAP_ID: "abc123map" }).maps, { key: "AIzaTEST_key-0123456789abcdef", mapId: "abc123map" });
    assert.throws(() => webServerSettings({ GOOGLE_MAPS_BROWSER_KEY: "AIzaTEST_key-0123456789abcdef" }), /GOOGLE_MAPS_MAP_ID/);
    assert.throws(() => webServerSettings({ GOOGLE_MAPS_BROWSER_KEY: "not a key", GOOGLE_MAPS_MAP_ID: "x" }), (e: Error) => /GOOGLE_MAPS_BROWSER_KEY/.test(e.message) && !e.message.includes("not a key"));
  });

  test("IDX-WEB-013 D126: on HTTPS the visitor cookie is marked Secure; on this machine it is not", async () => {
    const local = await start({});
    assert.doesNotMatch((await local()).setCookie, /;\s*Secure/i);
    const hosted = await start({ secureCookie: true });
    assert.match((await hosted()).setCookie, /HttpOnly; SameSite=Strict; Secure/);
  });

  test("IDX-WEB-014 D127: behind the sign-in proxy the minute limit is per person, not per browser; without the proxy the header is ignored", async () => {
    const send = await start({ trustPersonHeader: true });
    assert.equal((await send()).status, 401, "no person from the proxy, no chat");
    assert.equal((await send({ [PERSON_HEADER]: "not a name!" })).status, 401);
    // Ana in two browsers (no cookie, so a new visitor each time) still shares one limit.
    let last = { status: 0, error: "" };
    for (let i = 0; i <= TURNS_PER_MINUTE; i++) last = await send({ [PERSON_HEADER]: "ana" });
    assert.equal(last.status, 429);
    assert.match(last.error, /Too many messages in a minute/);
    assert.equal((await send({ [PERSON_HEADER]: "ben" })).status, 200, "another person has their own limit");

    // On this machine nobody signs in, so a header sent by the browser identifies no one.
    const local = await start({});
    for (let i = 0; i <= TURNS_PER_MINUTE; i++) assert.equal((await local({ [PERSON_HEADER]: "ana" })).status, 200);
  });

  test("IDX-WEB-015 D127: each person has a daily message limit that resets the next day", async () => {
    let now = new Date(2026, 10, 25, 9, 0).getTime();
    const send = await start({ trustPersonHeader: true, dailyLimit: 3, now: () => now });
    for (let i = 0; i < 3; i++) assert.equal((await send({ [PERSON_HEADER]: "ana" })).status, 200);
    const fourth = await send({ [PERSON_HEADER]: "ana" });
    assert.equal(fourth.status, 429);
    assert.match(fourth.error, /today's limit of 3 messages/);
    assert.equal((await send({ [PERSON_HEADER]: "ben" })).status, 200, "the limit is per person");
    now = new Date(2026, 10, 26, 0, 5).getTime();
    assert.equal((await send({ [PERSON_HEADER]: "ana" })).status, 200, "a new day starts a new count");
  });
});
