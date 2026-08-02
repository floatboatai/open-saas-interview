import { describe, expect, it } from "vitest";
import { shouldRetainAiRequestId } from "./clientRequestPolicy";

describe("AI client request ID policy", () => {
  it.each([
    "REQUEST_IN_PROGRESS",
    "CONCURRENT_LIMIT",
    "SETTLEMENT_UNCERTAIN",
    "OUTCOME_UNKNOWN",
  ])(
    "retains the request ID for %s",
    (errorCode) => {
      expect(shouldRetainAiRequestId(errorCode)).toBe(true);
    },
  );

  it.each([
    undefined,
    "REQUEST_ALREADY_FAILED",
    "IDEMPOTENCY_CONFLICT",
    "PROVIDER_FAILED",
  ])("allows a new request after %s", (errorCode) => {
    expect(shouldRetainAiRequestId(errorCode)).toBe(false);
  });
});
