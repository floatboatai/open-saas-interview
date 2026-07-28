import type { AIUsageLog, User } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import { estimateCost, type AIModel } from "./costEstimator";

export type AIUsageStatus = "success" | "failed" | "throttled";

export interface AIUsageRecord {
  operation: string;
  requestId: string;
  status: AIUsageStatus;
  inputTokens?: number;
  outputTokens?: number;
  model?: AIModel;
  duration?: number;
  errorMessage?: string;
}

export interface TrackAIUsageOptions {
  operation: string;
  requestId: string;
  model?: AIModel;
}

export async function trackAIUsage<T>(
  user: User,
  options: TrackAIUsageOptions,
  fn: () => Promise<T>,
): Promise<T> {
  const startTime = Date.now();
  const { operation, requestId, model } = options;

  const record: AIUsageRecord = {
    operation,
    requestId,
    status: "success",
    model,
  };

  try {
    await ensureRequestIdNotExists(requestId);

    const result = await fn();

    const duration = Date.now() - startTime;
    record.duration = duration;

    await createUsageLog(user, record);

    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    record.duration = duration;

    if (error instanceof HttpError) {
      if (error.statusCode === 429) {
        record.status = "throttled";
      } else {
        record.status = "failed";
      }
      record.errorMessage = error.message;
    } else {
      record.status = "failed";
      record.errorMessage =
        error instanceof Error ? error.message : "Unknown error";
    }

    await createUsageLog(user, record);

    throw error;
  }
}

export async function trackAIUsageWithTokens<T>(
  user: User,
  options: TrackAIUsageOptions & { model: AIModel },
  fn: () => Promise<{ result: T; inputTokens: number; outputTokens: number }>,
): Promise<T> {
  const startTime = Date.now();
  const { operation, requestId, model } = options;

  const record: AIUsageRecord = {
    operation,
    requestId,
    status: "success",
    model,
  };

  try {
    await ensureRequestIdNotExists(requestId);

    const { result, inputTokens, outputTokens } = await fn();

    const duration = Date.now() - startTime;
    const cost = estimateCost(model, inputTokens, outputTokens);

    record.duration = duration;
    record.inputTokens = inputTokens;
    record.outputTokens = outputTokens;

    await createUsageLogWithCost(user, record, cost);

    return result;
  } catch (error) {
    const duration = Date.now() - startTime;
    record.duration = duration;

    if (error instanceof HttpError) {
      if (error.statusCode === 429) {
        record.status = "throttled";
      } else {
        record.status = "failed";
      }
      record.errorMessage = error.message;
    } else {
      record.status = "failed";
      record.errorMessage =
        error instanceof Error ? error.message : "Unknown error";
    }

    await createUsageLog(user, record);

    throw error;
  }
}

async function ensureRequestIdNotExists(requestId: string): Promise<void> {
  const existing = await prisma.aIUsageLog.findUnique({
    where: { requestId },
  });
  if (existing) {
    throw new HttpError(409, "Request already processed");
  }
}

async function createUsageLog(
  user: User,
  record: AIUsageRecord,
): Promise<AIUsageLog> {
  return prisma.aIUsageLog.create({
    data: {
      userId: user.id,
      operation: record.operation,
      status: record.status,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      duration: record.duration,
      errorMessage: record.errorMessage,
      requestId: record.requestId,
    },
  });
}

async function createUsageLogWithCost(
  user: User,
  record: AIUsageRecord,
  cost: number,
): Promise<AIUsageLog> {
  return prisma.aIUsageLog.create({
    data: {
      userId: user.id,
      operation: record.operation,
      status: record.status,
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      cost,
      duration: record.duration,
      errorMessage: record.errorMessage,
      requestId: record.requestId,
    },
  });
}
