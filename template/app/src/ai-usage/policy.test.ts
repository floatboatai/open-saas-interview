import { describe, expect, it } from "vitest";
import { SubscriptionStatus } from "../payment/plans";
import {
  buildCounterKey,
  getSecondsUntilWindowEnd,
  getUsagePolicyForTier,
  getWindowEnd,
  getWindowStart,
  resolveUsagePolicy,
  resolveUsageTier,
  UsageTier,
} from "./policy";

describe("resolveUsageTier", () => {
  it("treats active and cancel-at-period-end as entitled", () => {
    expect(
      resolveUsageTier({ subscriptionStatus: SubscriptionStatus.Active }),
    ).toBe(UsageTier.Subscriber);
    expect(
      resolveUsageTier({
        subscriptionStatus: SubscriptionStatus.CancelAtPeriodEnd,
      }),
    ).toBe(UsageTier.Subscriber);
  });

  it("drops lapsed and deleted subscriptions back to the free tier", () => {
    // A past-due account has stopped paying, so it must stop getting the
    // subscriber-sized budget — otherwise a failed card is a free upgrade.
    expect(
      resolveUsageTier({ subscriptionStatus: SubscriptionStatus.PastDue }),
    ).toBe(UsageTier.Free);
    expect(
      resolveUsageTier({ subscriptionStatus: SubscriptionStatus.Deleted }),
    ).toBe(UsageTier.Free);
  });

  it("treats a missing subscription as the free tier", () => {
    expect(resolveUsageTier({ subscriptionStatus: null })).toBe(UsageTier.Free);
  });

  it("does not trust unrecognised status strings", () => {
    expect(resolveUsageTier({ subscriptionStatus: "active " })).toBe(
      UsageTier.Free,
    );
    expect(resolveUsageTier({ subscriptionStatus: "ACTIVE" })).toBe(
      UsageTier.Free,
    );
  });
});

describe("resolveUsagePolicy", () => {
  it("charges credits on the free tier but not to subscribers", () => {
    expect(
      resolveUsagePolicy({ subscriptionStatus: null }).creditsPerCall,
    ).toBe(1);
    expect(
      resolveUsagePolicy({ subscriptionStatus: SubscriptionStatus.Active })
        .creditsPerCall,
    ).toBe(0);
  });

  it("still rate limits and spend caps subscribers", () => {
    const policy = getUsagePolicyForTier(UsageTier.Subscriber);
    expect(policy.rateLimits.length).toBeGreaterThan(0);
    expect(policy.dailySpendCapInMicroUsd).toBeGreaterThan(0);
    expect(policy.dailyCallQuota).toBeGreaterThan(0);
  });

  it("gives subscribers strictly more headroom than free users", () => {
    const free = getUsagePolicyForTier(UsageTier.Free);
    const subscriber = getUsagePolicyForTier(UsageTier.Subscriber);
    expect(subscriber.dailyCallQuota).toBeGreaterThan(free.dailyCallQuota);
    expect(subscriber.dailySpendCapInMicroUsd).toBeGreaterThan(
      free.dailySpendCapInMicroUsd,
    );
    expect(subscriber.maxConcurrentAttempts).toBeGreaterThanOrEqual(
      free.maxConcurrentAttempts,
    );
  });
});

describe("window arithmetic", () => {
  it("truncates to the containing window in UTC", () => {
    const now = new Date("2026-08-25T12:34:56.789Z");
    expect(getWindowStart(now, "minute").toISOString()).toBe(
      "2026-08-25T12:34:00.000Z",
    );
    expect(getWindowStart(now, "hour").toISOString()).toBe(
      "2026-08-25T12:00:00.000Z",
    );
    expect(getWindowStart(now, "day").toISOString()).toBe(
      "2026-08-25T00:00:00.000Z",
    );
  });

  it("is idempotent on an exact boundary", () => {
    const boundary = new Date("2026-08-25T00:00:00.000Z");
    expect(getWindowStart(boundary, "day").getTime()).toBe(boundary.getTime());
    expect(getWindowEnd(boundary, "day").toISOString()).toBe(
      "2026-08-26T00:00:00.000Z",
    );
  });

  it("reports the remaining seconds in the window, rounded up", () => {
    expect(
      getSecondsUntilWindowEnd(new Date("2026-08-25T12:34:00.000Z"), "minute"),
    ).toBe(60);
    expect(
      getSecondsUntilWindowEnd(new Date("2026-08-25T12:34:30.500Z"), "minute"),
    ).toBe(30);
    expect(
      getSecondsUntilWindowEnd(new Date("2026-08-25T12:00:00.000Z"), "day"),
    ).toBe(12 * 60 * 60);
  });

  it("never tells a caller to retry in zero seconds", () => {
    // A `Retry-After: 0` invites an immediate retry that is certain to fail.
    expect(
      getSecondsUntilWindowEnd(new Date("2026-08-25T12:34:59.999Z"), "minute"),
    ).toBe(1);
  });
});

describe("buildCounterKey", () => {
  it("separates users, metrics and windows", () => {
    const windowStart = new Date("2026-08-25T12:00:00.000Z");
    const base = {
      operation: null,
      metric: "attempts" as const,
      window: "hour" as const,
      windowStart,
    };

    const keyForFirstUser = buildCounterKey({ ...base, userId: "user-1" });
    const keyForSecondUser = buildCounterKey({ ...base, userId: "user-2" });
    const keyForOtherMetric = buildCounterKey({
      ...base,
      userId: "user-1",
      metric: "spend",
    });

    expect(keyForFirstUser).not.toBe(keyForSecondUser);
    expect(keyForFirstUser).not.toBe(keyForOtherMetric);
  });

  it("changes when the window rolls over, so a new window starts at zero", () => {
    const base = {
      userId: "user-1",
      operation: null,
      metric: "attempts" as const,
      window: "minute" as const,
    };
    expect(
      buildCounterKey({
        ...base,
        windowStart: new Date("2026-08-25T12:00:00.000Z"),
      }),
    ).not.toBe(
      buildCounterKey({
        ...base,
        windowStart: new Date("2026-08-25T12:01:00.000Z"),
      }),
    );
  });

  it("aggregates across operations when no operation is given", () => {
    const base = {
      userId: "user-1",
      metric: "attempts" as const,
      window: "minute" as const,
      windowStart: new Date("2026-08-25T12:00:00.000Z"),
    };
    // Two AI features must share one budget, or adding a feature doubles the
    // rate a single user can push through.
    expect(buildCounterKey({ ...base, operation: null })).toBe(
      buildCounterKey({ ...base, operation: null }),
    );
    expect(buildCounterKey({ ...base, operation: "opA" })).not.toBe(
      buildCounterKey({ ...base, operation: null }),
    );
  });
});
