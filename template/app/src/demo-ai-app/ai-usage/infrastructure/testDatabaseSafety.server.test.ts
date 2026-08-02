import { describe, expect, it } from "vitest";
import { assertDisposableTestDatabase } from "./testDatabaseSafety";

describe("AI usage integration test database safety", () => {
  it.each(["open_saas_test", "ai-usage-test", "test"])(
    "accepts an explicitly confirmed disposable database named %s",
    (databaseName) => {
      expect(() =>
        assertDisposableTestDatabase(
          `postgresql://localhost:5432/${databaseName}`,
          "confirm-reset",
        ),
      ).not.toThrow();
    },
  );

  it.each(["production", "contest", "latest", "test_backup"])(
    "rejects a database that is not explicitly test-suffixed: %s",
    (databaseName) => {
      expect(() =>
        assertDisposableTestDatabase(
          `postgresql://localhost:5432/${databaseName}`,
          "confirm-reset",
        ),
      ).toThrow(/must end/);
    },
  );

  it("requires an explicit reset confirmation", () => {
    expect(() =>
      assertDisposableTestDatabase(
        "postgresql://localhost:5432/open_saas_test",
        undefined,
      ),
    ).toThrow(/AI_USAGE_TEST_DATABASE_RESET/);
  });

  it("rejects a malformed database URL", () => {
    expect(() =>
      assertDisposableTestDatabase("not-a-url", "confirm-reset"),
    ).toThrow(/valid PostgreSQL URL/);
  });
});
