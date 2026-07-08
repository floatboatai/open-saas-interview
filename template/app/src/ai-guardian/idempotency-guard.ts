/**
 * AI Guardian — 请求幂等守卫
 *
 * 基于客户端传入的 requestId（UUID v4）实现请求去重：
 * - Redis 模式：SET NX EX 300 标记 requestId 为正在处理
 * - DB 降级模式：查询 AiAuditLog 中是否已有相同 requestId 的记录
 *
 * 设计决策：
 * - 幂等键 TTL 设为 5 分钟（300秒），覆盖 OpenAI 调用 + 后置结算的完整生命周期
 * - exit 完成后释放 Redis 幂等键，允许客户端用同一 requestId 在失败后重试
 * - DB 模式：PROCESSING / SUCCESS 视为重复；ERROR 等终态删除后允许重试
 * - DB 降级时通过 UNIQUE 约束（AiAuditLog.requestId）提供最终一致性保障
 */
import { IDEMPOTENCY_TTL_SECONDS, MODULE_NAME, REDIS_KEY_PREFIX } from "./constants";
import { getRedis } from "./redis-client";
import type { AuditLogDelegate, IdempotencyCheckResult } from "./types";

/** 阻止重试的审计状态（进行中或已成功） */
const BLOCKING_STATUSES = new Set(["PROCESSING", "SUCCESS"]);

/**
 * 幂等性守卫。
 * 在 enter() 阶段调用 check()，若为重复请求则直接拒绝。
 */
export class IdempotencyGuard {
  /**
   * 检查 requestId 是否为重复请求。
   *
   * @param requestId - 客户端生成的 UUID v4 幂等键
   * @param userId - 当前用户 ID（DB 降级时用于满足外键约束）
   * @param auditDelegate - AiAuditLog 的 Prisma delegate（DB 降级时使用）
   * @returns 幂等性检查结果
   */
  public static async check(
    requestId: string,
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<IdempotencyCheckResult> {
    const redis = getRedis();

    if (redis) {
      return IdempotencyGuard.checkWithRedis(redis, requestId, userId, auditDelegate);
    }

    return IdempotencyGuard.checkWithDb(requestId, userId, auditDelegate);
  }

  /**
   * 清除幂等标记（在限流或额度拒绝时调用，避免合法请求被误标为重复）。
   *
   * Redis 模式下删除 Redis key；DB 降级模式下删除 AiAuditLog 中的 PROCESSING 占位记录。
   *
   * @param requestId - 要清除的幂等键
   * @param auditDelegate - AiAuditLog 的 Prisma delegate（DB 降级时用于删除占位记录）
   */
  public static async clear(
    requestId: string,
    auditDelegate?: AuditLogDelegate,
  ): Promise<void> {
    const redis = getRedis();
    if (redis) {
      try {
        await redis.del(REDIS_KEY_PREFIX.IDEMPOTENCY + requestId);
      } catch {
        // 容错：清除失败不影响业务，TTL 过期后自动释放
      }
      return;
    }

    // DB 降级模式：删除 PROCESSING 占位记录，防止残留
    if (auditDelegate) {
      try {
        await auditDelegate.delete({ where: { requestId } });
      } catch {
        // 占位记录可能不存在，忽略
      }
    }
  }

  /**
   * 请求完成后释放 Redis 幂等键，允许客户端在失败后使用同一 requestId 重试。
   * DB 模式保留终态审计记录，重试逻辑由 checkWithDb 处理。
   */
  public static async releaseAfterCompletion(requestId: string): Promise<void> {
    const redis = getRedis();
    if (!redis) {
      return;
    }

    try {
      await redis.del(REDIS_KEY_PREFIX.IDEMPOTENCY + requestId);
    } catch {
      // 容错：TTL 过期后自动释放
    }
  }

  /**
   * Redis 模式：SET NX EX 原子写入幂等标记。
   */
  private static async checkWithRedis(
    redis: NonNullable<ReturnType<typeof getRedis>>,
    requestId: string,
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<IdempotencyCheckResult> {
    const key = REDIS_KEY_PREFIX.IDEMPOTENCY + requestId;

    try {
      const result = await redis.set(key, "PROCESSING", "EX", IDEMPOTENCY_TTL_SECONDS, "NX");
      return { isDuplicate: result === null };
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "idempotency_redis_error",
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return IdempotencyGuard.checkWithDb(requestId, userId, auditDelegate);
    }
  }

  /**
   * DB 降级模式：查询已有记录状态，必要时清理非阻塞终态后写入 PROCESSING 占位。
   */
  private static async checkWithDb(
    requestId: string,
    userId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<IdempotencyCheckResult> {
    try {
      const existing = await auditDelegate.findUnique({
        where: { requestId },
        select: { id: true, status: true },
      });

      if (existing) {
        if (BLOCKING_STATUSES.has(existing.status)) {
          return { isDuplicate: true };
        }
        // ERROR / 拒绝类终态：删除旧记录，允许客户端用同一 requestId 重试
        await auditDelegate.delete({ where: { requestId } });
      }

      await auditDelegate.create({
        data: {
          userId,
          traceId: `pending_${requestId}`,
          requestId,
          action: "__pending__",
          status: "PROCESSING",
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          model: "",
          estimatedCostUsd: 0,
          durationMs: 0,
          errorMessage: null,
        },
      });
      return { isDuplicate: false };
    } catch (err: unknown) {
      if (err && typeof err === "object" && "code" in err && (err as { code: string }).code === "P2002") {
        return { isDuplicate: true };
      }

      // fail-closed：DB 异常时拒绝请求，防止幂等保护穿透
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "idempotency_db_error",
          requestId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return { isDuplicate: true };
    }
  }
}
