import type { Prisma, PrismaClient } from "@prisma/client";
import { generatedScheduleSchema } from "../../schedule";
import type {
  AiCallAdmission,
  AiCallSettlement,
  AiRecoveryResult,
  AiUsageStore,
  ScheduleProviderMetadata,
} from "../application/ports";
import {
  accountingForSettlement,
  AiUsageError,
  AiUsageInvariantError,
  assertMoneyAmount,
  recoveryDecisionFor,
  type AiCallStatus,
} from "../domain/aiCall";
import {
  AI_MAX_CONCURRENT_CALLS,
  AI_PROVIDER_LEASE_MS,
  AI_RATE_LIMIT,
  AI_RATE_WINDOW_MS,
  AI_RESERVATION_LEASE_MS,
  AI_TRANSACTION_RETRIES,
  isCreditExemptSubscription,
  isRetryableTransactionError,
  secondsUntil,
  startOfUtcDay,
} from "../domain/aiUsagePolicy";

const ACTIVE_STATUSES = ["RESERVED", "PROVIDER_STARTED"] as const;
const ADMITTED_STATUSES = [
  "RESERVED",
  "PROVIDER_STARTED",
  "SUCCEEDED",
  "FAILED",
  "OUTCOME_UNKNOWN",
] as const;

export class PrismaAiUsageStore implements AiUsageStore {
  constructor(private readonly db: PrismaClient) {}

  async admit(
    input: Parameters<AiUsageStore["admit"]>[0],
  ): Promise<AiCallAdmission> {
    assertMoneyAmount(input.quote.reservedCostMicros, "reserved AI cost");
    assertMoneyAmount(input.dailyBudgetMicros, "daily AI budget");

    return this.runSerializable(async (transaction) => {
      const now = await databaseNow(transaction);
      await recoverExpiredForUser(
        transaction,
        input.userId,
        input.operation,
        now,
      );

      const existing = await transaction.aiCall.findUnique({
        where: {
          userId_operation_requestId: {
            userId: input.userId,
            operation: input.operation,
            requestId: input.requestId,
          },
        },
        include: { response: true },
      });
      if (existing) {
        return replayOrConflict(existing, input.requestHash, now);
      }

      const user = await transaction.user.findUnique({
        where: { id: input.userId },
        select: { id: true, credits: true, subscriptionStatus: true },
      });
      if (!user) {
        throw new AiUsageError(401, "INVALID_INPUT", "Unknown user");
      }

      await enforceRateLimit(transaction, input.userId, input.operation, now);
      await enforceConcurrencyLimit(
        transaction,
        input.userId,
        input.operation,
        now,
      );

      const periodStart = startOfUtcDay(now);
      const budget = await transaction.aiBudget.upsert({
        where: {
          userId_periodStart: { userId: input.userId, periodStart },
        },
        create: {
          userId: input.userId,
          periodStart,
          limitMicros: input.dailyBudgetMicros,
        },
        update: { limitMicros: input.dailyBudgetMicros },
      });
      if (
        budget.spentMicros +
          budget.reservedMicros +
          input.quote.reservedCostMicros >
        budget.limitMicros
      ) {
        throw new AiUsageError(
          429,
          "BUDGET_EXCEEDED",
          "The daily AI cost budget has been exhausted",
          secondsUntil(new Date(periodStart.getTime() + 86_400_000), now),
        );
      }

      const creditReserved = !isCreditExemptSubscription(
        user.subscriptionStatus,
      );
      if (creditReserved) {
        const reservation = await transaction.user.updateMany({
          where: { id: input.userId, credits: { gt: 0 } },
          data: { credits: { decrement: 1 } },
        });
        if (reservation.count !== 1) {
          throw new AiUsageError(
            402,
            "NO_CREDITS",
            "User has no subscription and is out of credits",
          );
        }
      }

      await transaction.aiBudget.update({
        where: { id: budget.id },
        data: {
          reservedMicros: { increment: input.quote.reservedCostMicros },
        },
      });

      const leaseExpiresAt = new Date(now.getTime() + AI_RESERVATION_LEASE_MS);
      const call = await transaction.aiCall.create({
        data: {
          userId: input.userId,
          operation: input.operation,
          requestId: input.requestId,
          requestHash: input.requestHash,
          status: "RESERVED",
          creditReserved,
          leaseExpiresAt,
          budgetId: budget.id,
          pricingVersion: input.quote.pricing.version,
          inputPriceMicrosPerMillion:
            input.quote.pricing.inputMicrosPerMillionTokens,
          cachedInputPriceMicrosPerMillion:
            input.quote.pricing.cachedInputMicrosPerMillionTokens,
          outputPriceMicrosPerMillion:
            input.quote.pricing.outputMicrosPerMillionTokens,
          reservedCostMicros: input.quote.reservedCostMicros,
          model: input.quote.model,
          createdAt: now,
        },
      });

      return {
        kind: "new",
        callId: call.id,
        creditReserved,
        leaseExpiresAt,
      };
    });
  }

