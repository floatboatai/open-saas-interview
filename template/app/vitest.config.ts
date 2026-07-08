import { defineConfig } from "vitest/config";

/**
 * 独立的 Vitest 配置（绕过 Wasp vite.config.ts）。
 *
 * Wasp 项目的 vite.config.ts 依赖 wasp/client/vite 等只在 `wasp start` 后才可用的模块，
 * 因此为单元测试单独创建此配置，通过 alias 将 wasp/* 和 @wasp.sh/* 映射到 mock 路径。
 */
export default defineConfig({
  test: {
    include: ["src/ai-guardian/**/*.test.ts"],
    environment: "node",
    globals: false,
  },
  resolve: {
    alias: {
      // Wasp 运行时模块 — 测试中不会实际调用，仅防止解析报错
      "wasp/server/operations": new URL("./src/__mocks__/wasp-server.ts", import.meta.url).pathname,
      "wasp/server": new URL("./src/__mocks__/wasp-server.ts", import.meta.url).pathname,
      "wasp/entities": new URL("./src/__mocks__/wasp-entities.ts", import.meta.url).pathname,
      "wasp/client/operations": new URL("./src/__mocks__/wasp-client-operations.ts", import.meta.url).pathname,
      "wasp/client/router": new URL("./src/__mocks__/wasp-client-router.ts", import.meta.url).pathname,
      "@wasp.sh/spec": new URL("./src/__mocks__/wasp-sh-spec.ts", import.meta.url).pathname,
    },
  },
});
