import { describe, expect, it } from "vitest";
import { RATE_LIMITS, RATE_LIMIT_WINDOW_MS } from "./constants";
import { getCurrentWindowStart } from "./rateLimiter";
import {
  assertUserHasQuota,
  getCreditsCost,
  getRateLimitMax,
  isUserSubscribed,
} from "./quotaService";
import type { User } from "wasp/entities";
import { SubscriptionStatus } from "../payment/plans";

function createUser(overrides: Partial<User> = {}): User {
  return {
    id: "user-1",
    createdAt: new Date(),
    email: "test@example.com",
    username: "tester",
    isAdmin: false,
    paymentProcessorUserId: null,
    lemonSqueezyCustomerPortalUrl: null,
    subscriptionStatus: null,
    subscriptionPlan: null,
    datePaid: null,
    credits: 3,
    ...overrides,
  };
}

describe("quotaService", () => {
  it("treats active subscriptions as unlimited quota", () => {
    const user = createUser({
      subscriptionStatus: SubscriptionStatus.Active,
      credits: 0,
    });

    expect(isUserSubscribed(user)).toBe(true);
    expect(() => assertUserHasQuota(user)).not.toThrow();
    expect(getCreditsCost(user)).toBe(0);
    expect(getRateLimitMax(user)).toBe(RATE_LIMITS.subscribedUserPerMinute);
  });

  it("requires credits for free users", () => {
    const user = createUser({ credits: 0 });

    expect(isUserSubscribed(user)).toBe(false);
    expect(() => assertUserHasQuota(user)).toThrow(
      "User has no subscription and is out of credits",
    );
    expect(getCreditsCost(user)).toBe(1);
    expect(getRateLimitMax(user)).toBe(RATE_LIMITS.freeUserPerMinute);
  });
});

describe("rateLimiter window", () => {
  it("aligns requests to fixed one-minute buckets", () => {
    const now = new Date("2026-08-18T12:34:56.789Z");
    const windowStart = getCurrentWindowStart(now);

    expect(windowStart.toISOString()).toBe("2026-08-18T12:34:00.000Z");
    expect(
      windowStart.getTime() % RATE_LIMIT_WINDOW_MS,
    ).toBe(0);
  });
});
