import { createHash } from "crypto";
import type { Prisma } from "@prisma/client";
import { HttpError, prisma } from "wasp/server";
import {
  AI_USAGE_STATUS,
  IDEMPOTENCY_TTL_MS,
  type AiAction,
} from "./constants";
import {
  assertUserHasQuota,
  getCreditsCost,
  isUserSubscribed,
} from "./quotaService";
import { consumeRateLimit, getRateLimitSnapshot } from "./rateLimiter";
import type { AiGuardExecuteResult, AiGuardOptions } from "./types";

type TransactionClient = Prisma.TransactionClient;

function hashInput(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function findCachedSuccess<T>(
  userId: string,
  idempotencyKey: string,
): Promise<T | null> {
  const cutoff = new Date(Date.now() - IDEMPOTENCY_TTL_MS);

  const existingLog = await prisma.aiUsageLog.findFirst({
    where: {
      userId,
      idempotencyKey,
      status: AI_USAGE_STATUS.SUCCESS,
      createdAt: {
        gte: cutoff,
      },
    },
    orderBy: {
      createdAt: "desc",
    },
  });

  if (!existingLog?.responsePayload) {
    return null;
  }

  return JSON.parse(existingLog.responsePayload) as T;
}

async function reserveIdempotencySlot(args: {
  userId: string;
  action: AiAction;
  idempotencyKey: string;
  inputHash: string;
  requestMeta?: Record<string, unknown>;
}): Promise<string> {
  const existingLog = await prisma.aiUsageLog.findUnique({
    where: {
      userId_idempotencyKey: {
        userId: args.userId,
        idempotencyKey: args.idempotencyKey,
      },
    },
  });

  if (existingLog?.status === AI_USAGE_STATUS.SUCCESS) {
    throw new Error("IDEMPOTENCY_ALREADY_SUCCEEDED");
  }

  if (existingLog?.status === AI_USAGE_STATUS.PENDING) {
    throw new HttpError(
      409,
      "An identical AI request is already in progress. Please wait.",
    );
  }

  if (existingLog) {
    const updated = await prisma.aiUsageLog.update({
      where: { id: existingLog.id },
      data: {
        action: args.action,
        status: AI_USAGE_STATUS.PENDING,
        inputHash: args.inputHash,
        requestMeta: args.requestMeta,
        tokensUsed: null,
        creditsCost: 0,
        latencyMs: null,
        errorMessage: null,
        responsePayload: null,
      },
    });
    return updated.id;
  }

  const created = await prisma.aiUsageLog.create({
    data: {
      userId: args.userId,
      action: args.action,
      status: AI_USAGE_STATUS.PENDING,
      idempotencyKey: args.idempotencyKey,
      inputHash: args.inputHash,
      requestMeta: args.requestMeta,
    },
  });

  return created.id;
}

async function createUsageLog(args: {
  userId: string;
  action: AiAction;
  status: string;
  idempotencyKey?: string;
  inputHash?: string;
  tokensUsed?: number;
  creditsCost?: number;
  latencyMs?: number;
  errorMessage?: string;
  responsePayload?: string;
  requestMeta?: Record<string, unknown>;
}) {
  return prisma.aiUsageLog.create({
    data: {
      userId: args.userId,
      action: args.action,
      status: args.status,
      idempotencyKey: args.idempotencyKey,
      inputHash: args.inputHash,
      tokensUsed: args.tokensUsed,
      creditsCost: args.creditsCost ?? 0,
      latencyMs: args.latencyMs,
      errorMessage: args.errorMessage,
      responsePayload: args.responsePayload,
      requestMeta: args.requestMeta,
    },
  });
}

export async function withAiGuard<T>({
  options,
  rawInput,
  execute,
  afterSuccess,
}: {
  options: AiGuardOptions;
  rawInput: unknown;
  execute: () => Promise<AiGuardExecuteResult<T>>;
  afterSuccess?: (tx: TransactionClient, result: T) => Promise<void>;
}): Promise<T> {
  const { user, action, idempotencyKey, requestMeta } = options;

  if (idempotencyKey) {
    const cached = await findCachedSuccess<T>(user.id, idempotencyKey);
    if (cached !== null) {
      return cached;
    }
  }

  const rateLimitBefore = await getRateLimitSnapshot(user, action);
  if (rateLimitBefore.remaining <= 0) {
    await createUsageLog({
      userId: user.id,
      action,
      status: AI_USAGE_STATUS.RATE_LIMITED,
      idempotencyKey,
      requestMeta,
      errorMessage: `Rate limit exceeded (${rateLimitBefore.max}/minute)`,
    });
    throw new HttpError(
      429,
      `Rate limit exceeded. Try again after ${rateLimitBefore.windowResetAt.toISOString()}`,
    );
  }

  try {
    assertUserHasQuota(user);
  } catch (error) {
    await createUsageLog({
      userId: user.id,
      action,
      status: AI_USAGE_STATUS.QUOTA_EXCEEDED,
      idempotencyKey,
      requestMeta,
      errorMessage:
        error instanceof Error ? error.message : "Quota exceeded",
    });
    throw new HttpError(
      402,
      "User has no subscription and is out of credits",
    );
  }

  const inputHash = hashInput(rawInput);
  let pendingLogId: string | undefined;

  if (idempotencyKey) {
    try {
      pendingLogId = await reserveIdempotencySlot({
        userId: user.id,
        action,
        idempotencyKey,
        inputHash,
        requestMeta,
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "IDEMPOTENCY_ALREADY_SUCCEEDED"
      ) {
        const cached = await findCachedSuccess<T>(user.id, idempotencyKey);
        if (cached !== null) {
          return cached;
        }
      }

      throw error;
    }
  }

  await consumeRateLimit(user, action);

  const startedAt = Date.now();

  try {
    const { result, tokensUsed, creditsCost = getCreditsCost(user) } =
      await execute();
    const latencyMs = Date.now() - startedAt;
    const responsePayload = JSON.stringify(result);

    await prisma.$transaction(async (tx) => {
      if (!isUserSubscribed(user) && creditsCost > 0) {
        await tx.user.update({
          where: { id: user.id },
          data: {
            credits: {
              decrement: creditsCost,
            },
          },
        });
      }

      if (afterSuccess) {
        await afterSuccess(tx, result);
      }

      if (pendingLogId) {
        await tx.aiUsageLog.update({
          where: { id: pendingLogId },
          data: {
            status: AI_USAGE_STATUS.SUCCESS,
            tokensUsed,
            creditsCost,
            latencyMs,
            responsePayload,
          },
        });
      } else {
        await tx.aiUsageLog.create({
          data: {
            userId: user.id,
            action,
            status: AI_USAGE_STATUS.SUCCESS,
            idempotencyKey,
            inputHash,
            tokensUsed,
            creditsCost,
            latencyMs,
            responsePayload,
            requestMeta,
          },
        });
      }
    });

    return result;
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const errorMessage =
      error instanceof Error ? error.message : "Unknown AI execution error";

    if (pendingLogId) {
      await prisma.aiUsageLog.update({
        where: { id: pendingLogId },
        data: {
          status: AI_USAGE_STATUS.FAILED,
          latencyMs,
          errorMessage,
        },
      });
    } else {
      await createUsageLog({
        userId: user.id,
        action,
        status: AI_USAGE_STATUS.FAILED,
        idempotencyKey,
        inputHash,
        latencyMs,
        errorMessage,
        requestMeta,
      });
    }

    if (error instanceof HttpError) {
      throw error;
    }

    throw error;
  }
}
