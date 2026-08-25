import { AiGuardError, AiGuardRejection } from "./errors";
import {
  buildCounterKey,
  getSecondsUntilWindowEnd,
  getWindowEnd,
  getWindowStart,
  type UsagePolicy,
} from "./policy";
import { estimateCostInMicroUsd } from "./pricing";
import type { AiUsageStore } from "./store";

export interface AiExecutionResult<TResult> {
  result: TResult;
  /** Model the provider actually served, which may differ from what we asked for. */
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface GuardedAiCallInput {
  userId: string;
  /** Stable operation name; also the audit-log discriminator. */
  operation: string;
  /** Client-supplied retry token. Same key + same user = same logical call. */
  idempotencyKey: string;
  /** Content hash of the request arguments, from `fingerprintRequest`. */
  requestFingerprint: string;
  policy: UsagePolicy;
  /** Logical clock for all window arithmetic. Injected so tests are hermetic. */
  now: Date;
}

export interface GuardedAiCallDeps<TResult> {
  store: AiUsageStore;
  /** Performs the actual provider call. Only invoked once every gate passes. */
  execute: () => Promise<AiExecutionResult<TResult>>;
  /** Rehydrates a stored result. Pass a validating parser to fail loudly on drift. */
  decodeResult: (json: string) => TResult;
  /** Overridable wall clock used only for latency measurement. */
  readNowInMs?: () => number;
}

export type GuardedAiCallOutcome<TResult> =
  | {
      kind: "executed";
      result: TResult;
      attemptId: string;
      costInMicroUsd: number;
      creditsCharged: number;
    }
  | {
      kind: "replayed";
      result: TResult;
      attemptId: string;
      /**
       * `idempotency_key` means the client told us this was a retry;
       * `fingerprint` means we noticed an identical request on our own.
       */
      source: "idempotency_key" | "fingerprint";
    };

/**
 * Runs one AI call behind quota, rate limit, deduplication and audit logging.
 *
 * The ordering of the gates is deliberate — cheapest and most specific first, so
 * that a duplicate submission never consumes rate limit budget and a rate-limited
 * request never touches the credit balance:
 *
 *   1. claim an idempotency key (also the audit row)
 *   2. replay an identical recent request, if there is one
 *   3. refuse if the user already has calls in flight
 *   4. refuse if the user is over their request rate
 *   5. refuse if the user is over today's spend ceiling
 *   6. take a daily quota slot
 *   7. reserve credits
 *   8. call the provider
 *   9. settle: record tokens and cost, or refund and mark failed
 *
 * Nothing here holds a database lock across step 8. Every check is a single
 * atomic statement whose *return value* decides admission, which is what makes
 * the guard safe across multiple server processes.
 */
export async function runGuardedAiCall<TResult>(
  input: GuardedAiCallInput,
  deps: GuardedAiCallDeps<TResult>,
): Promise<GuardedAiCallOutcome<TResult>> {
  const { userId, operation, idempotencyKey, requestFingerprint, policy, now } =
    input;
  const { store, execute, decodeResult } = deps;
  const readNowInMs = deps.readNowInMs ?? (() => Date.now());

  /**
   * A `pending` attempt older than this crashed or timed out. It must stop
   * holding a concurrency slot, and its idempotency key must become reusable,
   * or one lost server process would lock a user out until support intervened.
   */
  const abandonedBefore = new Date(
    now.getTime() - policy.attemptTimeoutInSeconds * 1000,
  );

  // --- 1. Claim the idempotency key ---------------------------------------
  const claim = await store.claimAttempt({
    userId,
    operation,
    idempotencyKey,
    requestFingerprint,
    now,
  });
  let attempt = claim.attempt;

  if (claim.outcome === "duplicate") {
    if (attempt.status === "succeeded" && attempt.resultJson !== null) {
      // The canonical idempotent replay: the caller retried a request we already
      // completed, so hand back the same answer without paying again.
      return {
        kind: "replayed",
        result: decodeResult(attempt.resultJson),
        attemptId: attempt.id,
        source: "idempotency_key",
      };
    }

    // Anything else is either genuinely in flight or a retry of a call that did
    // not succeed. Only one caller may take it over, decided atomically.
    //
    // A `succeeded` attempt with no stored payload (the store caps how much it
    // will cache) also lands here and is refused rather than re-run: the caller
    // loses this one request, but is never billed twice for work already done.
    const tookOwnership = await store.reopenAttempt({
      attemptId: attempt.id,
      fromStatuses: ["failed", "rejected"],
      abandonedBefore,
      now,
    });
    if (!tookOwnership) {
      throw new AiGuardError(AiGuardRejection.DuplicateInFlight);
    }
    attempt = { ...attempt, status: "pending", startedAt: now };
  }

  /** Marks the attempt as refused in the audit log and builds the error to throw. */
  const refuse = async (
    rejection: AiGuardRejection,
    retryAfterInSeconds?: number,
  ): Promise<AiGuardError> => {
    await store.settleAttempt({
      attemptId: attempt.id,
      status: "rejected",
      now,
      rejectionReason: rejection,
      creditsCharged: 0,
    });
    return new AiGuardError(rejection, { retryAfterInSeconds });
  };

  // --- 2. Content-based deduplication -------------------------------------
  // Catches duplicates the client failed to label: a double click that minted
  // two keys, the same form submitted from two tabs, a retry after a dropped
  // socket. Without this, an idempotency key is only as good as the client.
  if (policy.dedupeWindowInSeconds > 0) {
    const duplicate = await store.findDuplicateAttempt({
      userId,
      operation,
      requestFingerprint,
      settledSince: new Date(
        now.getTime() - policy.dedupeWindowInSeconds * 1000,
      ),
      liveSince: abandonedBefore,
      createdBefore: attempt.createdAt,
      idBefore: attempt.id,
      excludeAttemptId: attempt.id,
    });

    if (duplicate?.status === "succeeded" && duplicate.resultJson != null) {
      // Store the payload on this row too, so this attempt is itself replayable
      // and the audit trail shows what the caller received.
      await store.settleAttempt({
        attemptId: attempt.id,
        status: "succeeded",
        now,
        creditsCharged: 0,
        costInMicroUsd: 0,
        resultJson: duplicate.resultJson,
        replayedFromAttemptId: duplicate.id,
      });
      return {
        kind: "replayed",
        result: decodeResult(duplicate.resultJson),
        attemptId: attempt.id,
        source: "fingerprint",
      };
    }

    if (duplicate?.status === "pending") {
      // The same question is already being answered, by a request carrying a
      // different idempotency key. Nothing above catches this: the keys do not
      // collide, and the in-flight attempt has no result to replay yet.
      //
      // Refuse rather than wait. Waiting needs polling or a notification
      // channel; refusing is one more condition on a query we already run, it
      // fails closed, and it matches what a duplicate idempotency key already
      // does. The caller loses this request but is never billed twice.
      throw await refuse(AiGuardRejection.DuplicateInFlight);
    }
  }

  // --- 3. Concurrency gate ------------------------------------------------
  // Counts only attempts *older* than this one so a simultaneous burst resolves
  // deterministically: the oldest request wins and the rest are refused, rather
  // than all of them seeing the same count and all passing.
  const olderLiveAttempts = await store.countOlderLiveAttempts({
    userId,
    createdBefore: attempt.createdAt,
    idBefore: attempt.id,
    startedAfter: abandonedBefore,
  });
  if (olderLiveAttempts >= policy.maxConcurrentAttempts) {
    throw await refuse(AiGuardRejection.TooManyConcurrentAttempts);
  }

  // --- 4. Request rate limits ---------------------------------------------
  // Increment first, then judge the value we got back. Reading and then writing
  // would let N concurrent requests all read the same sub-limit value.
  //
  // Counters are keyed per user across all AI operations rather than per
  // operation, so adding a second AI feature cannot be used to double the rate.
  for (const rule of policy.rateLimits) {
    const attemptsInWindow = await store.incrementCounter({
      key: buildCounterKey({
        userId,
        operation: null,
        metric: "attempts",
        window: rule.window,
        windowStart: getWindowStart(now, rule.window),
      }),
      delta: 1,
      expiresAt: getWindowEnd(now, rule.window),
    });

    if (attemptsInWindow > rule.max) {
      // Deliberately not rolled back: a refused request is still inbound load,
      // so hammering a rate-limited endpoint keeps the user rate limited.
      throw await refuse(
        AiGuardRejection.RateLimited,
        getSecondsUntilWindowEnd(now, rule.window),
      );
    }
  }

  const dayWindowStart = getWindowStart(now, "day");
  const dayWindowEnd = getWindowEnd(now, "day");

  // --- 5. Daily spend ceiling ---------------------------------------------
  // Checked against spend already recorded, because a call's cost is only known
  // after it returns. The last admitted call of the day can therefore overshoot
  // the cap by one call's worth — bounded, and the alternative (pre-charging a
  // pessimistic estimate) would refuse legitimate calls near the boundary.
  const spendCounterKey = buildCounterKey({
    userId,
    operation: null,
    metric: "spend",
    window: "day",
    windowStart: dayWindowStart,
  });
  const spentTodayInMicroUsd = await store.readCounter(spendCounterKey);
  if (spentTodayInMicroUsd >= policy.dailySpendCapInMicroUsd) {
    throw await refuse(
      AiGuardRejection.DailySpendCapReached,
      getSecondsUntilWindowEnd(now, "day"),
    );
  }

  // --- 6. Daily quota slot ------------------------------------------------
  // Held for the duration of the call and released if we never reach the
  // provider, so only calls that produced value consume quota. Admitted calls
  // keep their increment, which is what bounds the total at `dailyCallQuota`.
  const dailyCallsCounterKey = buildCounterKey({
    userId,
    operation: null,
    metric: "calls",
    window: "day",
    windowStart: dayWindowStart,
  });
  const releaseQuotaSlot = () =>
    store.incrementCounter({
      key: dailyCallsCounterKey,
      delta: -1,
      expiresAt: dayWindowEnd,
    });

  const callsToday = await store.incrementCounter({
    key: dailyCallsCounterKey,
    delta: 1,
    expiresAt: dayWindowEnd,
  });
  if (callsToday > policy.dailyCallQuota) {
    await releaseQuotaSlot();
    throw await refuse(
      AiGuardRejection.DailyQuotaExhausted,
      getSecondsUntilWindowEnd(now, "day"),
    );
  }

  // --- 7. Reserve credits -------------------------------------------------
  // Charge before the call, not after: a conditional decrement is the only way
  // to make "has credits" and "spend a credit" one indivisible step. Failures
  // are refunded in step 9, so a user is never billed for our outage.
  const creditsToCharge = policy.creditsPerCall;
  if (creditsToCharge > 0) {
    const didReserve = await store.reserveCredits({
      userId,
      amount: creditsToCharge,
    });
    if (!didReserve) {
      await releaseQuotaSlot();
      throw await refuse(AiGuardRejection.OutOfCredits);
    }
  }

  // --- 8. Call the provider -----------------------------------------------
  const callStartedAtInMs = readNowInMs();
  let execution: AiExecutionResult<TResult>;
  try {
    execution = await execute();
  } catch (error) {
    await releaseQuotaSlot();
    if (creditsToCharge > 0) {
      await store.refundCredits({ userId, amount: creditsToCharge });
    }
    await store.settleAttempt({
      attemptId: attempt.id,
      status: "failed",
      now,
      creditsCharged: 0,
      latencyInMs: readNowInMs() - callStartedAtInMs,
      errorCode: toErrorCode(error),
    });
    // Rethrown as-is: the caller decides how to surface a provider failure, and
    // a guard rejection must stay distinguishable from an upstream outage.
    throw error;
  }

  // --- 9. Settle ----------------------------------------------------------
  const costInMicroUsd = estimateCostInMicroUsd(execution);
  await store.incrementCounter({
    key: spendCounterKey,
    delta: costInMicroUsd,
    expiresAt: dayWindowEnd,
  });
  await store.settleAttempt({
    attemptId: attempt.id,
    status: "succeeded",
    now,
    model: execution.model,
    promptTokens: execution.promptTokens,
    completionTokens: execution.completionTokens,
    costInMicroUsd,
    creditsCharged: creditsToCharge,
    latencyInMs: readNowInMs() - callStartedAtInMs,
    resultJson: JSON.stringify(execution.result),
  });

  return {
    kind: "executed",
    result: execution.result,
    attemptId: attempt.id,
    costInMicroUsd,
    creditsCharged: creditsToCharge,
  };
}

/**
 * Collapses an arbitrary thrown value into a short, low-cardinality string.
 *
 * Low cardinality matters: this column is what you group by when asking "what is
 * failing right now", and raw provider messages (which embed request ids) would
 * make every row unique.
 */
export function toErrorCode(error: unknown): string {
  if (error === null || typeof error !== "object") {
    return "unknown_error";
  }

  const candidate = error as {
    status?: unknown;
    code?: unknown;
    name?: unknown;
  };

  if (typeof candidate.status === "number") {
    return `provider_http_${candidate.status}`;
  }
  if (typeof candidate.code === "string" && candidate.code.length > 0) {
    return candidate.code.slice(0, 64);
  }
  if (typeof candidate.name === "string" && candidate.name.length > 0) {
    return candidate.name.slice(0, 64);
  }
  return "unknown_error";
}
