import { describe, expect, it } from "vitest";

import {
  calculateRetryAfterMs,
  formatRetryAfter,
  getRateLimitPolicy,
  RATE_LIMIT_MAX_CALLS_FREE,
  RATE_LIMIT_MAX_CALLS_SUBSCRIBED,
  RATE_LIMIT_WINDOW_MS,
} from "../../src/demo-ai-app/rateLimiter";

describe("rate limiter policy", () => {
  it("gives subscribers a higher attempt budget", () => {
    expect(getRateLimitPolicy(false)).toEqual({
      windowMs: RATE_LIMIT_WINDOW_MS,
      maxCalls: RATE_LIMIT_MAX_CALLS_FREE,
    });
    expect(getRateLimitPolicy(true).maxCalls).toBe(
      RATE_LIMIT_MAX_CALLS_SUBSCRIBED,
    );
  });

  it("calculates retry time from the oldest attempt", () => {
    const now = new Date("2026-08-01T12:00:00.000Z");
    const oldest = new Date(now.getTime() - 15_000);

    expect(calculateRetryAfterMs(oldest, getRateLimitPolicy(false), now)).toBe(
      45_000,
    );
    expect(calculateRetryAfterMs(null, getRateLimitPolicy(false), now)).toBe(
      RATE_LIMIT_WINDOW_MS,
    );
  });

  it("never returns a negative retry and rounds display up", () => {
    const now = new Date("2026-08-01T12:00:00.000Z");
    const expired = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS - 1);

    expect(calculateRetryAfterMs(expired, getRateLimitPolicy(false), now)).toBe(
      0,
    );
    expect(formatRetryAfter(65_001)).toBe("1 分钟 6 秒");
  });
});
