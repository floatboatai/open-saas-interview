import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "wasp/server";
import { env, HttpError, prisma } from "wasp/server";
import { AI_MODEL, AI_OPERATION, PLATFORM_SCOPE_KEY } from "./constants";
import type { ProviderFailureKind } from "./provider";

export const PLATFORM_SCOPE = "PLATFORM" as const;
export const OPERATION_SCOPE = "OPERATION" as const;
const ACTIVE_STATUSES = ["RESERVED", "PROVIDER_STARTED"] as const;
const SERIALIZABLE_MAX_ATTEMPTS = 3;
const SERIALIZABLE_RETRY_DELAY_MS = 25;

type DbClient = PrismaClient;
type TransactionClient = Prisma.TransactionClient;
type ControlScope = typeof PLATFORM_SCOPE | typeof OPERATION_SCOPE;

export type AdmissionResult =
  | { kind: "admitted"; aiCallId: string }
  | { kind: "replay"; responseContent: string };

export type AdmitAiCallInput = {
  userId: string;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  model: string;
  pricingVersion: string;
  reservedMicroUsd: bigint;
};

export type ClaimedAiCall = {
  aiCallId: string;
  providerAttemptId: string;
};

export type SuccessSettlementInput = {
  aiCallId: string;
  responseContent: string;
  providerRequestId?: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  actualMicroUsd: bigint;
};

export type FailureSettlementInput = {
  aiCallId: string;
  kind: ProviderFailureKind;
  errorCode: string;
  errorMessage: string;
  providerRequestId?: string;
  inputTokens?: number;
  outputTokens?: number;
  latencyMs?: number;
  actualMicroUsd?: bigint;
};

function isRetryableTransactionError(error: unknown): boolean {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034") ||
    (typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2034")
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runSerializableTransaction<T>(
  db: DbClient,
  operation: (tx: TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; attempt <= SERIALIZABLE_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (
        !isRetryableTransactionError(error) ||
        attempt === SERIALIZABLE_MAX_ATTEMPTS
      ) {
        throw error;
      }
      await delay(SERIALIZABLE_RETRY_DELAY_MS * attempt);
    }
  }
  throw new Error("Serializable transaction retry loop exited unexpectedly");
}

export function startOfUtcDay(now: Date): Date {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function isSubscribed(subscriptionStatus: string | null): boolean {
  return (
    subscriptionStatus === "active" ||
    subscriptionStatus === "cancel_at_period_end"
  );
}

function guardError(
  status: number,
  message: string,
  code: string,
  details: Record<string, unknown> = {},
): HttpError {
  return new HttpError(status, message, { code, ...details });
}

async function lockUserOperation(
  tx: TransactionClient,
  userId: string,
  operation: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`user-operation:${userId}:${operation}`}, 0))::text
  `;
}

async function lockAiCall(
  tx: TransactionClient,
  aiCallId: string,
): Promise<void> {
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`ai-call:${aiCallId}`}, 0))::text
  `;
}

export async function lockAiPolicies(
  tx: TransactionClient,
  operation?: string,
): Promise<void> {
  // Every caller takes the platform lock first, then the operation lock.
  await tx.$queryRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`ai-policy:${PLATFORM_SCOPE}:${PLATFORM_SCOPE_KEY}`}, 0))::text
  `;
  if (operation !== undefined) {
    await tx.$queryRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`ai-policy:${OPERATION_SCOPE}:${operation}`}, 0))::text
    `;
  }
}

