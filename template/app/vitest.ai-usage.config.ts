import { defineConfig } from "vitest/config";

// 独立于应用 vite.config.ts，避免未安装 Wasp/Tailwind 依赖时无法跑纯函数单测。
export default defineConfig({
  test: {
    include: ["src/ai-usage/**/*.test.ts"],
  },
});
