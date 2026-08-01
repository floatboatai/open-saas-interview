import { PrismaClient } from "@prisma/client";

export interface ConsumeRateLimitArgs {
  /** Opaque bucket identity, e.g. `user:<id>` or `ip:<address>`. */
  subject: string;
  /** Maximum number of requests allowed per window. */
  limit: number;
  windowMs: number;
  /** Injectable so tests can drive window boundaries without sleeping. */
  now?: Date;
}

export interface RateLimitResult {
  isAllowed: boolean;
  /** Requests still available in the current window, never negative. */
  remaining: number;
  /** Seconds until the current window rolls over. */
  retryAfterSeconds: number;
}

/**
 * Swappable so that a deployment with Redis can drop in an implementation
 * backed by it without touching the calling code. The database-backed
 * implementation below is the default because this template ships no Redis.
 */
export interface RateLimiter {
  consume(args: ConsumeRateLimitArgs): Promise<RateLimitResult>;
}

/**
 * Fixed-window counter: one row per (subject, window), incremented atomically.
 *
 * Why a fixed window rather than a token bucket or a sliding log:
 *
 * - A token bucket has to read the last refill timestamp, compute the new
 *   balance and write it back. Without Redis that read-modify-write needs a row
 *   lock or an optimistic retry loop on every single request.
 * - A sliding log stores one row per request, so storage grows with traffic and
 *   old rows have to be pruned.
 * - A fixed window is a single atomic upsert, and the counter row is the lock.
 *
 * The cost is the classic boundary burst: a client can spend its whole quota at
 * the end of one window and again at the start of the next, so the worst case
 * over a sliding interval is 2x the limit. For abuse prevention that is an
 * acceptable bound, and credits still cap the real spend underneath. Tightening
 * it later only needs the previous window's count for a weighted estimate.
 */
export function createDbRateLimiter(
  prismaRateLimitCounterDelegate: PrismaClient["rateLimitCounter"],
): RateLimiter {
  return {
    async consume({ subject, limit, windowMs, now = new Date() }) {
      const windowStart = getWindowStart(now, windowMs);
      const count = await incrementCounter({
        prismaRateLimitCounterDelegate,
        subject,
        windowStart,
      });

      const windowEndMs = windowStart.getTime() + windowMs;

      return {
        isAllowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((windowEndMs - now.getTime()) / 1000),
        ),
      };
    },
  };
}

function getWindowStart(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

/**
 * Increments the counter for this window and returns the new value.
 *
 * Two requests that both find no row can both try to insert one; the loser of
 * that race gets a unique constraint violation. By that point the row is
 * guaranteed to exist, so a plain increment is enough to recover, and it cannot
 * fail the same way twice.
 */
async function incrementCounter({
  prismaRateLimitCounterDelegate,
  subject,
  windowStart,
}: {
  prismaRateLimitCounterDelegate: PrismaClient["rateLimitCounter"];
  subject: string;
  windowStart: Date;
}): Promise<number> {
  const where = { subject_windowStart: { subject, windowStart } };

  try {
    const counter = await prismaRateLimitCounterDelegate.upsert({
      where,
      create: { subject, windowStart, count: 1 },
      update: { count: { increment: 1 } },
    });
    return counter.count;
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) {
      throw error;
    }

    const counter = await prismaRateLimitCounterDelegate.update({
      where,
      data: { count: { increment: 1 } },
    });
    return counter.count;
  }
}

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}
