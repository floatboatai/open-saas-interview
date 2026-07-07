import { type Prisma } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import {
  type GetAiUsageLogs,
  type GetAiUsageSummary,
} from "wasp/server/operations";
import * as z from "zod";
import { AI_USAGE_STATUS } from "./usageControl";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";

function assertAdmin(context: { user?: { isAdmin: boolean } | null }) {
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

const getAiUsageLogsInputSchema = z.object({
  skipPages: z.number(),
  filter: z.object({
    operation: z.string().optional(),
    status: z.string().optional(),
    emailContains: z.string().optional(),
  }),
});

type GetAiUsageLogsInput = z.infer<typeof getAiUsageLogsInputSchema>;

type AiUsageLogListItem = {
  id: string;
  createdAt: Date;
  operation: string;
  status: string;
  model: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  estimatedCostCents: number | null;
  errorMessage: string | null;
  user: {
    id: string;
    email: string | null;
    username: string | null;
  };
};

type GetAiUsageLogsOutput = {
  logs: AiUsageLogListItem[];
  totalPages: number;
};

export const getAiUsageLogs: GetAiUsageLogs<
  GetAiUsageLogsInput,
  GetAiUsageLogsOutput
> = async (rawArgs, context) => {
  assertAdmin(context);

  const {
    skipPages,
    filter: { operation, status, emailContains },
  } = ensureArgsSchemaOrThrowHttpError(getAiUsageLogsInputSchema, rawArgs);

  const pageSize = 15;

  const where: Prisma.AiUsageLogWhereInput = {
    ...(operation && { operation }),
    ...(status && { status }),
    ...(emailContains && {
      user: {
        email: {
          contains: emailContains,
          mode: "insensitive",
        },
      },
    }),
  };

  const [logs, totalLogs] = await prisma.$transaction([
    prisma.aiUsageLog.findMany({
      skip: skipPages * pageSize,
      take: pageSize,
      where,
      orderBy: {
        createdAt: "desc",
      },
      select: {
        id: true,
        createdAt: true,
        operation: true,
        status: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        totalTokens: true,
        estimatedCostCents: true,
        errorMessage: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
          },
        },
      },
    }),
    prisma.aiUsageLog.count({ where }),
  ]);

  return {
    logs,
    totalPages: Math.ceil(totalLogs / pageSize),
  };
};

type GetAiUsageSummaryOutput = {
  totalCalls: number;
  succeededCalls: number;
  failedCalls: number;
  rateLimitedCalls: number;
  pendingCalls: number;
  totalEstimatedCostCents: number;
  totalTokens: number;
};

export const getAiUsageSummary: GetAiUsageSummary<
  void,
  GetAiUsageSummaryOutput
> = async (_args, context) => {
  assertAdmin(context);

  const [
    totalCalls,
    succeededCalls,
    failedCalls,
    rateLimitedCalls,
    pendingCalls,
    costAggregate,
    tokenAggregate,
  ] = await prisma.$transaction([
    context.entities.AiUsageLog.count(),
    context.entities.AiUsageLog.count({
      where: { status: AI_USAGE_STATUS.Succeeded },
    }),
    context.entities.AiUsageLog.count({
      where: { status: AI_USAGE_STATUS.Failed },
    }),
    context.entities.AiUsageLog.count({
      where: { status: AI_USAGE_STATUS.RateLimited },
    }),
    context.entities.AiUsageLog.count({
      where: { status: AI_USAGE_STATUS.Pending },
    }),
    context.entities.AiUsageLog.aggregate({
      _sum: {
        estimatedCostCents: true,
      },
      where: {
        status: AI_USAGE_STATUS.Succeeded,
      },
    }),
    context.entities.AiUsageLog.aggregate({
      _sum: {
        totalTokens: true,
      },
      where: {
        status: AI_USAGE_STATUS.Succeeded,
      },
    }),
  ]);

  return {
    totalCalls,
    succeededCalls,
    failedCalls,
    rateLimitedCalls,
    pendingCalls,
    totalEstimatedCostCents: costAggregate._sum.estimatedCostCents ?? 0,
    totalTokens: tokenAggregate._sum.totalTokens ?? 0,
  };
};
