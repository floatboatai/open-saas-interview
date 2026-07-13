import { describe, expect, it } from "vitest";
import { calculateInvocationCostMicros, getUtcBudgetDate } from "./cost";

describe("Agent Runtime cost accounting", () => {
  it("rounds invocation costs up to integer micro units", () => {
    expect(
      calculateInvocationCostMicros(
        { inputTokens: 1_000, outputTokens: 500 },
        {
          inputMicrosPerMillionTokens: 150_000,
          outputMicrosPerMillionTokens: 600_000,
        },
      ),
    ).toBe(450);
  });

  it("uses a UTC day boundary for daily budgets", () => {
    expect(
      getUtcBudgetDate(new Date("2026-07-12T23:59:59+08:00")).toISOString(),
    ).toBe("2026-07-12T00:00:00.000Z");
  });
});