export async function ensurePolicyAndWindow(
  tx: TransactionClient,
  scope: ControlScope,
  scopeKey: string,
  periodStart: Date,
): Promise<{
  policyId: string;
  windowId: string;
  enabled: boolean;
  dailyBudgetMicroUsd: bigint;
}> {
  const defaultBudget =
    scope === PLATFORM_SCOPE
      ? BigInt(env.AI_SPEND_PLATFORM_DAILY_BUDGET_MICRO_USD)
      : BigInt(env.AI_SPEND_OPERATION_DAILY_BUDGET_MICRO_USD);

  const policy = await tx.aiSpendPolicy.upsert({
    where: { scope_scopeKey: { scope, scopeKey } },
    create: { scope, scopeKey, dailyBudgetMicroUsd: defaultBudget },
    update: {},
    select: { id: true, enabled: true, dailyBudgetMicroUsd: true },
  });
  const window = await tx.aiSpendWindow.upsert({
    where: { scope_scopeKey_periodStart: { scope, scopeKey, periodStart } },
    create: {
      scope,
      scopeKey,
      periodStart,
      budgetMicroUsd: policy.dailyBudgetMicroUsd,
    },
    update: {},
    select: { id: true },
  });

  return {
    policyId: policy.id,
    windowId: window.id,
    enabled: policy.enabled,
    dailyBudgetMicroUsd: policy.dailyBudgetMicroUsd,
  };
}

