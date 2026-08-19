import { HttpError, prisma } from "wasp/server";
import { createHash } from "node:crypto";

/**
 * Stable idempotency key derived from the caller + the exact request payload.
 * Identical requests (same user, same action, same args) produce the same key,
 * so a retried/duplicated call is blocked at the DB unique-constraint level
 * instead of being processed twice (防重复调用).
 *
 * NOTE: this blocks all-time duplicate *inputs*. If you want to allow
 * regenerating the same content, include a client nonce in the args.
 */
export function computeIdempotencyKey(
  userId: string,
  kind: string,
  payload: unknown,
): string {
  return createHash("sha256")
    .update(`${userId}:${kind}:${JSON.stringify(payload)}`)
    .digest("hex");
}

/**
 * Claims a pending usage row for this (user, idempotencyKey).
 * Throws 409 if an identical call is already recorded / in flight (the DB
 * @@unique([userId, idempotencyKey]) constraint fires). Returns the row id so
 * the caller can finalize or discard it later.
 */
export async function claimAiCall(params: {
  userId: string;
  idempotencyKey: string;
  kind: string;
  model: string;
}): Promise<string> {
  try {
    const row = await prisma.aiUsage.create({
      data: {
        userId: params.userId,
        idempotencyKey: params.idempotencyKey,
        kind: params.kind,
        model: params.model,
        status: "pending",
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostCents: 0,
      },
      select: { id: true },
    });
    return row.id;
  } catch (e: any) {
    if (e?.code === "P2002") {
      throw new HttpError(
        409,
        "Duplicate AI request detected. An identical call is already being processed.",
      );
    }
    throw e;
  }
}

export interface AiGuardOpts {
  maxPerMinute: number;
  dailyBudgetCents: number;
  reservedCostCents: number;
}

/**
 * Atomic rate-limit + budget pre-authorization.
 *
 * Runs inside a Prisma transaction and locks the user's AiQuota row with
 * SELECT ... FOR UPDATE, so concurrent requests for the same user serialize
 * and cannot both slip past the limit (the TOCTOU race the old in-memory
 * limiter had). We pre-reserve an estimated cost so a burst of concurrent
 * calls cannot overshoot the daily budget; the real cost is true-ed up after
 * the LLM responds.
 *
 * Requires Prisma 5+ (row-level locking via `lock: { mode: "forUpdate" }`).
 */
export async function guardAiCall(
  userId: string,
  opts: AiGuardOpts,
): Promise<void> {
  const now = new Date();
  const minuteBucket = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  const dayBucket = new Date();
  dayBucket.setHours(0, 0, 0, 0);

  await prisma.$transaction(async (tx) => {
    // Ensure the row exists, then lock it for the rest of this transaction.
    await tx.aiQuota.upsert({
      where: { userId },
      create: {
        userId,
        windowStart: minuteBucket,
        requestCount: 0,
        dayStart: dayBucket,
        spentCents: 0,
      },
      update: {},
    });

    const quota = await tx.aiQuota.findUniqueOrThrow({
      where: { userId },
      lock: { mode: "forUpdate" },
    });

    // Roll the counters over when the window has passed.
    const reqCount =
      quota.windowStart.getTime() < minuteBucket.getTime()
        ? 0
        : quota.requestCount;
    const spentCents =
      quota.dayStart.getTime() < dayBucket.getTime() ? 0 : quota.spentCents;

    if (reqCount >= opts.maxPerMinute) {
      throw new HttpError(
        429,
        `Rate limit exceeded. Max ${opts.maxPerMinute} AI requests per minute.`,
      );
    }
    // Reject if the reserved cost would push us past the daily budget.
    if (spentCents + opts.reservedCostCents > opts.dailyBudgetCents) {
      throw new HttpError(
        429,
        `Daily AI budget would be exceeded (${spentCents + opts.reservedCostCents}/${opts.dailyBudgetCents}¢ reserved). Try again tomorrow.`,
      );
    }

    await tx.aiQuota.update({
      where: { userId },
      data: {
        windowStart: minuteBucket,
        requestCount: reqCount + 1,
        dayStart: dayBucket,
        spentCents: spentCents + opts.reservedCostCents,
      },
    });
  });
}

/**
 * True-up after a successful LLM call: record the real token counts / cost and
 * release the over-reserved budget. `reservedCostCents` is an upper bound, so
 * the delta is <= 0 and the daily budget is never overshot.
 */
export async function finalizeAiCall(params: {
  usageId: string;
  userId: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  actualCostCents: number;
  reservedCostCents: number;
}): Promise<void> {
  const delta = params.actualCostCents - params.reservedCostCents;
  await prisma.$transaction(async (tx) => {
    await tx.aiUsage.update({
      where: { id: params.usageId },
      data: {
        status: "success",
        promptTokens: params.promptTokens,
        completionTokens: params.completionTokens,
        totalTokens: params.totalTokens,
        estimatedCostCents: params.actualCostCents,
      },
    });
    if (delta !== 0) {
      await tx.aiQuota.update({
        where: { userId: params.userId },
        data: { spentCents: { increment: delta } },
      });
    }
  });
}

/**
 * Drop the pending usage row so the user can retry the same input (the unique
 * constraint is freed). Only releases the pre-reserved budget when `releaseBudget`
 * is true — i.e. only if `guardAiCall` actually applied the reservation. If the
 * guard itself rejected the call it never reserved anything, so decrementing
 * would underflow the counter.
 */
export async function releaseAiCall(params: {
  usageId: string;
  userId: string;
  reservedCostCents: number;
  releaseBudget: boolean;
}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.aiUsage.delete({ where: { id: params.usageId } });
    if (params.releaseBudget) {
      await tx.aiQuota.update({
        where: { userId: params.userId },
        data: { spentCents: { decrement: params.reservedCostCents } },
      });
    }
  });
}

export function estimateCostCents(
  totalTokens: number,
  costPer1KTokensCents: number,
): number {
  return Math.ceil((totalTokens / 1000) * costPer1KTokensCents);
}
