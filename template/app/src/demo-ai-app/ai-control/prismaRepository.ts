import {
  AiAttemptOutcome,
  AiCreditStatus,
  AiInvocationStatus,
  Prisma,
  type AiInvocation,
  type GptResponse,
  type PrismaClient,
} from "@prisma/client";
import { SubscriptionStatus } from "../../payment/plans";
import { generatedScheduleSchema } from "../schedule";
import type { AiRuntimeConfig } from "./config";
import {
  isCommitOutcomeUnknown,
  isDefiniteTransactionAbort,
  isRetryableDatabaseError,
} from "./databaseErrors";
import type { ExecutionTask } from "./hashing";
import { AiInputLimitError } from "./limits";
import type {
  AiControlRepository,
  AiInvocationRecord,
  AiRequestErrorCode,
  FinalizeCommand,
  InvocationAdmissionCommand,
} from "./service";
import {
  FinalizerInvariantError,
  planLockedFinalizer,
  resolveInitialFinalizerLockMiss,
} from "./stateMachine";

const USER_LOCK_NAMESPACE = "ai-control:user:";
const GLOBAL_LOCK_NAME = "ai-control:global-admission:v1";
const REQUIRED_SAFETY_CONSTRAINTS = [
  "User_credits_nonnegative",
  "AiInvocation_state_shape",
  "AiInvocation_credit_shape",
  "AiInvocation_bounds",
  "AiInvocationAttempt_shape",
  "AiAttemptSuppressionBucket_shape",
] as const;

type InvocationWithResponse = AiInvocation & { response: GptResponse | null };

export class ControlledUserDeletionInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ControlledUserDeletionInvariantError";
  }
}

export type PrismaAiControlFaultPoint =
  | "FINALIZER_AFTER_LOCK"
  | "FINALIZER_AFTER_RESPONSE_CREATE"
  | "FINALIZER_AFTER_CAS";

export type PrismaAiControlFaultInjector = (
  point: PrismaAiControlFaultPoint,
  context: { invocationId: string },
) => void | Promise<void>;

export class PrismaAiControlRepository implements AiControlRepository {
  constructor(
    private readonly db: PrismaClient,
    private readonly recoveryDb: PrismaClient = db,
    private readonly injectFault?: PrismaAiControlFaultInjector,
  ) {}

