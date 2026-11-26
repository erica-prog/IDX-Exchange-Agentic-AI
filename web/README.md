# IDX Exchange web UI

A React + TypeScript landing page and chat for the IDX Exchange assistant. The chat talks to the real assistant: the same orchestrator, MySQL data, and source lines as the WhatsApp skill. A scripted sample demo is still included for offline use and for the browser tests.

**New to the web chat?** The project README has an illustrated tour for users: [A tour of the web chat](../README.md#a-tour-of-the-web-chat).

![Search results in the web chat](../assets/screenshots/02-search-results.png)

## Use it with the real assistant

From the project root:

```sh
npm run web
```

Open http://127.0.0.1:8787 for the landing page or http://127.0.0.1:8787/chat for the chat. On macOS you can double-click **Start Demo.command** instead. The command installs missing dependencies, builds this folder into `dist/`, and starts one server for the page and the chat (`src/channels/web/server.ts`). It needs the project's `.env` and MySQL database. Control-C stops it; `IDX_WEB_PORT` changes the port.

What to expect:

- Home lists appear as cards. Each price is labelled "asking price" or "sale price", and a missing bed, bath, or size figure is left out instead of shown as zero. Clicking a card asks for that home by number.
- Opening a home checks its MLS photo links in the browser (`src/photo-gallery.tsx`). **View photos (N)** appears when at least two still load; the full-screen gallery holds only those, with thumbnails, previous/next controls, keyboard arrows, and Close/Escape, and says how many of the listing's photos the MLS no longer has. The caption gives the real count ("Photo 1 of 1 available · 29 no longer on the MLS"). Older saved replies containing just the first URL need the home reopened to load its gallery.
- Long listing descriptions have **Read full description** and **Show less** controls. The full original remarks are kept with that reply; short descriptions need no toggle. Reopen a home from older saved replies to load its full description.
- "Where this came from" under an answer holds the assistant's own source lines.
- The server recognises a browser by a cookie it sets. Each chat in the sidebar is a separate conversation with the assistant; deleting a chat, or clearing history, also clears it on the server.
- The server listens on this computer only and has no sign-in of its own. To host it for a team, use the deployment in `../deploy/README.md`, which puts it behind a proxy with one sign-in per person; the server refuses to listen beyond 127.0.0.1 without that proxy.
- Voice notes are a WhatsApp feature and are off here.

To work on the page with hot reload, run `npm run web:server` in the project root and `npm run dev` in this folder; Vite forwards `/api` to the server.

## The scripted sample demo

`./scripts/demo.sh start` (or any build with `VITE_IDX_CLIENT=demo`) runs the chat against `src/demo.ts`: fictional homes and figures, labelled as samples, with no server or database. The sections below describe that demo and the page's tests.

## Run locally

All frontend source, dependencies, browser tests, screenshots, and runnable demo scripts are kept in this `web/` folder. On macOS, double-click **Start Demo.command**, then open http://127.0.0.1:5173. Keep its Terminal window open while using the demo; Control-C stops the server. If another demo server already uses port 5173, open that URL or stop that server before starting another.

From a terminal in this folder, the local script provides every demo command:

```sh
./scripts/demo.sh setup
./scripts/demo.sh start
./scripts/demo.sh build
./scripts/demo.sh preview
./scripts/demo.sh browsers
./scripts/demo.sh test
./scripts/demo.sh screenshots
```

`setup` installs the locked dependencies. `browsers` downloads Chromium once for tests and screenshots. `live` starts the real assistant (the same as `npm run web` in the project root). `test` runs type checking and browser tests against the scripted demo on port 5174. `screenshots` requires the demo server running on port 5173. `preview` serves the production build on port 4173. Run `./scripts/demo.sh help` for the command list. The original npm commands also work:

```sh
cd web
npm ci
npm run dev
```

Open http://127.0.0.1:5173 for the landing page or http://127.0.0.1:5173/chat for web chat. Node.js 20.19+ or 22.12+ is recommended. The app binds to localhost; it is not deployed.

```sh
npm run typecheck
npm run build
npx playwright install chromium
npm test
```

The root `npm test` also covers the scripted client and storage behavior through stable `IDX-UI-*` tests. Browser tests run separately in this directory.

With the development server running on port 5173, `npm run screenshots` refreshes the ten desktop and mobile captures of the sample demo in `screenshots/`. The project README's screenshots come from the real assistant instead: start `npm run web` in the project root, then run `node scripts/capture-readme.mjs` here (it writes `../assets/screenshots/`).

## Guides: the data primer and the prompt guide

The header's **Guides** menu (shared by the landing page and the guides, `src/site.tsx`) opens two pages:

- `/primer` lists the eleven lessons of the Real Estate Data Analyst Primer; `/primer/<lesson>` (for example `/primer/mls-fundamentals`) shows one, with its primer section, the Trestle field notes and their pages, the key takeaway, and the next lesson. The text lives in `src/content/primer.ts`.
- `/guides/prompts` is the User prompt guide, with a **Copy** button on each example prompt (`src/content/prompt-guide.ts`).

A lesson's **Ask the primer →** opens `/chat?source=primer&ask=…`: a new chat with the primer selected and that lesson's question in the message box, not sent; the address is then cleaned to `/chat`. The chat sidebar's **Data primer · Read the guide** card (a book icon on the collapsed rail) links back to `/primer`. `test/ui/guides-content.test.ts` in the project root checks the lessons against the indexed primer and Trestle chunks and sends every guide prompt through the router; `test/guides.test.ts` covers the pages in a browser.

## Landing page and WhatsApp

The home route `/` presents the assistant, example conversations, and a lower WhatsApp section. All **Open web chat** buttons open `/chat`. The chat logo returns to the landing page. The public WhatsApp destination supplied for this page is configured in `src/site.tsx` as `WHATSAPP_URL`. It opens `wa.me` with a prefilled message in a new tab, and does not send anything automatically. A working WhatsApp account and responding agent at that destination are required; the landing page does not provision accounts, authenticate visitors, sync web and WhatsApp history, or verify message delivery.

For production static hosting, configure the host to serve `index.html` for `/chat`, `/primer`, `/primer/<lesson>` and `/guides/prompts` (SPA fallback); `src/routes.ts` decides which page a path shows. Vite's development and preview servers support this locally.

The WhatsApp section also describes the optional voice agent: send **audio on** for short spoken summaries of the agent's replies, or **audio off** for text only. This is landing-page copy for the WhatsApp agent; the browser UI does not generate audio.

## Try it

Open `/chat` and choose **Find a place to call home**, ask **Tell me about #2**, then start another search and ask **Show me cheaper options**. Open an illustrative source for its geography, period, freshness, and price type. Try a market question or **What does DOM mean?**. Rename a chat from its action menu, search your conversations, reload, and clear history.

Conversations are stored only in this browser under `idx-exchange-demo-v1`. Clear history removes them; deleting a chat is immediate. Storage failure keeps the app usable for the current visit. Do not enter sensitive information into this demonstration.

## Local brand assets

The updated interlocking diamond logo and uppercase wordmark are saved in `public/brand/`:

- `idx-exchange-mark.svg`: standalone scalable logo symbol.
- `idx-exchange-logo.svg`: symbol, IDX EXCHANGE name, and REAL ESTATE AGENT subtitle on a transparent background.
- `idx-exchange-logo-preview.png`: screenshot of the branding as rendered in the app.

The React version used by the UI is in `src/brand.tsx`. SVG wordmark typography uses system fonts and may vary slightly between computers.

## How the page reaches the assistant

`ChatClient` in `src/types.ts` is the adapter boundary. `src/client.ts` picks the adapter: the server-backed one (`POST /api/chat` with the chat's ID and the message) or `demoClient`. The browser imports no agent, database, or environment module; it only calls `/api`. Chat history shown in the sidebar is still stored in this browser, not on the server, and there are no accounts.

The Google Fonts stylesheet is optional; system sans-serif fonts are the fallback. Icons are provided by lucide-react. Layout and responsive styling use plain CSS.

## User-facing presentation

The landing page and web chat use product language: **Open web chat**, **Your conversations**, and **Text chat**. Prototype badges and simulation labels have been removed. The scripted `demoClient` keeps its sample labels; live replies are labelled as MLS listings and closed sales.
