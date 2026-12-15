import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const publicationQueue = process.env.CFP_TEST_PUBLICATION_QUEUE ?? mkdtempSync(join(tmpdir(), "cfp-playwright-"));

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
      env: { NODE_ENV: "development", DISABLE_AUTH: "true", PORT: "33127", INFRA_SNAPSHOT_PATH: "", CFP_PUBLISH_QUEUE: publicationQueue, CFP_PUBLISH_KEY: "isolated-playwright-test-key-32-bytes" },
    },
    {
      command: "pnpm dev:client",
      url: "http://127.0.0.1:5173",
      env: { BACKEND_URL: "http://127.0.0.1:33127" },
    },
  ],
});
