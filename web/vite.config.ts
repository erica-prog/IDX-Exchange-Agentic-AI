import { defineConfig } from "vite";

// While developing the page, the chat API is the server started by `npm run web:server` in the project root.
export default defineConfig({
  server: { proxy: { "/api": { target: `http://127.0.0.1:${process.env.IDX_WEB_PORT ?? 8787}`, changeOrigin: false } } },
});
