/**
 * Reasons an AI call can be refused before it ever reaches the provider.
 *
 * These are persisted on `AiUsageLog.rejectionReason`, so treat the string
 * values as part of the data contract: renaming one invalidates historical rows.
 */
export enum AiGuardRejection {
  /** The same idempotency key is already being processed right now. */
  DuplicateInFlight = "duplicate_in_flight",
  /** Too many requests inside a rate limit window (minute/hour). */
  RateLimited = "rate_limited",
  /** The user used up their allowance of billable calls for the UTC day. */
  DailyQuotaExhausted = "daily_quota_exhausted",
  /** The user's provider spend for the UTC day hit the configured ceiling. */
  DailySpendCapReached = "daily_spend_cap_reached",
  /** The user already has the maximum number of calls in flight. */
  TooManyConcurrentAttempts = "too_many_concurrent_attempts",
  /** Not enough credits to pay for the call. */
  OutOfCredits = "out_of_credits",
}

/**
 * HTTP status codes we map rejections onto.
 *
 * `OutOfCredits` deliberately stays 402 because the client already handles that
 * code by pointing the user at the pricing page, and the e2e suite asserts it.
 */
const rejectionToHttpStatusCode: Record<AiGuardRejection, number> = {
  [AiGuardRejection.DuplicateInFlight]: 409,
  [AiGuardRejection.RateLimited]: 429,
  [AiGuardRejection.DailyQuotaExhausted]: 429,
  [AiGuardRejection.DailySpendCapReached]: 429,
  [AiGuardRejection.TooManyConcurrentAttempts]: 429,
  [AiGuardRejection.OutOfCredits]: 402,
};

const rejectionToUserFacingMessage: Record<AiGuardRejection, string> = {
  [AiGuardRejection.DuplicateInFlight]:
    "This request is already being processed. Wait for it to finish instead of resubmitting.",
  [AiGuardRejection.RateLimited]:
    "You are sending AI requests too quickly. Please slow down and try again shortly.",
  [AiGuardRejection.DailyQuotaExhausted]:
    "You have used all of your AI requests for today. They reset at midnight UTC.",
  [AiGuardRejection.DailySpendCapReached]:
    "You have reached today's AI spending limit. It resets at midnight UTC.",
  [AiGuardRejection.TooManyConcurrentAttempts]:
    "You already have an AI request running. Wait for it to finish before starting another.",
  [AiGuardRejection.OutOfCredits]:
    "User has no subscription and is out of credits",
};

/**
 * Thrown by the guard when a call is refused.
 *
 * This is intentionally a plain `Error` subclass with no Wasp imports so that
 * the guard stays unit-testable outside of a running Wasp server. The operation
 * layer converts it into an `HttpError` (see `toHttpError`).
 */
export class AiGuardError extends Error {
  readonly rejection: AiGuardRejection;
  readonly httpStatusCode: number;
  /**
   * How long the caller should wait before retrying, when we can compute it.
   * Surfaced to the client so the UI can show a countdown instead of guessing.
   */
  readonly retryAfterInSeconds?: number;

  constructor(
    rejection: AiGuardRejection,
    options: { retryAfterInSeconds?: number; message?: string } = {},
  ) {
    super(options.message ?? rejectionToUserFacingMessage[rejection]);
    this.name = "AiGuardError";
    this.rejection = rejection;
    this.httpStatusCode = rejectionToHttpStatusCode[rejection];
    this.retryAfterInSeconds = options.retryAfterInSeconds;
  }
}

export function isAiGuardError(error: unknown): error is AiGuardError {
  return error instanceof AiGuardError;
}
