import { prisma } from "wasp/server";
import type {
  AiAttempt,
  AiAttemptStatus,
  AiUsageStore,
  ClaimAttemptInput,
  ClaimAttemptResult,
  SettleAttemptInput,
} from "./store";

/**
 * Upper bound on a cached result payload, in characters.
 *
 * Idempotent replay needs the original answer on hand, but an unbounded text
 * column filled with model output is a slow way to run out of disk. Results over
 * this size are recorded as successful without a payload; a duplicate of one of
 * those is refused rather than re-run, which costs the caller an error but never
 * double-charges them.
 */
const MAX_RESULT_JSON_LENGTH = 100_000;

/**
 * How many duplicate candidates to pull before ranking them.
 *
 * The index prefix already restricts this to one user's repeats of one exact
 * request, so a handful is always enough to find both the newest settled match
 * and any in-flight one.
 */
const DUPLICATE_CANDIDATE_LIMIT = 5;

/**
 * True for a unique-constraint violation.
 *
 * Duck-typed on the error code instead of `instanceof
 * Prisma.PrismaClientKnownRequestError` on purpose: `instanceof` compares class
 * identity, which silently stops matching when more than one copy of
 * `@prisma/client` ends up in the module graph.
 */
function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "P2002"
  );
}

function toAiAttempt(row: {
  id: string;
  userId: string;
  operation: string;
  idempotencyKey: string;
  requestFingerprint: string;
  status: string;
  createdAt: Date;
  startedAt: Date;
  resultJson: string | null;
  creditsCharged: number;
}): AiAttempt {
  return {
    id: row.id,
    userId: row.userId,
    operation: row.operation,
    idempotencyKey: row.idempotencyKey,
    requestFingerprint: row.requestFingerprint,
    status: row.status as AiAttemptStatus,
    createdAt: row.createdAt,
    startedAt: row.startedAt,
    resultJson: row.resultJson,
    creditsCharged: row.creditsCharged,
  };
}

/**
 * Postgres-backed `AiUsageStore`.
 *
 * Every method is one statement. There is deliberately no transaction wrapping a
 * read and a write, because the guard's correctness comes from conditional
 * writes (`WHERE credits >= n`, `INSERT ... unique`) whose *result* is the
 * decision, rather than from isolation levels. That keeps the guard safe across
 * multiple server processes without any of them holding a lock while waiting on
 * the AI provider.
 */
