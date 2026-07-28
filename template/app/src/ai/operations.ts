import { HttpError, prisma } from "wasp/server";
import type {
  GetAIUsageLogs,
  GetAIUsageStats,
  GetUserAIUsage,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";

export interface AIUsageStats {
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  throttledCalls: number;
  totalCost: number;
  averageDuration: number;
  topOperations: Array<{ operation: string; count: number }>;
  dailyBreakdown: Array<{ date: string; count: number; cost: number }>;
}

export interface UserAIUsage {
  userId: string;
  email: string;
  username: string;
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  totalCost: number;
  averageDuration: number;
}

const getAIUsageStatsArgsSchema = z.object({
  days: z.number().optional().default(30),
});

type GetAIUsageStatsInput = z.infer<typeof getAIUsageStatsArgsSchema>;

export const getAIUsageStats: GetAIUsageStats<
  GetAIUsageStatsInput,
  AIUsageStats
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Only authenticated users are allowed");
  }

  if (!context.user.isAdmin) {
    throw new HttpError(403, "Only admins are allowed");
  }

  const { days } = ensureArgsSchemaOrThrowHttpError(
    getAIUsageStatsArgsSchema,
    rawArgs,
  );

  const dateThreshold = new Date();
  dateThreshold.setDate(dateThreshold.getDate() - days);

  const [stats, topOps, dailyData] = await Promise.all([
    prisma.aIUsageLog.aggregate({
      where: { createdAt: { gte: dateThreshold } },
      _count: { _all: true },
      _sum: { cost: true },
      _avg: { duration: true },
    }),
    prisma.aIUsageLog.groupBy({
      where: { createdAt: { gte: dateThreshold } },
      by: ["operation"],
      _count: { _all: true },
      orderBy: { _count: { _all: "desc" } },
      take: 5,
    }),
    prisma.aIUsageLog.groupBy({
      where: { createdAt: { gte: dateThreshold } },
      by: [{ date: { day: "numeric", month: "numeric", year: "numeric" } }],
      _count: { _all: true },
      _sum: { cost: true },
      orderBy: { date: { year: "asc", month: "asc", day: "asc" } },
    }),
  ]);

  const statusCounts = await prisma.aIUsageLog.groupBy({
    where: { createdAt: { gte: dateThreshold } },
    by: ["status"],
    _count: { _all: true },
  });

  const statusMap = new Map(statusCounts.map((s) => [s.status, s._count._all]));

  return {
    totalCalls: stats._count._all,
    successfulCalls: statusMap.get("success") || 0,
    failedCalls: statusMap.get("failed") || 0,
    throttledCalls: statusMap.get("throttled") || 0,
    totalCost: stats._sum.cost || 0,
    averageDuration: stats._avg.duration || 0,
    topOperations: topOps.map((op) => ({
      operation: op.operation,
      count: op._count._all,
    })),
    dailyBreakdown: dailyData.map((d) => ({
      date: `${d.date.year}-${String(d.date.month).padStart(2, "0")}-${String(d.date.day).padStart(2, "0")}`,
      count: d._count._all,
      cost: d._sum.cost || 0,
    })),
  };
};

const getUserAIUsageArgsSchema = z.object({
  days: z.number().optional().default(30),
  limit: z.number().optional().default(50),
});

type GetUserAIUsageInput = z.infer<typeof getUserAIUsageArgsSchema>;

export const getUserAIUsage: GetUserAIUsage<
  GetUserAIUsageInput,
  UserAIUsage[]
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Only authenticated users are allowed");
  }

  if (!context.user.isAdmin) {
    throw new HttpError(403, "Only admins are allowed");
  }

  const { days, limit } = ensureArgsSchemaOrThrowHttpError(
    getUserAIUsageArgsSchema,
    rawArgs,
  );

  const dateThreshold = new Date();
  dateThreshold.setDate(dateThreshold.getDate() - days);

  const usageByUser = await prisma.aIUsageLog.groupBy({
    where: { createdAt: { gte: dateThreshold } },
    by: ["userId"],
    _count: { _all: true },
    _sum: { cost: true },
    _avg: { duration: true },
    orderBy: { _count: { _all: "desc" } },
    take: limit,
  });

  const userIds = usageByUser.map((u) => u.userId);
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, email: true, username: true },
  });

  const userMap = new Map(users.map((u) => [u.id, u]));

  return usageByUser.map((u) => {
    const user = userMap.get(u.userId);
    return {
      userId: u.userId,
      email: user?.email || "N/A",
      username: user?.username || "N/A",
      totalCalls: u._count._all,
      successfulCalls: 0,
      failedCalls: 0,
      totalCost: u._sum.cost || 0,
      averageDuration: u._avg.duration || 0,
    };
  });
};

const getAIUsageLogsArgsSchema = z.object({
  userId: z.string().optional(),
  operation: z.string().optional(),
  status: z.string().optional(),
  page: z.number().optional().default(1),
  pageSize: z.number().optional().default(20),
});

type GetAIUsageLogsInput = z.infer<typeof getAIUsageLogsArgsSchema>;

export interface GetAIUsageLogsOutput {
  logs: Array<{
    id: string;
    createdAt: Date;
    operation: string;
    status: string;
    inputTokens: number | null;
    outputTokens: number | null;
    cost: number | null;
    duration: number | null;
    errorMessage: string | null;
    userId: string;
    userEmail: string;
  }>;
  totalPages: number;
}

export const getAIUsageLogs: GetAIUsageLogs<
  GetAIUsageLogsInput,
  GetAIUsageLogsOutput
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Only authenticated users are allowed");
  }

  if (!context.user.isAdmin) {
    throw new HttpError(403, "Only admins are allowed");
  }

  const { userId, operation, status, page, pageSize } =
    ensureArgsSchemaOrThrowHttpError(getAIUsageLogsArgsSchema, rawArgs);

  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (userId) where.userId = userId;
  if (operation) where.operation = operation;
  if (status) where.status = status;

  const [logs, total] = await Promise.all([
    prisma.aIUsageLog.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: { user: { select: { email: true } } },
    }),
    prisma.aIUsageLog.count({ where }),
  ]);

  return {
    logs: logs.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      operation: log.operation,
      status: log.status,
      inputTokens: log.inputTokens,
      outputTokens: log.outputTokens,
      cost: log.cost,
      duration: log.duration,
      errorMessage: log.errorMessage,
      userId: log.userId,
      userEmail: log.user?.email || "N/A",
    })),
    totalPages: Math.ceil(total / pageSize),
  };
};