  async claimProviderStart(
    input: Parameters<AiUsageStore["claimProviderStart"]>[0],
  ): Promise<boolean> {
    return this.runSerializable(async (transaction) => {
      const now = await databaseNow(transaction);
      const call = await transaction.aiCall.findFirst({
        where: { id: input.callId, userId: input.userId },
        select: {
          status: true,
          providerAttemptId: true,
          leaseExpiresAt: true,
        },
      });
      if (!call) return false;

      // The owning attempt keeps ownership even after the lease expires, so a
      // lost database acknowledgement can recover the attempt by retrying
      // while a competing attempt still cannot obtain it.
      if (
        call.status === "PROVIDER_STARTED" &&
        call.providerAttemptId === input.attemptId
      ) {
        return true;
      }
      if (call.leaseExpiresAt <= now) return false;
      if (call.status !== "RESERVED" || call.providerAttemptId !== null) {
        return false;
      }

      const claimed = await transaction.aiCall.updateMany({
        where: {
          id: input.callId,
          userId: input.userId,
          status: "RESERVED",
          providerAttemptId: null,
          leaseExpiresAt: { gt: now },
        },
        data: {
          status: "PROVIDER_STARTED",
          providerAttemptId: input.attemptId,
          providerStartedAt: now,
          leaseExpiresAt: new Date(now.getTime() + AI_PROVIDER_LEASE_MS),
        },
      });
      return claimed.count === 1;
    });
  }

  async settle(input: Parameters<AiUsageStore["settle"]>[0]): Promise<void> {
    await this.runSerializable(async (transaction) => {
      const now = await databaseNow(transaction);
      const call = await transaction.aiCall.findFirst({
        where: { id: input.callId, userId: input.userId },
        include: { response: true },
      });
      if (!call) throw new AiUsageInvariantError("AI call does not exist");

      if (isTerminalStatus(call.status)) {
        if (
          isEquivalentTerminalSettlement(
            call,
            input.attemptId,
            input.settlement,
          )
        ) {
          return;
        }
        throw new AiUsageInvariantError(
          `Conflicting settlement for terminal AI call ${call.id}`,
        );
      }
      if (
        call.status !== "PROVIDER_STARTED" ||
        call.providerAttemptId !== input.attemptId
      ) {
        throw new AiUsageInvariantError(
          `Cannot apply ${input.settlement.kind} settlement from ${call.status}`,
        );
      }

      const accounting = accountingForSettlement(
        call.reservedCostMicros,
        input.settlement,
      );
      const budget = await transaction.aiBudget.findUnique({
        where: { id: call.budgetId },
      });
      if (!budget || budget.reservedMicros < call.reservedCostMicros) {
        throw new AiUsageInvariantError(
          "AI budget reservation is missing or inconsistent",
        );
      }

      const updated = await transaction.aiCall.updateMany({
        where: {
          id: call.id,
          status: "PROVIDER_STARTED",
          providerAttemptId: input.attemptId,
        },
        data: {
          status: accounting.status,
          completedAt: now,
          creditCharged: call.creditReserved && !accounting.refundCredit,
          actualCostMicros: accounting.actualCostMicros,
          costEstimated: accounting.costEstimated,
          costOverrunMicros: Math.max(
            0,
            accounting.actualCostMicros - call.reservedCostMicros,
          ),
          errorCode: accounting.errorCode,
          ...providerMetadata(input.settlement),
        },
      });
      if (updated.count !== 1) {
        throw new AiUsageInvariantError(
          "AI call settlement lost its state race",
        );
      }

      await transaction.aiBudget.update({
        where: { id: budget.id },
        data: {
          reservedMicros: { decrement: call.reservedCostMicros },
          spentMicros: { increment: accounting.actualCostMicros },
        },
      });

      if (accounting.refundCredit && call.creditReserved) {
        await transaction.user.update({
          where: { id: input.userId },
          data: { credits: { increment: 1 } },
        });
      }

      if (input.settlement.kind === "SUCCESS") {
        await transaction.gptResponse.create({
          data: {
            userId: input.userId,
            aiCallId: call.id,
            content: JSON.stringify(input.settlement.schedule),
          },
        });
      }
    });
  }

