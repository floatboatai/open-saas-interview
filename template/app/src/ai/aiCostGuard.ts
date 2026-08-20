import { createHash, randomUUID } from "node:crypto";
import type { AiCreditAccount, AiUsage, User } from "wasp/entities";
import { prisma } from "wasp/server";
import { AiCostError, AiErrorCode, throwAiCostError } from "./aiErrors";
import {
  calculateCreditCost,
  estimateCreditCost,
  estimateTokensFromText,
} from "./aiPricing";
import type {
  AiCostGuardOptions,
  AiCostGuardResult,
  AiCreditStatus,
} from "./types";

export const MAX_CONCURRENT_AI_REQUESTS = 2;
export const DEFAULT_DAILY_LIMIT = 100;

type PrismaClientLike = typeof prisma;

function hashPrompt(prompt: string): string {
  return createHash("sha256").update(prompt).digest("hex");
}

function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export async function ensureAiCreditAccount(
  user: Pick<User, "id" | "credits">,
  db: PrismaClientLike = prisma,
): Promise<AiCreditAccount> {
  const existing = await db.aiCreditAccount.findUnique({
    where: { userId: user.id },
  });

  if (existing) {
    return maybeResetDailyUsage(existing, db);
  }

  return db.$transaction(async (tx: PrismaClientLike) => {
    const again = await tx.aiCreditAccount.findUnique({
      where: { userId: user.id },
    });
    if (again) {
      return maybeResetDailyUsage(again, tx as PrismaClientLike);
    }

    const account = await tx.aiCreditAccount.create({
      data: {
        userId: user.id,
        balance: user.credits,
        dailyLimit: DEFAULT_DAILY_LIMIT,
        dailyUsed: 0,
      },
    });

    await tx.aiCreditTransaction.create({
      data: {
        userId: user.id,
        amount: user.credits,
        type: "INITIAL",
        referenceId: account.id,
        balanceBefore: 0,
        balanceAfter: user.credits,
      },
    });

    return account;
  });
}

async function maybeResetDailyUsage(
  account: AiCreditAccount,
  db: PrismaClientLike,
): Promise<AiCreditAccount> {
  const todayStart = startOfUtcDay(new Date());
  const resetAtStart = startOfUtcDay(account.dailyResetAt);

  if (resetAtStart.getTime() >= todayStart.getTime()) {
    return account;
  }

  return db.aiCreditAccount.update({
    where: { id: account.id },
    data: {
      dailyUsed: 0,
      dailyResetAt: new Date(),
    },
  });
}

export async function syncAiCreditBalanceFromUser(
  userId: string,
  userCredits: number,
  db: PrismaClientLike = prisma,
): Promise<void> {
  const account = await db.aiCreditAccount.findUnique({ where: { userId } });
  if (!account || account.balance >= userCredits) {
    return;
  }

  const delta = userCredits - account.balance;
  await db.$transaction([
    db.aiCreditAccount.update({
      where: { userId },
      data: { balance: userCredits },
    }),
    db.aiCreditTransaction.create({
      data: {
        userId,
        amount: delta,
        type: "PURCHASE",
        balanceBefore: account.balance,
        balanceAfter: userCredits,
      },
    }),
    db.user.update({
      where: { id: userId },
      data: { credits: userCredits },
    }),
  ]);
}

export async function getAiCreditStatusForUser(
  user: Pick<User, "id" | "credits">,
  db: PrismaClientLike = prisma,
): Promise<AiCreditStatus> {
  const account = await ensureAiCreditAccount(user, db);
  const pendingRequests = await db.aiUsage.count({
    where: { userId: user.id, status: "PENDING" },
  });

  return {
    balance: account.balance,
    dailyLimit: account.dailyLimit,
    dailyUsed: account.dailyUsed,
    pendingRequests,
    maxConcurrent: MAX_CONCURRENT_AI_REQUESTS,
  };
}

async function findExistingUsage(
  userId: string,
  idempotencyKey: string,
  db: PrismaClientLike,
): Promise<AiUsage | null> {
  return db.aiUsage.findUnique({
    where: {
      userId_idempotencyKey: { userId, idempotencyKey },
    },
  });
}

async function checkConcurrency(
  userId: string,
  db: PrismaClientLike,
): Promise<void> {
  const pendingCount = await db.aiUsage.count({
    where: { userId, status: "PENDING" },
  });

  if (pendingCount >= MAX_CONCURRENT_AI_REQUESTS) {
    throwAiCostError(
      429,
      AiErrorCode.ConcurrencyLimit,
      "Too many AI requests in progress",
    );
  }
}

function parseCachedResult<T>(usage: AiUsage): T {
  if (!usage.resultPayload) {
    throwAiCostError(
      409,
      AiErrorCode.DuplicateRequest,
      "Duplicate request is still being processed",
    );
  }

  return JSON.parse(usage.resultPayload) as T;
}

async function assertSufficientCredits(
  account: AiCreditAccount,
  estimatedCost: number,
  skipCreditDeduction: boolean,
): Promise<void> {
  if (skipCreditDeduction) {
    return;
  }

  if (account.balance < estimatedCost) {
    throwAiCostError(
      402,
      AiErrorCode.CreditInsufficient,
      "Your AI credits are insufficient",
    );
  }

  if (account.dailyUsed + estimatedCost > account.dailyLimit) {
    throwAiCostError(
      402,
      AiErrorCode.DailyLimitExceeded,
      "Daily AI credit limit exceeded",
    );
  }
}

