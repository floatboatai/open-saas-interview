import { describe, expect, it } from "vitest";
import {
  getAiRateLimitPolicyFromConfig,
  isAiRateLimitExceeded,
} from "./usagePolicy";

const TEST_CONFIG = {
  freeUserMaxRequestsPerMinute: 5,
  subscribedUserMaxRequestsPerMinute: 20,
  rateLimitWindowMs: 60_000,
};

describe("AI usage policy", () => {
  it("uses a stricter rate limit for free users", () => {
    const freePolicy = getAiRateLimitPolicyFromConfig(TEST_CONFIG, false);
    const subscribedPolicy = getAiRateLimitPolicyFromConfig(
      TEST_CONFIG,
      true,
    );

    expect(freePolicy.maxRequests).toBeLessThan(subscribedPolicy.maxRequests);
  });

  it("allows requests below the policy limit", () => {
    const policy = getAiRateLimitPolicyFromConfig(TEST_CONFIG, false);

    expect(
      isAiRateLimitExceeded({
        requestCount: policy.maxRequests - 1,
        policy,
      }),
    ).toBe(false);
  });

  it("blocks requests at the policy limit", () => {
    const policy = getAiRateLimitPolicyFromConfig(TEST_CONFIG, false);

    expect(
      isAiRateLimitExceeded({
        requestCount: policy.maxRequests,
        policy,
      }),
    ).toBe(true);
  });
});
