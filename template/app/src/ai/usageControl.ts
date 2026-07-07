import { Prisma } from "@prisma/client";
import { createHash } from "node:crypto";
import { type User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  estimateOpenAiChatCompletionCostCents,
  type AiTokenUsage,
} from "./cost";
import { getAiRateLimitPolicy } from "./usagePolicyConfig";
import { isAiRateLimitExceeded } from "./usagePolicy";

export const AI_OPERATION_GENERATE_SCHEDULE = "generateGptResponse";
export const AI_OPERATION_OPTIMIZE_PROMPT = "optimizePrompt";
export const AI_OPERATION_GENERATE_HTML_ANIMATION = "generateHtmlAnimation";

export const AI_USAGE_STATUS = {
  Pending: "pending",
  Succeeded: "succeeded",
  Failed: "failed",
  RateLimited: "rate_limited",
  InsufficientCredits: "insufficient_credits",
} as const;

export type AiUsageStatus =
  (typeof AI_USAGE_STATUS)[keyof typeof AI_USAGE_STATUS];

export function createAiRequestHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

type BeginAiUsageArgs = {
  user: User;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  isUserSubscribed: boolean;
};

type BeginAiUsageResult =
  | {
      kind: "started";
      logId: string;
      shouldRefundCredit: boolean;
    }
  | {
      kind: "alreadySucceeded";
      responseContent?: string;
      resultPayload?: string;
    };

type StartedUsage =
  | {
      kind: "started";
      logId: string;
      shouldRefundCredit: boolean;
    }
  | {
      kind: "rateLimited";
      maxRequests: number;
      windowMs: number;
    }
  | {
      kind: "insufficientCredits";
    };

export async function beginAiUsage({
  user,
  operation,
  idempotencyKey,
  requestHash,
  isUserSubscribed,
}: BeginAiUsageArgs): Promise<BeginAiUsageResult> {
  const existingLog = await findExistingUsageLog({
    userId: user.id,
    operation,
    idempotencyKey,
  });

  if (existingLog) {
    return resolveExistingUsageLog({ existingLog, requestHash });
  }

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const startedUsage = await prisma.$transaction(
        async (tx): Promise<StartedUsage> => {
          const policy = getAiRateLimitPolicy(isUserSubscribed);
          const windowStart = new Date(Date.now() - policy.windowMs);
          const requestCount = await tx.aiUsageLog.count({
            where: {
              userId: user.id,
              operation,
              createdAt: {
                gte: windowStart,
              },
              status: {
                in: [
                  AI_USAGE_STATUS.Pending,
                  AI_USAGE_STATUS.Succeeded,
                  AI_USAGE_STATUS.Failed,
                ],
              },
            },
          });

          if (isAiRateLimitExceeded({ requestCount, policy })) {
            await tx.aiUsageLog.create({
              data: {
                user: { connect: { id: user.id } },
                operation,
                status: AI_USAGE_STATUS.RateLimited,
                idempotencyKey,
                requestHash,
                errorMessage: `AI generation is limited to ${policy.maxRequests} requests per ${policy.windowMs / 1000} seconds.`,
              },
            });

            return {
              kind: "rateLimited",
              maxRequests: policy.maxRequests,
              windowMs: policy.windowMs,
            };
          }

          let shouldRefundCredit = false;

          if (!isUserSubscribed) {
            const creditReservation = await tx.user.updateMany({
              where: {
                id: user.id,
                credits: {
                  gt: 0,
                },
              },
              data: {
                credits: {
                  decrement: 1,
                },
              },
            });

            if (creditReservation.count === 0) {
              await tx.aiUsageLog.create({
                data: {
                  user: { connect: { id: user.id } },
                  operation,
                  status: AI_USAGE_STATUS.InsufficientCredits,
                  idempotencyKey,
                  requestHash,
                  errorMessage:
                    "User has no subscription and is out of credits.",
                },
              });

              return {
                kind: "insufficientCredits",
              };
            }

            shouldRefundCredit = true;
          }

          const usageLog = await tx.aiUsageLog.create({
            data: {
              user: { connect: { id: user.id } },
              operation,
              status: AI_USAGE_STATUS.Pending,
              idempotencyKey,
              requestHash,
            },
          });

          return {
            kind: "started",
            logId: usageLog.id,
            shouldRefundCredit,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        },
      );

      if (startedUsage.kind === "rateLimited") {
        throw new HttpError(
          429,
          "Too many AI generation requests. Please wait and try again.",
        );
      }

      if (startedUsage.kind === "insufficientCredits") {
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
      }

      return startedUsage;
    } catch (error) {
      if (
        isPrismaTransactionWriteConflictError(error) &&
        attempt < maxAttempts
      ) {
        continue;
      }

      if (isPrismaUniqueConstraintError(error)) {
        const existingLogAfterRace = await findExistingUsageLog({
          userId: user.id,
          operation,
          idempotencyKey,
        });
        if (existingLogAfterRace) {
          return resolveExistingUsageLog({
            existingLog: existingLogAfterRace,
            requestHash,
          });
        }
      }

      throw error;
    }
  }

  throw new HttpError(500, "Unable to start AI usage log");
}

