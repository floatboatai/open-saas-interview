import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const integration = process.env.VITEST_SERVER_INTEGRATION === "true";

export default defineConfig({
  resolve: {
    alias: integration
      ? {
          "wasp/server": fileURLToPath(
            new URL("./src/ai-spend-guard/server-runtime.ts", import.meta.url),
          ),
        }
      : {},
  },
  test: {
    environment: "node",
    include: integration ? ["src/**/*.server.test.ts"] : ["src/**/*.test.ts"],
    exclude: integration ? [] : ["src/**/*.server.test.ts"],
    fileParallelism: !integration,
    testTimeout: integration ? 30_000 : 5_000,
    hookTimeout: integration ? 60_000 : 10_000,
  },
});
