import { prisma } from "wasp/server";

import { AiCallStatus } from "./callLog";

/**
 * @author fxbin
 * @description AI 调用成本告警
 *
 * 在每次成功调用后聚合查询该用户当日累计成本，
 * 超过阈值时输出告警日志，用于成本治理与滥用检测。
 *
 * 设计原则（KISS）：
 * - 不引入外部告警通道（Slack/Email 等），仅 console.warn
 * - 尽力而为：查询失败不阻塞主流程
 * - 阈值常量化，避免魔法值
 * - 当日按服务器本地时区计算，对告警场景精度足够
 *
 * 后续扩展方向：
 * - 接入外部告警通道（Slack webhook / Email）
 * - 按用户分级设置不同阈值
 * - 写入独立告警表用于 Admin 页面展示
 */

/**
 * 单用户每日成本告警阈值（美元）
 * 超过此值时输出告警日志，用于发现异常高额使用
 */
const DAILY_COST_ALERT_THRESHOLD_USD = 1;

/**
 * 检查用户当日累计成本是否超阈值
 *
 * 聚合查询 AiCallLog 表中该用户当日所有成功调用的 costUsd 总和，
 * 超过 DAILY_COST_ALERT_THRESHOLD_USD 时输出 console.warn 告警。
 *
 * 采用"尽力而为"策略：聚合查询失败时仅 console.error，不抛异常，
 * 避免告警功能故障影响用户正常使用 AI 功能。
 *
 * @param userId 用户 ID
 */
export async function checkCostAlert(userId: string): Promise<void> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  try {
    const aggregate = await prisma.aiCallLog.aggregate({
      where: {
        userId,
        status: AiCallStatus.Success,
        createdAt: { gte: todayStart },
      },
      _sum: {
        costUsd: true,
      },
    });

    const totalCostUsd = aggregate._sum.costUsd ?? 0;

    if (totalCostUsd >= DAILY_COST_ALERT_THRESHOLD_USD) {
      console.warn(
        `[CostAlert] User ${userId} daily cost $${totalCostUsd.toFixed(4)} ` +
          `exceeds threshold $${DAILY_COST_ALERT_THRESHOLD_USD}`,
      );
    }
  } catch (error) {
    console.error("Cost alert check failed:", error);
  }
}
