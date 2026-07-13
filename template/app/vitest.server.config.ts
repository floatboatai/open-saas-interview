import { defineConfig } from "vitest/config";

/** Runs server-only PostgreSQL suites without the client import guard. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/agent-runtime/*.integration.test.ts"],
  },
});
