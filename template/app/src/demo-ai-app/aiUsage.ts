import type { PrismaClient } from "@prisma/client";
import { createHash } from "node:crypto";
import type { Task, User } from "wasp/entities";
import { HttpError } from "wasp/server";
import { SubscriptionStatus } from "../payment/plans";

export const AI_OPERATION_GENERATE_SCHEDULE = "generateGptResponse";
export const AI_MODEL_GENERATE_SCHEDULE = "gpt-5.6";
export const AI_RATE_LIMIT_WINDOW_MS = 60_000;
export const AI_RATE_LIMIT_MAX_CALLS = 3;
export const AI_DUPLICATE_WINDOW_MS = 5 * 60_000;

export function isUserSubscribed(user: User) {
  return (
    user.subscriptionStatus === SubscriptionStatus.Active ||
    user.subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

export function buildGenerateScheduleRequestHash(input: {
  userId: string;
  hours: number;
  tasks: Task[];
}) {
  const normalizedTasks = input.tasks
    .map(({ id, description, time, isDone }) => ({
      id,
      description: description.trim(),
      time: time?.trim() ?? null,
      isDone,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));

  return createHash("sha256")
    .update(
      JSON.stringify({
        userId: input.userId,
        hours: input.hours,
        tasks: normalizedTasks,
      }),
    )
    .digest("hex");
}

type AiUsageContext = {
  entities: {
    AiUsageLog: Pick<
      PrismaClient["aiUsageLog"],
      "count" | "findFirst" | "create"
    >;
  };
};

export async function assertAiUsageAllowed(args: {
  context: AiUsageContext;
  user: User;
  operation: string;
  requestHash: string;
  now?: Date;
}) {
  const now = args.now ?? new Date();
  const rateLimitStart = new Date(now.getTime() - AI_RATE_LIMIT_WINDOW_MS);
  const duplicateStart = new Date(now.getTime() - AI_DUPLICATE_WINDOW_MS);

  if (!isUserSubscribed(args.user) && args.user.credits <= 0) {
    await logAiUsage({
      context: args.context,
      userId: args.user.id,
      operation: args.operation,
      requestHash: args.requestHash,
      status: "REJECTED",
      errorCode: "OUT_OF_CREDITS",
      errorMessage: "User has no subscription and is out of credits",
    });
    throw new HttpError(402, "User has no subscription and is out of credits");
  }

  const recentCallCount = await args.context.entities.AiUsageLog.count({
    where: {
      userId: args.user.id,
      operation: args.operation,
      createdAt: { gte: rateLimitStart },
      status: { in: ["SUCCESS", "FAILED"] },
    },
  });

  if (recentCallCount >= AI_RATE_LIMIT_MAX_CALLS) {
    await logAiUsage({
      context: args.context,
      userId: args.user.id,
      operation: args.operation,
      requestHash: args.requestHash,
      status: "REJECTED",
      errorCode: "RATE_LIMITED",
      errorMessage: "Too many AI requests. Please wait before trying again.",
    });
    throw new HttpError(
      429,
      "Too many AI requests. Please wait before trying again.",
    );
  }

  const duplicateCall = await args.context.entities.AiUsageLog.findFirst({
    where: {
      userId: args.user.id,
      operation: args.operation,
      requestHash: args.requestHash,
      createdAt: { gte: duplicateStart },
      status: "SUCCESS",
    },
    select: { id: true },
  });

  if (duplicateCall !== null) {
    await logAiUsage({
      context: args.context,
      userId: args.user.id,
      operation: args.operation,
      requestHash: args.requestHash,
      status: "REJECTED",
      errorCode: "DUPLICATE_REQUEST",
      errorMessage: "An identical AI request was already completed recently.",
    });
    throw new HttpError(
      409,
      "An identical AI request was already completed recently.",
    );
  }
}

export async function logAiUsage(args: {
  context: AiUsageContext;
  userId: string;
  operation: string;
  requestHash: string;
  status: "SUCCESS" | "FAILED" | "REJECTED";
  model?: string;
  responseId?: string;
  errorCode?: string;
  errorMessage?: string;
  latencyMs?: number;
}) {
  await args.context.entities.AiUsageLog.create({
    data: {
      user: { connect: { id: args.userId } },
      operation: args.operation,
      status: args.status,
      model: args.model,
      requestHash: args.requestHash,
      responseId: args.responseId,
      errorCode: args.errorCode,
      errorMessage: args.errorMessage?.slice(0, 500),
      latencyMs: args.latencyMs,
    },
  });
}

export function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unknown AI operation error";
}
