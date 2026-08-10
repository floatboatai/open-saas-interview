import { HttpError } from "wasp/server";
import type {
  GetAIUsageLogs,
  GetAIUsageStats,
} from "wasp/server/operations";

type StatsOutput = {
  totalCalls: number;
  rateLimited: number;
  errors: number;
  estimatedCost: number;
  activeUsers: number;
  totalTokens: number;
};

type LogEntry = {
  id: string;
  createdAt: string;
  userEmail: string | null;
  operation: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  estimatedCost: number;
  status: string;
};

type LogsOutput = {
  logs: LogEntry[];
  total: number;
};

export const getAIUsageStats: GetAIUsageStats<void, StatsOutput> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [allToday, costAgg, activeUsers] = await Promise.all([
    context.entities.AIAuditLog.findMany({
      where: { createdAt: { gte: todayStart } },
      select: { status: true },
    }),
    context.entities.AIAuditLog.findMany({
      where: { createdAt: { gte: todayStart } },
      select: {
        estimatedCost: true,
        promptTokens: true,
        completionTokens: true,
      },
    }),
    context.entities.AIAuditLog.findMany({
      where: { createdAt: { gte: todayStart } },
      select: { userId: true },
      distinct: ["userId"],
    }),
  ]);

  const rateLimited = allToday.filter(
    (c) => c.status === "rate_limited",
  ).length;
  const errors = allToday.filter((c) => c.status === "error").length;
  const totalCost = costAgg.reduce(
    (sum, c) => sum + (c.estimatedCost || 0),
    0,
  );
  const totalTokens = costAgg.reduce(
    (sum, c) =>
      sum + (c.promptTokens || 0) + (c.completionTokens || 0),
    0,
  );

  return {
    totalCalls: allToday.length,
    rateLimited,
    errors,
    estimatedCost: Math.round(totalCost * 10000) / 10000,
    activeUsers: activeUsers.length,
    totalTokens,
  };
};

export const getAIUsageLogs: GetAIUsageLogs<
  { page: number; pageSize: number },
  LogsOutput
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const page = rawArgs.page || 1;
  const pageSize = rawArgs.pageSize || 20;
  const skip = (page - 1) * pageSize;

  const [logs, total] = await Promise.all([
    context.entities.AIAuditLog.findMany({
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: { user: { select: { email: true } } },
    }),
    context.entities.AIAuditLog.count(),
  ]);

  const mappedLogs: LogEntry[] = logs.map((log) => ({
    id: log.id,
    createdAt: log.createdAt.toISOString(),
    userEmail: log.user?.email || null,
    operation: log.operation,
    model: log.model || "",
    promptTokens: log.promptTokens ?? 0,
    completionTokens: log.completionTokens ?? 0,
    estimatedCost: log.estimatedCost ?? 0,
    status: log.status,
  }));

  return { logs: mappedLogs, total };
};
