import { describe, expect, it } from "vitest";
import {
  aiRequestPayloadIdentity,
  createAiRequestKey,
  errorRetryAfterSeconds,
  shouldReuseAiRequestKey,
} from "./aiRequestKey";

describe("AI request key lifecycle", () => {
  it("creates canonical lowercase UUID keys", () => {
    const key = createAiRequestKey();

    expect(key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("binds a pending key to a deterministic request payload", () => {
    const first = aiRequestPayloadIdentity(8, [
      { id: "b", description: "Second", time: "2", isDone: false },
      { id: "a", description: "First", time: "1", isDone: true },
    ]);
    const reordered = aiRequestPayloadIdentity(8, [
      { id: "a", description: "First", time: "1", isDone: true },
      { id: "b", description: "Second", time: "2", isDone: false },
    ]);
    const changed = aiRequestPayloadIdentity(7, [
      { id: "a", description: "First", time: "1", isDone: true },
      { id: "b", description: "Second", time: "2", isDone: false },
    ]);

    expect(first).toBe(reordered);
    expect(changed).not.toBe(first);
  });

  it("reuses a key only when the server outcome is unknown or retryable", () => {
    expect(shouldReuseAiRequestKey(new TypeError("network failed"))).toBe(true);
    expect(
      shouldReuseAiRequestKey({
        statusCode: 409,
        data: { terminal: false },
      }),
    ).toBe(true);
    expect(
      shouldReuseAiRequestKey({
        statusCode: 503,
        data: { terminal: false },
      }),
    ).toBe(true);
    expect(
      shouldReuseAiRequestKey({
        statusCode: 409,
        data: { terminal: true },
      }),
    ).toBe(false);
    expect(shouldReuseAiRequestKey({ statusCode: 429 })).toBe(false);
    expect(shouldReuseAiRequestKey({ statusCode: 402 })).toBe(false);
  });

  it("normalizes retry guidance from error data", () => {
    expect(errorRetryAfterSeconds({ data: { retryAfterSeconds: 4.1 } })).toBe(
      5,
    );
    expect(errorRetryAfterSeconds({ data: {} })).toBeUndefined();
  });
});
