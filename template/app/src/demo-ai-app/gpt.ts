import { Prisma } from "@prisma/client";
import type { GptRequest } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";

export const GPT_RATE_LIMIT_PER_MINUTE = 5;
export const GPT_MAX_STARTED_PER_USER = 1;

export const GptRequestStatus = {
  Started: "started",
  Succeeded: "succeeded",
  Failed: "failed",
  RateLimited: "rate_limited",
} as const;

export type GptRequestDetails = {
  hours?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  errorMessage?: string;
  creditCharged?: number;
  creditRefunded?: number;
};

export type GptTokenUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

function asDetails(value: unknown): GptRequestDetails {
  if (value === null || value === undefined || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as GptRequestDetails;
}

export async function assertWithinRateLimit(userId: string): Promise<void> {
  const windowStart = new Date(Date.now() - 60_000);
  const count = await prisma.gptRequest.count({
    where: {
      userId,
      createdAt: { gte: windowStart },
      status: { in: [GptRequestStatus.Started, GptRequestStatus.Succeeded, GptRequestStatus.Failed] },
    },
  });
  if (count >= GPT_RATE_LIMIT_PER_MINUTE) {
    throw new HttpError(429, "Too many GPT requests. Please try again later.");
  }
}

export async function beginGptRequest(args: {
  userId: string;
  hours: number;
  isSubscribed: boolean;
}): Promise<GptRequest> {
  const { userId, hours, isSubscribed } = args;

  return prisma.$transaction(async (tx) => {
    const startedCount = await tx.gptRequest.count({
      where: { userId, status: GptRequestStatus.Started },
    });
    if (startedCount >= GPT_MAX_STARTED_PER_USER) {
      throw new HttpError(429, "A GPT request is already in progress.");
    }

    let creditCharged = 0;
    if (!isSubscribed) {
      const debit = await tx.user.updateMany({
        where: { id: userId, credits: { gt: 0 } },
        data: { credits: { decrement: 1 } },
      });
      if (debit.count === 0) {
        throw new HttpError(402, "User has no subscription and is out of credits");
      }
      creditCharged = 1;
    }

    const details: GptRequestDetails = { hours, creditCharged, creditRefunded: 0 };
    return tx.gptRequest.create({
      data: {
        userId,
        status: GptRequestStatus.Started,
        startedAt: new Date(),
        details: details as Prisma.InputJsonValue,
      },
    });
  });
}

export async function completeGptRequestSuccess(args: {
  requestId: string;
  userId: string;
  scheduleContent: string;
  usage: GptTokenUsage;
  durationMs: number;
}): Promise<void> {
  const { requestId, userId, scheduleContent, usage, durationMs } = args;
  const existing = await prisma.gptRequest.findUniqueOrThrow({ where: { id: requestId } });
  const details: GptRequestDetails = {
    ...asDetails(existing.details),
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    durationMs,
  };

  await prisma.$transaction([
    prisma.gptRequest.update({
      where: { id: requestId },
      data: {
        status: GptRequestStatus.Succeeded,
        finishedAt: new Date(),
        details: details as Prisma.InputJsonValue,
      },
    }),
    prisma.gptResponse.create({
      data: {
        userId,
        content: scheduleContent,
        gptRequestId: requestId,
      },
    }),
  ]);
}

export async function failGptRequestAndRefund(args: {
  requestId: string;
  userId: string;
  errorMessage: string;
  durationMs: number;
}): Promise<void> {
  const { requestId, userId, errorMessage, durationMs } = args;
  await prisma.$transaction(async (tx) => {
    const existing = await tx.gptRequest.findUniqueOrThrow({ where: { id: requestId } });
    const details = asDetails(existing.details);
    const creditCharged = details.creditCharged ?? 0;
    const creditRefunded = details.creditRefunded ?? 0;
    const shouldRefund = creditCharged > creditRefunded;

    if (shouldRefund) {
      await tx.user.update({
        where: { id: userId },
        data: { credits: { increment: creditCharged - creditRefunded } },
      });
    }

    const nextDetails: GptRequestDetails = {
      ...details,
      errorMessage,
      durationMs,
      creditRefunded: shouldRefund ? creditCharged : creditRefunded,
    };

    await tx.gptRequest.update({
      where: { id: requestId },
      data: {
        status: GptRequestStatus.Failed,
        finishedAt: new Date(),
        details: nextDetails as Prisma.InputJsonValue,
      },
    });
  });
}