async function reserveWindow(
  tx: TransactionClient,
  windowId: string,
  amountMicroUsd: bigint,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    UPDATE "AiSpendWindow"
    SET "reservedMicroUsd" = "reservedMicroUsd" + ${amountMicroUsd},
        "updatedAt" = NOW()
    WHERE "id" = ${windowId}
      AND "spentMicroUsd" + "reservedMicroUsd" + ${amountMicroUsd}
          <= "budgetMicroUsd"
    RETURNING "id"
  `;
  return rows.length === 1;
}

async function moveReservationToSpent(
  tx: TransactionClient,
  scope: ControlScope,
  scopeKey: string,
  periodStart: Date,
  reservedMicroUsd: bigint,
  spentMicroUsd: bigint,
): Promise<void> {
  await tx.aiSpendWindow.update({
    where: { scope_scopeKey_periodStart: { scope, scopeKey, periodStart } },
    data: {
      reservedMicroUsd: { decrement: reservedMicroUsd },
      spentMicroUsd: { increment: spentMicroUsd },
    },
  });
}

async function releaseReservation(
  tx: TransactionClient,
  scope: ControlScope,
  scopeKey: string,
  periodStart: Date,
  reservedMicroUsd: bigint,
): Promise<void> {
  await tx.aiSpendWindow.update({
    where: { scope_scopeKey_periodStart: { scope, scopeKey, periodStart } },
    data: { reservedMicroUsd: { decrement: reservedMicroUsd } },
  });
}

async function refundCredit(
  tx: TransactionClient,
  call: { userId: string; creditReserved: boolean; creditRefunded: boolean },
): Promise<boolean> {
  if (!call.creditReserved || call.creditRefunded) {
    return false;
  }
  await tx.user.update({
    where: { id: call.userId },
    data: { credits: { increment: 1 } },
  });
  return true;
}

export async function admitAiCall(
  input: AdmitAiCallInput,
  db: DbClient = prisma,
): Promise<AdmissionResult> {
  const now = new Date();
  const periodStart = startOfUtcDay(now);

  return runSerializableTransaction(db, async (tx) => {
    await lockUserOperation(tx, input.userId, input.operation);
    await lockAiPolicies(tx, input.operation);

    const existing = await tx.aiCall.findUnique({
      where: {
        userId_operation_idempotencyKey: {
          userId: input.userId,
          operation: input.operation,
          idempotencyKey: input.idempotencyKey,
        },
      },
      include: { response: { select: { content: true } } },
    });
    if (existing) {
      if (existing.requestHash !== input.requestHash) {
        throw guardError(
          409,
          "requestId was already used for different input",
          "AI_IDEMPOTENCY_CONFLICT",
        );
      }
      if (existing.status === "SUCCEEDED" && existing.response) {
        return { kind: "replay", responseContent: existing.response.content };
      }
      if (existing.status === "OUTCOME_UNKNOWN") {
        throw guardError(
          503,
          "The provider outcome is unknown; automatic retry is unsafe",
          "AI_OUTCOME_UNKNOWN",
          { aiCallId: existing.id, status: existing.status },
        );
      }
      throw guardError(
        409,
        existing.status === "FAILED"
          ? "This AI request previously failed"
          : "This AI request is already being processed",
        existing.status === "FAILED"
          ? "AI_REQUEST_FAILED"
          : "AI_REQUEST_IN_PROGRESS",
        { aiCallId: existing.id, status: existing.status },
      );
    }

    const user = await tx.user.findUnique({
      where: { id: input.userId },
      select: { subscriptionStatus: true },
    });
    if (!user) {
      throw guardError(401, "User no longer exists", "AI_USER_NOT_FOUND");
    }

    const platform = await ensurePolicyAndWindow(
      tx,
      PLATFORM_SCOPE,
      PLATFORM_SCOPE_KEY,
      periodStart,
    );
    const operation = await ensurePolicyAndWindow(
      tx,
      OPERATION_SCOPE,
      input.operation,
      periodStart,
    );
    if (!platform.enabled) {
      throw guardError(
        503,
        "AI is temporarily disabled",
        "AI_PLATFORM_DISABLED",
      );
    }
    if (!operation.enabled) {
      throw guardError(
        503,
        "This AI operation is temporarily disabled",
        "AI_OPERATION_DISABLED",
      );
    }

    const recentCalls = await tx.aiCall.count({
      where: {
        userId: input.userId,
        operation: input.operation,
        createdAt: { gte: new Date(now.getTime() - 60_000) },
      },
    });
    if (recentCalls >= env.AI_SPEND_USER_REQUESTS_PER_60_SECONDS) {
      throw guardError(
        429,
        "Too many AI requests. Please try again shortly",
        "AI_RATE_LIMITED",
      );
    }

    const activeCall = await tx.aiCall.findFirst({
      where: {
        userId: input.userId,
        operation: input.operation,
        status: { in: [...ACTIVE_STATUSES] },
      },
      select: { id: true },
    });
    if (activeCall) {
      throw guardError(
        409,
        "Another AI request is already running",
        "AI_CONCURRENT_REQUEST",
        { aiCallId: activeCall.id },
      );
    }

    let creditReserved = false;
    if (!isSubscribed(user.subscriptionStatus)) {
      const creditUpdate = await tx.user.updateMany({
        where: { id: input.userId, credits: { gte: 1 } },
        data: { credits: { decrement: 1 } },
      });
      if (creditUpdate.count !== 1) {
        throw guardError(
          402,
          "User has no subscription and is out of credits",
          "AI_CREDITS_EXHAUSTED",
        );
      }
      creditReserved = true;
    }

    if (!(await reserveWindow(tx, platform.windowId, input.reservedMicroUsd))) {
      throw guardError(
        429,
        "The platform AI budget has been reached",
        "AI_PLATFORM_BUDGET_EXHAUSTED",
      );
    }
    if (
      !(await reserveWindow(tx, operation.windowId, input.reservedMicroUsd))
    ) {
      throw guardError(
        429,
        "The AI operation budget has been reached",
        "AI_OPERATION_BUDGET_EXHAUSTED",
      );
    }

    const call = await tx.aiCall.create({
      data: {
        createdAt: now,
        userId: input.userId,
        operation: input.operation,
        idempotencyKey: input.idempotencyKey,
        requestHash: input.requestHash,
        status: "RESERVED",
        model: input.model,
        pricingVersion: input.pricingVersion,
        reservedMicroUsd: input.reservedMicroUsd,
        creditReserved,
        leaseExpiresAt: new Date(now.getTime() + env.AI_SPEND_LEASE_MS),
      },
      select: { id: true },
    });
    return { kind: "admitted", aiCallId: call.id };
  });
}

export async function claimAiCall(
  aiCallId: string,
  db: DbClient = prisma,
): Promise<ClaimedAiCall> {
  return runSerializableTransaction(db, async (tx) => {
    await lockAiCall(tx, aiCallId);
    const providerAttemptId = randomUUID();
    const now = new Date();
    const claimed = await tx.aiCall.updateMany({
      where: {
        id: aiCallId,
        status: "RESERVED",
        leaseExpiresAt: { gt: now },
      },
      data: {
        status: "PROVIDER_STARTED",
        providerAttemptId,
        providerStartedAt: now,
        leaseExpiresAt: new Date(now.getTime() + env.AI_SPEND_LEASE_MS),
      },
    });
    if (claimed.count !== 1) {
      throw guardError(
        409,
        "AI request could not be claimed",
        "AI_CLAIM_CONFLICT",
        { aiCallId },
      );
    }
    return { aiCallId, providerAttemptId };
  });
}

export async function settleAiCallSuccess(
  input: SuccessSettlementInput,
  db: DbClient = prisma,
): Promise<void> {
  await runSerializableTransaction(db, async (tx) => {
    await lockAiCall(tx, input.aiCallId);
    const call = await tx.aiCall.findUnique({ where: { id: input.aiCallId } });
    if (!call || call.status === "SUCCEEDED") {
      return;
    }
    if (call.status !== "PROVIDER_STARTED") {
      throw new Error(
        `Cannot settle successful AI call ${input.aiCallId} from ${call.status}`,
      );
    }

    if (input.actualMicroUsd > call.reservedMicroUsd) {
      await lockAiPolicies(tx);
    }

    const periodStart = startOfUtcDay(call.createdAt);
    await moveReservationToSpent(
      tx,
      PLATFORM_SCOPE,
      PLATFORM_SCOPE_KEY,
      periodStart,
      call.reservedMicroUsd,
      input.actualMicroUsd,
    );
    await moveReservationToSpent(
      tx,
      OPERATION_SCOPE,
      call.operation,
      periodStart,
      call.reservedMicroUsd,
      input.actualMicroUsd,
    );
    const response = await tx.gptResponse.create({
      data: { userId: call.userId, content: input.responseContent },
      select: { id: true },
    });
    await tx.aiCall.update({
      where: { id: call.id },
      data: {
        status: "SUCCEEDED",
        responseId: response.id,
        actualMicroUsd: input.actualMicroUsd,
        settledMicroUsd: input.actualMicroUsd,
        providerRequestId: input.providerRequestId,
        inputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
        latencyMs: input.latencyMs,
        leaseExpiresAt: null,
        settledAt: new Date(),
      },
    });

    if (input.actualMicroUsd > call.reservedMicroUsd) {
      const policy = await tx.aiSpendPolicy.findUniqueOrThrow({
        where: {
          scope_scopeKey: {
            scope: PLATFORM_SCOPE,
            scopeKey: PLATFORM_SCOPE_KEY,
          },
        },
        select: { enabled: true, dailyBudgetMicroUsd: true },
      });
      await tx.aiSpendPolicy.update({
        where: {
          scope_scopeKey: {
            scope: PLATFORM_SCOPE,
            scopeKey: PLATFORM_SCOPE_KEY,
          },
        },
        data: { enabled: false },
      });
      await tx.aiControlAudit.create({
        data: {
          scope: PLATFORM_SCOPE,
          scopeKey: PLATFORM_SCOPE_KEY,
          action: "AUTO_DISABLE",
          before: {
            enabled: policy.enabled,
            dailyBudgetMicroUsd: policy.dailyBudgetMicroUsd.toString(),
          },
          after: {
            enabled: false,
            dailyBudgetMicroUsd: policy.dailyBudgetMicroUsd.toString(),
          },
          reason: "ACTUAL_COST_EXCEEDED_RESERVATION",
          aiCallId: call.id,
        },
      });
    }
  });
}

async function settleFailureInTransaction(
  tx: TransactionClient,
  input: FailureSettlementInput,
  allowedStatuses: Array<"RESERVED" | "PROVIDER_STARTED">,
): Promise<boolean> {
  await lockAiCall(tx, input.aiCallId);
  const call = await tx.aiCall.findUnique({ where: { id: input.aiCallId } });
  if (
    !call ||
    !allowedStatuses.includes(call.status as "RESERVED" | "PROVIDER_STARTED")
  ) {
    return false;
  }

  const outcomeUnknown = input.kind === "ambiguous";
  const chargeMicroUsd =
    input.kind === "definitive"
      ? 0n
      : (input.actualMicroUsd ?? call.reservedMicroUsd);
  const creditRefunded = await refundCredit(tx, call);
  await tx.aiCall.update({
    where: { id: call.id },
    data: {
      status: outcomeUnknown ? "OUTCOME_UNKNOWN" : "FAILED",
      actualMicroUsd: input.actualMicroUsd,
      settledMicroUsd: chargeMicroUsd,
      providerRequestId: input.providerRequestId,
      inputTokens: input.inputTokens,
      outputTokens: input.outputTokens,
      latencyMs: input.latencyMs,
      creditRefunded: call.creditRefunded || creditRefunded,
      errorCode: input.errorCode,
      errorMessage: input.errorMessage.slice(0, 500),
      leaseExpiresAt: null,
      settledAt: new Date(),
    },
  });

  const periodStart = startOfUtcDay(call.createdAt);
  if (chargeMicroUsd > 0n) {
    await moveReservationToSpent(
      tx,
      PLATFORM_SCOPE,
      PLATFORM_SCOPE_KEY,
      periodStart,
      call.reservedMicroUsd,
      chargeMicroUsd,
    );
    await moveReservationToSpent(
      tx,
      OPERATION_SCOPE,
      call.operation,
      periodStart,
      call.reservedMicroUsd,
      chargeMicroUsd,
    );
  } else {
    await releaseReservation(
      tx,
      PLATFORM_SCOPE,
      PLATFORM_SCOPE_KEY,
      periodStart,
      call.reservedMicroUsd,
    );
    await releaseReservation(
      tx,
      OPERATION_SCOPE,
      call.operation,
      periodStart,
      call.reservedMicroUsd,
    );
  }
  return true;
}

export async function settleAiCallFailure(
  input: FailureSettlementInput,
  db: DbClient = prisma,
): Promise<void> {
  await runSerializableTransaction(db, (tx) =>
    settleFailureInTransaction(tx, input, ["RESERVED", "PROVIDER_STARTED"]),
  );
}

export async function recoverStaleAiCalls(
  db: DbClient = prisma,
): Promise<number> {
  const staleCalls = await db.aiCall.findMany({
    where: {
      status: { in: [...ACTIVE_STATUSES] },
      leaseExpiresAt: { lte: new Date() },
    },
    orderBy: { leaseExpiresAt: "asc" },
    take: env.AI_SPEND_RECOVERY_BATCH_SIZE,
    select: { id: true, status: true },
  });

  let recovered = 0;
  for (const staleCall of staleCalls) {
    const providerStarted = staleCall.status === "PROVIDER_STARTED";
    const didRecover = await runSerializableTransaction(db, (tx) =>
      settleFailureInTransaction(
        tx,
        {
          aiCallId: staleCall.id,
          kind: providerStarted ? "ambiguous" : "definitive",
          errorCode: providerStarted
            ? "AI_OUTCOME_UNKNOWN"
            : "AI_STALE_BEFORE_PROVIDER",
          errorMessage: providerStarted
            ? "AI call lease expired after the provider started"
            : "AI call lease expired before the provider started",
        },
        ["RESERVED", "PROVIDER_STARTED"],
      ),
    );
    if (didRecover) {
      recovered += 1;
    }
  }
  return recovered;
}

export function defaultAdmissionInput(
  input: Omit<AdmitAiCallInput, "operation" | "model">,
): AdmitAiCallInput {
  return { ...input, operation: AI_OPERATION, model: AI_MODEL };
}