  async hasRequiredSafetyContract(): Promise<boolean> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 500, 2_000);
        return hasSafetyContract(tx);
      },
      { maxWait: 500, timeout: 3_000 },
    );
  }

  async admitAttempt(
    input: Parameters<AiControlRepository["admitAttempt"]>[0],
  ): ReturnType<AiControlRepository["admitAttempt"]> {
    try {
      const decision = await this.db.$transaction(
        async (tx) => {
          await setLocalTimeouts(tx, 2_000, 5_000);
          await lockUser(tx, input.userId);
          const dbNow = await readDatabaseNow(tx);
          const windowStart = new Date(dbNow.getTime() - 60_000);
          const count = await tx.aiInvocationAttempt.count({
            where: {
              userId: input.userId,
              startedAt: { gt: windowStart, lte: dbNow },
            },
          });
          if (count >= input.maxAttemptsPerMinutePerUser) {
            const earliest = await tx.aiInvocationAttempt.findFirst({
              where: {
                userId: input.userId,
                startedAt: { gt: windowStart, lte: dbNow },
              },
              orderBy: [{ startedAt: "asc" }, { id: "asc" }],
              select: { startedAt: true },
            });
            return {
              kind: "REJECTED" as const,
              code: "AI_ATTEMPT_RATE_LIMITED" as const,
              retryAfterMs: Math.max(
                1,
                (earliest?.startedAt.getTime() ?? dbNow.getTime()) +
                  60_000 -
                  dbNow.getTime(),
              ),
              dbNow,
            };
          }

          const attempt = await tx.aiInvocationAttempt.create({
            data: {
              userId: input.userId,
              operation: input.operation,
              idempotencyKey: input.idempotencyKey,
              hours: input.hours,
              idempotencyPayloadHash: input.idempotencyPayloadHash,
              idempotencyHashVersion: input.idempotencyHashVersion,
              requestHashKeyId: input.requestHashKeyId,
              outcome: AiAttemptOutcome.RECEIVED,
              startedAt: dbNow,
              createdAt: dbNow,
            },
            select: { id: true },
          });
          return { kind: "ACCEPTED" as const, attemptId: attempt.id };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 2_000,
          timeout: 8_000,
        },
      );

      if (decision.kind === "REJECTED") {
        await this.bestEffortSuppressAttempt(
          input.userId,
          input.operation,
          decision.dbNow,
        );
        return {
          kind: decision.kind,
          code: decision.code,
          retryAfterMs: decision.retryAfterMs,
        };
      }
      return decision;
    } catch (error) {
      if (!isDefiniteTransactionAbort(error)) throw error;
      return {
        kind: "REJECTED",
        code: "AI_ADMISSION_BUSY",
        retryAfterMs: 1_000,
      };
    }
  }

  async findInvocationByKey(input: {
    userId: string;
    operation: "generateGptResponse";
    idempotencyKey: string;
    attemptId?: string;
    idempotencyPayloadHash?: string;
  }): Promise<AiInvocationRecord | null> {
    if (!input.attemptId) {
      const invocation = await findInvocationByUniqueKey(this.db, input);
      return invocation ? toInvocationRecord(invocation) : null;
    }
    if (!input.idempotencyPayloadHash) {
      throw new FinalizerInvariantError(
        "Attempt-aware invocation lookup requires the payload hash",
      );
    }
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 2_000, 5_000);
        await lockUser(tx, input.userId);
        const dbNow = await readDatabaseNow(tx);
        const invocation = await findInvocationByUniqueKey(tx, input);
        if (!invocation) return null;
        await linkAttemptToInvocation(
          tx,
          input.attemptId!,
          invocation,
          input.idempotencyPayloadHash!,
          dbNow,
        );
        return toInvocationRecord(invocation);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 8_000,
      },
    );
  }

  async readExecutionSnapshot(input: {
    userId: string;
    config: AiRuntimeConfig;
  }): Promise<ExecutionTask[]> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 2_000, 5_000);
        const metadata = await tx.$queryRaw<
          Array<{
            id: string;
            createdAt: Date;
            descriptionCharacters: number;
            timeCharacters: number;
            descriptionBytes: number;
            timeBytes: number;
          }>
        >`
          SELECT
            "id",
            "createdAt",
            char_length("description")::int AS "descriptionCharacters",
            char_length("time")::int AS "timeCharacters",
            octet_length("description")::int AS "descriptionBytes",
            octet_length("time")::int AS "timeBytes"
          FROM "Task"
          WHERE "userId" = ${input.userId}
          ORDER BY "createdAt" ASC, "id" ASC
          LIMIT ${input.config.maxTasks + 1}
        `;

        if (metadata.length < 1 || metadata.length > input.config.maxTasks) {
          throw new AiInputLimitError(
            `task count must be between 1 and ${input.config.maxTasks}`,
          );
        }
        let totalCharacters = 0;
        let totalBytes = 0;
        for (const task of metadata) {
          if (
            task.descriptionCharacters >
            input.config.maxTaskDescriptionCharacters
          ) {
            throw new AiInputLimitError(
              "task description exceeds character limit",
            );
          }
          if (task.timeCharacters > input.config.maxTaskTimeCharacters) {
            throw new AiInputLimitError("task time exceeds character limit");
          }
          totalCharacters += task.descriptionCharacters + task.timeCharacters;
          totalBytes += task.descriptionBytes + task.timeBytes;
        }
        if (totalCharacters > input.config.maxTotalTaskFieldCharacters) {
          throw new AiInputLimitError(
            "task fields exceed aggregate character limit",
          );
        }
        if (totalBytes > input.config.maxCanonicalRequestUtf8Bytes) {
          throw new AiInputLimitError(
            "task fields exceed canonical UTF-8 byte limit",
          );
        }

        return tx.task.findMany({
          where: {
            userId: input.userId,
            id: { in: metadata.map((task) => task.id) },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            createdAt: true,
            description: true,
            time: true,
          },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 2_000,
        timeout: 8_000,
      },
    );
  }

  async admitInvocation(
    command: InvocationAdmissionCommand,
  ): ReturnType<AiControlRepository["admitInvocation"]> {
    try {
      return await this.runInvocationAdmission(command);
    } catch (error) {
      if (isDefiniteTransactionAbort(error)) {
        await this.completeAttemptRejection({
          attemptId: command.attemptId,
          code: "AI_ADMISSION_BUSY",
          httpStatus: 503,
        });
        return {
          kind: "REJECTED",
          code: "AI_ADMISSION_BUSY",
          retryAfterMs: 1_000,
        };
      }
      if (isCommitOutcomeUnknown(error)) {
        return this.recoverAdmissionOutcome(command, error);
      }
      throw error;
    }
  }

  async finalize(command: FinalizeCommand): Promise<AiInvocationRecord> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      try {
        const terminal = await this.runFinalizer(command);
        if (terminal) return terminal;
        return this.readStoredTerminal(command);
      } catch (error) {
        if (error instanceof FinalizerInvariantError) {
          console.error("AI finalizer invariant violation", {
            invocationId: command.invocationId,
            error,
          });
          throw error;
        }
        if (!isRetryableDatabaseError(error)) throw error;
        lastError = error;
        let stored: AiInvocationRecord | null = null;
        try {
          stored = await this.tryReadInvocation(command.invocationId);
        } catch (readError) {
          if (!isRetryableDatabaseError(readError)) throw readError;
          lastError = readError;
        }
        if (stored && stored.status !== "RUNNING") {
          if (
            stored.status === "SUCCEEDED" &&
            stored.responseId !== command.responseId
          ) {
            throw new FinalizerInvariantError(
              "Finalizer recovery found a different success response ID",
            );
          }
          return stored;
        }
        if (attempt < 2) await boundedBackoff(attempt);
      }
    }
    const stored = await this.tryReadInvocation(command.invocationId);
    if (stored) return stored;
    throw lastError;
  }

  async completeAttemptRejection(input: {
    attemptId: string;
    code: AiRequestErrorCode;
    httpStatus: number;
  }): Promise<void> {
    const outcome = attemptOutcomeForCode(input.code);
    await this.db.$transaction(async (tx) => {
      const dbNow = await readDatabaseNow(tx);
      await tx.aiInvocationAttempt.updateMany({
        where: {
          id: input.attemptId,
          invocationId: null,
          outcome: AiAttemptOutcome.RECEIVED,
        },
        data: {
          outcome,
          httpStatus: input.httpStatus,
          errorCode: input.code,
          completedAt: dbNow,
        },
      });
    });
  }

  async reapExpired(limit = 100): Promise<number> {
    let candidates: Array<{ id: string; leaseVersion: number }> = [];
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      try {
        candidates = await this.readExpiredCandidates(limit);
        break;
      } catch (error) {
        if (!isRetryableDatabaseError(error)) throw error;
        if (attempt === 1) {
          console.error("AI reaper candidate scan exhausted DB retry", {
            error,
          });
          return 0;
        }
        await boundedBackoff(attempt);
      }
    }
    let reaped = 0;
    for (const candidate of candidates) {
      for (let attempt = 0; attempt <= 1; attempt += 1) {
        try {
          if (
            await this.finalizeExpiredUnknown(
              candidate.id,
              candidate.leaseVersion,
            )
          ) {
            reaped += 1;
          }
          break;
        } catch (error) {
          if (error instanceof FinalizerInvariantError) throw error;
          if (!isRetryableDatabaseError(error)) throw error;
          if (attempt === 1) {
            console.error("AI reaper finalizer exhausted DB retry", {
              invocationId: candidate.id,
              error,
            });
            break;
          }
          await boundedBackoff(attempt);
        }
      }
    }
    return reaped;
  }

  async cleanupAttempts(retentionDays = 30, limit = 1_000): Promise<number> {
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      try {
        return await this.runAttemptCleanup(retentionDays, limit);
      } catch (error) {
        if (!isRetryableDatabaseError(error)) throw error;
        if (attempt === 1) {
          console.error("AI attempt retention exhausted DB retry", { error });
          return 0;
        }
        await boundedBackoff(attempt);
      }
    }
    return 0;
  }

  async deleteUserControlled(
    userId: string,
  ): Promise<
    | { kind: "DELETED" }
    | { kind: "NOT_FOUND" }
    | { kind: "REJECTED_RUNNING"; runningInvocationCount: number }
  > {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 2_000, 8_000);
        await lockUser(tx, userId);
        await readDatabaseNow(tx);

        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true },
        });
        if (!user) return { kind: "NOT_FOUND" as const };

        const runningInvocationCount = await tx.aiInvocation.count({
          where: { userId, status: AiInvocationStatus.RUNNING },
        });
        if (runningInvocationCount > 0) {
          return {
            kind: "REJECTED_RUNNING" as const,
            runningInvocationCount,
          };
        }

        await tx.aiInvocationAttempt.deleteMany({ where: { userId } });
        await tx.aiAttemptSuppressionBucket.deleteMany({ where: { userId } });
        await tx.aiInvocation.deleteMany({ where: { userId } });
        await tx.gptResponse.deleteMany({ where: { userId } });

        const deleted = await tx.user.deleteMany({ where: { id: userId } });
        if (deleted.count !== 1) {
          throw new ControlledUserDeletionInvariantError(
            "Controlled user deletion lost the locked User row",
          );
        }
        return { kind: "DELETED" as const };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 10_000,
      },
    );
  }

  private async readExpiredCandidates(
    limit: number,
  ): Promise<Array<{ id: string; leaseVersion: number }>> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 500, 5_000);
        return tx.$queryRaw<Array<{ id: string; leaseVersion: number }>>`
          SELECT "id", "leaseVersion"
          FROM "AiInvocation"
          WHERE "status" = 'RUNNING'
            AND "leaseExpiresAt" <= clock_timestamp()
          ORDER BY "leaseExpiresAt" ASC, "id" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${limit}
        `;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 8_000,
      },
    );
  }

  private async runAttemptCleanup(
    retentionDays: number,
    limit: number,
  ): Promise<number> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 500, 10_000);
        const rows = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "AiInvocationAttempt"
          WHERE "createdAt" < clock_timestamp() - (${retentionDays} * interval '1 day')
          ORDER BY "createdAt" ASC, "id" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT ${limit}
        `;
        const ids = rows.map((row) => row.id);
        const deleted =
          ids.length > 0
            ? await tx.aiInvocationAttempt.deleteMany({
                where: { id: { in: ids } },
              })
            : { count: 0 };
        await tx.$executeRaw`
          WITH candidates AS (
            SELECT "id"
            FROM "AiAttemptSuppressionBucket"
            WHERE "createdAt" < clock_timestamp() - (${retentionDays} * interval '1 day')
            ORDER BY "createdAt" ASC, "id" ASC
            FOR UPDATE SKIP LOCKED
            LIMIT ${limit}
          )
          DELETE FROM "AiAttemptSuppressionBucket" AS bucket
          USING candidates
          WHERE bucket."id" = candidates."id"
        `;
        return deleted.count;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 15_000,
      },
    );
  }

  private async runInvocationAdmission(
    command: InvocationAdmissionCommand,
  ): ReturnType<AiControlRepository["admitInvocation"]> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 2_000, 8_000);
        await lockUser(tx, command.userId);
        await lockGlobal(tx);
        const dbNow = await readDatabaseNow(tx);

        const existing = await tx.aiInvocation.findUnique({
          where: {
            userId_operation_idempotencyKey: {
              userId: command.userId,
              operation: command.operation,
              idempotencyKey: command.idempotencyKey,
            },
          },
          include: { response: true },
        });
        if (existing) {
          await linkAttemptToInvocation(
            tx,
            command.attemptId,
            existing,
            command.idempotencyPayloadHash,
            dbNow,
          );
          return {
            kind: "EXISTING" as const,
            invocation: toInvocationRecord(existing),
          };
        }

        if (
          !command.config.operationsEnabled ||
          !(await hasSafetyContract(tx))
        ) {
          await rejectAttempt(
            tx,
            command.attemptId,
            AiAttemptOutcome.REJECTED_DEPLOYMENT_DISABLED,
            "AI_OPERATION_DISABLED",
            503,
            dbNow,
          );
          return {
            kind: "REJECTED" as const,
            code: "AI_OPERATION_DISABLED" as const,
            retryAfterMs: null,
          };
        }

        const [userInFlight, globalInFlight] = await Promise.all([
          tx.aiInvocation.count({
            where: {
              userId: command.userId,
              status: AiInvocationStatus.RUNNING,
            },
          }),
          tx.aiInvocation.count({
            where: { status: AiInvocationStatus.RUNNING },
          }),
        ]);
        if (
          userInFlight >= command.config.maxInFlightPerUser ||
          globalInFlight >= command.config.maxGlobalInFlight
        ) {
          await rejectAttempt(
            tx,
            command.attemptId,
            AiAttemptOutcome.REJECTED_RATE_LIMIT,
            "AI_CONCURRENCY_LIMITED",
            429,
            dbNow,
          );
          return {
            kind: "REJECTED" as const,
            code: "AI_CONCURRENCY_LIMITED" as const,
            retryAfterMs: 3_000,
          };
        }

        const minuteStart = new Date(dbNow.getTime() - 60_000);
        const dayStart = new Date(
          Date.UTC(
            dbNow.getUTCFullYear(),
            dbNow.getUTCMonth(),
            dbNow.getUTCDate(),
          ),
        );
        const [minuteDispatches, dayDispatches] = await Promise.all([
          tx.aiInvocation.count({
            where: {
              userId: command.userId,
              providerDispatchStartedAt: { gt: minuteStart, lte: dbNow },
            },
          }),
          tx.aiInvocation.count({
            where: {
              userId: command.userId,
              providerDispatchStartedAt: { gte: dayStart, lte: dbNow },
            },
          }),
        ]);
        if (
          minuteDispatches >= command.config.maxDispatchesPerMinutePerUser ||
          dayDispatches >= command.config.maxDispatchesPerUtcDayPerUser
        ) {
          let retryAfterMs = nextUtcDay(dbNow).getTime() - dbNow.getTime();
          if (dayDispatches < command.config.maxDispatchesPerUtcDayPerUser) {
            const earliest = await tx.aiInvocation.findFirst({
              where: {
                userId: command.userId,
                providerDispatchStartedAt: { gt: minuteStart, lte: dbNow },
              },
              orderBy: [{ providerDispatchStartedAt: "asc" }, { id: "asc" }],
              select: { providerDispatchStartedAt: true },
            });
            retryAfterMs = Math.max(
              1,
              (earliest?.providerDispatchStartedAt.getTime() ??
                dbNow.getTime()) +
                60_000 -
                dbNow.getTime(),
            );
          }
          await rejectAttempt(
            tx,
            command.attemptId,
            AiAttemptOutcome.REJECTED_RATE_LIMIT,
            "AI_DISPATCH_RATE_LIMITED",
            429,
            dbNow,
          );
          return {
            kind: "REJECTED" as const,
            code: "AI_DISPATCH_RATE_LIMITED" as const,
            retryAfterMs,
          };
        }

        const users = await tx.$queryRaw<
          Array<{ credits: number; subscriptionStatus: string | null }>
        >`
          SELECT "credits", "subscriptionStatus"
          FROM "User"
          WHERE "id" = ${command.userId}
          FOR UPDATE
        `;
        const user = users[0];
        if (!user) throw new Error("Authenticated user no longer exists");
        const subscribed =
          user.subscriptionStatus === SubscriptionStatus.Active ||
          user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd;
        if (!subscribed && user.credits <= 0) {
          await rejectAttempt(
            tx,
            command.attemptId,
            AiAttemptOutcome.REJECTED_NO_CREDIT,
            "AI_CREDIT_REQUIRED",
            402,
            dbNow,
          );
          return {
            kind: "REJECTED" as const,
            code: "AI_CREDIT_REQUIRED" as const,
            retryAfterMs: null,
          };
        }
        if (!subscribed) {
          const reserved = await tx.user.updateMany({
            where: { id: command.userId, credits: { gt: 0 } },
            data: { credits: { decrement: 1 } },
          });
          if (reserved.count !== 1) {
            throw new FinalizerInvariantError("Credit reservation CAS failed");
          }
        }

        const invocation = await tx.aiInvocation.create({
          data: {
            userId: command.userId,
            operation: command.operation,
            operationVersion: command.config.operationVersion,
            idempotencyKey: command.idempotencyKey,
            hours: command.hours,
            idempotencyPayloadHash: command.idempotencyPayloadHash,
            idempotencyHashVersion: command.idempotencyHashVersion,
            requestHashKeyId: command.requestHashKeyId,
            executionSnapshotHash: command.executionSnapshotHash,
            executionSnapshotHashVersion: command.executionSnapshotHashVersion,
            configFingerprint: command.configFingerprint,
            status: AiInvocationStatus.RUNNING,
            provider: command.config.provider,
            model: command.config.model,
            promptTemplateVersion: command.config.promptTemplateVersion,
            toolSchemaVersion: command.config.toolSchemaVersion,
            temperature: command.config.temperature,
            maxCompletionTokens: command.config.maxCompletionTokens,
            providerTimeoutMs: command.config.providerTimeoutMs,
            providerMaxRetries: command.config.providerMaxRetries,
            providerDispatchStartedAt: dbNow,
            taskCount: command.tasks.length,
            taskFieldCharacters: command.taskFieldCharacters,
            canonicalRequestUtf8Bytes: command.canonicalRequestUtf8Bytes,
            creditAmount: subscribed ? 0 : 1,
            creditStatus: subscribed
              ? AiCreditStatus.NOT_REQUIRED
              : AiCreditStatus.RESERVED,
            leaseOwner: command.leaseOwner,
            leaseVersion: 1,
            leaseExpiresAt: new Date(
              dbNow.getTime() + command.config.leaseDurationMs,
            ),
            lastTransitionAt: dbNow,
            startedAt: dbNow,
            createdAt: dbNow,
          },
          include: { response: true },
        });
        const linked = await tx.aiInvocationAttempt.updateMany({
          where: {
            id: command.attemptId,
            invocationId: null,
            outcome: AiAttemptOutcome.RECEIVED,
          },
          data: {
            invocationId: invocation.id,
            executionSnapshotHash: invocation.executionSnapshotHash,
            executionSnapshotHashVersion:
              invocation.executionSnapshotHashVersion,
            outcome: AiAttemptOutcome.ACCEPTED,
          },
        });
        if (linked.count !== 1) {
          throw new FinalizerInvariantError("Attempt link CAS failed");
        }
        return {
          kind: "ACCEPTED" as const,
          invocation: toInvocationRecord(invocation),
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 10_000,
      },
    );
  }

  private async recoverAdmissionOutcome(
    command: InvocationAdmissionCommand,
    originalError: unknown,
  ): ReturnType<AiControlRepository["admitInvocation"]> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const result = await this.recoverAdmissionOnce(command);
        if (result) return result;
      } catch (error) {
        if (!isRetryableDatabaseError(error)) throw error;
      }
      if (attempt < 1) await boundedBackoff(attempt);
    }
    console.error("AI admission recovery exhausted DB retry", {
      originalError,
    });
    return {
      kind: "REJECTED",
      code: "AI_ADMISSION_BUSY",
      retryAfterMs: 1_000,
    };
  }

  private async recoverAdmissionOnce(
    command: InvocationAdmissionCommand,
  ): Promise<Awaited<
    ReturnType<AiControlRepository["admitInvocation"]>
  > | null> {
    const storedInvocation = await findInvocationByUniqueKey(
      this.recoveryDb,
      command,
    );
    const stored = storedInvocation
      ? toInvocationRecord(storedInvocation)
      : null;
    if (stored) {
      await this.linkRecoveredAttempt(command);
      return {
        kind:
          stored.leaseOwner === command.leaseOwner ? "ACCEPTED" : "EXISTING",
        invocation: stored,
      };
    }
    const updated = await this.recoveryDb.$transaction(async (tx) => {
      const dbNow = await readDatabaseNow(tx);
      return tx.aiInvocationAttempt.updateMany({
        where: {
          id: command.attemptId,
          invocationId: null,
          outcome: AiAttemptOutcome.RECEIVED,
        },
        data: {
          outcome: AiAttemptOutcome.REJECTED_ADMISSION_BUSY,
          httpStatus: 503,
          errorCode: "AI_ADMISSION_BUSY",
          completedAt: dbNow,
        },
      });
    });
    const afterInvocation = await findInvocationByUniqueKey(
      this.recoveryDb,
      command,
    );
    const afterUpdate = afterInvocation
      ? toInvocationRecord(afterInvocation)
      : null;
    if (afterUpdate) {
      await this.linkRecoveredAttempt(command);
      return {
        kind:
          afterUpdate.leaseOwner === command.leaseOwner
            ? "ACCEPTED"
            : "EXISTING",
        invocation: afterUpdate,
      };
    }
    if (updated.count === 1) {
      return {
        kind: "REJECTED",
        code: "AI_ADMISSION_BUSY",
        retryAfterMs: 1_000,
      };
    }
    return null;
  }

  private async linkRecoveredAttempt(
    command: InvocationAdmissionCommand,
  ): Promise<void> {
    await this.recoveryDb.$transaction(async (tx) => {
      await setLocalTimeouts(tx, 2_000, 5_000);
      await lockUser(tx, command.userId);
      const invocation = await findInvocationByUniqueKey(tx, command);
      if (!invocation) return;
      const dbNow = await readDatabaseNow(tx);
      await linkAttemptToInvocation(
        tx,
        command.attemptId,
        invocation,
        command.idempotencyPayloadHash,
        dbNow,
      );
    });
  }

  private async runFinalizer(
    command: FinalizeCommand,
  ): Promise<AiInvocationRecord | null> {
    return this.db.$transaction(
      async (tx) => {
        await setLocalTimeouts(tx, 2_000, 5_000);
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "AiInvocation"
          WHERE "id" = ${command.invocationId}
            AND "status" = 'RUNNING'
            AND "leaseOwner" = ${command.leaseOwner}
            AND "leaseVersion" = ${command.leaseVersion}
          FOR UPDATE
        `;
        if (locked.length === 0) return null;
        await this.injectFault?.("FINALIZER_AFTER_LOCK", {
          invocationId: command.invocationId,
        });
        const invocation = await tx.aiInvocation.findUniqueOrThrow({
          where: { id: command.invocationId },
          include: { response: true },
        });
        const dbNow = await readDatabaseNow(tx);
        const plan = planLockedFinalizer(
          {
            status: invocation.status,
            creditStatus: invocation.creditStatus,
            creditAmount: invocation.creditAmount,
            responseId: invocation.responseId,
          },
          command.outcome.kind === "SUCCESS"
            ? { kind: "SUCCESS", responseId: command.responseId }
            : { kind: "FAILURE", errorCode: command.outcome.errorCode },
        );

        if (command.outcome.kind === "SUCCESS") {
          await tx.gptResponse.create({
            data: {
              id: command.responseId,
              userId: invocation.userId,
              content: JSON.stringify(command.outcome.schedule),
            },
          });
          await this.injectFault?.("FINALIZER_AFTER_RESPONSE_CREATE", {
            invocationId: command.invocationId,
          });
        }
        const claimed = await tx.aiInvocation.updateMany({
          where: {
            id: invocation.id,
            status: AiInvocationStatus.RUNNING,
            leaseOwner: command.leaseOwner,
            leaseVersion: command.leaseVersion,
            creditStatus: invocation.creditStatus,
          },
          data: {
            status: plan.status,
            responseId: plan.responseId,
            errorCode: plan.errorCode,
            completedAt: dbNow,
            lastTransitionAt: dbNow,
            creditStatus: plan.creditStatus,
            providerRequestId: command.outcome.providerRequestId,
            inputTokens: command.outcome.inputTokens,
            outputTokens: command.outcome.outputTokens,
            totalTokens: command.outcome.totalTokens,
          },
        });
        if (claimed.count !== 1) {
          throw new FinalizerInvariantError(
            "Locked finalizer CAS returned zero",
          );
        }
        await this.injectFault?.("FINALIZER_AFTER_CAS", {
          invocationId: command.invocationId,
        });
        if (plan.creditDelta === 1) {
          await tx.user.update({
            where: { id: invocation.userId },
            data: { credits: { increment: 1 } },
          });
        }
        await tx.aiInvocationAttempt.updateMany({
          where: { invocationId: invocation.id, completedAt: null },
          data: {
            outcome: terminalAttemptOutcome(command.outcome),
            httpStatus: terminalHttpStatus(command.outcome),
            errorCode: plan.errorCode,
            completedAt: dbNow,
          },
        });
        const saved = await tx.aiInvocation.findUniqueOrThrow({
          where: { id: invocation.id },
          include: { response: true },
        });
        return toInvocationRecord(saved);
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 2_000,
        timeout: 8_000,
      },
    );
  }

  private async finalizeExpiredUnknown(
    invocationId: string,
    leaseVersion: number,
  ): Promise<boolean> {
    try {
      return await this.db.$transaction(
        async (tx) => {
          await setLocalTimeouts(tx, 500, 5_000);
          const locked = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "AiInvocation"
            WHERE "id" = ${invocationId}
              AND "status" = 'RUNNING'
              AND "leaseVersion" = ${leaseVersion}
              AND "leaseExpiresAt" <= clock_timestamp()
            FOR UPDATE SKIP LOCKED
          `;
          if (locked.length === 0) return false;
          const invocation = await tx.aiInvocation.findUniqueOrThrow({
            where: { id: invocationId },
          });
          const dbNow = await readDatabaseNow(tx);
          const plan = planLockedFinalizer(
            {
              status: invocation.status,
              creditStatus: invocation.creditStatus,
              creditAmount: invocation.creditAmount,
              responseId: invocation.responseId,
            },
            { kind: "FAILURE", errorCode: "PROVIDER_OUTCOME_UNKNOWN" },
          );
          const claimed = await tx.aiInvocation.updateMany({
            where: {
              id: invocation.id,
              status: AiInvocationStatus.RUNNING,
              leaseVersion,
              creditStatus: invocation.creditStatus,
              leaseExpiresAt: { lte: dbNow },
            },
            data: {
              status: AiInvocationStatus.OUTCOME_UNKNOWN,
              errorCode: "PROVIDER_OUTCOME_UNKNOWN",
              completedAt: dbNow,
              lastTransitionAt: dbNow,
              creditStatus: plan.creditStatus,
            },
          });
          if (claimed.count !== 1) {
            throw new FinalizerInvariantError(
              "Locked reaper CAS returned zero",
            );
          }
          if (plan.creditDelta === 1) {
            await tx.user.update({
              where: { id: invocation.userId },
              data: { credits: { increment: 1 } },
            });
          }
          await tx.aiInvocationAttempt.updateMany({
            where: { invocationId, completedAt: null },
            data: {
              outcome: AiAttemptOutcome.OUTCOME_UNKNOWN,
              httpStatus: 503,
              errorCode: "PROVIDER_OUTCOME_UNKNOWN",
              completedAt: dbNow,
            },
          });
          return true;
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          maxWait: 2_000,
          timeout: 8_000,
        },
      );
    } catch (error) {
      if (error instanceof FinalizerInvariantError) {
        console.error("AI reaper invariant violation", { invocationId, error });
      }
      throw error;
    }
  }

  private async readStoredTerminal(
    command: FinalizeCommand,
  ): Promise<AiInvocationRecord> {
    const stored = await this.tryReadInvocation(command.invocationId);
    const resolved = resolveInitialFinalizerLockMiss({
      storedStatus: stored?.status ?? null,
      storedResponseId: stored?.responseId ?? null,
      localOutcome:
        command.outcome.kind === "SUCCESS"
          ? { kind: "SUCCESS", responseId: command.responseId }
          : { kind: "FAILURE", errorCode: command.outcome.errorCode },
    });
    if (!stored || stored.status !== resolved.status) {
      throw new FinalizerInvariantError(
        "Stored finalizer terminal disappeared",
      );
    }
    return stored;
  }

  private async tryReadInvocation(
    invocationId: string,
  ): Promise<AiInvocationRecord | null> {
    const invocation = await this.recoveryDb.aiInvocation.findUnique({
      where: { id: invocationId },
      include: { response: true },
    });
    return invocation ? toInvocationRecord(invocation) : null;
  }

  private async bestEffortSuppressAttempt(
    userId: string,
    operation: string,
    dbNow: Date,
  ): Promise<void> {
    const windowStartedAt = new Date(dbNow);
    windowStartedAt.setUTCSeconds(0, 0);
    try {
      await this.db.aiAttemptSuppressionBucket.upsert({
        where: {
          userId_operation_windowStartedAt: {
            userId,
            operation,
            windowStartedAt,
          },
        },
        create: {
          userId,
          operation,
          windowStartedAt,
          firstSuppressedAt: dbNow,
          lastSuppressedAt: dbNow,
        },
        update: {
          suppressedAttemptCount: { increment: 1 },
          lastSuppressedAt: dbNow,
        },
      });
    } catch (error) {
      console.warn("Failed to aggregate suppressed AI attempt", { error });
    }
  }
}

async function setLocalTimeouts(
  tx: Prisma.TransactionClient,
  lockTimeoutMs: number,
  statementTimeoutMs: number,
): Promise<void> {
  await tx.$queryRaw`
    SELECT
      set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true),
      set_config('statement_timeout', ${`${statementTimeoutMs}ms`}, true)
  `;
}

async function lockUser(
  tx: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  await tx.$queryRaw<Array<{ locked: number }>>`
    SELECT 1::int AS "locked"
    FROM pg_advisory_xact_lock(
      hashtextextended(${USER_LOCK_NAMESPACE + userId}, 0)
    )
  `;
}

async function lockGlobal(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$queryRaw<Array<{ locked: number }>>`
    SELECT 1::int AS "locked"
    FROM pg_advisory_xact_lock(hashtextextended(${GLOBAL_LOCK_NAME}, 0))
  `;
}

async function readDatabaseNow(tx: Prisma.TransactionClient): Promise<Date> {
  const rows = await tx.$queryRaw<Array<{ dbNow: Date }>>`
    SELECT clock_timestamp() AS "dbNow"
  `;
  const dbNow = rows[0]?.dbNow;
  if (!dbNow) throw new Error("Database clock_timestamp() returned no row");
  return dbNow;
}

async function hasSafetyContract(
  tx: Prisma.TransactionClient,
): Promise<boolean> {
  const rows = await tx.$queryRaw<Array<{ name: string }>>`
    WITH required("name", "relation") AS (
      VALUES
        ('User_credits_nonnegative', '"User"'::regclass),
        ('AiInvocation_state_shape', '"AiInvocation"'::regclass),
        ('AiInvocation_credit_shape', '"AiInvocation"'::regclass),
        ('AiInvocation_bounds', '"AiInvocation"'::regclass),
        ('AiInvocationAttempt_shape', '"AiInvocationAttempt"'::regclass),
        ('AiAttemptSuppressionBucket_shape', '"AiAttemptSuppressionBucket"'::regclass)
    )
    SELECT constraint_row.conname AS "name"
    FROM pg_constraint AS constraint_row
    JOIN required
      ON required."name" = constraint_row.conname
     AND required."relation" = constraint_row.conrelid
    WHERE constraint_row.contype = 'c'
      AND constraint_row.convalidated = TRUE
  `;
  return (
    new Set(rows.map((row) => row.name)).size ===
    REQUIRED_SAFETY_CONSTRAINTS.length
  );
}

async function rejectAttempt(
  tx: Prisma.TransactionClient,
  attemptId: string,
  outcome: AiAttemptOutcome,
  errorCode: string,
  httpStatus: number,
  completedAt: Date,
): Promise<void> {
  await tx.aiInvocationAttempt.updateMany({
    where: {
      id: attemptId,
      invocationId: null,
      outcome: AiAttemptOutcome.RECEIVED,
    },
    data: { outcome, errorCode, httpStatus, completedAt },
  });
}

async function linkAttemptToInvocation(
  tx: Prisma.TransactionClient,
  attemptId: string,
  invocation: AiInvocation,
  incomingPayloadHash: string,
  dbNow: Date,
): Promise<void> {
  const isConflict = invocation.idempotencyPayloadHash !== incomingPayloadHash;
  await tx.aiInvocationAttempt.updateMany({
    where: {
      id: attemptId,
      invocationId: null,
      outcome: AiAttemptOutcome.RECEIVED,
    },
    data: {
      invocationId: invocation.id,
      executionSnapshotHash: invocation.executionSnapshotHash,
      executionSnapshotHashVersion: invocation.executionSnapshotHashVersion,
      outcome: isConflict
        ? AiAttemptOutcome.REJECTED_IDEMPOTENCY_CONFLICT
        : invocation.status === AiInvocationStatus.RUNNING
          ? AiAttemptOutcome.IN_PROGRESS
          : invocation.status === AiInvocationStatus.SUCCEEDED
            ? AiAttemptOutcome.REPLAYED
            : invocation.status === AiInvocationStatus.OUTCOME_UNKNOWN
              ? AiAttemptOutcome.OUTCOME_UNKNOWN
              : attemptOutcomeForCode(
                  invocation.errorCode ?? "PROVIDER_REJECTED",
                ),
      completedAt: dbNow,
      httpStatus: isConflict
        ? 409
        : invocation.status === AiInvocationStatus.SUCCEEDED
          ? 200
          : invocation.status === AiInvocationStatus.RUNNING
            ? 409
            : invocation.status === AiInvocationStatus.OUTCOME_UNKNOWN
              ? 503
              : 502,
      errorCode: isConflict ? "IDEMPOTENCY_KEY_REUSED" : invocation.errorCode,
    },
  });
}

async function findInvocationByUniqueKey(
  db: PrismaClient | Prisma.TransactionClient,
  input: {
    userId: string;
    operation: "generateGptResponse";
    idempotencyKey: string;
  },
): Promise<InvocationWithResponse | null> {
  return db.aiInvocation.findUnique({
    where: {
      userId_operation_idempotencyKey: {
        userId: input.userId,
        operation: input.operation,
        idempotencyKey: input.idempotencyKey,
      },
    },
    include: { response: true },
  });
}

function toInvocationRecord(
  invocation: InvocationWithResponse,
): AiInvocationRecord {
  let result: AiInvocationRecord["result"] = null;
  if (invocation.response) {
    try {
      result = generatedScheduleSchema.parse(
        JSON.parse(invocation.response.content),
      );
    } catch {
      result = null;
    }
  }
  return {
    id: invocation.id,
    idempotencyKey: invocation.idempotencyKey,
    idempotencyPayloadHash: invocation.idempotencyPayloadHash,
    status: invocation.status,
    errorCode: invocation.errorCode as AiInvocationRecord["errorCode"],
    responseId: invocation.responseId,
    result,
    leaseOwner: invocation.leaseOwner,
    leaseVersion: invocation.leaseVersion,
  };
}

function attemptOutcomeForCode(code: string): AiAttemptOutcome {
  switch (code) {
    case "INVALID_INPUT":
      return AiAttemptOutcome.REJECTED_INVALID_INPUT;
    case "AI_INPUT_LIMIT_EXCEEDED":
      return AiAttemptOutcome.REJECTED_INPUT_LIMIT;
    case "AI_CREDIT_REQUIRED":
      return AiAttemptOutcome.REJECTED_NO_CREDIT;
    case "AI_ADMISSION_BUSY":
      return AiAttemptOutcome.REJECTED_ADMISSION_BUSY;
    case "AI_OPERATION_DISABLED":
      return AiAttemptOutcome.REJECTED_DEPLOYMENT_DISABLED;
    case "IDEMPOTENCY_KEY_REUSED":
      return AiAttemptOutcome.REJECTED_IDEMPOTENCY_CONFLICT;
    case "PROVIDER_REJECTED":
      return AiAttemptOutcome.PROVIDER_REJECTED;
    case "PROVIDER_OUTPUT_INVALID":
      return AiAttemptOutcome.PROVIDER_OUTPUT_INVALID;
    case "LOCAL_DISPATCH_FAILED":
      return AiAttemptOutcome.LOCAL_DISPATCH_FAILED;
    case "PROVIDER_OUTCOME_UNKNOWN":
      return AiAttemptOutcome.OUTCOME_UNKNOWN;
    case "SUCCEEDED":
      return AiAttemptOutcome.SUCCEEDED;
    default:
      return AiAttemptOutcome.REJECTED_RATE_LIMIT;
  }
}

function terminalAttemptOutcome(
  outcome: FinalizeCommand["outcome"],
): AiAttemptOutcome {
  return outcome.kind === "SUCCESS"
    ? AiAttemptOutcome.SUCCEEDED
    : attemptOutcomeForCode(outcome.errorCode);
}

function terminalHttpStatus(outcome: FinalizeCommand["outcome"]): number {
  if (outcome.kind === "SUCCESS") return 200;
  switch (outcome.errorCode) {
    case "LOCAL_DISPATCH_FAILED":
      return 500;
    case "PROVIDER_REJECTED":
    case "PROVIDER_OUTPUT_INVALID":
      return 502;
    case "PROVIDER_OUTCOME_UNKNOWN":
      return 503;
  }
}

function nextUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1),
  );
}

async function boundedBackoff(attempt: number): Promise<void> {
  const delayMs = attempt === 0 ? 100 : 300;
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}
