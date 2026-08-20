import type { User } from "wasp/entities";
import { prisma } from "wasp/server";
import { RATE_LIMIT_WINDOW_MS } from "./constants";
import { getRateLimitMax } from "./quotaService";

export function getCurrentWindowStart(now = new Date()): Date {
  const windowStartMs =
    Math.floor(now.getTime() / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
  return new Date(windowStartMs);
}

export type RateLimitSnapshot = {
  max: number;
  used: number;
  remaining: number;
  windowStart: Date;
  windowResetAt: Date;
};

export async function getRateLimitSnapshot(
  user: User,
  action: string,
  now = new Date(),
): Promise<RateLimitSnapshot> {
  const windowStart = getCurrentWindowStart(now);
  const max = getRateLimitMax(user);

  const bucket = await prisma.rateLimitBucket.findUnique({
    where: {
      userId_action_windowStart: {
        userId: user.id,
        action,
        windowStart,
      },
    },
  });

  const used = bucket?.count ?? 0;

  return {
    max,
    used,
    remaining: Math.max(0, max - used),
    windowStart,
    windowResetAt: new Date(windowStart.getTime() + RATE_LIMIT_WINDOW_MS),
  };
}

export async function consumeRateLimit(
  user: User,
  action: string,
  now = new Date(),
): Promise<RateLimitSnapshot> {
  const windowStart = getCurrentWindowStart(now);
  const max = getRateLimitMax(user);

  const bucket = await prisma.rateLimitBucket.upsert({
    where: {
      userId_action_windowStart: {
        userId: user.id,
        action,
        windowStart,
      },
    },
    create: {
      userId: user.id,
      action,
      windowStart,
      count: 1,
    },
    update: {
      count: {
        increment: 1,
      },
    },
  });

  return {
    max,
    used: bucket.count,
    remaining: Math.max(0, max - bucket.count),
    windowStart,
    windowResetAt: new Date(windowStart.getTime() + RATE_LIMIT_WINDOW_MS),
  };
}
