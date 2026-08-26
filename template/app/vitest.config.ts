import { defineConfig } from "vitest/config";

// A dedicated Vitest config, separate from `vite.config.ts`, because that config
// loads the `wasp/client/vite` plugin — which only resolves inside a generated
// Wasp project. Keeping them apart means `npm test` works on a plain checkout,
// before `wasp start` has ever run.
//
// Only files that avoid `wasp/*` imports are unit tested. Anything importing
// `wasp/server` needs the generated SDK and is covered by the e2e suite instead.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
