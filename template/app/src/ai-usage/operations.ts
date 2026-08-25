import type { AiUsageLog } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import type {
  GetAiUsageOverview,
  GetMyAiUsage,
  GetPaginatedAiUsageLogs,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import {
  buildCounterKey,
  getWindowEnd,
  getWindowStart,
  resolveUsagePolicy,
  type UsagePolicy,
} from "./policy";
import { prismaAiUsageStore } from "./prismaStore";

//#region User-facing

export interface MyAiUsage {
  tier: UsagePolicy["tier"];
  credits: number;
  /** null when the user is not metered in credits (i.e. a subscriber). */
  creditsPerCall: number;
  dailyCallQuota: number;
  dailyCallsUsed: number;
  dailySpendCapInMicroUsd: number;
  dailySpendInMicroUsd: number;
  /** ISO timestamp at which the daily counters reset. */
  quotaResetsAt: string;
}

/**
 * The user's own budget, so the UI can warn *before* a call is refused rather
 * than surfacing a 429 the user cannot interpret.
 */
export const getMyAiUsage: GetMyAiUsage<void, MyAiUsage> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  const { id: userId, credits } = context.user;
  const policy = resolveUsagePolicy(context.user);
  const now = new Date();
  const dayWindowStart = getWindowStart(now, "day");

  const counterKeyFor = (metric: "calls" | "spend") =>
    buildCounterKey({
      userId,
      operation: null,
      metric,
      window: "day",
      windowStart: dayWindowStart,
    });

  const [dailyCallsUsed, dailySpendInMicroUsd] = await Promise.all([
    prismaAiUsageStore.readCounter(counterKeyFor("calls")),
    prismaAiUsageStore.readCounter(counterKeyFor("spend")),
  ]);

  return {
    tier: policy.tier,
    credits,
    creditsPerCall: policy.creditsPerCall,
    dailyCallQuota: policy.dailyCallQuota,
    // Counters are decremented when a slot is released, so clamp at zero rather
    // than showing a negative "used" figure if bookkeeping ever drifts.
    dailyCallsUsed: Math.max(0, dailyCallsUsed),
    dailySpendCapInMicroUsd: policy.dailySpendCapInMicroUsd,
    dailySpendInMicroUsd: Math.max(0, dailySpendInMicroUsd),
    quotaResetsAt: getWindowEnd(now, "day").toISOString(),
  };
};

//#endregion

//#region Admin

function assertAdmin(user: { isAdmin: boolean } | undefined | null): void {
  if (!user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }
  if (!user.isAdmin) {
    throw new HttpError(
      403,
      "Only admins are allowed to perform this operation",
    );
  }
}

export interface AiUsageOverview {
  /** Start of the UTC day these figures cover. */
  since: string;
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  rejectedCalls: number;
  /** Calls served from cache instead of the provider. */
  replayedCalls: number;
  totalSpendInMicroUsd: number;
  totalTokens: number;
  creditsCharged: number;
  rejectionsByReason: { reason: string; count: number }[];
  topSpenders: {
    userId: string;
    email: string | null;
    spendInMicroUsd: number;
    calls: number;
  }[];
}

/**
 * Today's cost and abuse picture, aggregated in the database rather than in
 * Node: these are `GROUP BY` queries over an indexed `createdAt`, so the row
 * count stays on the server side even once the log is large.
 */
export const getAiUsageOverview: GetAiUsageOverview<
  void,
  AiUsageOverview
