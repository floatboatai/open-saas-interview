import type { User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt?: Date;
  message?: string;
}

export interface RateLimitConfig {
  dailyLimit: number;
  windowMinutes?: number;
  windowLimit?: number;
}

const DEFAULT_CONFIG: RateLimitConfig = {
  dailyLimit: 10,
  windowMinutes: 60,
  windowLimit: 50,
};

export async function checkRateLimit(
  user: User,
  config: RateLimitConfig = DEFAULT_CONFIG,
): Promise<RateLimitResult> {
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const windowStart = new Date(
    now.getTime() - (config.windowMinutes || 60) * 60 * 1000,
  );

  const [dailyCount, windowCount] = await Promise.all([
    prisma.aIUsageLog.count({
      where: {
        userId: user.id,
        createdAt: { gte: startOfDay },
        status: "success",
      },
    }),
    prisma.aIUsageLog.count({
      where: {
        userId: user.id,
        createdAt: { gte: windowStart },
        status: "success",
      },
    }),
  ]);

  if (dailyCount >= (config.dailyLimit || 10)) {
    const resetAt = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      message: `Daily AI call limit exceeded. Limit: ${config.dailyLimit}, Used: ${dailyCount}`,
    };
  }

  if (config.windowLimit !== undefined && windowCount >= config.windowLimit) {
    return {
      allowed: false,
      remaining: 0,
      resetAt: windowStart,
      message: `Rate limit exceeded. Try again later.`,
    };
  }

  return {
    allowed: true,
    remaining: (config.dailyLimit || 10) - dailyCount,
  };
}

export async function ensureRateLimit(
  user: User,
  config?: RateLimitConfig,
): Promise<void> {
  const result = await checkRateLimit(user, config);
  if (!result.allowed) {
    throw new HttpError(429, result.message || "Rate limit exceeded");
  }
}

export async function checkIdempotency(requestId: string): Promise<boolean> {
  try {
    const existingLog = await prisma.aIUsageLog.findUnique({
      where: { requestId },
    });
    return !!existingLog;
  } catch {
    return false;
  }
}

export async function ensureIdempotency(requestId: string): Promise<void> {
  const exists = await checkIdempotency(requestId);
  if (exists) {
    throw new HttpError(
      409,
      "Request already processed (idempotency check failed)",
    );
  }
}
