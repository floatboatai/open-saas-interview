/**
 * AI Guardian — 统一编排门面
 *
 * AiGuardian 类是整个守护模块的唯一对外入口，
 * 原子协调分布式锁、幂等守卫、滑动窗口限流、额度校验和审计日志的全生命周期。
 *
 * 调用方仅需与 AiGuardian.enter() / exit() / forceRelease() 交互，
 * 内部子组件的职责边界对外完全透明。
 *
 * 设计决策（评审修复后）：
 * - 去掉了进程内静态 Map（lockHandles / paidStatus），改为通过 GuardResult 传递给调用方
 *   原因：静态 Map 在多实例部署下，enter 与 exit 若落在不同 Worker 会导致 Redis 锁只能等 TTL 过期
 * - enter() 拒绝时写入 RATE_LIMITED / QUOTA_EXCEEDED / DUPLICATE 审计记录
 *   原因：便于后续风控分析和仪表盘统计
 *
 * 典型用法：
 * ```ts
 * const guard = await AiGuardian.enter(input, userDelegate, auditDelegate);
 * if (!guard.allowed) throw mapGuardErrorToHttpError(guard);
 * try {
 *   const result = await callOpenAI(...);
 *   await AiGuardian.exit(exitInput, userDelegate, auditDelegate);
 *   return result;
 * } catch (err) {
 *   await AiGuardian.exit(errorExitInput, userDelegate, auditDelegate);
 *   throw err;
 * }
 * ```
 */
import { CallLogger } from "./call-logger";
import { DistributedLock } from "./distributed-lock";
import { IdempotencyGuard } from "./idempotency-guard";
import { MODULE_NAME } from "./constants";
import { QuotaService } from "./quota-service";
import { RateLimiter } from "./rate-limiter";
import { recoverStaleReservations } from "./stale-recovery";
import { getRedis } from "./redis-client";
import { runInTransaction } from "./transaction";
import type {
  AiCallStatusValue,
  AuditLogDelegate,
  GuardAllowed,
  GuardEnterInput,
  GuardExitInput,
  GuardResult,
  PrismaTransactionClient,
  UserDelegate,
} from "./types";

/**
 * AI 守护者统一门面。
 * 提供 enter / exit / forceRelease 三个核心方法，编排全链路防御逻辑。
 */
