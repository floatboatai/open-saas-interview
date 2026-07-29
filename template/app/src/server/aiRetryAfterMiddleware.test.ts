import { describe, expect, it } from "vitest";
import { retryAfterHeaderValue } from "./aiRetryAfterMiddleware";

describe("retryAfterHeaderValue", () => {
  it.each([
    [429, 4.1, "5"],
    [409, 0, "1"],
  ])(
    "maps status %i and delay %s to a Retry-After header",
    (statusCode, delay, expected) => {
      expect(
        retryAfterHeaderValue(statusCode, {
          data: { retryAfterSeconds: delay },
        }),
      ).toBe(expected);
    },
  );

  it.each([
    [400, { data: { retryAfterSeconds: 5 } }],
    [429, { data: {} }],
    [429, { data: { retryAfterSeconds: "5" } }],
    [429, null],
  ])("omits an invalid Retry-After contract", (statusCode, body) => {
    expect(retryAfterHeaderValue(statusCode, body)).toBeUndefined();
  });
});