export function buildAiUsageSuccessData({
  model,
  tokenUsage,
  gptResponseId,
  resultPayload,
}: {
  model: string;
  tokenUsage: AiTokenUsage;
  gptResponseId?: string;
  resultPayload?: string;
}) {
  return {
    status: AI_USAGE_STATUS.Succeeded,
    model,
    promptTokens: tokenUsage.promptTokens,
    completionTokens: tokenUsage.completionTokens,
    totalTokens: tokenUsage.totalTokens,
    estimatedCostCents: estimateOpenAiChatCompletionCostCents({
      model,
      ...tokenUsage,
    }),
    ...(gptResponseId
      ? { gptResponse: { connect: { id: gptResponseId } } }
      : {}),
    ...(resultPayload ? { resultPayload } : {}),
    errorMessage: null,
  };
}

export async function failAiUsage({
  logId,
  userId,
  shouldRefundCredit,
  errorMessage,
}: {
  logId: string;
  userId: string;
  shouldRefundCredit: boolean;
  errorMessage: string;
}) {
  await prisma.$transaction(async (tx) => {
    if (shouldRefundCredit) {
      await tx.user.update({
        where: {
          id: userId,
        },
        data: {
          credits: {
            increment: 1,
          },
        },
      });
    }

    await tx.aiUsageLog.update({
      where: {
        id: logId,
      },
      data: {
        status: AI_USAGE_STATUS.Failed,
        errorMessage,
      },
    });
  });
}

function findExistingUsageLog({
  userId,
  operation,
  idempotencyKey,
}: {
  userId: string;
  operation: string;
  idempotencyKey: string;
}) {
  return prisma.aiUsageLog.findUnique({
    where: {
      userId_operation_idempotencyKey: {
        userId,
        operation,
        idempotencyKey,
      },
    },
    include: {
      gptResponse: true,
    },
  });
}

function resolveExistingUsageLog({
  existingLog,
  requestHash,
}: {
  existingLog: Awaited<ReturnType<typeof findExistingUsageLog>>;
  requestHash: string;
}): BeginAiUsageResult {
  if (!existingLog) {
    throw new HttpError(500, "Unable to resolve AI usage log");
  }

  if (existingLog.requestHash !== requestHash) {
    throw new HttpError(
      409,
      "This request id was already used for a different AI request.",
    );
  }

  switch (existingLog.status) {
    case AI_USAGE_STATUS.Succeeded:
      if (existingLog.gptResponse) {
        return {
          kind: "alreadySucceeded",
          responseContent: existingLog.gptResponse.content,
        };
      }
      if (existingLog.resultPayload) {
        return {
          kind: "alreadySucceeded",
          resultPayload: existingLog.resultPayload,
        };
      }
      throw new HttpError(500, "AI usage log is missing its cached result.");
    case AI_USAGE_STATUS.Pending:
      throw new HttpError(
        409,
        "This AI generation request is already running.",
      );
    case AI_USAGE_STATUS.RateLimited:
      throw new HttpError(
        429,
        "Too many AI generation requests. Please wait and try again.",
      );
    case AI_USAGE_STATUS.InsufficientCredits:
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    case AI_USAGE_STATUS.Failed:
      throw new HttpError(
        409,
        "This AI generation request already failed. Please try again.",
      );
    default:
      throw new HttpError(500, "Unknown AI usage state.");
  }
}

function isPrismaUniqueConstraintError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

function isPrismaTransactionWriteConflictError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2034"
  );
}
