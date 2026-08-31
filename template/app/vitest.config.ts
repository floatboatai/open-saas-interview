import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "template/app/src/**/__tests__/**/*.test.ts",
      "template/app/src/**/*.test.ts",
      "src/**/__tests__/**/*.test.ts",
      "src/**/*.test.ts",
    ],
  },
});
