import { SubscriptionStatus } from "../payment/plans";

/**
 * Which set of limits applies to a user.
 *
 * Kept deliberately coarse: the interesting policy axis for abuse control is
 * "has this person given us money", not which specific plan they bought.
 */
export enum UsageTier {
  Free = "free",
  Subscriber = "subscriber",
}

export type RateLimitWindow = "minute" | "hour";

export interface RateLimitRule {
  window: RateLimitWindow;
  /** Maximum number of attempts admitted inside one window. */
  max: number;
}

export interface UsagePolicy {
  tier: UsageTier;
  /**
   * Request-rate ceilings. Every attempt that reaches the limiter counts,
   * including ones that are later refused for another reason, because the point
   * of a rate limit is to cap inbound pressure rather than to meter value.
   */
  rateLimits: RateLimitRule[];
  /**
   * Billable calls allowed per UTC day. Only calls we actually send to the
   * provider consume quota, and the slot is returned if the provider fails.
   */
  dailyCallQuota: number;
  /** Ceiling on provider spend per UTC day, in micro-USD (1 USD = 1_000_000). */
  dailySpendCapInMicroUsd: number;
  /** How many attempts one user may have in flight at the same time. */
  maxConcurrentAttempts: number;
  /**
   * Identical requests (same user, operation and arguments) inside this window
   * replay the stored result instead of paying the provider again. Set to 0 to
   * disable content-based deduplication.
   *
   * This trades away a genuine "regenerate with the same inputs": inside the
   * window the user gets their previous answer back. Kept short for that reason
   * — long enough to absorb a double click or a retry storm, short enough that
   * deliberately asking again works. A feature where re-rolling is the whole
   * point should set this to 0 and rely on idempotency keys alone.
   */
  dedupeWindowInSeconds: number;
  /**
   * An attempt still `pending` after this long is treated as abandoned: it stops
   * occupying a concurrency slot and its idempotency key becomes reusable. This
   * is what stops a server crash mid-call from locking a user out forever.
   */
  attemptTimeoutInSeconds: number;
  /** Credits charged per call. Subscribers pay via their subscription instead. */
  creditsPerCall: number;
}

// ---------------------------------------------------------------------------
// Tunables. Everything an operator would want to change lives in this block.
//
// These are intentionally plain constants rather than env vars: they need to be
// readable as a set to reason about them, and a per-plan override table in the
// database is the natural next step rather than a dozen env vars.
// ---------------------------------------------------------------------------

const USD_IN_MICRO_USD = 1_000_000;

const freeTierPolicy: UsagePolicy = {
  tier: UsageTier.Free,
  // Set above the free credit allowance on purpose, so that a free user who runs
  // out hears "you are out of credits" — something they can act on — rather than
  // "you are going too fast". The rate limit is here to stop a script, not to be
  // the first thing an ordinary user meets.
  rateLimits: [
    { window: "minute", max: 5 },
    { window: "hour", max: 30 },
  ],
  dailyCallQuota: 10,
  dailySpendCapInMicroUsd: 0.25 * USD_IN_MICRO_USD,
  maxConcurrentAttempts: 1,
  dedupeWindowInSeconds: 15,
  attemptTimeoutInSeconds: 120,
  creditsPerCall: 1,
};

const subscriberPolicy: UsagePolicy = {
  tier: UsageTier.Subscriber,
  rateLimits: [
    { window: "minute", max: 10 },
    { window: "hour", max: 200 },
  ],
  dailyCallQuota: 500,
  dailySpendCapInMicroUsd: 20 * USD_IN_MICRO_USD,
  maxConcurrentAttempts: 3,
  dedupeWindowInSeconds: 15,
  attemptTimeoutInSeconds: 120,
  // Subscribers are not metered in credits, but they are still rate limited and
  // still capped on daily spend, so a compromised account cannot drain the
  // provider budget.
  creditsPerCall: 0,
};

const tierToPolicy: Record<UsageTier, UsagePolicy> = {
  [UsageTier.Free]: freeTierPolicy,
  [UsageTier.Subscriber]: subscriberPolicy,
};

/**
 * A subscription only counts while it still entitles the user to service.
 * `past_due` and `deleted` fall back to the free tier on purpose: we would
 * otherwise keep serving expensive calls to accounts that stopped paying.
 */
export function resolveUsageTier(user: {
  subscriptionStatus: string | null;
}): UsageTier {
  const isEntitled =
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;
  return isEntitled ? UsageTier.Subscriber : UsageTier.Free;
}

export function resolveUsagePolicy(user: {
  subscriptionStatus: string | null;
}): UsagePolicy {
  return tierToPolicy[resolveUsageTier(user)];
}

export function getUsagePolicyForTier(tier: UsageTier): UsagePolicy {
  return tierToPolicy[tier];
}

// ---------------------------------------------------------------------------
// Window arithmetic
//
// All windows are fixed (tumbling) and aligned to UTC boundaries. A fixed window
// admits up to 2x the nominal rate across a boundary, which a sliding window
// would not; we accept that because a fixed window is a single atomic counter
// increment, while a sliding window needs either a sorted set per user or a
// timestamp scan. See the PR description for the full trade-off.
// ---------------------------------------------------------------------------

const windowDurationInSeconds: Record<RateLimitWindow | "day", number> = {
  minute: 60,
  hour: 60 * 60,
  day: 24 * 60 * 60,
};

export function getWindowDurationInSeconds(
  window: RateLimitWindow | "day",
): number {
  return windowDurationInSeconds[window];
}

/** Start of the window `now` falls into, truncated in UTC. */
export function getWindowStart(
  now: Date,
  window: RateLimitWindow | "day",
): Date {
  const durationInMs = windowDurationInSeconds[window] * 1000;
  return new Date(Math.floor(now.getTime() / durationInMs) * durationInMs);
}

export function getWindowEnd(now: Date, window: RateLimitWindow | "day"): Date {
  return new Date(
    getWindowStart(now, window).getTime() +
      windowDurationInSeconds[window] * 1000,
  );
}

/** Seconds until the current window rolls over, rounded up and never below 1. */
export function getSecondsUntilWindowEnd(
  now: Date,
  window: RateLimitWindow | "day",
): number {
  const remainingInMs = getWindowEnd(now, window).getTime() - now.getTime();
  return Math.max(1, Math.ceil(remainingInMs / 1000));
}

/**
 * Counter keys are opaque strings so that every limit — rate, quota and spend —
 * can share one atomic increment primitive instead of one table per concept.
 *
 * The window start is baked into the key, which means a new window starts from
 * a fresh row and expiry is a plain `DELETE WHERE expiresAt < now`.
 */
export function buildCounterKey(parts: {
  userId: string;
  /** `null` aggregates across every AI operation the user performs. */
  operation: string | null;
  metric: "attempts" | "calls" | "spend";
  window: RateLimitWindow | "day";
  windowStart: Date;
}): string {
  return [
    "u",
    parts.userId,
    parts.operation ?? "*",
    parts.metric,
    parts.window,
    parts.windowStart.toISOString(),
  ].join("|");
}
