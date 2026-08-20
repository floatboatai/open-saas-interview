import { createHash, randomUUID } from "node:crypto";
import type { AiCreditAccount, AiUsage, User } from "wasp/entities";
import { prisma } from "wasp/server";
import {
  lockAiCreditAccount,
  releaseReservedCreditsOnFailure,
  reserveCreditsAtomically,
  settleReservedCredits,
} from "./aiCreditLedger";
import { AiCostError, AiErrorCode, throwAiCostError } from "./aiErrors";
import {
  calculateCreditCost,
  calculateReserveAmount,
  estimateTokensFromText,
} from "./aiPricing";
import { acquireRedisConcurrencySlot } from "./redisConcurrency";
import type {
  AiCostGuardOptions,
  AiCostGuardResult,
  AiCreditStatus,
} from "./types";

/** 单用户最大并发 AI 请求数。TODO(prod): 改为按订阅套餐配置（Free=1, Pro=5） */
export const MAX_CONCURRENT_AI_REQUESTS = 2;

/** 每日 AI 额度上限（credits）。TODO(prod): 改为按套餐配置 */
export const DEFAULT_DAILY_LIMIT = 100;

/** PENDING 超时时间：超过此时间的 PENDING 视为僵死，自动失败并退还预扣 */
export const PENDING_TTL_MS = 5 * 60 * 1000;

type PrismaClientLike = typeof prisma;
type TransactionClient = Omit<
  PrismaClientLike,
  "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends"
>;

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
      return maybeResetDailyUsage(again, tx);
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

function isPendingExpired(usage: AiUsage): boolean {
  return Date.now() - usage.createdAt.getTime() > PENDING_TTL_MS;
}

/**
 * 清理超时的 PENDING 记录：标记 FAILED 并全额退还预扣额度。
 * 解决进程崩溃 / 网络超时导致的「幂等 key 永久卡住」问题。
 */
export async function expireStalePendingUsage(
  usage: AiUsage,
  db: PrismaClientLike = prisma,
): Promise<void> {
  if (usage.status !== "PENDING" || !isPendingExpired(usage)) {
    return;
  }

  await db.aiUsage.update({
    where: { id: usage.id },
    data: {
      status: "FAILED",
      errorCode: "AI_REQUEST_TIMEOUT",
      errorMessage: "请求超时，已自动释放预扣额度",
      completedAt: new Date(),
    },
  });

  if (usage.estimatedCost > 0) {
    await releaseReservedCreditsOnFailure(
      db,
      usage.userId,
      usage.estimatedCost,
      usage.id,
      "PENDING 超时自动退还",
    );
  }
}

function parseCachedResult<T>(usage: AiUsage): T {
  if (!usage.resultPayload) {
    throwAiCostError(
      409,
      AiErrorCode.DuplicateRequest,
      "重复请求仍在处理中，请稍后重试",
      usage.requestId,
    );
  }

  return JSON.parse(usage.resultPayload) as T;
}

/**
 * 在 DB 事务内：行锁 → 并发检查 → 预扣 → 插入 PENDING。
 *
 * FIXME(Redis): 秒杀量级可先用 redisConcurrency.acquireRedisConcurrencySlot() 做 INCR 闸门，
 * 再进 DB 事务写 PENDING；当前仅用 DB 行锁，足以应对 MVP / 中低并发。
 */
