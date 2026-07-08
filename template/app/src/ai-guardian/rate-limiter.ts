/**
 * AI Guardian — 滑动窗口限流器
 *
 * 基于 Redis Sorted Set 实现精确的滑动窗口限流：
 * - 每次请求以当前时间戳为 score 写入 ZSET
 * - 查询时先清除窗口外的过期记录，再统计窗口内请求数
 * - DB 降级模式：通过 AiAuditLog 的 COUNT 查询实现粗粒度限流
 *
 * 设计决策：
 * - 使用 Sorted Set 而非简单计数器，实现真正的滑动窗口（而非固定窗口），
 *   避免在窗口边界处出现 2x 突发流量
 * - DB 降级时仅校验分钟级限流（小时级需要更大范围 COUNT，DB 压力大）
 */
import {
  MODULE_NAME,
  ONE_HOUR_MS,
  ONE_MINUTE_MS,
  RATE_LIMIT_KEY_TTL_SECONDS,
  REDIS_KEY_PREFIX,
} from "./constants";
import { getRateLimitPerHour, getRateLimitPerMinute } from "./config";
import { getRedis } from "./redis-client";
import type { AuditLogDelegate, RateLimitCheckResult } from "./types";

/**
 * 滑动窗口限流器。
 * 提供 Redis 和 DB 双模式的请求频率检查。
 *
 * Redis 模式采用 check + commit 两阶段：
 * - check() 只读窗口计数，不写入 ZSET
 * - commit() 在额度等全部 enter 检查通过后写入，避免配额拒绝仍消耗限流计数
 */
export class RateLimiter {
  /**
   * 检查用户是否在限流窗口内超出调用上限（只读，不递增计数）。
   *
   * @param userId - 用户 ID
   * @param auditDelegate - AiAuditLog 的 Prisma delegate（DB 降级时使用）
   * @returns 限流检查结果，包含是否允许、剩余次数和建议重试延迟
   */
  public static async check(
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<RateLimitCheckResult> {
    const redis = getRedis();

    if (redis) {
      return RateLimiter.checkWithRedis(redis, userId, auditDelegate);
    }

    return RateLimiter.checkWithDb(userId, auditDelegate);
  }

  /**
   * 将已放行的请求写入 Redis 滑动窗口。
   * 须在额度校验与 PROCESSING 占位全部成功后调用；DB 降级模式为 no-op。
   */
  public static async commit(userId: string): Promise<void> {
    const redis = getRedis();
    if (!redis) {
      return;
    }

    const perMinuteLimit = getRateLimitPerMinute();
    const perHourLimit = getRateLimitPerHour();

    if (perMinuteLimit === 0 && perHourLimit === 0) {
      return;
    }

    const now = Date.now();
    const minuteKey = `${REDIS_KEY_PREFIX.RATE_LIMIT}${userId}:min`;
    const hourKey = `${REDIS_KEY_PREFIX.RATE_LIMIT}${userId}:hour`;
    const memberValue = `${now}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      if (perMinuteLimit > 0) {
        await redis.zadd(minuteKey, now, memberValue);
        await redis.expire(minuteKey, RATE_LIMIT_KEY_TTL_SECONDS);
      }
      if (perHourLimit > 0) {
        await redis.zadd(hourKey, now, memberValue);
        await redis.expire(hourKey, RATE_LIMIT_KEY_TTL_SECONDS);
      }
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "rate_limit_commit_error",
          userId: `usr_***${userId.slice(-4)}`,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  /**
   * Redis 模式：基于 Sorted Set 的精确滑动窗口限流。
   */
  private static async checkWithRedis(
    redis: NonNullable<ReturnType<typeof getRedis>>,
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<RateLimitCheckResult> {
    const now = Date.now();
    const perMinuteLimit = getRateLimitPerMinute();
    const perHourLimit = getRateLimitPerHour();

    if (perMinuteLimit === 0 && perHourLimit === 0) {
      return { allowed: true, remainingRequests: Number.MAX_SAFE_INTEGER, retryAfterSeconds: 0 };
    }

    const minuteKey = `${REDIS_KEY_PREFIX.RATE_LIMIT}${userId}:min`;
    const hourKey = `${REDIS_KEY_PREFIX.RATE_LIMIT}${userId}:hour`;

    try {
      if (perMinuteLimit > 0) {
        const minuteWindowStart = now - ONE_MINUTE_MS;
        await redis.zremrangebyscore(minuteKey, 0, minuteWindowStart);
        const minuteCount = await redis.zcard(minuteKey);

        if (minuteCount >= perMinuteLimit) {
          const oldestInWindow = await redis.zrange(
            minuteKey,
            0,
            0,
            "WITHSCORES",
          );
          const oldestScore = oldestInWindow.length >= 2
            ? Number(oldestInWindow[1])
            : now;
          const retryAfterSeconds = Math.ceil(
            (oldestScore + ONE_MINUTE_MS - now) / 1000,
          );

          return {
            allowed: false,
            remainingRequests: 0,
            retryAfterSeconds: Math.max(retryAfterSeconds, 1),
          };
        }
      }

      if (perHourLimit > 0) {
        const hourWindowStart = now - ONE_HOUR_MS;
        await redis.zremrangebyscore(hourKey, 0, hourWindowStart);
        const hourCount = await redis.zcard(hourKey);

        if (hourCount >= perHourLimit) {
          return {
            allowed: false,
            remainingRequests: 0,
            retryAfterSeconds: 60,
          };
        }
      }

      const minuteCount = perMinuteLimit > 0
        ? await redis.zcard(minuteKey)
        : 0;

      return {
        allowed: true,
        remainingRequests: perMinuteLimit > 0
          ? Math.max(perMinuteLimit - minuteCount - 1, 0)
          : Number.MAX_SAFE_INTEGER,
        retryAfterSeconds: 0,
      };
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "rate_limit_redis_error",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return RateLimiter.checkWithDb(userId, auditDelegate);
    }
  }

  /**
   * DB 降级模式：通过 AiAuditLog 的 COUNT 查询实现粗粒度分钟级限流。
   * 仅校验分钟级限流，小时级在 DB 模式下跳过以避免大范围 COUNT 查询的性能压力。
   */
  private static async checkWithDb(
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<RateLimitCheckResult> {
    const perMinuteLimit = getRateLimitPerMinute();

    if (perMinuteLimit === 0) {
      return { allowed: true, remainingRequests: Number.MAX_SAFE_INTEGER, retryAfterSeconds: 0 };
    }

    const oneMinuteAgo = new Date(Date.now() - ONE_MINUTE_MS);

    try {
      const count = await auditDelegate.count({
        where: {
          userId,
          status: { notIn: ["PROCESSING"] },
          createdAt: { gte: oneMinuteAgo },
        },
      });

      if (count >= perMinuteLimit) {
        return {
          allowed: false,
          remainingRequests: 0,
          retryAfterSeconds: 30,
        };
      }

      return {
        allowed: true,
        remainingRequests: perMinuteLimit - count - 1,
        retryAfterSeconds: 0,
      };
    } catch {
      return {
        allowed: false,
        remainingRequests: 0,
        retryAfterSeconds: 30,
      };
    }
  }
}