export const prismaAiUsageStore: AiUsageStore = {
  async claimAttempt(input: ClaimAttemptInput): Promise<ClaimAttemptResult> {
    try {
      const created = await prisma.aiUsageLog.create({
        data: {
          userId: input.userId,
          operation: input.operation,
          idempotencyKey: input.idempotencyKey,
          requestFingerprint: input.requestFingerprint,
          status: "pending",
          startedAt: input.now,
        },
      });
      return { outcome: "claimed", attempt: toAiAttempt(created) };
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
      // Someone else holds this key. Whether they are still working on it is the
      // guard's decision, so just report what is on record.
      const existing = await prisma.aiUsageLog.findUniqueOrThrow({
        where: {
          userId_idempotencyKey: {
            userId: input.userId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      return { outcome: "duplicate", attempt: toAiAttempt(existing) };
    }
  },

  async reopenAttempt(input: {
    attemptId: string;
    fromStatuses: AiAttemptStatus[];
    abandonedBefore: Date;
    now: Date;
  }): Promise<boolean> {
    // `updateMany` rather than `update`, because it accepts a non-unique filter
    // and reports how many rows matched. That count is the lock: of several
    // concurrent retries, exactly one sees `count === 1`.
    const { count } = await prisma.aiUsageLog.updateMany({
      where: {
        id: input.attemptId,
        OR: [
          { status: { in: input.fromStatuses } },
          // A pending attempt whose process died still holds a slot; after the
          // timeout it becomes fair game.
          { status: "pending", startedAt: { lt: input.abandonedBefore } },
        ],
      },
      data: {
        status: "pending",
        startedAt: input.now,
        settledAt: null,
        rejectionReason: null,
        errorCode: null,
        attempts: { increment: 1 },
      },
    });
    return count === 1;
  },

  async findDuplicateAttempt(input: {
    userId: string;
    operation: string;
    requestFingerprint: string;
    settledSince: Date;
    liveSince: Date;
    createdBefore: Date;
    idBefore: string;
    excludeAttemptId: string;
  }): Promise<AiAttempt | null> {
    // The `(userId, operation, requestFingerprint)` index prefix narrows this to
    // the handful of times this user asked this exact question, so filtering and
    // ranking those few rows in memory costs nothing.
    const candidates = await prisma.aiUsageLog.findMany({
      where: {
        userId: input.userId,
        operation: input.operation,
        requestFingerprint: input.requestFingerprint,
        id: { not: input.excludeAttemptId },
        OR: [
          {
            status: "succeeded",
            resultJson: { not: null },
            settledAt: { gte: input.settledSince },
          },
          {
            status: "pending",
            startedAt: { gte: input.liveSince },
            // Strictly older than the caller, so a simultaneous pair resolves
            // to one winner instead of refusing both.
            OR: [
              { createdAt: { lt: input.createdBefore } },
              { createdAt: input.createdBefore, id: { lt: input.idBefore } },
            ],
          },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: DUPLICATE_CANDIDATE_LIMIT,
    });

    // An answer we can hand back beats a refusal, so a settled match wins even
    // when an in-flight one is more recent.
    const settled = candidates.find(
      (candidate) =>
        candidate.status === "succeeded" && candidate.resultJson !== null,
    );
    const best = settled ?? candidates[0];
    return best ? toAiAttempt(best) : null;
  },

  async countOlderLiveAttempts(input: {
    userId: string;
    createdBefore: Date;
    idBefore: string;
    startedAfter: Date;
  }): Promise<number> {
    return prisma.aiUsageLog.count({
      where: {
        userId: input.userId,
        status: "pending",
        startedAt: { gte: input.startedAfter },
        // Strict "older than mine" ordering on (createdAt, id). The id tie-break
        // matters because two requests in the same millisecond are common.
        OR: [
          { createdAt: { lt: input.createdBefore } },
          { createdAt: input.createdBefore, id: { lt: input.idBefore } },
        ],
      },
    });
  },

  async incrementCounter(input: {
    key: string;
    delta: number;
    expiresAt: Date;
  }): Promise<number> {
    try {
      const row = await prisma.aiUsageCounter.upsert({
        where: { key: input.key },
        create: {
          key: input.key,
          value: input.delta,
          expiresAt: input.expiresAt,
        },
        update: { value: { increment: input.delta } },
      });
      return row.value;
    } catch (error) {
      if (!isUniqueConstraintViolation(error)) {
        throw error;
      }
      // Prisma implements `upsert` as a select followed by an insert-or-update,
      // so two concurrent first-writes can both attempt the insert and one loses.
      // The row now certainly exists, so a plain increment settles it.
      const row = await prisma.aiUsageCounter.update({
        where: { key: input.key },
        data: { value: { increment: input.delta } },
      });
      return row.value;
    }
  },

  async readCounter(key: string): Promise<number> {
    const row = await prisma.aiUsageCounter.findUnique({ where: { key } });
    return row?.value ?? 0;
  },

  async reserveCredits(input: {
    userId: string;
    amount: number;
  }): Promise<boolean> {
    // The whole point of this module in one statement:
    //   UPDATE "User" SET credits = credits - n WHERE id = ? AND credits >= n
    // The row lock Postgres takes for the update serialises concurrent callers,
    // so the balance can never go negative and two requests can never both
    // spend the same last credit.
    const { count } = await prisma.user.updateMany({
      where: { id: input.userId, credits: { gte: input.amount } },
      data: { credits: { decrement: input.amount } },
    });
    return count === 1;
  },

  async refundCredits(input: {
    userId: string;
    amount: number;
  }): Promise<void> {
    await prisma.user.update({
      where: { id: input.userId },
      data: { credits: { increment: input.amount } },
    });
  },

  async settleAttempt(input: SettleAttemptInput): Promise<void> {
    const resultJson =
      input.resultJson != null &&
      input.resultJson.length > MAX_RESULT_JSON_LENGTH
        ? null
        : input.resultJson;

    await prisma.aiUsageLog.update({
      where: { id: input.attemptId },
      data: {
        status: input.status,
        settledAt: input.now,
        model: input.model,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        costInMicroUsd: input.costInMicroUsd,
        creditsCharged: input.creditsCharged,
        latencyInMs: input.latencyInMs,
        errorCode: input.errorCode,
        rejectionReason: input.rejectionReason,
        resultJson,
        replayedFromAttemptId: input.replayedFromAttemptId,
      },
    });
  },
};