async function acquireSlotReserveAndCreatePending(
  db: PrismaClientLike,
  params: {
    userId: string;
    action: string;
    idempotencyKey: string;
    provider: string;
    model: string;
    promptText: string;
    requestId: string;
    reservedAmount: number;
    skipCreditDeduction: boolean;
  },
): Promise<AiUsage> {
  return db.$transaction(async (tx) => {
    const txClient = tx as TransactionClient;

    await lockAiCreditAccount(txClient, params.userId);

    const pendingCount = await tx.aiUsage.count({
      where: { userId: params.userId, status: "PENDING" },
    });

    if (pendingCount >= MAX_CONCURRENT_AI_REQUESTS) {
      throwAiCostError(
        429,
        AiErrorCode.ConcurrencyLimit,
        "当前进行中的 AI 请求过多，请等待完成后再试",
      );
    }

    if (!params.skipCreditDeduction && params.reservedAmount > 0) {
      await reserveCreditsAtomically(
        txClient,
        params.userId,
        params.reservedAmount,
        params.requestId,
      );
    }

    return tx.aiUsage.create({
      data: {
        userId: params.userId,
        provider: params.provider,
        model: params.model,
        action: params.action,
        requestId: params.requestId,
        idempotencyKey: params.idempotencyKey,
        promptHash: hashPrompt(params.promptText),
        promptLength: params.promptText.length,
        estimatedCost: params.reservedAmount,
        status: "PENDING",
      },
    });
  });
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

  // ── 1. 幂等检查 ──────────────────────────────────────────
  let existing = await findExistingUsage(userId, idempotencyKey, db);

  if (existing?.status === "PENDING") {
    if (isPendingExpired(existing)) {
      await expireStalePendingUsage(existing, db);
      existing = await findExistingUsage(userId, idempotencyKey, db);
    } else {
      // 同 key 重试：请求仍在处理，返回 409 + requestId 供客户端轮询
      throwAiCostError(
        409,
        AiErrorCode.RequestProcessing,
        "相同请求正在处理中，请勿重复提交",
        existing.requestId,
      );
    }
  }

  if (existing?.status === "SUCCESS") {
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

  // FAILED / REJECTED：允许同 key 重试（网络超时后客户端用同一 key 重发）
  if (existing?.status === "FAILED" || existing?.status === "REJECTED") {
    await db.aiUsage.delete({ where: { id: existing.id } });
    existing = null;
  }

  // ── 2. Redis 并发闸门（占位，当前回退 DB 行锁）────────────
  const redisSlot = await acquireRedisConcurrencySlot(userId);
  let releaseRedisSlot: (() => Promise<void>) | null = null;
  if (redisSlot.acquired) {
    releaseRedisSlot = redisSlot.release;
  }

  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { id: true, credits: true },
  });
  await ensureAiCreditAccount(user, db);

  const promptTokens = estimateTokensFromText(promptText);
  const reservedAmount = skipCreditDeduction
    ? 0
    : calculateReserveAmount(model, promptTokens, estimatedCompletionTokens);

  const requestId = randomUUID();
  const startedAt = Date.now();

  // ── 3. 占并发槽 + 预扣 + 创建 PENDING（单事务）────────────
  let usageRecord: AiUsage;
  try {
    usageRecord = await acquireSlotReserveAndCreatePending(db, {
      userId,
      action,
      idempotencyKey,
      provider,
      model,
      promptText,
      requestId,
      reservedAmount,
      skipCreditDeduction,
    });
  } catch (error) {
    await releaseRedisSlot?.();
    throw error;
  }

  // ── 4. 调用 AI Provider ───────────────────────────────────
  try {
    const { result, usage } = await execute();
    const actualCost = skipCreditDeduction
      ? 0
      : calculateCreditCost(model, usage);

    // ── 5. 结算：退还预扣差额 或 补扣超出部分 ───────────────
    let platformAbsorbedCost = 0;
    if (!skipCreditDeduction && reservedAmount > 0) {
      const settleResult = await settleReservedCredits(
        db,
        userId,
        reservedAmount,
        actualCost,
        usageRecord.id,
      );
      platformAbsorbedCost = settleResult.platformAbsorbedCost;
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
        errorMessage:
          platformAbsorbedCost > 0
            ? `平台承担补扣失败差额: ${platformAbsorbedCost} credits`
            : null,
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
      error instanceof Error ? error.message : "AI 服务调用失败";
    const errorCode =
      error instanceof AiCostError
        ? error.code
        : AiErrorCode.ProviderError;

    // ── 6. 失败回滚：全额退还预扣 ───────────────────────────
    if (!skipCreditDeduction && reservedAmount > 0) {
      await releaseReservedCreditsOnFailure(
        db,
        userId,
        reservedAmount,
        usageRecord.id,
        "AI 调用失败全额退还",
      );
    }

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
      `AI 服务调用失败: ${errorMessage}`,
    );
  } finally {
    await releaseRedisSlot?.();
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

/**
 * TODO(prod): 注册为 Wasp Job / cron，定期扫描超时 PENDING 并调用 expireStalePendingUsage。
 * 防止服务崩溃后 PENDING 永久占用并发槽。
 */
export async function cleanupStalePendingUsages(
  db: PrismaClientLike = prisma,
): Promise<number> {
  const staleUsages = await db.aiUsage.findMany({
    where: {
      status: "PENDING",
      createdAt: { lt: new Date(Date.now() - PENDING_TTL_MS) },
    },
    take: 100,
  });

  for (const usage of staleUsages) {
    await expireStalePendingUsage(usage, db);
  }

  return staleUsages.length;
}
