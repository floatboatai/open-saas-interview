import { HttpError, prisma } from "wasp/server";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { AI_CALL_STATUS } from "./usagePolicy";
import {
  type AiUsageBreakdownInput,
  buildAiUsageCreatedAtWhere,
  buildAiUsageSummary,
} from "./usageSummary";

type AdminContext = {
  user?: {
    isAdmin: boolean;
  } | null;
};

const getAiUsageSummaryInputSchema = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .optional()
  .default({});

export const getAiUsageSummary = async (
  rawArgs: unknown,
  context: AdminContext,
) => {
  assertAdmin(context);

  const args = ensureArgsSchemaOrThrowHttpError(
    getAiUsageSummaryInputSchema,
    rawArgs,
  );
  const createdAtWhere = buildAiUsageCreatedAtWhere(args);

  const [
    totalCalls,
    succeededCalls,
    failedCalls,
    rateLimitedCalls,
    insufficientCreditCalls,
    pendingCalls,
    costAndTokenAggregate,
    durationAggregate,
    byOperation,
    byProvider,
    byModel,
  ] = await prisma.$transaction([
    prisma.aiCallLedger.count({ where: createdAtWhere }),
    prisma.aiCallLedger.count({
      where: { ...createdAtWhere, status: AI_CALL_STATUS.Succeeded },
    }),
    prisma.aiCallLedger.count({
      where: { ...createdAtWhere, status: AI_CALL_STATUS.Failed },
    }),
    prisma.aiCallLedger.count({
      where: { ...createdAtWhere, status: AI_CALL_STATUS.RateLimited },
    }),
    prisma.aiCallLedger.count({
      where: { ...createdAtWhere, status: AI_CALL_STATUS.InsufficientCredits },
    }),
    prisma.aiCallLedger.count({
      where: { ...createdAtWhere, status: AI_CALL_STATUS.Pending },
    }),
    prisma.aiCallLedger.aggregate({
      _sum: {
        estimatedCostCents: true,
        totalTokens: true,
      },
      where: {
        ...createdAtWhere,
        status: AI_CALL_STATUS.Succeeded,
      },
    }),
    prisma.aiCallLedger.aggregate({
      _avg: {
        durationMs: true,
      },
      where: {
        ...createdAtWhere,
        status: AI_CALL_STATUS.Succeeded,
      },
    }),
    prisma.aiCallLedger.groupBy({
      by: ["operation"],
      _count: {
        _all: true,
      },
      _sum: {
        estimatedCostCents: true,
        totalTokens: true,
      },
      _avg: {
        durationMs: true,
      },
      where: createdAtWhere,
    }),
    prisma.aiCallLedger.groupBy({
      by: ["provider"],
      _count: {
        _all: true,
      },
      _sum: {
        estimatedCostCents: true,
        totalTokens: true,
      },
      _avg: {
        durationMs: true,
      },
      where: createdAtWhere,
    }),
    prisma.aiCallLedger.groupBy({
      by: ["model"],
      _count: {
        _all: true,
      },
      _sum: {
        estimatedCostCents: true,
        totalTokens: true,
      },
      _avg: {
        durationMs: true,
      },
      where: createdAtWhere,
    }),
  ]);

  return buildAiUsageSummary({
    totalCalls,
    succeededCalls,
    failedCalls,
    rateLimitedCalls,
    insufficientCreditCalls,
    pendingCalls,
    totalEstimatedCostCents:
      costAndTokenAggregate._sum.estimatedCostCents ?? null,
    totalTokens: costAndTokenAggregate._sum.totalTokens ?? null,
    averageDurationMs: durationAggregate._avg.durationMs ?? null,
    byOperation: byOperation.map((item) => mapBreakdown(item.operation, item)),
    byProvider: byProvider.map((item) => mapBreakdown(item.provider, item)),
    byModel: byModel.map((item) => mapBreakdown(item.model, item)),
  });
};

function assertAdmin(context: AdminContext) {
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
}

function mapBreakdown(
  key: string | null,
  item: {
    _count: {
      _all: number;
    };
    _sum: {
      estimatedCostCents: number | null;
      totalTokens: number | null;
    };
    _avg: {
      durationMs: number | null;
    };
  },
): AiUsageBreakdownInput {
  return {
    key,
    totalCalls: item._count._all,
    totalEstimatedCostCents: item._sum.estimatedCostCents,
    totalTokens: item._sum.totalTokens,
    averageDurationMs: item._avg.durationMs,
  };
}
