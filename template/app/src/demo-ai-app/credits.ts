import type { Prisma } from "@prisma/client";
import { prisma } from "wasp/server";

import { SubscriptionStatus } from "../payment/plans";
import { AiCallStatus, type AiCallOperation } from "./callLog";
import {
  calculateRetryAfterMs,
  getRateLimitPolicy,
  type RateLimitPolicy,
} from "./rateLimiter";

/** 单次非订阅 AI 调用消耗的额度数量 */
export const CREDITS_PER_AI_CALL = 1;

type TransactionRunner = Pick<typeof prisma, "$transaction">;

export interface ReserveAiCallInput {
  /** 用户 ID */
  userId: string;
  /** 触发本次调用的操作名 */
  operation: AiCallOperation;
  /** 幂等键，由前端生成 */
  requestId: string;
  /** pending 租约到期时间 */
  leaseExpiresAt: Date;
  /** 当前时间，测试可注入 */
  now?: Date;
  /** 限流策略覆盖，生产环境使用基于订阅状态的默认策略 */
  rateLimitPolicy?: RateLimitPolicy;
}

export type ReserveAiCallResult =
  | {
      kind: "reserved";
      callLogId: string;
      creditsCharged: number;
    }
  | { kind: "existing_success"; resultContent: string }
  | { kind: "existing_pending" }
  | { kind: "existing_failed" }
  | { kind: "rate_limited"; retryAfterMs: number }
  | { kind: "insufficient_credits" }
  | { kind: "user_not_found" };

/**
 * 原子地准入一次逻辑 AI 请求
 *
 * 单用户 advisory transaction lock 串行化限流计数与 pending 预留，
 * 跨所有服务实例生效。请求占位、条件额度扣减在同一事务提交，
 * 重复键或进程崩溃都不会产生无对应账本记录的扣减。
 *
 * @param input 准入输入参数
 * @returns 准入结果，调用方根据 kind 决定后续流程
 */
export async function reserveAiCall(
  input: ReserveAiCallInput,
  database: TransactionRunner = prisma,
): Promise<ReserveAiCallResult> {
  const now = input.now ?? new Date();

  return database.$transaction(async (tx) => {
    await acquireUserAdmissionLock(tx, input.userId);

    const existing = await tx.aiCallLog.findUnique({
      where: {
        userId_operation_requestId: {
          userId: input.userId,
          operation: input.operation,
          requestId: input.requestId,
        },
      },
      select: {
        status: true,
        gptResponse: { select: { content: true } },
      },
    });

    if (existing) {
      if (
        existing.status === AiCallStatus.Success &&
        existing.gptResponse?.content
      ) {
        return {
          kind: "existing_success",
          resultContent: existing.gptResponse.content,
        };
      }
      if (existing.status === AiCallStatus.Pending) {
        return { kind: "existing_pending" };
      }
      return { kind: "existing_failed" };
    }

    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { credits: true, subscriptionStatus: true },
    });
    if (!user) {
      return { kind: "user_not_found" };
    }

    const isSubscribed =
      user.subscriptionStatus === SubscriptionStatus.Active ||
      user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;
    const policy = input.rateLimitPolicy ?? getRateLimitPolicy(isSubscribed);
    const windowStart = new Date(now.getTime() - policy.windowMs);
    const recentAttemptCount = await tx.aiCallLog.count({
      where: {
        userId: input.userId,
        operation: input.operation,
        createdAt: { gte: windowStart },
      },
    });

    if (recentAttemptCount >= policy.maxCalls) {
      const oldestAttempt = await tx.aiCallLog.findFirst({
        where: {
          userId: input.userId,
          operation: input.operation,
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      });
      return {
        kind: "rate_limited",
        retryAfterMs: calculateRetryAfterMs(
          oldestAttempt?.createdAt ?? null,
          policy,
          now,
        ),
      };
    }

    const creditsCharged = isSubscribed ? 0 : CREDITS_PER_AI_CALL;
    if (creditsCharged > 0) {
      const debit = await tx.user.updateMany({
        where: {
          id: input.userId,
          credits: { gte: creditsCharged },
        },
        data: { credits: { decrement: creditsCharged } },
      });
      if (debit.count !== 1) {
        return { kind: "insufficient_credits" };
      }
    }

    const callLog = await tx.aiCallLog.create({
      data: {
        userId: input.userId,
        operation: input.operation,
        requestId: input.requestId,
        status: AiCallStatus.Pending,
        creditsCharged,
        leaseExpiresAt: input.leaseExpiresAt,
      },
      select: { id: true },
    });

    return {
      kind: "reserved",
      callLogId: callLog.id,
      creditsCharged,
    };
  });
}

/**
 * 获取用户级 advisory transaction lock
 *
 * 在 admission 事务内对 userId 取哈希后加 PostgreSQL 事务级咨询锁，
 * 串行化同一用户的并发准入请求，避免限流计数与 pending 创建的窗口竞争。
 * 锁随事务提交/回滚自动释放，无需显式解锁。
 *
 * @param tx Prisma 事务客户端
 * @param userId 用户 ID
 */
async function acquireUserAdmissionLock(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${userId}, 0))
  `;
}
