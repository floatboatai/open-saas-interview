import { describe, expect, it } from "vitest";
import { parseAiTestDatabaseUrl } from "./integration/testDatabase";

describe("AI control integration database guard", () => {
  it("never falls back to the application DATABASE_URL", () => {
    expect(() => parseAiTestDatabaseUrl(undefined)).toThrow(
      "AI_TEST_DATABASE_URL is required",
    );
  });

  it.each([
    "postgresql://localhost/app",
    "postgresql://localhost/app_test",
    "mysql://localhost/demo_ai_control_test",
  ])("rejects an unsafe database target: %s", (value) => {
    expect(() => parseAiTestDatabaseUrl(value)).toThrow();
  });

  it("accepts only the dedicated database suffix", () => {
    const value =
      "postgresql://user:secret@localhost:5432/demo_ai_control_test?schema=public";
    const parsed = parseAiTestDatabaseUrl(value);

    expect(parsed.databaseName).toBe("demo_ai_control_test");
    expect(parsed.url).toBe(value);
  });
});