  async recoverExpiredBatch(limit: number): Promise<AiRecoveryResult[]> {
    const batchSize = Math.max(1, Math.min(1_000, Math.floor(limit)));
    const now = await this.db.$transaction((transaction) =>
      databaseNow(transaction),
    );
    const candidates = await this.db.aiCall.findMany({
      where: {
        status: { in: [...ACTIVE_STATUSES] },
        leaseExpiresAt: { lte: now },
      },
      select: { id: true },
      orderBy: { leaseExpiresAt: "asc" },
      take: batchSize,
    });

    const recovered: AiRecoveryResult[] = [];
    for (const candidate of candidates) {
      const result = await this.runSerializable(async (transaction) => {
        const transactionNow = await databaseNow(transaction);
        const call = await transaction.aiCall.findUnique({
          where: { id: candidate.id },
        });
        if (
          !call ||
          !ACTIVE_STATUSES.includes(
            call.status as (typeof ACTIVE_STATUSES)[number],
          ) ||
          call.leaseExpiresAt > transactionNow
        ) {
          return undefined;
        }
        return recoverCall(transaction, call, transactionNow);
      });
      if (result) recovered.push(result);
    }
    return recovered;
  }

  private async runSerializable<T>(
    work: (transaction: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < AI_TRANSACTION_RETRIES; attempt += 1) {
      try {
        return await this.db.$transaction(work, {
          isolationLevel: "Serializable",
        });
      } catch (error) {
        if (
          error instanceof AiUsageError ||
          error instanceof AiUsageInvariantError ||
          !isRetryableTransactionError(error)
        ) {
          throw error;
        }
        if (attempt === AI_TRANSACTION_RETRIES - 1) {
          throw new AiUsageError(
            503,
            "TRANSACTION_CONFLICT",
            "The request could not be completed because of concurrent updates",
          );
        }
        await new Promise((resolve) => setTimeout(resolve, (attempt + 1) * 5));
      }
    }
    throw new AiUsageError(
      503,
      "TRANSACTION_CONFLICT",
      "The request could not be completed",
    );
  }
}

async function enforceRateLimit(
  transaction: Prisma.TransactionClient,
  userId: string,
  operation: string,
  now: Date,
): Promise<void> {
  const windowStart = new Date(now.getTime() - AI_RATE_WINDOW_MS);
  const callsInWindow = await transaction.aiCall.count({
    where: {
      userId,
      operation,
      status: { in: [...ADMITTED_STATUSES] },
      createdAt: { gte: windowStart },
    },
  });
  if (callsInWindow < AI_RATE_LIMIT) return;

  const oldestCall = await transaction.aiCall.findFirst({
    where: {
      userId,
      operation,
      status: { in: [...ADMITTED_STATUSES] },
      createdAt: { gte: windowStart },
    },
    orderBy: { createdAt: "asc" },
  });
  const retryAt = new Date(
    (oldestCall?.createdAt ?? now).getTime() + AI_RATE_WINDOW_MS,
  );
  throw new AiUsageError(
    429,
    "RATE_LIMITED",
    `A maximum of ${AI_RATE_LIMIT} AI calls per minute is allowed`,
    secondsUntil(retryAt, now),
  );
}

