import { Prisma } from "@prisma/client";
import { type User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  AI_CALL_RESERVED_CREDIT_AMOUNT,
  AI_CALL_STATUS,
  calculateRateLimitRetryAfterMs,
  createAiRequestHash,
  getAiRateLimitPolicy,
  isAiRateLimitExceeded,
  shouldCountStatusForRateLimit,
  shouldRefundReservedCredit,
} from "./usagePolicy";
import { buildAiCallSuccessUpdate, calculateDurationMs } from "./usageUpdates";

type ReserveAiCallQuotaArgs = {
  user: User;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  isSubscribed: boolean;
};

type ReserveAiCallQuotaResult =
  | {
      kind: "reserved";
      ledgerId: string;
    }
  | {
      kind: "alreadySucceeded";
      responseContent: string;
    };

type ReservationAttempt =
  | {
      kind: "reserved";
      ledgerId: string;
    }
  | {
      kind: "rateLimited";
      retryAfterMs: number;
    }
  | {
      kind: "insufficientCredits";
    }
  | {
      kind: "duplicatePending";
    };

export async function reserveAiCallQuota({
  user,
  operation,
  idempotencyKey,
  requestHash,
  isSubscribed,
}: ReserveAiCallQuotaArgs): Promise<ReserveAiCallQuotaResult> {
  const existingCall = await findExistingLedgerEntry({
    userId: user.id,
    operation,
    idempotencyKey,
  });

  if (existingCall) {
    return resolveExistingLedgerEntry(existingCall, requestHash);
  }

  const duplicatePendingCall = await prisma.aiCallLedger.findFirst({
    where: {
      userId: user.id,
      operation,
      requestHash,
      status: AI_CALL_STATUS.Pending,
    },
    select: {
      id: true,
    },
  });

  if (duplicatePendingCall) {
    throw new HttpError(409, "An identical AI request is already running.");
  }

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const reservation = await prisma.$transaction(
        async (tx): Promise<ReservationAttempt> => {
          const policy = getAiRateLimitPolicy(isSubscribed);
          const windowStart = new Date(Date.now() - policy.windowMs);
          const duplicatePendingCallInTransaction =
            await tx.aiCallLedger.findFirst({
              where: {
                userId: user.id,
                operation,
                requestHash,
                status: AI_CALL_STATUS.Pending,
              },
              select: {
                id: true,
              },
            });

          if (duplicatePendingCallInTransaction) {
            return { kind: "duplicatePending" };
          }

          const countedStatuses = Object.values(AI_CALL_STATUS).filter(
            shouldCountStatusForRateLimit,
          );
          const requestCount = await tx.aiCallLedger.count({
            where: {
              userId: user.id,
              operation,
              createdAt: {
                gte: windowStart,
              },
              status: {
                in: countedStatuses,
              },
            },
          });
          const oldestCountedRequest = await tx.aiCallLedger.findFirst({
            where: {
              userId: user.id,
              operation,
              createdAt: {
                gte: windowStart,
              },
              status: {
                in: countedStatuses,
              },
            },
            orderBy: {
              createdAt: "asc",
            },
            select: {
              createdAt: true,
            },
          });

          if (
            isAiRateLimitExceeded({
              requestCount,
              maxRequests: policy.maxRequests,
            })
          ) {
            await tx.aiCallLedger.create({
              data: {
                user: { connect: { id: user.id } },
                operation,
                status: AI_CALL_STATUS.RateLimited,
                idempotencyKey,
                requestHash,
                completedAt: new Date(),
                errorMessage: `AI requests are limited to ${policy.maxRequests} per ${Math.round(policy.windowMs / 1000)} seconds.`,
              },
            });

            return {
              kind: "rateLimited",
              retryAfterMs: calculateRateLimitRetryAfterMs({
                oldestRequestCreatedAt: oldestCountedRequest?.createdAt ?? null,
                windowMs: policy.windowMs,
              }),
            };
          }

          let reservedCreditAmount = 0;
          if (!isSubscribed) {
            const creditReservation = await tx.user.updateMany({
              where: {
                id: user.id,
                credits: {
                  gte: AI_CALL_RESERVED_CREDIT_AMOUNT,
                },
              },
              data: {
                credits: {
                  decrement: AI_CALL_RESERVED_CREDIT_AMOUNT,
                },
              },
            });

            if (creditReservation.count === 0) {
              await tx.aiCallLedger.create({
                data: {
                  user: { connect: { id: user.id } },
                  operation,
                  status: AI_CALL_STATUS.InsufficientCredits,
                  idempotencyKey,
                  requestHash,
                  completedAt: new Date(),
                  errorMessage:
                    "User has no subscription and is out of credits.",
                },
              });

              return { kind: "insufficientCredits" };
            }

            reservedCreditAmount = AI_CALL_RESERVED_CREDIT_AMOUNT;
          }

          const ledger = await tx.aiCallLedger.create({
            data: {
              user: { connect: { id: user.id } },
              operation,
              status: AI_CALL_STATUS.Pending,
              idempotencyKey,
              requestHash,
              reservedCreditAmount,
            },
          });

          return {
            kind: "reserved",
            ledgerId: ledger.id,
          };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        },
      );

      if (reservation.kind === "rateLimited") {
        throw new HttpError(
          429,
          `Too many AI requests. Try again in ${Math.ceil(reservation.retryAfterMs / 1000)} seconds.`,
        );
      }

      if (reservation.kind === "insufficientCredits") {
        throw new HttpError(
          402,
          "User has no subscription and is out of credits",
        );
      }

      if (reservation.kind === "duplicatePending") {
        throw new HttpError(409, "An identical AI request is already running.");
      }

      return reservation;
    } catch (error) {
      if (
        isPrismaTransactionWriteConflictError(error) &&
        attempt < maxAttempts
      ) {
        continue;
      }

      if (isPrismaUniqueConstraintError(error)) {
        const existingCallAfterRace = await findExistingLedgerEntry({
          userId: user.id,
          operation,
          idempotencyKey,
        });

        if (existingCallAfterRace) {
          return resolveExistingLedgerEntry(existingCallAfterRace, requestHash);
        }
      }

      throw error;
    }
  }

  throw new HttpError(500, "Unable to reserve AI usage quota");
}

