import { describe, expect, it, vi } from "vitest";
import { AiGuardError, AiGuardRejection } from "./errors";
import {
  runGuardedAiCall,
  toErrorCode,
  type AiExecutionResult,
  type GuardedAiCallOutcome,
} from "./guard";
import { UsageTier, type UsagePolicy } from "./policy";
import { MICRO_USD_PER_USD } from "./pricing";
import { InMemoryAiUsageStore } from "./testing/inMemoryAiUsageStore";

const NOW = new Date("2026-08-25T12:00:00.000Z");
const USER_ID = "user-1";
const OPERATION = "generateGptResponse";

type Schedule = { plan: string };

function buildPolicy(overrides: Partial<UsagePolicy> = {}): UsagePolicy {
  return {
    tier: UsageTier.Free,
    rateLimits: [
      { window: "minute", max: 3 },
      { window: "hour", max: 20 },
    ],
    dailyCallQuota: 10,
    dailySpendCapInMicroUsd: 1 * MICRO_USD_PER_USD,
    maxConcurrentAttempts: 1,
    dedupeWindowInSeconds: 60,
    attemptTimeoutInSeconds: 120,
    creditsPerCall: 1,
    ...overrides,
  };
}

function buildExecution(plan = "the-plan"): AiExecutionResult<Schedule> {
  return {
    result: { plan },
    model: "gpt-3.5-turbo",
    promptTokens: 1_000,
    completionTokens: 500,
  };
}

/** Runs one guarded call with sensible defaults, so tests only state what differs. */
function callGuard(options: {
  store: InMemoryAiUsageStore;
  policy?: UsagePolicy;
  idempotencyKey?: string;
  requestFingerprint?: string;
  now?: Date;
  execute?: () => Promise<AiExecutionResult<Schedule>>;
}): Promise<GuardedAiCallOutcome<Schedule>> {
  return runGuardedAiCall<Schedule>(
    {
      userId: USER_ID,
      operation: OPERATION,
      idempotencyKey: options.idempotencyKey ?? "key-1",
      requestFingerprint: options.requestFingerprint ?? "fingerprint-1",
      policy: options.policy ?? buildPolicy(),
      now: options.now ?? NOW,
    },
    {
      store: options.store,
      execute: options.execute ?? (() => Promise.resolve(buildExecution())),
      decodeResult: (json) => JSON.parse(json) as Schedule,
      readNowInMs: () => 0,
    },
  );
}

async function expectRejection(
  promise: Promise<unknown>,
  rejection: AiGuardRejection,
): Promise<AiGuardError> {
  const error = await promise.then(
    () => {
      throw new Error(`Expected the call to be refused with "${rejection}"`);
    },
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AiGuardError);
  expect((error as AiGuardError).rejection).toBe(rejection);
  return error as AiGuardError;
}

