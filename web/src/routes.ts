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

/** Reads a chat link once. The question is only placed in the message box, and is capped so a crafted link cannot
 * fill the page. */
export function readChatLink(search: string): { primer: boolean; ask: string } | null {
  const params = new URLSearchParams(search);
  const primer = params.get("source") === "primer";
  const ask = (params.get("ask") ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 300);
  if (!primer && !ask) return null;
  return { primer, ask };
}
