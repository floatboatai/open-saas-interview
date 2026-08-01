import { defineConfig } from "vitest/config";

// Server-domain unit tests must not inherit the web Vite config: Wasp's client
// import guard correctly rejects `wasp/server`, but these tests intentionally
// mock that boundary and exercise the server ledger modules.
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    clearMocks: true,
  },
});
