/**
 * AI Guardian — Admin 查询操作
 *
 * 提供管理后台所需的 AI 调用审计日志查询和用量统计查询。
 * 两个查询均限制为 Admin 用户可访问。
 */
import { HttpError } from "wasp/server";
import type { GetAiAuditLogs, GetAiUsageStats } from "wasp/server/operations";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  getAiAuditLogsSchema,
  getAiUsageStatsSchema,
  type GetAiAuditLogsInput,
  type GetAiUsageStatsInput,
} from "./schemas";

/** 审计日志查询的返回结构 */
interface AiAuditLogsResponse {
  data: Array<{
    id: string;
    createdAt: Date;
    userId: string;
    traceId: string;
    requestId: string;
    action: string;
    status: string;
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    model: string;
    estimatedCostUsd: number;
    durationMs: number;
    errorMessage: string | null;
  }>;
  pagination: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
}

/** 用量统计查询的返回结构 */
interface AiUsageStatsResponse {
  totalCalls: number;
  successCalls: number;
  rateLimitedCalls: number;
  quotaExceededCalls: number;
  concurrencyLockCalls: number;
  errorCalls: number;
  totalTokensUsed: number;
  estimatedCostUsd: number;
  truncated: boolean;
  totalMatchingRecords: number;
  dailyBreakdown: Array<{
    date: string;
    calls: number;
    tokens: number;
    costUsd: number;
  }>;
}

/**
 * 查询 AI 调用审计日志（Admin 专用）。
 *
 * 支持按 userId、status、时间范围筛选，支持分页。
 * 非 Admin 用户调用时抛出 403。
 *
 * @param rawArgs - 查询参数（经 Zod 校验）
 * @param context - Wasp 操作上下文
 * @returns 分页的审计日志列表
 * @throws {HttpError} 401 未认证 / 403 非管理员
 */
export const getAiAuditLogs: GetAiAuditLogs<
  GetAiAuditLogsInput,
  AiAuditLogsResponse
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }
  if (!context.user.isAdmin) {
    throw new HttpError(403, "Admin access required");
  }

  const args = ensureArgsSchemaOrThrowHttpError(getAiAuditLogsSchema, rawArgs);

  const where: Record<string, unknown> = {};
  if (args.userId) {
    where.userId = args.userId;
  }
  if (args.status) {
    where.status = args.status;
  }
  if (args.startDate || args.endDate) {
    const createdAt: Record<string, unknown> = {};
    if (args.startDate) {
      createdAt.gte = new Date(args.startDate);
    }
    if (args.endDate) {
      createdAt.lte = new Date(args.endDate);
    }
    where.createdAt = createdAt;
  }

  const skip = (args.page - 1) * args.pageSize;

  const [data, totalCount] = await Promise.all([
    context.entities.AiAuditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: args.pageSize,
    }),
    context.entities.AiAuditLog.count({ where }),
  ]);

  return {
    data,
    pagination: {
      page: args.page,
      pageSize: args.pageSize,
      totalCount,
      totalPages: Math.ceil(totalCount / args.pageSize),
    },
  };
};

/**
 * 查询 AI 用量统计概览（Admin 专用）。
 *
 * 按指定周期（today / 7d / 30d / 90d）聚合调用次数、token 用量和成本估算。
 * 支持按 userId 筛选单个用户的用量。
 *
 * @param rawArgs - 查询参数（经 Zod 校验）
 * @param context - Wasp 操作上下文
 * @returns 用量统计概览，含每日明细
 * @throws {HttpError} 401 未认证 / 403 非管理员
 */
export const getAiUsageStats: GetAiUsageStats<
  GetAiUsageStatsInput,
  AiUsageStatsResponse
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication required");
  }
  if (!context.user.isAdmin) {
    throw new HttpError(403, "Admin access required");
  }

  const args = ensureArgsSchemaOrThrowHttpError(getAiUsageStatsSchema, rawArgs);

  // 计算时间范围起点
  const now = new Date();
  let startDate: Date;
  if (args.period === "today") {
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (args.period === "7d") {
    startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (args.period === "30d") {
    startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  } else {
    // 90d
    startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  }

  const where: Record<string, unknown> = {
    createdAt: { gte: startDate },
  };
  if (args.userId) {
    where.userId = args.userId;
  }

  const MAX_STATS_RECORDS = 50_000;

  const totalMatchingRecords = await context.entities.AiAuditLog.count({ where });

  const logs = await context.entities.AiAuditLog.findMany({
    where,
    orderBy: { createdAt: "asc" },
    take: MAX_STATS_RECORDS,
  });

  const truncated = totalMatchingRecords > logs.length;

  // 聚合统计
  let totalCalls = 0;
  let successCalls = 0;
  let rateLimitedCalls = 0;
  let quotaExceededCalls = 0;
  let concurrencyLockCalls = 0;
  let errorCalls = 0;
  let totalTokensUsed = 0;
  let estimatedCostUsd = 0;

  // 按日分组聚合
  const dailyMap = new Map<
    string,
    { calls: number; tokens: number; costUsd: number }
  >();

  for (const log of logs) {
    totalCalls++;
    totalTokensUsed += log.totalTokens;
    estimatedCostUsd += log.estimatedCostUsd;

    switch (log.status) {
      case "SUCCESS":
        successCalls++;
        break;
      case "RATE_LIMITED":
        rateLimitedCalls++;
        break;
      case "QUOTA_EXCEEDED":
        quotaExceededCalls++;
        break;
      case "CONCURRENCY_LOCK":
        concurrencyLockCalls++;
        break;
      case "ERROR":
      case "DUPLICATE":
        errorCalls++;
        break;
      // PROCESSING 为幂等占位记录，正常流程中会被清理，不计入统计
    }

    // dailyBreakdown 仅统计 SUCCESS，与 token/成本口径一致
    if (log.status !== "SUCCESS") {
      continue;
    }

    const dateStr = log.createdAt.toISOString().split("T")[0];
    const existing = dailyMap.get(dateStr) ?? {
      calls: 0,
      tokens: 0,
      costUsd: 0,
    };
    existing.calls++;
    existing.tokens += log.totalTokens;
    existing.costUsd += log.estimatedCostUsd;
    dailyMap.set(dateStr, existing);
  }

  const dailyBreakdown = Array.from(dailyMap.entries())
    .map(([date, stats]) => ({ date, ...stats }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    totalCalls,
    successCalls,
    rateLimitedCalls,
    quotaExceededCalls,
    concurrencyLockCalls,
    errorCalls,
    totalTokensUsed,
    estimatedCostUsd: Math.round(estimatedCostUsd * 10000) / 10000,
    truncated,
    totalMatchingRecords,
    dailyBreakdown,
  };
};