describe("runGuardedAiCall", () => {
  describe("happy path", () => {
    it("calls the provider, charges credits and records cost", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      const outcome = await callGuard({ store, execute });

      expect(outcome.kind).toBe("executed");
      expect(outcome.result).toEqual({ plan: "the-plan" });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(store.getCredits(USER_ID)).toBe(2);

      // 1000 input tokens at $0.50/1M + 500 output at $1.50/1M = $0.00125.
      expect(outcome.kind === "executed" && outcome.costInMicroUsd).toBe(1_250);

      const attempt = store.getAttempt(outcome.attemptId);
      expect(attempt?.status).toBe("succeeded");
      expect(attempt?.creditsCharged).toBe(1);
      expect(attempt?.resultJson).toBe(JSON.stringify({ plan: "the-plan" }));
    });

    it("does not charge credits to subscribers but still logs spend", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 0 });
      const policy = buildPolicy({
        tier: UsageTier.Subscriber,
        creditsPerCall: 0,
      });

      const outcome = await callGuard({ store, policy });

      expect(outcome.kind).toBe("executed");
      expect(store.getCredits(USER_ID)).toBe(0);
      expect(outcome.kind === "executed" && outcome.creditsCharged).toBe(0);
    });
  });

  describe("duplicate suppression", () => {
    it("replays the stored result when the same idempotency key is retried", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      const first = await callGuard({
        store,
        execute,
        idempotencyKey: "key-a",
      });
      const second = await callGuard({
        store,
        execute,
        idempotencyKey: "key-a",
      });

      expect(first.kind).toBe("executed");
      expect(second.kind).toBe("replayed");
      expect(second.kind === "replayed" && second.source).toBe(
        "idempotency_key",
      );
      expect(second.result).toEqual(first.result);
      // The point of the whole exercise: one provider call, one credit.
      expect(execute).toHaveBeenCalledTimes(1);
      expect(store.getCredits(USER_ID)).toBe(2);
    });

    it("refuses a second concurrent call that reuses an in-flight key", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      const [firstOutcome, secondResult] = await Promise.allSettled([
        callGuard({ store, execute, idempotencyKey: "key-a" }),
        callGuard({ store, execute, idempotencyKey: "key-a" }),
      ]);

      expect(firstOutcome.status).toBe("fulfilled");
      expect(secondResult.status).toBe("rejected");
      expect(
        secondResult.status === "rejected" &&
          (secondResult.reason as AiGuardError).rejection,
      ).toBe(AiGuardRejection.DuplicateInFlight);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(store.getCredits(USER_ID)).toBe(2);
    });

    it("deduplicates identical arguments even when the client mints a fresh key", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      await callGuard({ store, execute, idempotencyKey: "key-a" });
      const second = await callGuard({
        store,
        execute,
        idempotencyKey: "key-b-different",
      });

      expect(second.kind).toBe("replayed");
      expect(second.kind === "replayed" && second.source).toBe("fingerprint");
      expect(execute).toHaveBeenCalledTimes(1);
      // A deduplicated call is free: the answer came out of our own table.
      expect(store.getCredits(USER_ID)).toBe(2);
    });

    it("deduplicates a call that took longer than the dedupe window", async () => {
      // Regression test. The window used to be measured from when the previous
      // attempt was *created*, which meant a provider call slower than the
      // window aged out of it before it even finished — so the expensive calls,
      // the only ones worth deduplicating, never were.
      const store = new InMemoryAiUsageStore({ [USER_ID]: 5 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));
      const policy = buildPolicy({ dedupeWindowInSeconds: 15 });

      // A call that starts at NOW and takes 25s, i.e. longer than the window.
      const slowCallStartedAt = NOW;
      const slowCallSettledAt = new Date(NOW.getTime() + 25_000);
      await runGuardedAiCall<Schedule>(
        {
          userId: USER_ID,
          operation: OPERATION,
          idempotencyKey: "slow-call",
          requestFingerprint: "fingerprint-slow",
          policy,
          now: slowCallStartedAt,
        },
        {
          store,
          // Settle at the later timestamp, the way a real slow call would.
          execute: () =>
            new Promise((resolve) => resolve(buildExecution("slow-result"))),
          decodeResult: (json) => JSON.parse(json) as Schedule,
          readNowInMs: () => 0,
        },
      );
      // Stamp settlement as though the call really had taken 25 seconds.
      const slowAttempt = store.listAttempts()[0];
      slowAttempt.settledAt = slowCallSettledAt;

      // An identical request 5s after it finished is well inside the window.
      const followUp = await callGuard({
        store,
        execute,
        policy,
        idempotencyKey: "follow-up",
        requestFingerprint: "fingerprint-slow",
        now: new Date(slowCallSettledAt.getTime() + 5_000),
      });

      expect(followUp.kind).toBe("replayed");
      expect(followUp.kind === "replayed" && followUp.source).toBe(
        "fingerprint",
      );
      expect(execute).not.toHaveBeenCalled();
    });

    it("refuses a concurrent identical request that carries a different key", async () => {
      // Regression test. Fingerprint deduplication used to look only at
      // *settled* attempts, so two concurrent identical requests with different
      // idempotency keys were invisible to each other: their keys did not
      // collide, and neither had a result to replay yet. Both reached the
      // provider and both were billed.
      //
      // On the free tier the concurrency gate hid this, because it allows one
      // call at a time. Subscribers, who are allowed several, were exposed.
      const store = new InMemoryAiUsageStore({ [USER_ID]: 10 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));
      const policy = buildPolicy({
        tier: UsageTier.Subscriber,
        creditsPerCall: 0,
        maxConcurrentAttempts: 3,
      });

      const results = await Promise.allSettled([
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-one",
          requestFingerprint: "same-question",
        }),
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-two-different",
          requestFingerprint: "same-question",
        }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected");
      expect(
        refused?.status === "rejected" &&
          (refused.reason as AiGuardError).rejection,
      ).toBe(AiGuardRejection.DuplicateInFlight);

      // The whole point: the provider is paid once, not twice.
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it("does not deduplicate once the dedupe window has passed", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));
      const policy = buildPolicy({ dedupeWindowInSeconds: 60 });

      await callGuard({ store, execute, policy, idempotencyKey: "key-a" });
      const second = await callGuard({
        store,
        execute,
        policy,
        idempotencyKey: "key-b",
        now: new Date(NOW.getTime() + 61_000),
      });

      expect(second.kind).toBe("executed");
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it("treats different arguments as different requests", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      await callGuard({
        store,
        execute,
        idempotencyKey: "key-a",
        requestFingerprint: "fingerprint-a",
      });
      const second = await callGuard({
        store,
        execute,
        idempotencyKey: "key-b",
        requestFingerprint: "fingerprint-b",
      });

      expect(second.kind).toBe("executed");
      expect(execute).toHaveBeenCalledTimes(2);
    });
  });

  describe("concurrency", () => {
    it("admits the oldest of a simultaneous burst and refuses the rest", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 10 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));
      const policy = buildPolicy({ maxConcurrentAttempts: 1 });

      const results = await Promise.allSettled([
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-a",
          requestFingerprint: "fingerprint-a",
        }),
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-b",
          requestFingerprint: "fingerprint-b",
        }),
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-c",
          requestFingerprint: "fingerprint-c",
        }),
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const refused = results.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(refused).toHaveLength(2);
      for (const rejection of refused) {
        expect(
          rejection.status === "rejected" &&
            (rejection.reason as AiGuardError).rejection,
        ).toBe(AiGuardRejection.TooManyConcurrentAttempts);
      }
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it("never lets two concurrent calls spend the same last credit", async () => {
      // This is the race the pre-existing implementation acknowledged in a
      // comment: read the balance, call OpenAI, then decrement. Two requests
      // both read `credits === 1` and both got a paid call for one credit.
      const store = new InMemoryAiUsageStore({ [USER_ID]: 1 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));
      // Allow both through the concurrency gate so the credit check is what decides.
      const policy = buildPolicy({ maxConcurrentAttempts: 5 });

      const results = await Promise.allSettled([
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-a",
          requestFingerprint: "fingerprint-a",
        }),
        callGuard({
          store,
          execute,
          policy,
          idempotencyKey: "key-b",
          requestFingerprint: "fingerprint-b",
        }),
      ]);

      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected");
      expect(
        refused?.status === "rejected" &&
          (refused.reason as AiGuardError).rejection,
      ).toBe(AiGuardRejection.OutOfCredits);

      expect(execute).toHaveBeenCalledTimes(1);
      expect(store.getCredits(USER_ID)).toBe(0);
      // Crucially, the balance never goes negative.
      expect(store.getCredits(USER_ID)).toBeGreaterThanOrEqual(0);
    });

    it("frees the concurrency slot held by an abandoned attempt", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 5 });
      const policy = buildPolicy({
        maxConcurrentAttempts: 1,
        attemptTimeoutInSeconds: 120,
      });

      // Simulate a process that died mid-call: a pending row that never settled.
      await store.claimAttempt({
        userId: USER_ID,
        operation: OPERATION,
        idempotencyKey: "stranded",
        requestFingerprint: "fingerprint-stranded",
        now: new Date(NOW.getTime() - 10 * 60_000),
      });

      const outcome = await callGuard({
        store,
        policy,
        idempotencyKey: "key-new",
        requestFingerprint: "fingerprint-new",
      });

      expect(outcome.kind).toBe("executed");
    });

    it("still blocks while an attempt is inside its timeout", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 5 });
      const policy = buildPolicy({
        maxConcurrentAttempts: 1,
        attemptTimeoutInSeconds: 120,
      });

      await store.claimAttempt({
        userId: USER_ID,
        operation: OPERATION,
        idempotencyKey: "in-flight",
        requestFingerprint: "fingerprint-in-flight",
        now: new Date(NOW.getTime() - 30_000),
      });

      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-new",
          requestFingerprint: "fingerprint-new",
        }),
        AiGuardRejection.TooManyConcurrentAttempts,
      );
    });
  });

  describe("rate limiting", () => {
    it("refuses once the per-minute limit is exceeded and reports a retry delay", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 50 });
      const policy = buildPolicy({
        rateLimits: [{ window: "minute", max: 2 }],
        maxConcurrentAttempts: 5,
      });

      for (let index = 0; index < 2; index++) {
        const outcome = await callGuard({
          store,
          policy,
          idempotencyKey: `key-${index}`,
          requestFingerprint: `fingerprint-${index}`,
        });
        expect(outcome.kind).toBe("executed");
      }

      const error = await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-over",
          requestFingerprint: "fingerprint-over",
        }),
        AiGuardRejection.RateLimited,
      );
      expect(error.httpStatusCode).toBe(429);
      // NOW sits exactly on a minute boundary, so a full window remains.
      expect(error.retryAfterInSeconds).toBe(60);
    });

    it("resets when the window rolls over", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 50 });
      const policy = buildPolicy({
        rateLimits: [{ window: "minute", max: 1 }],
        maxConcurrentAttempts: 5,
      });

      await callGuard({
        store,
        policy,
        idempotencyKey: "key-1",
        requestFingerprint: "fingerprint-1",
      });
      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-2",
          requestFingerprint: "fingerprint-2",
        }),
        AiGuardRejection.RateLimited,
      );

      const afterWindow = await callGuard({
        store,
        policy,
        idempotencyKey: "key-3",
        requestFingerprint: "fingerprint-3",
        now: new Date(NOW.getTime() + 60_000),
      });
      expect(afterWindow.kind).toBe("executed");
    });

    it("counts refused attempts against the rate limit", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 0 });
      const policy = buildPolicy({
        rateLimits: [{ window: "minute", max: 2 }],
        maxConcurrentAttempts: 5,
      });

      // Both of these fail on credits, *after* passing through the limiter.
      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-1",
          requestFingerprint: "fingerprint-1",
        }),
        AiGuardRejection.OutOfCredits,
      );
      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-2",
          requestFingerprint: "fingerprint-2",
        }),
        AiGuardRejection.OutOfCredits,
      );

      // So the third is stopped earlier, by the limiter. Hammering a refused
      // endpoint does not get you unlimited attempts.
      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-3",
          requestFingerprint: "fingerprint-3",
        }),
        AiGuardRejection.RateLimited,
      );
    });
  });

  describe("quota and spend", () => {
    it("refuses once the daily call quota is used up", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 50 });
      const policy = buildPolicy({
        dailyCallQuota: 2,
        rateLimits: [],
        maxConcurrentAttempts: 5,
      });

      for (let index = 0; index < 2; index++) {
        await callGuard({
          store,
          policy,
          idempotencyKey: `key-${index}`,
          requestFingerprint: `fingerprint-${index}`,
        });
      }

      const error = await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-over",
          requestFingerprint: "fingerprint-over",
        }),
        AiGuardRejection.DailyQuotaExhausted,
      );
      // NOW is midday, so half a day remains before the quota resets.
      expect(error.retryAfterInSeconds).toBe(12 * 60 * 60);
    });

    it("refuses once today's spend ceiling is reached", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 50 });
      const policy = buildPolicy({
        // One call costs 1_250 micro-USD, so this allows exactly one.
        dailySpendCapInMicroUsd: 1_000,
        rateLimits: [],
        maxConcurrentAttempts: 5,
      });

      const first = await callGuard({
        store,
        policy,
        idempotencyKey: "key-1",
        requestFingerprint: "fingerprint-1",
      });
      expect(first.kind).toBe("executed");

      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-2",
          requestFingerprint: "fingerprint-2",
        }),
        AiGuardRejection.DailySpendCapReached,
      );
    });

    it("does not consume quota when the request is refused", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 0 });
      const policy = buildPolicy({
        dailyCallQuota: 1,
        rateLimits: [],
        maxConcurrentAttempts: 5,
      });

      // Refused on credits, so the quota slot it took must be handed back.
      await expectRejection(
        callGuard({
          store,
          policy,
          idempotencyKey: "key-1",
          requestFingerprint: "fingerprint-1",
        }),
        AiGuardRejection.OutOfCredits,
      );

      await store.refundCredits({ userId: USER_ID, amount: 5 });
      const outcome = await callGuard({
        store,
        policy,
        idempotencyKey: "key-2",
        requestFingerprint: "fingerprint-2",
      });
      expect(outcome.kind).toBe("executed");
    });
  });

  describe("provider failures", () => {
    it("refunds credits, releases quota and records the failure", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const providerError = Object.assign(new Error("upstream is down"), {
        status: 503,
      });
      const execute = vi.fn(() => Promise.reject(providerError));

      await expect(callGuard({ store, execute })).rejects.toBe(providerError);

      // The user pays for answers, not for our outages.
      expect(store.getCredits(USER_ID)).toBe(3);

      const attempt = store.listAttempts()[0];
      expect(attempt.status).toBe("failed");
      expect(attempt.errorCode).toBe("provider_http_503");
      expect(attempt.creditsCharged).toBe(0);
    });

    it("lets the same idempotency key be retried after a failure", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 3 });
      const execute = vi
        .fn<() => Promise<AiExecutionResult<Schedule>>>()
        .mockRejectedValueOnce(new Error("transient"))
        .mockResolvedValueOnce(buildExecution());

      await expect(
        callGuard({ store, execute, idempotencyKey: "key-a" }),
      ).rejects.toThrow("transient");

      const retry = await callGuard({
        store,
        execute,
        idempotencyKey: "key-a",
      });

      expect(retry.kind).toBe("executed");
      expect(execute).toHaveBeenCalledTimes(2);
      expect(store.getCredits(USER_ID)).toBe(2);
      // The retry reuses the original audit row rather than creating a new one.
      expect(store.listAttempts()).toHaveLength(1);
      expect(store.listAttempts()[0].attempts).toBe(2);
    });

    it("records refusals in the audit log", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 0 });

      await expectRejection(
        callGuard({ store }),
        AiGuardRejection.OutOfCredits,
      );

      const attempt = store.listAttempts()[0];
      expect(attempt.status).toBe("rejected");
      expect(attempt.rejectionReason).toBe(AiGuardRejection.OutOfCredits);
    });

    it("does not call the provider when the user has no credits", async () => {
      const store = new InMemoryAiUsageStore({ [USER_ID]: 0 });
      const execute = vi.fn(() => Promise.resolve(buildExecution()));

      await expectRejection(
        callGuard({ store, execute }),
        AiGuardRejection.OutOfCredits,
      );
      expect(execute).not.toHaveBeenCalled();
    });
  });
});

describe("toErrorCode", () => {
  it("prefers an HTTP status when the provider supplies one", () => {
    expect(toErrorCode(Object.assign(new Error("x"), { status: 429 }))).toBe(
      "provider_http_429",
    );
  });

  it("falls back to a string code, then the error name", () => {
    expect(
      toErrorCode(Object.assign(new Error("x"), { code: "ETIMEDOUT" })),
    ).toBe("ETIMEDOUT");
    expect(toErrorCode(new TypeError("x"))).toBe("TypeError");
  });

  it("collapses values that carry no usable signal", () => {
    expect(toErrorCode("a string")).toBe("unknown_error");
    expect(toErrorCode(null)).toBe("unknown_error");
    expect(toErrorCode(undefined)).toBe("unknown_error");
  });

  it("bounds the code length so the column stays low cardinality", () => {
    const code = "x".repeat(200);
    expect(toErrorCode(Object.assign(new Error("x"), { code }))).toHaveLength(
      64,
    );
  });
});
