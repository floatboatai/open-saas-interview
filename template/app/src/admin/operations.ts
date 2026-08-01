import { type GetAiCallStats } from "wasp/server/operations";
import { HttpError, prisma } from "wasp/server";

import { AiCallStatus } from "../demo-ai-app/callLog";

/**
 * @author fxbin
 * @description Admin AI 调用监控聚合查询
 *
 * 聚合 AiCallLog 表数据，返回总调用数、失败率、总成本、Top 用户等指标，
 * 用于 Admin 监控页展示。仅 admin 角色可访问。
 *
 * 查询策略：
 * - 5 个聚合查询 + 1 个用户信息查询并行执行，减少串行等待
 * - Top 用户按成本降序取前 10
 * - 失败率 = 失败数 / 总数
 */

/**
 * Top 用户成本排名项
 */
export type TopUserByCost = {
  /** 用户 ID */
  userId: string;
  /** 用户邮箱 */
  email: string;
  /** 用户名 */
  username: string;
  /** 该用户的总调用次数 */
  totalCalls: number;
  /** 该用户的总成本（美元） */
  totalCostUsd: number;
};

/**
 * AI 调用监控聚合结果
 */
export type AiCallStatsOutput = {
  /** 总调用次数（含成功与失败） */
  totalCalls: number;
  /** 成功调用次数 */
  successCount: number;
  /** 失败调用次数 */
  failedCount: number;
  /** 失败率（0-1 之间的小数） */
  failureRate: number;
  /** 总成本（美元） */
  totalCostUsd: number;
  /** 按成本降序排列的 Top 10 用户 */
  topUsersByCost: TopUserByCost[];
};

/**
 * 获取 AI 调用监控聚合数据
 *
 * 仅 admin 角色可调用。并行执行多个聚合查询后合并结果。
 * Top 用户聚合后需额外查询用户信息（email/username）用于展示。
 *
 * @returns AI 调用监控聚合结果
 */
export const getAiCallStats: GetAiCallStats<void, AiCallStatsOutput> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }
  if (!context.user.isAdmin) {
    throw new HttpError(
      403,
      "Only admins are allowed to perform this operation",
    );
  }

  const [
    totalCalls,
    successCount,
    failedCount,
    costAggregate,
    topUsersRaw,
  ] = await Promise.all([
    prisma.aiCallLog.count(),
    prisma.aiCallLog.count({
      where: { status: AiCallStatus.Success },
    }),
    prisma.aiCallLog.count({
      where: { status: AiCallStatus.Failed },
    }),
    prisma.aiCallLog.aggregate({
      _sum: { costUsd: true },
    }),
    prisma.aiCallLog.groupBy({
      by: ["userId"],
      _sum: { costUsd: true },
      _count: true,
      orderBy: { _sum: { costUsd: "desc" } },
      take: 10,
    }),
  ]);

  const topUserIds = topUsersRaw.map((u) => u.userId);
  const users = await prisma.user.findMany({
    where: { id: { in: topUserIds } },
    select: { id: true, email: true, username: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));

  return {
    totalCalls,
    successCount,
    failedCount,
    failureRate: totalCalls > 0 ? failedCount / totalCalls : 0,
    totalCostUsd: costAggregate._sum.costUsd ?? 0,
    topUsersByCost: topUsersRaw.map((u) => ({
      userId: u.userId,
      email: userMap.get(u.userId)?.email ?? "",
      username: userMap.get(u.userId)?.username ?? "",
      totalCalls: u._count,
      totalCostUsd: u._sum.costUsd ?? 0,
    })),
  };
};
