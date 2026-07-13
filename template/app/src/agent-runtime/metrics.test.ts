import { describe, expect, it } from "vitest";
import {
  calculateP95DurationMs,
  calculateRunSuccessRatePercent,
} from "./metrics";

describe("Agent Runtime metrics", () => {
  it("excludes active and cancelled Runs from the success-rate denominator", () => {
    expect(
      calculateRunSuccessRatePercent([
        "SUCCEEDED",
        "FAILED",
        "QUEUED",
        "RUNNING",
        "CANCELLED",
      ]),
    ).toBe(50);
  });

  it("ignores unfinished invocations in nearest-rank P95", () => {
    expect(calculateP95DurationMs([10, 20, 30, null])).toBe(30);
    expect(calculateP95DurationMs([null])).toBe(0);
  });
});
