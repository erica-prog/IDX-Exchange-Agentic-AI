// Which page a path shows (D88). The server returns index.html for every path that is not a file or /api, so the
// browser decides here. Kept free of React so the root unit tests can check it.

export type Route =
  | { page: "landing" }
  | { page: "chat" }
  | { page: "primer" }
  | { page: "lesson"; slug: string }
  | { page: "prompts" }
  | { page: "not-found" };

export function routeFor(pathname: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { page: "landing" };
  if (path === "/chat") return { page: "chat" };
  if (path === "/primer") return { page: "primer" };
  if (path === "/guides/prompts") return { page: "prompts" };
  const lesson = /^\/primer\/([a-z0-9-]{1,64})$/.exec(path);
  if (lesson) return { page: "lesson", slug: lesson[1]! };
  return { page: "not-found" };
}

/** What a link from a lesson or the guide opens in the chat (D94): a new chat with the primer selected and the
 * question in the message box, not sent. */
export function chatLink(options: { primer?: boolean; ask?: string } = {}): string {
  const params = new URLSearchParams();
  if (options.primer) params.set("source", "primer");
  if (options.ask) params.set("ask", options.ask);
  const query = params.toString();
  return query ? `/chat?${query}` : "/chat";
}

export interface ChatLink {
  primer: boolean;
  ask: string;
  /** A listing to open, from an email's "Open web" button. */
  home?: string;
  /** A city whose market analysis to show, from a market report's "Open web" button. */
  market?: string;
}

const LISTING_ID = /^[A-Za-z0-9_-]{1,40}$/;
const CITY_NAME = /^[A-Za-z][A-Za-z .'-]{0,59}$/;

/**
 * Reads a chat link once. Free text in `ask` only goes into the message box and is capped, so a crafted link cannot
 * make the chat send words of its own. `home` and `market` do run, but only as a listing ID or a city name that passes
 * a strict pattern; the chat builds the message itself.
 */
export function readChatLink(search: string): ChatLink | null {
  const params = new URLSearchParams(search);
  const primer = params.get("source") === "primer";
  const ask = (params.get("ask") ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);
  const home = params.get("home")?.trim() ?? "";
  const market = (params.get("market") ?? "").replace(/\s+/g, " ").trim();
  const link: ChatLink = { primer, ask };
  if (LISTING_ID.test(home)) link.home = home;
  else if (CITY_NAME.test(market)) link.market = market;
  if (!primer && !ask && !link.home && !link.market) return null;
  return link;
}

/** The message a home or market link sends when the chat opens. */
export function linkMessage(link: ChatLink): string | null {
  if (link.home) return `Show me listing ${link.home}`;
  if (link.market) return `Give me the full analysis for ${link.market}`;
  return null;
}