export class AiGuardian {
  /**
   * 第一阶段：前置多道拦截守卫。
   *
   * 按顺序执行：分布式锁 → 幂等检查 → 滑动窗口限流 → 额度校验+乐观锁预扣。
   * 任一环节拒绝均立即返回 GuardDenied，并写入审计记录，不再执行后续检查。
   *
   * @param input - 守卫输入参数（userId, action, requestId, isPaidUser）
   * @param userDelegate - Prisma User delegate（用于额度校验和乐观锁）
   * @param auditDelegate - Prisma AiAuditLog delegate（用于幂等、限流降级和拒绝审计）
   * @returns GuardResult 守卫结果：allowed=true 时携带 traceId + lockHandle + quota
   */
  public static async enter(
    input: GuardEnterInput,
    userDelegate: UserDelegate,
    auditDelegate: AuditLogDelegate,
  ): Promise<GuardResult> {
    const traceId = `tr_ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const maskedUserId = `usr_***${input.userId.slice(-4)}`;
    let quotaReserved = false;

    await recoverStaleReservations(input.userId, userDelegate, auditDelegate);

    // 1. 分布式锁（防并发多刷）
    const lockKey = `${input.userId}:${input.action}`;
    const lockHandle = await DistributedLock.acquire(lockKey);

    if (!lockHandle.acquired) {
      await AiGuardian.writeRejectionAudit(input, traceId, "CONCURRENCY_LOCK", auditDelegate);
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          traceId,
          module: MODULE_NAME,
          userId: maskedUserId,
          action: "enter",
          status: "CONCURRENCY_LOCK",
        }),
      );
      return {
        allowed: false,
        traceId,
        reason: "CONCURRENCY_LOCK",
        message: "A concurrent request is already being processed.",
        retryAfterSeconds: 2,
      };
    }

    try {
      // 2. 幂等性检查（防重复提交）
      const idempotencyResult = await IdempotencyGuard.check(
        input.requestId,
        input.userId,
        auditDelegate,
      );

      if (idempotencyResult.isDuplicate) {
        // 重复请求不得 clear：幂等槽位属于进行中的首个请求，清除会导致并发双调用
        await DistributedLock.release(lockHandle);
        await AiGuardian.writeRejectionAudit(input, traceId, "DUPLICATE", auditDelegate);
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "WARN",
            traceId,
            module: MODULE_NAME,
            userId: maskedUserId,
            action: "enter",
            status: "DUPLICATE_REQUEST",
            requestId: input.requestId,
          }),
        );
        return {
          allowed: false,
          traceId,
          reason: "DUPLICATE_REQUEST",
          message: "A request with this ID is already being processed.",
        };
      }

      // 3. 滑动窗口限流
      const rateLimitResult = await RateLimiter.check(
        input.userId,
        auditDelegate,
      );

      if (!rateLimitResult.allowed) {
        await IdempotencyGuard.clear(input.requestId, auditDelegate);
        await DistributedLock.release(lockHandle);
        await AiGuardian.writeRejectionAudit(input, traceId, "RATE_LIMITED", auditDelegate);
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "WARN",
            traceId,
            module: MODULE_NAME,
            userId: maskedUserId,
            action: "enter",
            status: "RATE_LIMITED",
            retryAfterSeconds: rateLimitResult.retryAfterSeconds,
          }),
        );
        return {
          allowed: false,
          traceId,
          reason: "RATE_LIMIT_EXCEEDED",
          message: "Rate limit exceeded. Please slow down.",
          retryAfterSeconds: rateLimitResult.retryAfterSeconds,
        };
      }

      // 4. 额度校验 + 乐观锁预扣
      const quotaResult = await QuotaService.checkAndLock(
        input.userId,
        userDelegate,
      );

      if (!quotaResult.allowed) {
        await IdempotencyGuard.clear(input.requestId, auditDelegate);
        await DistributedLock.release(lockHandle);

        // 评审修复：乐观锁冲突（reason 为 undefined）映射为 CONCURRENCY_LOCK + 429，
        // 而非 QUOTA_EXCEEDED + 402，让前端正确引导用户重试
        if (!quotaResult.reason) {
          await AiGuardian.writeRejectionAudit(input, traceId, "CONCURRENCY_LOCK", auditDelegate);
          console.log(
            JSON.stringify({
              ts: new Date().toISOString(),
              level: "WARN",
              traceId,
              module: MODULE_NAME,
              userId: maskedUserId,
              action: "enter",
              status: "CONCURRENCY_LOCK",
            }),
          );
          return {
            allowed: false,
            traceId,
            reason: "CONCURRENCY_LOCK",
            message: "System is busy. Please retry in a moment.",
            retryAfterSeconds: 1,
          };
        }

        await AiGuardian.writeRejectionAudit(input, traceId, "QUOTA_EXCEEDED", auditDelegate);
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "WARN",
            traceId,
            module: MODULE_NAME,
            userId: maskedUserId,
            action: "enter",
            status: "QUOTA_EXCEEDED",
            reason: quotaResult.reason,
          }),
        );

        const quotaMessage =
          quotaResult.reason === "CREDITS_EXHAUSTED"
            ? "Insufficient credits. Please upgrade or purchase more credits."
            : quotaResult.reason === "DAILY_LIMIT_REACHED"
              ? "Daily AI call limit reached. Please wait until tomorrow."
              : "Monthly AI call limit reached. Please wait until next month.";

        return {
          allowed: false,
          traceId,
          reason: "QUOTA_EXCEEDED",
          message: quotaMessage,
        };
      }

      quotaReserved = true;

      const reservationReady = await AiGuardian.ensureProcessingReservation(
        input,
        traceId,
        auditDelegate,
      );

      if (!reservationReady) {
        await QuotaService.rollback(input.userId, userDelegate);
        await IdempotencyGuard.clear(input.requestId, auditDelegate);
        await DistributedLock.release(lockHandle);
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: "ERROR",
            traceId,
            module: MODULE_NAME,
            userId: maskedUserId,
            action: "enter",
            status: "SYSTEM_ERROR",
            detail: "processing_reservation_failed",
          }),
        );
        return {
          allowed: false,
          traceId,
          reason: "SYSTEM_ERROR",
          message: "An internal error occurred. Please retry.",
        };
      }

      await RateLimiter.commit(input.userId);

      // 全部通过：将锁句柄、付费状态和配额余量放入 GuardResult 返回给调用方
      // 不再使用静态 Map，避免多实例部署下 enter/exit 跨 Worker 的问题
      // 使用 DB 判定的 isPaidUser（而非调用方传入的），防止 session 缓存与 DB 不一致
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "INFO",
          traceId,
          module: MODULE_NAME,
          userId: maskedUserId,
          action: "enter",
          status: "ALLOWED",
          dailyRemaining: quotaResult.dailyCallsRemaining,
          monthlyRemaining: quotaResult.monthlyCallsRemaining,
        }),
      );

      const allowed: GuardAllowed = {
        allowed: true,
        traceId,
        lockHandle,
        isPaidUser: quotaResult.isPaidUser ?? input.isPaidUser,
        quota: {
          creditsRemaining: quotaResult.creditsRemaining,
          dailyCallsRemaining: quotaResult.dailyCallsRemaining,
          monthlyCallsRemaining: quotaResult.monthlyCallsRemaining,
        },
      };
      return allowed;
    } catch (err) {
      if (quotaReserved) {
        try {
          await QuotaService.rollback(input.userId, userDelegate);
        } catch {
          // rollback 失败不阻塞
        }
      }

      await DistributedLock.release(lockHandle);
      await IdempotencyGuard.clear(input.requestId, auditDelegate);
      await AiGuardian.writeRejectionAudit(input, traceId, "ERROR", auditDelegate);

      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "ERROR",
          traceId,
          module: MODULE_NAME,
          userId: maskedUserId,
          action: "enter",
          status: "SYSTEM_ERROR",
          error: err instanceof Error ? err.message : String(err),
        }),
      );

      return {
        allowed: false,
        traceId,
        reason: "SYSTEM_ERROR",
        message: "An internal error occurred. Please retry.",
      };
    }
  }

  /**
   * 第二阶段：后置结算、审计日志与资源释放。
   *
   * 无论业务成功或失败都必须调用此方法，确保：
   * - 审计日志写入 AiAuditLog
   * - credit 扣减（仅成功 + 非订阅用户）
   * - ERROR 时回滚日/月预扣计数
   * - 分布式锁释放（通过 GuardExitInput.lockHandle）
   *
   * Critical #2 复评修复（原子性恢复）：
   * 旧代码将 GptResponse.create 和 credit 扣减放在 prisma.$transaction 中原子执行。
   * 新架构中 GptResponse 创建在调用方，credit 扣减在 AiGuardian 内部，两者分离导致
   * 如果 settle 失败但 GptResponse 已持久化，用户会获得免费 AI 结果。
   * 新实现通过 businessTransaction 回调，将业务写入和 settle 包裹在同一个 $transaction 中，
   * settle 失败时事务回滚（含 GptResponse），然后 catch 块将状态降级为 ERROR + 触发 rollback。
   *
   * @param input - 调用元数据（token 用量、耗时、状态、lockHandle、isPaidUser 等）
   * @param userDelegate - Prisma User delegate（用于 credit 结算和日/月回滚）
   * @param auditDelegate - Prisma AiAuditLog delegate（用于审计写入）
   * @param businessTransaction - 可选的业务写入回调，与 settle 在同一个 $transaction 中原子执行
   */
  public static async exit(
    input: GuardExitInput,
    userDelegate: UserDelegate,
    auditDelegate: AuditLogDelegate,
    businessTransaction?: (prisma: PrismaTransactionClient) => Promise<unknown>,
  ): Promise<void> {
    let settleError: Error | null = null;
    try {
      if (input.status === "SUCCESS") {
        if (businessTransaction) {
          // 复评修复：将业务写入（如 GptResponse.create）和 credit 扣减包裹在同一个事务中
          await runInTransaction(async (prisma) => {
            await businessTransaction(prisma);

            if (!input.isPaidUser) {
              const result = await prisma.user.updateMany({
                where: { id: input.userId, credits: { gt: 0 } },
                data: { credits: { decrement: 1 } },
              });
              if (result.count === 0) {
                throw new Error("Credits exhausted during settlement, transaction rolled back.");
              }
            }
          });
        } else {
          await QuotaService.settle(input.userId, input.isPaidUser, userDelegate);
        }
      } else {
        await QuotaService.rollback(input.userId, userDelegate);
      }
    } catch (err) {
      settleError = err instanceof Error ? err : new Error(String(err));
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "ERROR",
          traceId: input.traceId,
          module: MODULE_NAME,
          action: "exit_settle_failed",
          error: settleError.message,
        }),
      );

      // 事务回滚后需补偿预扣的日/月计数（因为 enter() 已经 increment）
      // 注意：$transaction 仅回滚事务内的操作（GptResponse + credit），
      // 不会回滚 enter() 阶段通过 userDelegate.updateMany 独立递增的日/月计数，
      // 因此两种路径（businessTransaction 和非 businessTransaction）都需要手动 rollback 补偿
      if (input.status === "SUCCESS" && settleError) {
        try {
          await QuotaService.rollback(input.userId, userDelegate);
        } catch {
          // rollback 失败不中断，记录日志即可
        }
      }
    }

    // 无论 settle 成功与否都写审计日志（settle 失败时将状态降级为 ERROR）
    try {
      const recordInput = settleError
        ? { ...input, status: "ERROR" as const, errorMessage: `Settle failed: ${settleError.message}` }
        : input;
      await CallLogger.record(recordInput, auditDelegate);
    } catch {
      // CallLogger.record 内部已有错误日志，此处仅防外层 catch
    }

    // 释放分布式锁
    await DistributedLock.release(input.lockHandle);

    // 释放 Redis 幂等键，允许客户端在失败后使用同一 requestId 重试
    await IdempotencyGuard.releaseAfterCompletion(input.requestId);

    // settle 失败时向上层抛出，让调用方知道业务写入已被回滚
    if (settleError) {
      throw settleError;
    }
  }

  /**
   * 应急强制释放锁。
   * 仅在 AiGuardian.exit() 因极端异常无法执行时使用（如进程崩溃前）。
   *
   * @param userId - 用户 ID
   * @param action - 操作标识
   */
  public static async forceRelease(userId: string, action: string): Promise<void> {
    const lockKey = `${userId}:${action}`;
    await DistributedLock.forceRelease(lockKey);
  }

  /**
   * 写入拒绝类审计记录。
   * 当 enter() 阶段的幂等/限流/额度检查拒绝请求时调用，
   * 确保所有被拦截的请求都有审计痕迹，便于风控分析和异常检测。
   */
  private static async writeRejectionAudit(
    input: GuardEnterInput,
    traceId: string,
    status: Exclude<AiCallStatusValue, "SUCCESS" | "PROCESSING">,
    auditDelegate: AuditLogDelegate,
  ): Promise<void> {
    try {
      await auditDelegate.create({
        data: {
          userId: input.userId,
          traceId,
          requestId: input.requestId,
          action: input.action,
          status,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          model: "",
          estimatedCostUsd: 0,
          durationMs: 0,
          errorMessage: null,
        },
      });
    } catch (err) {
      // Fix #5: 审计写入失败不阻塞主流程，但必须输出 WARN 日志
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "rejection_audit_write_failed",
          traceId,
          status,
          requestId: input.requestId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }

  /**
   * Redis 模式下写入 PROCESSING 占位，供进程崩溃后 stale-recovery 回滚预扣配额。
   * DB 降级模式在 IdempotencyGuard 中已写入占位，此处跳过。
   *
   * @returns 占位是否就绪；Redis 模式下写入失败返回 false，调用方须回滚预扣配额并拒绝请求。
   */
  private static async ensureProcessingReservation(
    input: GuardEnterInput,
    traceId: string,
    auditDelegate: AuditLogDelegate,
  ): Promise<boolean> {
    if (!getRedis()) {
      return true;
    }

    try {
      await auditDelegate.create({
        data: {
          userId: input.userId,
          traceId,
          requestId: input.requestId,
          action: input.action,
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
      return true;
    } catch (err) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "ERROR",
          module: MODULE_NAME,
          action: "processing_reservation_write_failed",
          traceId,
          requestId: input.requestId,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return false;
    }
  }
}