async function enforceConcurrencyLimit(
  transaction: Prisma.TransactionClient,
  userId: string,
  operation: string,
  now: Date,
): Promise<void> {
  const activeCalls = await transaction.aiCall.findMany({
    where: {
      userId,
      operation,
      status: { in: [...ACTIVE_STATUSES] },
      leaseExpiresAt: { gt: now },
    },
    select: { leaseExpiresAt: true },
    orderBy: { leaseExpiresAt: "asc" },
    take: AI_MAX_CONCURRENT_CALLS,
  });
  if (activeCalls.length < AI_MAX_CONCURRENT_CALLS) return;

  throw new AiUsageError(
    429,
    "CONCURRENT_LIMIT",
    "Another AI call is already running for this user",
    secondsUntil(activeCalls[0]?.leaseExpiresAt ?? now, now),
  );
}

async function recoverExpiredForUser(
  transaction: Prisma.TransactionClient,
  userId: string,
  operation: string,
  now: Date,
): Promise<void> {
  const expiredCalls = await transaction.aiCall.findMany({
    where: {
      userId,
      operation,
      status: { in: [...ACTIVE_STATUSES] },
      leaseExpiresAt: { lte: now },
    },
    orderBy: { leaseExpiresAt: "asc" },
    take: 100,
  });
  for (const call of expiredCalls) {
    await recoverCall(transaction, call, now);
  }
}

async function recoverCall(
  transaction: Prisma.TransactionClient,
  call: {
    id: string;
    userId: string;
    requestId: string;
    operation: string;
    status: AiCallStatus | string;
    budgetId: string;
    creditReserved: boolean;
    reservedCostMicros: number;
  },
  now: Date,
): Promise<AiRecoveryResult | undefined> {
  const decision = recoveryDecisionFor(call.status as AiCallStatus);
  if (!decision) return undefined;

  const actualCostMicros = decision.chargeReservedCost
    ? call.reservedCostMicros
    : 0;
  const updated = await transaction.aiCall.updateMany({
    where: { id: call.id, status: call.status as AiCallStatus },
    data: {
      status: decision.status,
      completedAt: now,
      errorCode: decision.errorCode,
      creditCharged: call.creditReserved && !decision.refundCredit,
      actualCostMicros,
      costEstimated: decision.chargeReservedCost,
    },
  });
  if (updated.count !== 1) return undefined;

  const budget = await transaction.aiBudget.findUnique({
    where: { id: call.budgetId },
  });
  if (!budget || budget.reservedMicros < call.reservedCostMicros) {
    throw new AiUsageInvariantError(
      "Cannot recover an AI call without its budget reservation",
    );
  }
  await transaction.aiBudget.update({
    where: { id: call.budgetId },
    data: {
      reservedMicros: { decrement: call.reservedCostMicros },
      spentMicros: { increment: actualCostMicros },
    },
  });

  if (decision.refundCredit && call.creditReserved) {
    await transaction.user.update({
      where: { id: call.userId },
      data: { credits: { increment: 1 } },
    });
  }

  return {
    callId: call.id,
    userId: call.userId,
    requestId: call.requestId,
    operation: call.operation,
    status: decision.status,
    errorCode: decision.errorCode,
    actualCostMicros,
  };
}

