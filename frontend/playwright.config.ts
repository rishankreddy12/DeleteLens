import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  workers: 1,
  timeout: 60000,
  use: {
    baseURL: "http://127.0.0.1:18089",
    channel: "chrome",
    headless: true,
    viewport: { width: 1366, height: 900 },
  },
});
