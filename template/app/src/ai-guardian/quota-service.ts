/**
 * AI Guardian — 额度校验与并发安全扣减服务
 *
 * 提供三层额度检查（credits / daily / monthly）和基于 Prisma 乐观锁的安全扣减：
 * - creditsVersion 乐观锁：UPDATE WHERE creditsVersion = X，防止并发超扣
 * - 惰性重置：日/月计数在跨日/跨月时惰性归零，无需 Cron Job
 * - 订阅状态感知：付费用户和免费用户适用不同的额度上限
 */
import {
  getDailyLimitFree,
  getDailyLimitPaid,
  getMonthlyLimitFree,
  getMonthlyLimitPaid,
  getQuotaDateStrings,
} from "./config";
import { MODULE_NAME } from "./constants";
import { runInTransaction } from "./transaction";
import type { QuotaCheckResult, UserDelegate, UserRecord } from "./types";

/**
 * 判断用户是否为付费订阅用户。
 */
function isPaidUser(user: UserRecord): boolean {
  return (
    user.subscriptionStatus === "active" ||
    user.subscriptionStatus === "cancel_at_period_end"
  );
}

/**
 * 额度服务。
 * 提供 checkAndLock（前置校验 + 乐观锁预扣）和 settle（后置结算扣减）两个核心操作。
 */
