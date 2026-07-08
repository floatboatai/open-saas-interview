import { describe, expect, it } from "vitest";
import {
  AI_CALL_STATUS,
  DEFAULT_PENDING_CLEANUP_BATCH_SIZE,
  DEFAULT_PENDING_CALL_TIMEOUT_MS,
  calculateRateLimitRetryAfterMs,
  createAiRequestHash,
  estimateOpenAiChatCompletionCostCents,
  getAiGenerateScheduleModel,
  getAiRateLimitPolicy,
  getPendingCleanupBatchSize,
  getPendingCallTimeoutMs,
  isAiRateLimitExceeded,
  isUserSubscribedForAi,
  shouldCountStatusForRateLimit,
  shouldRefundReservedCredit,
} from "./usagePolicy";

describe("AI usage policy", () => {
  it("creates stable hashes while preserving request differences", () => {
    const request = {
      hours: 8,
      tasks: [{ id: "task-1", description: "Write docs", time: "1" }],
    };

    expect(createAiRequestHash(request)).toBe(createAiRequestHash(request));
    expect(createAiRequestHash(request)).not.toBe(
      createAiRequestHash({
        ...request,
        tasks: [{ id: "task-1", description: "Write tests", time: "1" }],
      }),
    );
  });

  it("uses stricter defaults for free users than subscribed users", () => {
    const freePolicy = getAiRateLimitPolicy(false, {});
    const subscribedPolicy = getAiRateLimitPolicy(true, {});

    expect(freePolicy.maxRequests).toBeLessThan(subscribedPolicy.maxRequests);
    expect(freePolicy.windowMs).toBe(subscribedPolicy.windowMs);
  });

  it("allows env overrides without accepting invalid values", () => {
    const policy = getAiRateLimitPolicy(false, {
      AI_FREE_USER_MAX_REQUESTS_PER_MINUTE: "3",
      AI_RATE_LIMIT_WINDOW_MS: "30000",
    });
    const fallbackPolicy = getAiRateLimitPolicy(false, {
      AI_FREE_USER_MAX_REQUESTS_PER_MINUTE: "0",
      AI_RATE_LIMIT_WINDOW_MS: "-1",
    });

    expect(policy).toEqual({ maxRequests: 3, windowMs: 30000 });
    expect(fallbackPolicy).toEqual({ maxRequests: 5, windowMs: 60000 });
  });

  it("treats limit as reached when the current window already has max requests", () => {
    expect(isAiRateLimitExceeded({ requestCount: 4, maxRequests: 5 })).toBe(
      false,
    );
    expect(isAiRateLimitExceeded({ requestCount: 5, maxRequests: 5 })).toBe(
      true,
    );
  });

  it("recognizes subscription states that should skip credit reservation", () => {
    expect(isUserSubscribedForAi("active")).toBe(true);
    expect(isUserSubscribedForAi("cancel_at_period_end")).toBe(true);
    expect(isUserSubscribedForAi("past_due")).toBe(false);
    expect(isUserSubscribedForAi(null)).toBe(false);
  });

  it("counts all accepted and rejected attempts except insufficient credit for rate limits", () => {
    expect(shouldCountStatusForRateLimit(AI_CALL_STATUS.Pending)).toBe(true);
    expect(shouldCountStatusForRateLimit(AI_CALL_STATUS.Succeeded)).toBe(true);
    expect(shouldCountStatusForRateLimit(AI_CALL_STATUS.Failed)).toBe(true);
    expect(shouldCountStatusForRateLimit(AI_CALL_STATUS.RateLimited)).toBe(
      true,
    );
    expect(
      shouldCountStatusForRateLimit(AI_CALL_STATUS.InsufficientCredits),
    ).toBe(false);
  });

  it("estimates provider cost for known models and skips pricing without usage", () => {
    expect(
      estimateOpenAiChatCompletionCostCents({
        model: "gpt-3.5-turbo",
        promptTokens: 1000,
        completionTokens: 2000,
      }),
    ).toBe(0.35);

    expect(
      estimateOpenAiChatCompletionCostCents({
        model: "gpt-3.5-turbo",
      }),
    ).toBeNull();
  });

  it("uses pending cleanup timeout overrides only when positive", () => {
    expect(
      getPendingCallTimeoutMs({
        AI_PENDING_CALL_TIMEOUT_MS: "30000",
      }),
    ).toBe(30000);

    expect(
      getPendingCallTimeoutMs({
        AI_PENDING_CALL_TIMEOUT_MS: "0",
      }),
    ).toBe(DEFAULT_PENDING_CALL_TIMEOUT_MS);
  });

  it("uses pending cleanup batch size overrides only when positive", () => {
    expect(
      getPendingCleanupBatchSize({
        AI_PENDING_CLEANUP_BATCH_SIZE: "25",
      }),
    ).toBe(25);

    expect(
      getPendingCleanupBatchSize({
        AI_PENDING_CLEANUP_BATCH_SIZE: "0",
      }),
    ).toBe(DEFAULT_PENDING_CLEANUP_BATCH_SIZE);
  });

  it("uses a configurable generation model with a stable default", () => {
    expect(getAiGenerateScheduleModel({})).toBe("gpt-3.5-turbo");
    expect(
      getAiGenerateScheduleModel({
        AI_GENERATE_SCHEDULE_MODEL: " compatible-model-v1 ",
      }),
    ).toBe("compatible-model-v1");
  });

  it("calculates retry-after from the oldest counted rate-limit attempt", () => {
    const now = new Date("2026-07-08T06:00:30.000Z");

    expect(
      calculateRateLimitRetryAfterMs({
        oldestRequestCreatedAt: new Date("2026-07-08T06:00:00.000Z"),
        windowMs: 60_000,
        now,
      }),
    ).toBe(30_000);

    expect(
      calculateRateLimitRetryAfterMs({
        oldestRequestCreatedAt: new Date("2026-07-08T05:58:00.000Z"),
        windowMs: 60_000,
        now,
      }),
    ).toBe(0);

    expect(
      calculateRateLimitRetryAfterMs({
        oldestRequestCreatedAt: null,
        windowMs: 60_000,
        now,
      }),
    ).toBe(60_000);
  });

  it("refunds reserved credit amounts only once while the call is still pending", () => {
    expect(
      shouldRefundReservedCredit({
        status: AI_CALL_STATUS.Pending,
        reservedCreditAmount: 1,
        creditRefunded: false,
      }),
    ).toBe(true);

    expect(
      shouldRefundReservedCredit({
        status: AI_CALL_STATUS.Succeeded,
        reservedCreditAmount: 1,
        creditRefunded: false,
      }),
    ).toBe(false);

    expect(
      shouldRefundReservedCredit({
        status: AI_CALL_STATUS.Pending,
        reservedCreditAmount: 1,
        creditRefunded: true,
      }),
    ).toBe(false);

    expect(
      shouldRefundReservedCredit({
        status: AI_CALL_STATUS.Pending,
        reservedCreditAmount: 0,
        creditRefunded: false,
      }),
    ).toBe(false);
  });
});
