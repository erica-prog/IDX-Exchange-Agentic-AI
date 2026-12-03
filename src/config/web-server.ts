// How the web chat server runs (D125-D127). On this machine every default keeps it private: it listens on
// 127.0.0.1, the cookie is plain HTTP, nobody signs in, and there is no daily limit. The team deployment
// (deploy/compose.yaml) sets these behind the Caddy proxy, which handles HTTPS and each person's sign-in.

export interface WebServerSettings {
  /** IDX_WEB_HOST: 127.0.0.1 by default; 0.0.0.0 only inside the container, where only the proxy can reach it. */
  host: string;
  /** IDX_WEB_PORT */
  port: number;
  /** IDX_WEB_SECURE_COOKIE=1: the site is served over HTTPS, so the visitor cookie is marked Secure. */
  secureCookie: boolean;
  /** IDX_WEB_TRUST_PROXY_USER=1: the proxy signs people in and names them in a header; limits are per person. */
  trustPersonHeader: boolean;
  /** IDX_WEB_DAILY_MESSAGES: messages per person (or per browser, without the proxy) per day; none by default. */
  dailyLimit: number | null;
  /**
   * D152: GOOGLE_MAPS_BROWSER_KEY and GOOGLE_MAPS_MAP_ID. A browser key is public by design (Google restricts it to
   * this site's addresses and the Maps JavaScript API); the page gets it from /api/config. No key, no map.
   */
  maps: { key: string; mapId: string } | null;
}

const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;

function flag(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}

/** Reads the settings from the environment; a value that is set but wrong stops the server with its name. */
export function webServerSettings(env: NodeJS.ProcessEnv = process.env): WebServerSettings {
  const host = env.IDX_WEB_HOST ?? "127.0.0.1";
  if (!IPV4.test(host)) throw new Error("IDX_WEB_HOST must be an IPv4 address such as 127.0.0.1 or 0.0.0.0.");
  const port = Number(env.IDX_WEB_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("IDX_WEB_PORT must be a port number between 1024 and 65535.");
  const daily = env.IDX_WEB_DAILY_MESSAGES;
  const dailyLimit = daily === undefined || daily === "" ? null : Number(daily);
  if (dailyLimit !== null && (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 100_000)) {
    throw new Error("IDX_WEB_DAILY_MESSAGES must be a whole number of messages, such as 100.");
  }
  const trustPersonHeader = flag(env.IDX_WEB_TRUST_PROXY_USER);
  // The app has no sign-in of its own, so it only listens beyond this machine when the proxy signs people in.
  if (host !== "127.0.0.1" && !trustPersonHeader) {
    throw new Error("IDX_WEB_HOST other than 127.0.0.1 needs IDX_WEB_TRUST_PROXY_USER=1: the chat must sit behind the sign-in proxy.");
  }
  const mapsKey = env.GOOGLE_MAPS_BROWSER_KEY?.trim() ?? "";
  const mapId = env.GOOGLE_MAPS_MAP_ID?.trim() ?? "";
  if (mapsKey && !/^[A-Za-z0-9_-]{20,100}$/.test(mapsKey)) throw new Error("GOOGLE_MAPS_BROWSER_KEY does not look like a Google Maps API key.");
  if (mapId && !/^[A-Za-z0-9_-]{1,100}$/.test(mapId)) throw new Error("GOOGLE_MAPS_MAP_ID must be the Map ID from the Google Cloud console.");
  if (mapsKey && !mapId) throw new Error("GOOGLE_MAPS_MAP_ID is needed with GOOGLE_MAPS_BROWSER_KEY (price pins use a Map ID).");
  return { host, port, secureCookie: flag(env.IDX_WEB_SECURE_COOKIE), trustPersonHeader, dailyLimit, maps: mapsKey ? { key: mapsKey, mapId } : null };
}
