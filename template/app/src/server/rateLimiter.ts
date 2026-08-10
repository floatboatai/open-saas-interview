import { HttpError, prisma } from "wasp/server";
import type { User } from "wasp/entities";
import { SubscriptionStatus } from "../payment/plans";

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfter: number; // seconds
}

// Tiered rate limits: requests per hour
const RATE_LIMITS = {
  anonymous: 5,
  free: 10,
  subscribed: 60,
} as const;

function getUserTier(user: User | null): keyof typeof RATE_LIMITS {
  if (!user) return "anonymous";

  const isSubscribed =
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;

  if (isSubscribed) return "subscribed";
  return "free";
}

function getWindowStart(): Date {
  // Truncate current time to the hour boundary
  const now = new Date();
  now.setMinutes(0, 0, 0);
  return now;
}

export async function checkRateLimit(
  user: User | null,
): Promise<RateLimitResult> {
  const userId = user?.id || "anonymous";
  const tier = getUserTier(user);
  const limit = RATE_LIMITS[tier];
  const windowStart = getWindowStart();

  // Atomically upsert the rate limit counter for this window
  const record = await prisma.aIRateLimit.upsert({
    where: {
      userId_windowStart: {
        userId,
        windowStart,
      },
    },
    create: {
      userId,
      windowStart,
      requestCount: 1,
    },
    update: {
      requestCount: { increment: 1 },
    },
  });

  const remaining = Math.max(0, limit - record.requestCount);
  const allowed = record.requestCount <= limit;

  // Calculate retry-after: seconds until next window
  const nextWindow = new Date(windowStart.getTime() + 60 * 60 * 1000);
  const retryAfter = Math.max(
    0,
    Math.ceil((nextWindow.getTime() - Date.now()) / 1000),
  );

  if (!allowed) {
    throw new HttpError(
      429,
      `Rate limit exceeded. You have made ${record.requestCount} requests this hour (limit: ${limit}). Retry after ${retryAfter} seconds.`,
      { retryAfter },
    );
  }

  return { allowed, limit, remaining, retryAfter };
}

/**
 * Clean up expired rate limit records (older than 1 hour).
 * Should be called periodically or within AI operations as a lightweight cleanup.
 */
export async function cleanupExpiredRateLimits(): Promise<void> {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000);
  await prisma.aIRateLimit.deleteMany({
    where: {
      windowStart: { lt: cutoff },
    },
  });
}
