import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { APIConnectionTimeoutError } from "openai";
import type { Task } from "wasp/entities";
import { env, HttpError, prisma } from "wasp/server";

export const AI_OPERATION = "generate_schedule";
export const OPENAI_TIMEOUT_MS = env.AI_OPENAI_TIMEOUT_SECONDS * 1000;

const DUPLICATE_WINDOW_MS = env.AI_DUPLICATE_WINDOW_SECONDS * 1000;
const RATE_LIMIT_WINDOW_MS = env.AI_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000;
const RATE_LIMIT_MAX_ATTEMPTS = env.AI_RATE_LIMIT_MAX_ATTEMPTS;
const LOCK_TTL_MS = env.AI_LOCK_TTL_SECONDS * 1000;

if (LOCK_TTL_MS <= OPENAI_TIMEOUT_MS) {
  throw new Error(
    "AI_LOCK_TTL_SECONDS must be greater than AI_OPENAI_TIMEOUT_SECONDS.",
  );
}

const AI_LOG_STATUS = {
  started: "started",
  succeeded: "succeeded",
  failed: "failed",
  reused: "reused",
  rejectedNoCredits: "rejected_no_credits",
  rejectedRateLimited: "rejected_rate_limited",
  rejectedInProgress: "rejected_in_progress",
} as const;

type AiLogStatus = (typeof AI_LOG_STATUS)[keyof typeof AI_LOG_STATUS];

export type AiUsage = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
};

export function buildAiRequestHash({
  userId,
  hours,
  tasks,
}: {
  userId: string;
  hours: number;
  tasks: Task[];
}): string {
  const normalizedTasks = tasks
    .map(({ description, time, isDone }) => ({
      description,
      time,
      isDone,
    }))
    .sort((left, right) => {
      if (left.description !== right.description) {
        return left.description.localeCompare(right.description);
      }
      if (left.time !== right.time) {
        return left.time.localeCompare(right.time);
      }
      if (left.isDone !== right.isDone) {
        return Number(left.isDone) - Number(right.isDone);
      }
      return 0;
    });

  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        userId,
        hours,
        tasks: normalizedTasks,
      }),
    )
    .digest("hex");
}

