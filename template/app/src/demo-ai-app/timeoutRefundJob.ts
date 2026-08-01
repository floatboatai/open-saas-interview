import { type TimeoutRefundJob } from "wasp/server/jobs";

import { SubscriptionStatus } from "../payment/plans";
import {
  AiCallStatus,
  updateCallLogStatus,
} from "./callLog";
import { refundCreditAtomic } from "./credits";

/**
 * @author fxbin
 * @description AI 调用超时回滚 Job
 *
 * 定时扫描 status=pending 且超过超时阈值的 AiCallLog 记录，
 * 回滚非订阅用户的额度并标记为 failed。
 *
 * 触发场景：
 * - 服务进程在预扣额度、创建 pending 日志后崩溃
 * - OpenAI 调用超时但进程未崩溃（此时 operations.ts 的 catch 会处理）
 * - 本 Job 主要兜底进程崩溃导致的"已扣未完成"记录
 *
 * 执行频率：每 5 分钟一次
 * 超时阈值：60 秒（OpenAI 调用通常 2-5 秒，超过 60 秒认定为异常）
 */

/**
 * pending 记录的超时阈值（毫秒）
 * 超过此时间仍未从 pending 转为 success/failed，认定为进程崩溃
 */
const PENDING_TIMEOUT_MS = 60 * 1000;

/**
 * 每次扫描的最大记录数
 * 避免单次 Job 处理过多记录导致执行时间过长
 */
const BATCH_SIZE = 50;

/**
 * 单次 AI 调用消耗的额度数量
 * 与 credits.ts 中的 CREDITS_PER_AI_CALL 保持一致
 */
const CREDITS_PER_AI_CALL = 1;

/**
 * 超时回滚 Job 实现
 *
 * 执行流程：
 * 1. 查询 status=pending 且 createdAt 超过阈值的记录（最多 BATCH_SIZE 条）
 * 2. 对每条记录查询用户订阅状态
 * 3. 非订阅用户：原子回滚额度
 * 4. 更新日志状态为 failed，errorMessage 标注超时回滚
 * 5. 记录处理统计到控制台
 *
 * Job 的 context 只有 entities 属性，没有 user 信息。
 * 通过 context.entities.AiCallLog 和 context.entities.User 访问数据。
 */
export const timeoutRefundJob: TimeoutRefundJob<never, void> = async (
  _args,
  context,
) => {
  const timeoutThreshold = new Date(Date.now() - PENDING_TIMEOUT_MS);

  const pendingTimeouts = await context.entities.AiCallLog.findMany({
    where: {
      status: AiCallStatus.Pending,
      createdAt: { lt: timeoutThreshold },
    },
    take: BATCH_SIZE,
    orderBy: { createdAt: "asc" },
  });

  if (pendingTimeouts.length === 0) {
    return;
  }

  let refundedCount = 0;
  let skippedCount = 0;

  for (const log of pendingTimeouts) {
    const user = await context.entities.User.findUnique({
      where: { id: log.userId },
      select: { subscriptionStatus: true },
    });

    const isSubscribed =
      user?.subscriptionStatus === SubscriptionStatus.Active ||
      user?.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;

    if (!isSubscribed) {
      await refundCreditAtomic(log.userId, CREDITS_PER_AI_CALL);
      refundedCount += 1;
    } else {
      skippedCount += 1;
    }

    await updateCallLogStatus(log.requestId, {
      status: AiCallStatus.Failed,
      durationMs: Date.now() - log.createdAt.getTime(),
      errorMessage: "Request timed out, credits refunded by cleanup job",
    });
  }

  console.log(
    `[TimeoutRefundJob] Processed ${pendingTimeouts.length} pending timeouts: ` +
      `${refundedCount} refunded, ${skippedCount} subscribed (skipped refund)`,
  );
};
