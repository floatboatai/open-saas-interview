import { HttpError, prisma } from "wasp/server";
import type {
  GetAiQuotaStatus,
  GetPaginatedAiUsageLogs,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../server/validation";
import { AI_ACTIONS } from "./constants";
import { getRateLimitSnapshot } from "./rateLimiter";
import { isUserSubscribed } from "./quotaService";
import type { AiQuotaStatus, AiUsageLogSummary } from "./types";

export const getAiQuotaStatus: GetAiQuotaStatus<void, AiQuotaStatus> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  const rateLimit = await getRateLimitSnapshot(
    context.user,
    AI_ACTIONS.GENERATE_GPT_RESPONSE,
  );

  return {
    credits: context.user.credits,
    isSubscribed: isUserSubscribed(context.user),
    rateLimitMax: rateLimit.max,
    rateLimitUsed: rateLimit.used,
    rateLimitRemaining: rateLimit.remaining,
    windowResetAt: rateLimit.windowResetAt,
  };
};

const getPaginatedAiUsageLogsInputSchema = z.object({
  skipPages: z.number().int().min(0).default(0),
  pageSize: z.number().int().min(1).max(100).default(20),
  filter: z
    .object({
      status: z.string().optional(),
      action: z.string().optional(),
      userEmailContains: z.string().optional(),
    })
    .optional(),
});

type GetPaginatedAiUsageLogsInput = z.infer<
  typeof getPaginatedAiUsageLogsInputSchema
>;

type PaginatedAiUsageLogs = {
  logs: AiUsageLogSummary[];
  totalPages: number;
  totalLogs: number;
};

export const getPaginatedAiUsageLogs: GetPaginatedAiUsageLogs<
  GetPaginatedAiUsageLogsInput,
  PaginatedAiUsageLogs
> = async (rawArgs, context) => {
  if (!context.user) {
    throw new HttpError(401);
  }

  if (!context.user.isAdmin) {
    throw new HttpError(403, "Only admins can view AI usage logs");
  }

  const { skipPages, pageSize, filter } = ensureArgsSchemaOrThrowHttpError(
    getPaginatedAiUsageLogsInputSchema,
    rawArgs,
  );

  const where = {
    ...(filter?.status ? { status: filter.status } : {}),
    ...(filter?.action ? { action: filter.action } : {}),
    ...(filter?.userEmailContains
      ? {
          user: {
            email: {
              contains: filter.userEmailContains,
              mode: "insensitive" as const,
            },
          },
        }
      : {}),
  };

  const [totalLogs, logs] = await prisma.$transaction([
    prisma.aiUsageLog.count({ where }),
    prisma.aiUsageLog.findMany({
      where,
      include: {
        user: {
          select: {
            email: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      skip: skipPages * pageSize,
      take: pageSize,
    }),
  ]);

  return {
    totalLogs,
    totalPages: Math.max(1, Math.ceil(totalLogs / pageSize)),
    logs: logs.map((log) => ({
      id: log.id,
      createdAt: log.createdAt,
      userId: log.userId,
      userEmail: log.user.email,
      action: log.action,
      status: log.status,
      tokensUsed: log.tokensUsed,
      creditsCost: log.creditsCost,
      latencyMs: log.latencyMs,
      errorMessage: log.errorMessage,
    })),
  };
};
