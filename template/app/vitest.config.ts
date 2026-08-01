import { defineConfig } from "vitest/config";

// Kept separate from vite.config.ts on purpose: that one configures the client
// bundle and loads the Wasp plugin, while these are server-side tests that run
// in Node against a real database.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["./vitest.setup.ts"],
    // The tests share one database, so running files in parallel would let them
    // interfere with each other's rows.
    fileParallelism: false,
    // Concurrency tests deliberately open many connections at once.
    testTimeout: 30_000,
  },
});