function replayOrConflict(
  call: {
    id: string;
    requestHash: string;
    status: AiCallStatus | string;
    leaseExpiresAt: Date;
    response: { content: string } | null;
  },
  requestHash: string,
  now: Date,
): AiCallAdmission {
  if (call.requestHash !== requestHash) {
    throw new AiUsageError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "The request id was already used with different input",
    );
  }
  if (call.status === "RESERVED" || call.status === "PROVIDER_STARTED") {
    throw new AiUsageError(
      409,
      "REQUEST_IN_PROGRESS",
      "An identical request is already in progress",
      secondsUntil(call.leaseExpiresAt, now),
    );
  }
  if (call.status === "OUTCOME_UNKNOWN") {
    throw new AiUsageError(
      409,
      "OUTCOME_UNKNOWN",
      "The provider may have processed this request; it cannot be retried safely",
    );
  }
  if (call.status === "FAILED") {
    throw new AiUsageError(
      409,
      "REQUEST_ALREADY_FAILED",
      "This request already failed; start a new request to retry",
    );
  }
  if (!call.response) {
    throw new AiUsageError(
      503,
      "SETTLEMENT_UNCERTAIN",
      "The completed AI call has no stored response",
    );
  }

  try {
    return {
      kind: "replay",
      callId: call.id,
      schedule: generatedScheduleSchema.parse(
        JSON.parse(call.response.content),
      ),
    };
  } catch {
    throw new AiUsageError(
      503,
      "SETTLEMENT_UNCERTAIN",
      "The stored AI response is invalid",
    );
  }
}

function providerMetadata(settlement: AiCallSettlement): {
  model?: string;
  providerRequestId?: string | null;
  providerResponseId?: string | null;
  promptTokens?: number | null;
  cachedPromptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
  latencyMs?: number | null;
} {
  const metadata: ScheduleProviderMetadata | undefined =
    "metadata" in settlement ? settlement.metadata : undefined;
  return metadata
    ? {
        model: metadata.model,
        providerRequestId: metadata.providerRequestId ?? null,
        providerResponseId: metadata.providerResponseId ?? null,
        promptTokens: metadata.promptTokens ?? null,
        cachedPromptTokens: metadata.cachedPromptTokens ?? null,
        completionTokens: metadata.completionTokens ?? null,
        totalTokens: metadata.totalTokens ?? null,
        latencyMs: metadata.latencyMs ?? null,
      }
    : {};
}

function isTerminalStatus(status: AiCallStatus | string): boolean {
  return (
    status === "SUCCEEDED" ||
    status === "FAILED" ||
    status === "OUTCOME_UNKNOWN"
  );
}

function isEquivalentTerminalSettlement(
  call: {
    status: AiCallStatus | string;
    providerAttemptId: string | null;
    reservedCostMicros: number;
    actualCostMicros: number | null;
    costEstimated: boolean;
    errorCode: string | null;
    response: { content: string } | null;
  },
  attemptId: string,
  settlement: AiCallSettlement,
): boolean {
  if (call.providerAttemptId !== attemptId) return false;
  if (settlement.kind === "SUCCESS") {
    return (
      call.status === "SUCCEEDED" &&
      call.response !== null &&
      call.errorCode === null &&
      call.actualCostMicros === settlement.actualCostMicros &&
      call.costEstimated === settlement.costEstimated
    );
  }
  if (settlement.kind === "SAFE_FAILURE") {
    return (
      call.status === "FAILED" &&
      call.errorCode === settlement.errorCode &&
      call.actualCostMicros === 0 &&
      call.costEstimated === false
    );
  }
  if (settlement.kind === "BILLED_FAILURE") {
    return (
      call.status === "FAILED" &&
      call.errorCode === settlement.errorCode &&
      call.actualCostMicros === settlement.actualCostMicros &&
      call.costEstimated === settlement.costEstimated
    );
  }
  return (
    call.status === "OUTCOME_UNKNOWN" &&
    call.errorCode === settlement.errorCode &&
    call.actualCostMicros === call.reservedCostMicros &&
    call.costEstimated === true
  );
}

async function databaseNow(
  transaction: Prisma.TransactionClient,
): Promise<Date> {
  const rows = await transaction.$queryRaw<Array<{ now: Date }>>`
    SELECT CURRENT_TIMESTAMP AS "now"
  `;
  const now = rows[0]?.now;
  if (!now) throw new AiUsageInvariantError("Database clock is unavailable");
  return now;
}