> = async (_args, context) => {
  assertAdmin(context.user);

  const since = getWindowStart(new Date(), "day");
  const where = { createdAt: { gte: since } };

  const [countsByStatus, totals, replayedCalls, rejectionGroups, spendByUser] =
    await Promise.all([
      prisma.aiUsageLog.groupBy({
        by: ["status"],
        where,
        _count: { _all: true },
      }),
      prisma.aiUsageLog.aggregate({
        where,
        _sum: {
          costInMicroUsd: true,
          promptTokens: true,
          completionTokens: true,
          creditsCharged: true,
        },
      }),
      prisma.aiUsageLog.count({
        where: { ...where, replayedFromAttemptId: { not: null } },
      }),
      prisma.aiUsageLog.groupBy({
        by: ["rejectionReason"],
        where: { ...where, status: "rejected" },
        _count: { _all: true },
      }),
      prisma.aiUsageLog.groupBy({
        by: ["userId"],
        where,
        _sum: { costInMicroUsd: true },
        _count: { _all: true },
        orderBy: { _sum: { costInMicroUsd: "desc" } },
        take: 5,
      }),
    ]);

  const countForStatus = (status: string) =>
    countsByStatus.find((group) => group.status === status)?._count._all ?? 0;

  // One extra query to put emails on the leaderboard; `groupBy` cannot join.
  const topSpenderUsers = await prisma.user.findMany({
    where: { id: { in: spendByUser.map((group) => group.userId) } },
    select: { id: true, email: true },
  });
  const emailByUserId = new Map(
    topSpenderUsers.map((user) => [user.id, user.email]),
  );

  return {
    since: since.toISOString(),
    totalCalls: countsByStatus.reduce(
      (sum, group) => sum + group._count._all,
      0,
    ),
    succeededCalls: countForStatus("succeeded"),
    failedCalls: countForStatus("failed"),
    rejectedCalls: countForStatus("rejected"),
    replayedCalls,
    totalSpendInMicroUsd: totals._sum.costInMicroUsd ?? 0,
    totalTokens:
      (totals._sum.promptTokens ?? 0) + (totals._sum.completionTokens ?? 0),
    creditsCharged: totals._sum.creditsCharged ?? 0,
    rejectionsByReason: rejectionGroups
      .map((group) => ({
        reason: group.rejectionReason ?? "unknown",
        count: group._count._all,
      }))
      .sort((left, right) => right.count - left.count),
    topSpenders: spendByUser.map((group) => ({
      userId: group.userId,
      email: emailByUserId.get(group.userId) ?? null,
      spendInMicroUsd: group._sum.costInMicroUsd ?? 0,
      calls: group._count._all,
    })),
  };
};

export type AiUsageLogRow = Pick<
  AiUsageLog,
  | "id"
  | "createdAt"
  | "userId"
  | "operation"
  | "status"
  | "rejectionReason"
  | "errorCode"
  | "model"
  | "promptTokens"
  | "completionTokens"
  | "costInMicroUsd"
  | "creditsCharged"
  | "latencyInMs"
  | "attempts"
  | "replayedFromAttemptId"
> & { userEmail: string | null };

const LOGS_PAGE_SIZE = 20;

const getPaginatedAiUsageLogsInputSchema = z.object({
  skipPages: z.number().int().min(0),
  filter: z
    .object({
      status: z.enum(["pending", "succeeded", "failed", "rejected"]).optional(),
      userId: z.string().nonempty().optional(),
    })
    .default({}),
});

type GetPaginatedAiUsageLogsInput = z.infer<
  typeof getPaginatedAiUsageLogsInputSchema
>;

export interface PaginatedAiUsageLogs {
  logs: AiUsageLogRow[];
  totalPages: number;
}

export const getPaginatedAiUsageLogs: GetPaginatedAiUsageLogs<
  GetPaginatedAiUsageLogsInput,
  PaginatedAiUsageLogs
> = async (rawArgs, context) => {
  assertAdmin(context.user);

  const {
    skipPages,
    filter: { status, userId },
  } = ensureArgsSchemaOrThrowHttpError(
    getPaginatedAiUsageLogsInputSchema,
    rawArgs,
  );

  const where = { status, userId };

  const [logs, totalLogs] = await prisma.$transaction([
    prisma.aiUsageLog.findMany({
      where,
      skip: skipPages * LOGS_PAGE_SIZE,
      take: LOGS_PAGE_SIZE,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        userId: true,
        operation: true,
        status: true,
        rejectionReason: true,
        errorCode: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        costInMicroUsd: true,
        creditsCharged: true,
        latencyInMs: true,
        attempts: true,
        replayedFromAttemptId: true,
        // `resultJson` is deliberately never selected: it holds model output for
        // a specific user and has no business being on an admin screen.
        user: { select: { email: true } },
      },
    }),
    prisma.aiUsageLog.count({ where }),
  ]);

  return {
    logs: logs.map(({ user, ...log }) => ({
      ...log,
      userEmail: user?.email ?? null,
    })),
    totalPages: Math.ceil(totalLogs / LOGS_PAGE_SIZE),
  };
};

//#endregion