async function deductCreditsAtomically(
  userId: string,
  cost: number,
  referenceId: string,
  db: PrismaClientLike,
): Promise<void> {
  const account = await db.aiCreditAccount.findUnique({ where: { userId } });
  if (!account) {
    throwAiCostError(
      402,
      AiErrorCode.CreditInsufficient,
      "AI credit account not found",
    );
  }

  const result = await db.aiCreditAccount.updateMany({
    where: {
      userId,
      balance: { gte: cost },
      dailyUsed: { lte: account.dailyLimit - cost },
    },
    data: {
      balance: { decrement: cost },
      dailyUsed: { increment: cost },
    },
  });

  if (result.count !== 1) {
    throwAiCostError(
      402,
      AiErrorCode.CreditInsufficient,
      "Your AI credits are insufficient",
    );
  }

  const updated = await db.aiCreditAccount.findUniqueOrThrow({
    where: { userId },
  });

  await db.$transaction([
    db.aiCreditTransaction.create({
      data: {
        userId,
        amount: -cost,
        type: "USAGE",
        referenceId,
        balanceBefore: updated.balance + cost,
        balanceAfter: updated.balance,
      },
    }),
    db.user.update({
      where: { id: userId },
      data: { credits: updated.balance },
    }),
  ]);
}

export async function withAiCostGuard<T>(
  options: AiCostGuardOptions<T>,
  db: PrismaClientLike = prisma,
): Promise<AiCostGuardResult<T>> {
  const {
    userId,
    action,
    idempotencyKey,
    provider,
    model,
    promptText,
    skipCreditDeduction,
    estimatedCompletionTokens = 1500,
    execute,
  } = options;

  const existing = await findExistingUsage(userId, idempotencyKey, db);
  if (existing) {
    if (existing.status === "SUCCESS") {
      return {
        result: parseCachedResult<T>(existing),
        requestId: existing.requestId,
        usage: {
          promptTokens: existing.promptTokens,
          completionTokens: existing.completionTokens,
          totalTokens: existing.totalTokens,
          cost: existing.actualCost ?? existing.estimatedCost,
        },
        fromCache: true,
      };
    }

    if (existing.status === "PENDING") {
      throwAiCostError(
        409,
        AiErrorCode.DuplicateRequest,
        "Duplicate request is still being processed",
      );
    }

    if (existing.status === "REJECTED" || existing.status === "FAILED") {
      throwAiCostError(
        409,
        AiErrorCode.DuplicateRequest,
        "Request with this idempotency key already failed or was rejected",
      );
    }
  }

  await checkConcurrency(userId, db);

  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, credits: true },
  });
  const account = await ensureAiCreditAccount(user, db);

  const promptTokens = estimateTokensFromText(promptText);
  const estimatedCost = skipCreditDeduction
    ? 0
    : estimateCreditCost(model, promptTokens, estimatedCompletionTokens);

  await assertSufficientCredits(account, estimatedCost, skipCreditDeduction);

  const requestId = randomUUID();
  const startedAt = Date.now();

  const usageRecord = await db.aiUsage.create({
    data: {
      userId,
      provider,
      model,
      action,
      requestId,
      idempotencyKey,
      promptHash: hashPrompt(promptText),
      promptLength: promptText.length,
      estimatedCost,
      status: "PENDING",
    },
  });

  try {
    const { result, usage } = await execute();
    const actualCost = skipCreditDeduction
      ? 0
      : calculateCreditCost(model, usage);

    if (!skipCreditDeduction && actualCost > 0) {
      await deductCreditsAtomically(userId, actualCost, usageRecord.id, db);
    }

    await db.aiUsage.update({
      where: { id: usageRecord.id },
      data: {
        status: "SUCCESS",
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        actualCost,
        latencyMs: Date.now() - startedAt,
        completedAt: new Date(),
        resultPayload: JSON.stringify(result),
      },
    });

    return {
      result,
      requestId,
      usage: { ...usage, cost: actualCost },
      fromCache: false,
    };
  } catch (error) {
    const errorMessage =
      error instanceof Error ? error.message : "Unknown AI provider error";
    const errorCode =
      error instanceof Error && "code" in error
        ? String((error as { code?: string }).code)
        : AiErrorCode.ProviderError;

    await db.aiUsage.update({
      where: { id: usageRecord.id },
      data: {
        status: "FAILED",
        errorCode,
        errorMessage,
        latencyMs: Date.now() - startedAt,
        completedAt: new Date(),
      },
    });

    if (error instanceof AiCostError) {
      throw error;
    }

    throwAiCostError(
      502,
      AiErrorCode.ProviderError,
      `AI provider error: ${errorMessage}`,
    );
  }
}

export async function rejectAiUsage(
  userId: string,
  idempotencyKey: string,
  errorCode: string,
  errorMessage: string,
  db: PrismaClientLike = prisma,
): Promise<void> {
  await db.aiUsage.upsert({
    where: {
      userId_idempotencyKey: { userId, idempotencyKey },
    },
    create: {
      userId,
      provider: "openai",
      model: "unknown",
      action: "unknown",
      idempotencyKey,
      status: "REJECTED",
      errorCode,
      errorMessage,
      completedAt: new Date(),
    },
    update: {
      status: "REJECTED",
      errorCode,
      errorMessage,
      completedAt: new Date(),
    },
  });
}