export async function findRecentReusableAiResponse({
  userId,
  requestHash,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  operation?: string;
}) {
  const recentSuccessWindowStart = new Date(Date.now() - DUPLICATE_WINDOW_MS);

  return prisma.aiCallLog.findFirst({
    where: {
      userId,
      operation,
      requestHash,
      status: AI_LOG_STATUS.succeeded,
      createdAt: {
        gte: recentSuccessWindowStart,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });
}

export async function logReusedAiResponse({
  userId,
  requestHash,
  responsePayload,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  responsePayload: string;
  operation?: string;
}) {
  return createAiCallLog({
    userId,
    operation,
    requestHash,
    status: AI_LOG_STATUS.reused,
    responsePayload,
  });
}

export async function enforceAiRateLimit({
  userId,
  requestHash,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  operation?: string;
}) {
  const recentRateLimitWindowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const recentAttemptCount = await prisma.aiCallLog.count({
    where: {
      userId,
      operation,
      createdAt: {
        gte: recentRateLimitWindowStart,
      },
      status: {
        in: [
          AI_LOG_STATUS.started,
          AI_LOG_STATUS.succeeded,
          AI_LOG_STATUS.failed,
        ],
      },
    },
  });

  if (recentAttemptCount >= RATE_LIMIT_MAX_ATTEMPTS) {
    await createAiCallLog({
      userId,
      operation,
      requestHash,
      status: AI_LOG_STATUS.rejectedRateLimited,
      errorCode: "RATE_LIMITED",
      errorMessage: "AI rate limit exceeded. Please try again later.",
    });
    throw new HttpError(429, "AI rate limit exceeded. Please try again later.");
  }
}

export async function acquireAiOperationLock({
  userId,
  requestHash,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  operation?: string;
}) {
  const lockCreated = await tryCreateAiOperationLock({
    userId,
    requestHash,
    operation,
  });
  if (lockCreated) {
    return;
  }

  const existingLock = await prisma.aiOperationLock.findUnique({
    where: {
      userId_operation: {
        userId,
        operation,
      },
    },
  });

  if (existingLock && isLockExpired(existingLock.createdAt)) {
    await prisma.aiOperationLock.deleteMany({
      where: {
        id: existingLock.id,
        createdAt: existingLock.createdAt,
      },
    });

    const lockCreatedAfterCleanup = await tryCreateAiOperationLock({
      userId,
      requestHash,
      operation,
    });
    if (lockCreatedAfterCleanup) {
      return;
    }
  }

  await createAiCallLog({
    userId,
    operation,
    requestHash,
    status: AI_LOG_STATUS.rejectedInProgress,
    errorCode: "IN_PROGRESS",
    errorMessage: "An AI request is already in progress for this user.",
  });
  throw new HttpError(
    409,
    "An AI request is already in progress. Please wait for it to finish.",
  );
}

export async function releaseAiOperationLock({
  userId,
  requestHash,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  operation?: string;
}) {
  await prisma.aiOperationLock.deleteMany({
    where: {
      userId,
      operation,
      requestHash,
    },
  });
}

export async function chargeAiCreditOrThrow({
  userId,
  requestHash,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  operation?: string;
}) {
  const updateResult = await prisma.user.updateMany({
    where: {
      id: userId,
      credits: {
        gte: 1,
      },
    },
    data: {
      credits: {
        decrement: 1,
      },
    },
  });

  if (updateResult.count === 0) {
    await createAiCallLog({
      userId,
      operation,
      requestHash,
      status: AI_LOG_STATUS.rejectedNoCredits,
      errorCode: "NO_CREDITS",
      errorMessage: "User has no subscription and is out of credits",
    });
    throw new HttpError(402, "User has no subscription and is out of credits");
  }

  return 1;
}

export async function createStartedAiCallLog({
  userId,
  requestHash,
  creditsCharged,
  startedAt,
  operation = AI_OPERATION,
}: {
  userId: string;
  requestHash: string;
  creditsCharged: number;
  startedAt: Date;
  operation?: string;
}) {
  const startedLog = await createAiCallLog({
    userId,
    operation,
    requestHash,
    status: AI_LOG_STATUS.started,
    creditsCharged,
    startedAt,
  });

  return startedLog.id;
}

export function buildAiCallSuccessUpdate({
  logId,
  model,
  usage,
  responsePayload,
  durationMs,
}: {
  logId: string;
  model: string;
  usage: AiUsage;
  responsePayload: string;
  durationMs: number;
}) {
  return prisma.aiCallLog.update({
    where: {
      id: logId,
    },
    data: {
      status: AI_LOG_STATUS.succeeded,
      model,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      totalTokens: usage.totalTokens,
      estimatedCostUsd: estimateCostUsd(model, usage),
      responsePayload,
      completedAt: new Date(),
      durationMs,
    },
  });
}

export async function handleAiCallFailure({
  userId,
  startedLogId,
  creditCharged,
  durationMs,
  error,
}: {
  userId: string;
  startedLogId: string | null;
  creditCharged: number;
  durationMs: number;
  error: unknown;
}) {
  if (startedLogId && creditCharged > 0) {
    await prisma.$transaction([
      prisma.user.update({
        where: {
          id: userId,
        },
        data: {
          credits: {
            increment: creditCharged,
          },
        },
      }),
      prisma.aiCallLog.update({
        where: {
          id: startedLogId,
        },
        data: {
          status: AI_LOG_STATUS.failed,
          errorCode: getAiErrorCode(error),
          errorMessage: getAiErrorMessage(error),
          completedAt: new Date(),
          durationMs,
        },
      }),
    ]);
    return;
  }

  if (startedLogId) {
    await prisma.aiCallLog.update({
      where: {
        id: startedLogId,
      },
      data: {
        status: AI_LOG_STATUS.failed,
        errorCode: getAiErrorCode(error),
        errorMessage: getAiErrorMessage(error),
        completedAt: new Date(),
        durationMs,
      },
    });
    return;
  }

  if (creditCharged > 0) {
    await prisma.user.update({
      where: {
        id: userId,
      },
      data: {
        credits: {
          increment: creditCharged,
        },
      },
    });
  }
}

async function createAiCallLog({
  userId,
  operation,
  requestHash,
  status,
  creditsCharged = 0,
  model,
  promptTokens,
  completionTokens,
  totalTokens,
  estimatedCostUsd,
  errorCode,
  errorMessage,
  responsePayload,
  startedAt,
  completedAt,
  durationMs,
}: {
  userId: string;
  operation: string;
  requestHash: string;
  status: AiLogStatus;
  creditsCharged?: number;
  model?: string;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  estimatedCostUsd?: number | null;
  errorCode?: string;
  errorMessage?: string;
  responsePayload?: string;
  startedAt?: Date;
  completedAt?: Date;
  durationMs?: number;
}) {
  return prisma.aiCallLog.create({
    data: {
      userId,
      operation,
      requestHash,
      status,
      creditsCharged,
      model,
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      errorCode,
      errorMessage,
      responsePayload,
      startedAt,
      completedAt,
      durationMs,
    },
  });
}

async function tryCreateAiOperationLock({
  userId,
  requestHash,
  operation,
}: {
  userId: string;
  requestHash: string;
  operation: string;
}) {
  try {
    await prisma.aiOperationLock.create({
      data: {
        userId,
        operation,
        requestHash,
      },
    });
    return true;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return false;
    }

    throw error;
  }
}

function isLockExpired(createdAt: Date) {
  return createdAt.getTime() < Date.now() - LOCK_TTL_MS;
}

function estimateCostUsd(model: string, usage: AiUsage): number | null {
  if (
    usage.promptTokens === null ||
    usage.completionTokens === null ||
    usage.totalTokens === null
  ) {
    return null;
  }

  const modelRates: Record<string, { inputPer1K: number; outputPer1K: number }> =
    {
      "gpt-3.5-turbo": {
        inputPer1K: 0.0005,
        outputPer1K: 0.0015,
      },
    };
  const fallbackRates = modelRates["gpt-3.5-turbo"];
  const rates = modelRates[model] ?? fallbackRates;
  const estimatedCost =
    (usage.promptTokens / 1000) * rates.inputPer1K +
    (usage.completionTokens / 1000) * rates.outputPer1K;

  return Number(estimatedCost.toFixed(8));
}

function getAiErrorCode(error: unknown): string {
  if (error instanceof APIConnectionTimeoutError) {
    return "OPENAI_TIMEOUT";
  }

  if (error instanceof HttpError) {
    return `HTTP_${error.statusCode}`;
  }

  return "OPENAI_CALL_FAILED";
}

function getAiErrorMessage(error: unknown): string {
  if (error instanceof APIConnectionTimeoutError) {
    return "OpenAI request timed out. Please try again.";
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Unknown AI operation error";
}
