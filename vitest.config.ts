import { defineConfig } from 'vitest/config';

/**
 * Vitest only runs SEO checker unit tests under src/.
 * Node Test Runner contract tests live in *.test.mjs (npm test).
 * Playwright e2e tests live in template/e2e-tests/ (separate package).
 */
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/template/**', '**/opensaas-sh/**'],
  },
});