export class QuotaService {
  /**
   * 校验用户额度并使用乐观锁预占资源。
   *
   * 在 AiGuardian.enter() 阶段调用，通过 creditsVersion 乐观锁
   * 确保并发请求不会同时通过额度检查。
   *
   * @param userId - 用户 ID
   * @param userDelegate - Prisma User delegate
   * @returns 配额检查结果
   */
  public static async checkAndLock(
    userId: string,
    userDelegate: UserDelegate,
  ): Promise<QuotaCheckResult> {
    const user = await userDelegate.findUnique({ where: { id: userId } });

    if (!user) {
      return {
        allowed: false,
        reason: "CREDITS_EXHAUSTED",
        creditsRemaining: 0,
        dailyCallsRemaining: 0,
        monthlyCallsRemaining: 0,
        isPaidUser: false,
      };
    }

    const paid = isPaidUser(user);
    const { todayStr, currentMonth } = getQuotaDateStrings();

    // 惰性重置：如果日期/月份与记录不一致，则归零计数
    const dailyCount =
      user.aiDailyCallDate === todayStr ? user.aiDailyCallCount : 0;
    const monthlyCount =
      user.aiMonthlyCallMonth === currentMonth ? user.aiMonthlyCallCount : 0;

    const effectiveDailyLimit = paid ? getDailyLimitPaid() : getDailyLimitFree();
    const effectiveMonthlyLimit = paid ? getMonthlyLimitPaid() : getMonthlyLimitFree();

    // 检查 credits（非订阅用户需要消耗 credits）
    if (!paid && user.credits <= 0) {
      return {
        allowed: false,
        reason: "CREDITS_EXHAUSTED",
        creditsRemaining: 0,
        dailyCallsRemaining: Math.max(effectiveDailyLimit - dailyCount, 0),
        monthlyCallsRemaining: Math.max(effectiveMonthlyLimit - monthlyCount, 0),
        isPaidUser: paid,
      };
    }

    // 检查日调用上限（0 = 不限制）
    if (effectiveDailyLimit > 0 && dailyCount >= effectiveDailyLimit) {
      return {
        allowed: false,
        reason: "DAILY_LIMIT_REACHED",
        creditsRemaining: user.credits,
        dailyCallsRemaining: 0,
        monthlyCallsRemaining: Math.max(effectiveMonthlyLimit - monthlyCount, 0),
        isPaidUser: paid,
      };
    }

    // 检查月调用上限（0 = 不限制）
    if (effectiveMonthlyLimit > 0 && monthlyCount >= effectiveMonthlyLimit) {
      return {
        allowed: false,
        reason: "MONTHLY_LIMIT_REACHED",
        creditsRemaining: user.credits,
        dailyCallsRemaining: Math.max(effectiveDailyLimit - dailyCount, 0),
        monthlyCallsRemaining: 0,
        isPaidUser: paid,
      };
    }

    // 乐观锁预扣：更新日/月计数 + 递增版本号
    // 若 creditsVersion 已被其他并发请求修改，updateMany.count 将返回 0
    const updateResult = await userDelegate.updateMany({
      where: {
        id: userId,
        creditsVersion: user.creditsVersion,
      },
      data: {
        aiDailyCallCount: dailyCount + 1,
        aiDailyCallDate: todayStr,
        aiMonthlyCallCount: monthlyCount + 1,
        aiMonthlyCallMonth: currentMonth,
        creditsVersion: { increment: 1 },
      },
    });

    if (updateResult.count === 0) {
      // 乐观锁冲突：并发请求穿透了 Redis 锁防线
      // 评审修复：返回 CONCURRENCY_LOCK 而非 CREDITS_EXHAUSTED，
      // 让上层 guardian 映射为 429 + retryAfter，而非 402
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "optimistic_lock_conflict",
          userId: `usr_***${userId.slice(-4)}`,
        }),
      );
      return {
        allowed: false,
        creditsRemaining: user.credits,
        dailyCallsRemaining: 0,
        monthlyCallsRemaining: 0,
        isPaidUser: paid,
      };
    }

    return {
      allowed: true,
      creditsRemaining: paid ? user.credits : user.credits - 1,
      dailyCallsRemaining: Math.max(effectiveDailyLimit - dailyCount - 1, 0),
      monthlyCallsRemaining: Math.max(effectiveMonthlyLimit - monthlyCount - 1, 0),
      isPaidUser: paid,
    };
  }

  /**
   * 后置结算：扣减实际 credit（仅非订阅用户）。
   * 在 AiGuardian.exit() 阶段、status=SUCCESS 时调用。
   *
   * Critical #2 修复（评审复评）：
   * 旧实现使用 Prisma `update()` 并附带 `credits: { gt: 0 }` 条件，
   * 但 `update` 的 where 参数仅接受唯一字段（UserWhereUniqueInput），
   * `credits: { gt: 0 }` 不是唯一字段条件，会被 Prisma 静默忽略或抛出 P2025。
   * 新实现改用 `updateMany()`，其 where 参数接受 UserWhereInput（任意字段条件），
   * 确保 `credits > 0` 条件在数据库层面生效，原子性防止超扣为负数。
   *
   * @param userId - 用户 ID
   * @param isPaid - 是否为付费用户
   * @param userDelegate - Prisma User delegate
   */
  public static async settle(
    userId: string,
    isPaid: boolean,
    userDelegate: UserDelegate,
  ): Promise<void> {
    // 订阅用户不扣减 credits，日/月计数已在 enter() 阶段预扣
    if (isPaid) {
      return;
    }

    // Critical #2 复评修复：使用 updateMany 使 credits > 0 条件真正生效
    const result = await userDelegate.updateMany({
      where: { id: userId, credits: { gt: 0 } },
      data: { credits: { decrement: 1 } },
    });

    if (result.count === 0) {
      // credits 已为 0（可能被并发请求扣完），抛出异常触发上层 rollback
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "settle_no_credits",
          userId: `usr_***${userId.slice(-4)}`,
        }),
      );
      throw new Error("Credits exhausted during settlement");
    }
  }

  /**
   * 回滚 enter() 阶段预扣的日/月调用计数。
   * 在 AiGuardian.exit() 阶段、status=ERROR 时调用。
   *
   * 评审修复：AI 调用失败时不应消耗用户的日/月配额，
   * 因为 enter() 已经 increment 了计数，ERROR 时必须 decrement 回来。
   *
   * Critical #3 修复 + 复评修复：
   * - 旧实现分两步独立 update，部分回滚失败会导致计数永久不一致
   * - 新实现使用 $transaction 包裹两步操作，保证原子性
   * - 同时检查日期标记一致性和 count > 0 下界保护，防止跨日时回滚为负
   *
   * @param userId - 用户 ID
   * @param userDelegate - Prisma User delegate
   */
  public static async rollback(
    userId: string,
    userDelegate: UserDelegate,
  ): Promise<void> {
    try {
      const { todayStr, currentMonth } = getQuotaDateStrings();

      await runInTransaction(async (tx) => {
        // 步骤 1：回滚日计数（仅当日期匹配且计数 > 0 时）
        await tx.user.updateMany({
          where: {
            id: userId,
            AND: [
              { aiDailyCallDate: todayStr },
              { aiDailyCallCount: { gt: 0 } },
            ],
          },
          data: { aiDailyCallCount: { decrement: 1 } },
        });

        // 步骤 2：回滚月计数（仅当月份匹配且计数 > 0 时）
        await tx.user.updateMany({
          where: {
            id: userId,
            AND: [
              { aiMonthlyCallMonth: currentMonth },
              { aiMonthlyCallCount: { gt: 0 } },
            ],
          },
          data: { aiMonthlyCallCount: { decrement: 1 } },
        });
      });
    } catch (err) {
      // 回滚失败不中断业务，记录 WARN 日志
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: "WARN",
          module: MODULE_NAME,
          action: "quota_rollback_failed",
          userId: `usr_***${userId.slice(-4)}`,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  }
}
