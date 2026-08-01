import { type TimeoutRefundJob } from "wasp/server/jobs";

import { AiCallStatus, failAiCall } from "./callLog";

/**
 * @author fxbin
 * @description AI 调用超时回滚 Job
 *
 * 定时扫描 status=pending 且超过超时阈值的 AiCallLog 记录，
 * 原子回滚请求 admission 时实际扣除的额度并标记为 failed。
 *
 * 触发场景：
 * - 服务进程在预扣额度、创建 pending 日志后崩溃
 * - OpenAI 调用超时但进程未崩溃（此时 operations.ts 的 catch 会处理）
 * - 本 Job 主要兜底进程崩溃导致的"已扣未完成"记录
 *
 * 执行频率：每 5 分钟一次
 * 租约由 admission 根据 provider timeout + grace 生成；客户端 timeout 必须
 * 早于租约，避免仍在运行的正常请求被清理任务误判。
 */

/**
 * 每次扫描的最大记录数
 * 避免单次 Job 处理过多记录导致执行时间过长
 */
const BATCH_SIZE = 50;

/**
 * 超时回滚 Job 实现
 *
 * 执行流程：
 * 1. 查询 status=pending 且 leaseExpiresAt 已到期的记录
 * 2. 对每条记录执行 pending -> failed 条件事务
 * 3. 仅条件更新的赢家按 creditsCharged 回滚额度
 * 4. 重试或并发 worker 对已处理记录返回 false，不重复退款
 *
 * Job 的 context 只有 entities 属性，没有 user 信息。
 * 扫描使用 context.entities.AiCallLog，终态事务由 failAiCall 完成。
 */
export const timeoutRefundJob: TimeoutRefundJob<never, void> = async (
  _args,
  context,
) => {
  const now = new Date();

  const pendingTimeouts = await context.entities.AiCallLog.findMany({
    where: {
      status: AiCallStatus.Pending,
      leaseExpiresAt: { lte: now },
    },
    take: BATCH_SIZE,
    orderBy: { createdAt: "asc" },
  });

  if (pendingTimeouts.length === 0) {
    return;
  }

  let expiredCount = 0;
  let alreadyHandledCount = 0;

  for (const log of pendingTimeouts) {
    const expired = await failAiCall({
      callLogId: log.id,
      durationMs: now.getTime() - log.createdAt.getTime(),
      errorMessage: "Request lease expired; credits refunded by cleanup job",
      leaseExpiredAtOrBefore: now,
      now,
    });
    if (expired) {
      expiredCount += 1;
    } else {
      alreadyHandledCount += 1;
    }
  }

  console.log(
    `[TimeoutRefundJob] Processed ${pendingTimeouts.length} pending timeouts: ` +
      `${expiredCount} expired, ${alreadyHandledCount} already handled`,
  );
};
