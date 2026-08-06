import { describe, expect, it } from "vitest";
import {
  extractAiErrorCode,
  shouldRetainClientIdempotencyKey,
} from "./clientIdempotency";

describe("Wasp client error envelope", () => {
  it("extracts the business code from Wasp's nested HttpError data", () => {
    expect(
      extractAiErrorCode({
        statusCode: 409,
        data: {
          message: "AI_REQUEST_IN_PROGRESS",
          data: { code: "AI_REQUEST_IN_PROGRESS", retryAfterMs: 3_000 },
        },
      }),
    ).toBe("AI_REQUEST_IN_PROGRESS");
  });

  it("does not trust unrelated or malformed error payloads", () => {
    expect(extractAiErrorCode({ data: { code: 42 } })).toBeUndefined();
    expect(extractAiErrorCode(new Error("network"))).toBeUndefined();
  });
});

describe("client idempotency key lifecycle", () => {
  it.each([
    undefined,
    "AI_ADMISSION_BUSY",
    "AI_CREDIT_REQUIRED",
    "AI_REQUEST_IN_PROGRESS",
    "AI_OPERATION_DISABLED",
  ])("retains the same intent key for %s", (code) => {
    expect(shouldRetainClientIdempotencyKey(code)).toBe(true);
  });

  it.each([
    "SUCCEEDED",
    "IDEMPOTENCY_KEY_REUSED",
    "PROVIDER_REJECTED",
    "PROVIDER_OUTCOME_UNKNOWN",
  ])("starts a new intent after %s", (code) => {
    expect(shouldRetainClientIdempotencyKey(code)).toBe(false);
  });
});
