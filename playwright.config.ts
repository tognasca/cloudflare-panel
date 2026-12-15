import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL: "http://127.0.0.1:5173",
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  webServer: [
    {
      command: "pnpm exec tsx server/_core/index.ts",
      url: "http://127.0.0.1:33127/api/health",
      env: { NODE_ENV: "development", DISABLE_AUTH: "true", PORT: "33127", INFRA_SNAPSHOT_PATH: "" },
    },
    {
      command: "pnpm dev:client",
      url: "http://127.0.0.1:5173",
      env: { BACKEND_URL: "http://127.0.0.1:33127" },
    },
  ],
});
