import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./test",
  fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:5174",
    browserName: "chromium",
    headless: true,
  },
  webServer: {
    // The browser tests run against the scripted demo, on their own port, so they need no database.
    command: "VITE_IDX_CLIENT=demo npm run dev -- --port 5174 --strictPort",
    url: "http://127.0.0.1:5174",
    reuseExistingServer: !process.env.CI,
  },
  reporter: "list",
});
