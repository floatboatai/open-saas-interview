import { HttpError, prisma } from "wasp/server";
import { type GetAiCallLogs, type GetAiCallStats } from "wasp/server/operations";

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
 * - 失败率 = 失败数 / 终态数（成功 + 失败）
 *   pending 请求不应在未完成时稀释失败率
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

  const [totalCalls, successCount, failedCount, costAggregate, topUsersRaw] =
    await Promise.all([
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
    failureRate:
      successCount + failedCount > 0
        ? failedCount / (successCount + failedCount)
        : 0,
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

/**
 * AI 调用日志查询输入参数
 *
 * 所有字段均可选，未传则返回首页默认条数。
 * 时间字段接受 ISO 字符串，服务端转 Date 后下推到 Prisma where。
 */
export type GetAiCallLogsParams = {
  /** 页码，从 1 开始，默认 1 */
  page?: number;
  /** 每页条数，默认 10，最大 100 */
  pageSize?: number;
  /** 调用状态筛选，不传则返回所有状态 */
  status?: AiCallStatus;
  /** 用户 ID 筛选，不传则返回所有用户 */
  userId?: string;
  /** 起始时间（ISO 字符串），包含 */
  startDate?: string;
  /** 结束时间（ISO 字符串），包含 */
  endDate?: string;
};

/**
 * AI 调用日志项（含用户展示信息）
 *
 * 与 AiCallLog 实体的差异：
 * - 拍平 user 关系为 email/username，便于前端直接渲染
 * - 不返回 leaseExpiresAt/refundedAt/gptResponseId 等内部审计字段
 */
export type AiCallLogItem = {
  /** 日志 ID */
  id: string;
  /** 创建时间 */
  createdAt: Date;
  /** 用户 ID */
  userId: string;
  /** 用户邮箱 */
  email: string;
  /** 用户名 */
  username: string;
  /** 操作名，对应 AiCallOperation 常量集合 */
  operation: string;
  /** 调用状态，对应 AiCallStatus 常量集合 */
  status: string;
  /** 本次调用实际预扣的额度 */
  creditsCharged: number;
  /** token 用量（prompt + completion 合计），失败时为 null */
  tokensUsed: number | null;
  /** 命中上下文缓存的输入 token 数 */
  cacheHitTokens: number | null;
  /** 未命中上下文缓存的输入 token 数 */
  cacheMissTokens: number | null;
  /** 估算成本（美元） */
  costUsd: number | null;
  /** 调用耗时（毫秒） */
  durationMs: number | null;
  /** 失败原因，成功时为 null */
  errorMessage: string | null;
  /** 幂等键，由前端生成 */
  requestId: string;
};

/**
 * AI 调用日志分页结果
 */
export type AiCallLogsOutput = {
  /** 当前页码 */
  page: number;
  /** 每页条数 */
  pageSize: number;
  /** 总条数 */
  total: number;
  /** 总页数 */
  totalPages: number;
  /** 当前页日志列表 */
  items: AiCallLogItem[];
};

/** 默认每页条数 */
const DEFAULT_PAGE_SIZE = 10;

/** 最大每页条数，防止前端传入过大值导致单次查询过重 */
const MAX_PAGE_SIZE = 100;

/**
 * 获取 AI 调用日志列表（分页 + 筛选）
 *
 * 仅 admin 角色可调用。支持按状态、用户、时间范围筛选，
 * 按 createdAt 倒序返回，包含 user 的 email/username 用于展示。
 *
 * 实现要点：
 * - findMany 与 count 并行执行，一次往返拿到数据和总数
 * - pageSize 经 Math.min/MAX_PAGE_SIZE 双向 clamp，避免越界
 * - 时间筛选通过 new Date(isoString) 转换，由 Prisma 下推到数据库
 *
 * @param args 查询参数
 * @returns 分页结果，包含当前页数据和分页元信息
 */
export const getAiCallLogs: GetAiCallLogs<
  GetAiCallLogsParams,
  AiCallLogsOutput
> = async (args, context) => {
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

  const page = Math.max(1, args.page ?? 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, args.pageSize ?? DEFAULT_PAGE_SIZE),
  );

  const where = {
    ...(args.status ? { status: args.status } : {}),
    ...(args.userId ? { userId: args.userId } : {}),
    ...(args.startDate || args.endDate
      ? {
          createdAt: {
            ...(args.startDate ? { gte: new Date(args.startDate) } : {}),
            ...(args.endDate ? { lte: new Date(args.endDate) } : {}),
          },
        }
      : {}),
  };

  const [items, total] = await Promise.all([
    prisma.aiCallLog.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        user: {
          select: { email: true, username: true },
        },
      },
    }),
    prisma.aiCallLog.count({ where }),
  ]);

  return {
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize),
    items: items.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      userId: log.userId,
      email: log.user.email ?? "",
      username: log.user.username ?? "",
      operation: log.operation,
      status: log.status,
      creditsCharged: log.creditsCharged,
      tokensUsed: log.tokensUsed,
      cacheHitTokens: log.cacheHitTokens,
      cacheMissTokens: log.cacheMissTokens,
      costUsd: log.costUsd,
      durationMs: log.durationMs,
      errorMessage: log.errorMessage,
      requestId: log.requestId,
    })),
  };
};