export async function failAiCallAndRefund({
  ledgerId,
  errorMessage,
  provider,
  providerRequestId,
  durationMs,
}: {
  ledgerId: string;
  errorMessage: string;
  provider?: string;
  providerRequestId?: string | null;
  durationMs?: number;
}) {
  await prisma.$transaction(async (tx) => {
    const ledger = await tx.aiCallLedger.findUnique({
      where: {
        id: ledgerId,
      },
      select: {
        id: true,
        userId: true,
        createdAt: true,
        reservedCreditAmount: true,
        creditRefunded: true,
        status: true,
      },
    });

    if (!ledger) {
      return;
    }

    if (ledger.status !== AI_CALL_STATUS.Pending) {
      return;
    }

    const completedAt = new Date();
    const duration =
      durationMs ?? calculateDurationMs(ledger.createdAt, completedAt);

    if (shouldRefundReservedCredit(ledger)) {
      const refundReservation = await tx.aiCallLedger.updateMany({
        where: {
          id: ledger.id,
          status: AI_CALL_STATUS.Pending,
          reservedCreditAmount: {
            gt: 0,
          },
          creditRefunded: false,
        },
        data: {
          status: AI_CALL_STATUS.Failed,
          provider,
          providerRequestId,
          completedAt,
          durationMs: duration,
          creditRefunded: true,
          errorMessage,
        },
      });

      if (refundReservation.count === 0) {
        return;
      }

      await tx.user.update({
        where: {
          id: ledger.userId,
        },
        data: {
          credits: {
            increment: ledger.reservedCreditAmount,
          },
        },
      });

      return;
    }

    await tx.aiCallLedger.updateMany({
      where: {
        id: ledger.id,
        status: AI_CALL_STATUS.Pending,
      },
      data: {
        status: AI_CALL_STATUS.Failed,
        provider,
        providerRequestId,
        completedAt,
        durationMs: duration,
        creditRefunded: ledger.creditRefunded,
        errorMessage,
      },
    });
  });
}

export function listExpiredPendingAiCalls(cutoff: Date, take: number) {
  return prisma.aiCallLedger.findMany({
    where: {
      status: AI_CALL_STATUS.Pending,
      createdAt: {
        lt: cutoff,
      },
    },
    select: {
      id: true,
    },
    take,
    orderBy: {
      createdAt: "asc",
    },
  });
}

function findExistingLedgerEntry({
  userId,
  operation,
  idempotencyKey,
}: {
  userId: string;
  operation: string;
  idempotencyKey: string;
}) {
  return prisma.aiCallLedger.findUnique({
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

function resolveExistingLedgerEntry(
  existingCall: NonNullable<
    Awaited<ReturnType<typeof findExistingLedgerEntry>>
  >,
  requestHash: string,
): ReserveAiCallQuotaResult {
  if (existingCall.requestHash !== requestHash) {
    throw new HttpError(
      409,
      "This request id was already used for a different AI request.",
    );
  }

  switch (existingCall.status) {
    case AI_CALL_STATUS.Succeeded:
      if (!existingCall.gptResponse) {
        throw new HttpError(500, "AI call ledger is missing its saved result.");
      }
      return {
        kind: "alreadySucceeded",
        responseContent: existingCall.gptResponse.content,
      };
    case AI_CALL_STATUS.Pending:
      throw new HttpError(409, "This AI request is already running.");
    case AI_CALL_STATUS.RateLimited:
      throw new HttpError(429, "Too many AI requests. Please try again later.");
    case AI_CALL_STATUS.InsufficientCredits:
      throw new HttpError(
        402,
        "User has no subscription and is out of credits",
      );
    case AI_CALL_STATUS.Failed:
      throw new HttpError(409, "This AI request already failed. Try again.");
    default:
      throw new HttpError(500, "Unknown AI call ledger status.");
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

export { createAiRequestHash };
export { buildAiCallSuccessUpdate };
