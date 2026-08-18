import { HttpError, prisma } from "wasp/server";
import type { GetAiUsageStats } from "wasp/server/operations";

export type AiUsageStatsOutput = {
  totals: {
    totalCalls: number;
    successfulCalls: number;
    failedCalls: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalEstimatedCostUsd: number;
  };
  callsByModel: { model: string; count: number; estimatedCostUsd: number }[];
  recentLogs: {
    id: string;
    createdAt: Date;
    model: string;
    status: string;
    promptTokens: number | null;
    completionTokens: number | null;
    estimatedCostUsd: number | null;
    latencyMs: number | null;
    errorMessage: string | null;
    userEmail: string | null;
  }[];
};

export const getAiUsageStats: GetAiUsageStats<
  void,
  AiUsageStatsOutput
> = async (_args, context) => {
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

  const [aggregate, byStatus, byModel, recentLogs] = await prisma.$transaction([
    context.entities.AiUsageLog.aggregate({
      _count: { _all: true },
      _sum: {
        promptTokens: true,
        completionTokens: true,
        estimatedCostUsd: true,
      },
    }),
    context.entities.AiUsageLog.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    context.entities.AiUsageLog.groupBy({
      by: ["model"],
      _count: { _all: true },
      _sum: { estimatedCostUsd: true },
    }),
    context.entities.AiUsageLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: { select: { email: true } } },
    }),
  ]);

  const successfulCalls =
    byStatus.find((row) => row.status === "success")?._count._all ?? 0;
  const failedCalls =
    byStatus.find((row) => row.status === "error")?._count._all ?? 0;

  return {
    totals: {
      totalCalls: aggregate._count._all,
      successfulCalls,
      failedCalls,
      totalPromptTokens: aggregate._sum.promptTokens ?? 0,
      totalCompletionTokens: aggregate._sum.completionTokens ?? 0,
      totalEstimatedCostUsd: aggregate._sum.estimatedCostUsd ?? 0,
    },
    callsByModel: byModel
      .map((row) => ({
        model: row.model,
        count: row._count._all,
        estimatedCostUsd: row._sum.estimatedCostUsd ?? 0,
      }))
      .sort((a, b) => b.estimatedCostUsd - a.estimatedCostUsd),
    recentLogs: recentLogs.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      model: log.model,
      status: log.status,
      promptTokens: log.promptTokens,
      completionTokens: log.completionTokens,
      estimatedCostUsd: log.estimatedCostUsd,
      latencyMs: log.latencyMs,
      errorMessage: log.errorMessage,
      userEmail: log.user.email,
    })),
  };
};
