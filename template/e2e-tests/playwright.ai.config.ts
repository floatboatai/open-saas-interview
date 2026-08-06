import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "aiControlTests.spec.ts",
  outputDir: "./test-results/ai-control",
  globalSetup: "./support/ai-playwright-global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  reporter: "line",
  use: {
    baseURL: process.env.AI_E2E_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium-ai-control",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "node support/fake-openai-server.mjs",
    url: "http://127.0.0.1:4010/__control/stats",
    reuseExistingServer: true,
    timeout: 15_000,
  },
});
