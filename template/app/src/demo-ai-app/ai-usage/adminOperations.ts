import type { Prisma } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import type { GetAdminAiUsage } from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import {
  AI_CALL_STATUSES,
  AI_USAGE_PERIODS,
  type AdminAiCallRow,
  type AdminAiUsageInput,
  type AdminAiUsageOutput,
  type AiCallStatus,
  type AiUsagePeriod,
} from "./adminTypes";

const adminAiUsageInputSchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(50).default(20),
  period: z.enum(AI_USAGE_PERIODS).default("TODAY"),
  status: z.enum(AI_CALL_STATUSES).optional(),
  operation: z.string().trim().min(1).max(80).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

type NormalizedAdminAiUsageInput = z.infer<typeof adminAiUsageInputSchema>;

export const getAdminAiUsage: GetAdminAiUsage<
  AdminAiUsageInput,
  AdminAiUsageOutput
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401, "Authentication is required");
  }
  if (!context.user.isAdmin) {
    throw new HttpError(403, "Administrator access is required");
  }

  const input = ensureArgsSchemaOrThrowHttpError(
    adminAiUsageInputSchema,
    rawArgs,
  );
  return loadAdminAiUsage(input);
};

export async function loadAdminAiUsage(
  input: NormalizedAdminAiUsageInput,
  now = new Date(),
): Promise<AdminAiUsageOutput> {
  const from = periodStart(input.period, now);
  const periodWhere: Prisma.AiCallWhereInput = {
    createdAt: { gte: from, lte: now },
  };
  const tableWhere: Prisma.AiCallWhereInput = {
    ...periodWhere,
    status: input.status,
    operation: input.operation,
    ...(input.search
      ? {
          OR: [
            containsInsensitive("id", input.search),
            containsInsensitive("requestId", input.search),
            containsInsensitive("providerRequestId", input.search),
            {
              user: {
                is: {
                  OR: [
                    containsInsensitive("email", input.search),
                    containsInsensitive("username", input.search),
                  ],
                },
              },
            },
          ],
        }
      : {}),
  };

  const [
    statusGroups,
    callTotals,
    budgetTotals,
    calls,
    totalItems,
    distinctOperations,
  ] = await Promise.all([
    prisma.aiCall.groupBy({
      by: ["status"],
      where: periodWhere,
      _count: { _all: true },
    }),
    prisma.aiCall.aggregate({
      where: periodWhere,
      _sum: { totalTokens: true },
      _avg: { latencyMs: true },
    }),
    prisma.aiBudget.aggregate({
      where: { periodStart: { gte: from, lte: now } },
      _count: true,
      _sum: {
        limitMicros: true,
        reservedMicros: true,
        spentMicros: true,
      },
    }),
    prisma.aiCall.findMany({
      where: tableWhere,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      select: {
        id: true,
        createdAt: true,
        updatedAt: true,
        providerStartedAt: true,
        leaseExpiresAt: true,
        completedAt: true,
        operation: true,
        requestId: true,
        status: true,
        creditReserved: true,
        creditCharged: true,
        providerAttemptId: true,
        pricingVersion: true,
        reservedCostMicros: true,
        actualCostMicros: true,
        costEstimated: true,
        costOverrunMicros: true,
        model: true,
        providerRequestId: true,
        providerResponseId: true,
        promptTokens: true,
        cachedPromptTokens: true,
        completionTokens: true,
        totalTokens: true,
        latencyMs: true,
        errorCode: true,
        user: { select: { id: true, email: true, username: true } },
      },
    }),
    prisma.aiCall.count({ where: tableWhere }),
    prisma.aiCall.findMany({
      where: periodWhere,
      distinct: ["operation"],
      orderBy: { operation: "asc" },
      select: { operation: true },
    }),
  ]);

  const statusCounts = new Map<AiCallStatus, number>(
    statusGroups.map((group) => [
      group.status as AiCallStatus,
      group._count._all,
    ]),
  );
  const succeededCalls = statusCounts.get("SUCCEEDED") ?? 0;
  const failedCalls = statusCounts.get("FAILED") ?? 0;
  const unknownCalls = statusCounts.get("OUTCOME_UNKNOWN") ?? 0;
  const activeCalls =
    (statusCounts.get("RESERVED") ?? 0) +
    (statusCounts.get("PROVIDER_STARTED") ?? 0);
  const totalCalls = [...statusCounts.values()].reduce(
    (total, count) => total + count,
    0,
  );
  const terminalCalls = succeededCalls + failedCalls + unknownCalls;

  return {
    generatedAt: now.toISOString(),
    period: {
      key: input.period,
      from: from.toISOString(),
      to: now.toISOString(),
    },
    summary: {
      totalCalls,
      succeededCalls,
      failedCalls,
      unknownCalls,
      activeCalls,
      successRate: terminalCalls === 0 ? 0 : succeededCalls / terminalCalls,
      totalTokens: callTotals._sum.totalTokens ?? 0,
      averageLatencyMs: callTotals._avg.latencyMs,
      budgetLimitMicros: budgetTotals._sum.limitMicros ?? 0,
      budgetReservedMicros: budgetTotals._sum.reservedMicros ?? 0,
      budgetSpentMicros: budgetTotals._sum.spentMicros ?? 0,
      budgetUserDays: budgetTotals._count,
    },
    calls: calls.map(toAdminCallRow),
    operations: distinctOperations.map(({ operation }) => operation),
    pagination: {
      page: input.page,
      pageSize: input.pageSize,
      totalItems,
      totalPages: Math.max(1, Math.ceil(totalItems / input.pageSize)),
    },
  };
}

export function periodStart(period: AiUsagePeriod, now: Date): Date {
  const dayOffset = period === "TODAY" ? 0 : period === "LAST_7_DAYS" ? 6 : 29;
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - dayOffset,
    ),
  );
}

function containsInsensitive<Field extends string>(
  field: Field,
  value: string,
) {
  return { [field]: { contains: value, mode: "insensitive" as const } };
}

function toAdminCallRow(call: {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  providerStartedAt: Date | null;
  leaseExpiresAt: Date;
  completedAt: Date | null;
  operation: string;
  requestId: string;
  status: string;
  creditReserved: boolean;
  creditCharged: boolean;
  providerAttemptId: string | null;
  pricingVersion: string;
  reservedCostMicros: number;
  actualCostMicros: number | null;
  costEstimated: boolean;
  costOverrunMicros: number;
  model: string | null;
  providerRequestId: string | null;
  providerResponseId: string | null;
  promptTokens: number | null;
  cachedPromptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  latencyMs: number | null;
  errorCode: string | null;
  user: { id: string; email: string | null; username: string | null };
}): AdminAiCallRow {
  return {
    ...call,
    status: call.status as AiCallStatus,
    createdAt: call.createdAt.toISOString(),
    updatedAt: call.updatedAt.toISOString(),
    providerStartedAt: call.providerStartedAt?.toISOString() ?? null,
    leaseExpiresAt: call.leaseExpiresAt.toISOString(),
    completedAt: call.completedAt?.toISOString() ?? null,
  };
}
