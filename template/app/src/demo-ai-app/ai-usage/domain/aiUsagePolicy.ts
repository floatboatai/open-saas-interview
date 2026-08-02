import { createHash } from "node:crypto";
import { AiUsageError } from "./aiCall";

export const AI_OPERATION_GENERATE_SCHEDULE = "GENERATE_SCHEDULE";
export const AI_RATE_LIMIT = 5;
export const AI_RATE_WINDOW_MS = 60_000;
export const AI_MAX_CONCURRENT_CALLS = 1;
export const AI_RESERVATION_LEASE_MS = 30_000;
export const AI_PROVIDER_TIMEOUT_MS = 45_000;
export const AI_PROVIDER_LEASE_MS = 60_000;
export const AI_DAILY_BUDGET_MICROS = 100_000;
export const AI_MAX_TASKS_PER_REQUEST = 25;
export const AI_MAX_TASK_DESCRIPTION_LENGTH = 500;
export const AI_MAX_TASK_TIME_LENGTH = 16;
export const AI_MIN_OUTPUT_TOKENS = 1_200;
export const AI_OUTPUT_TOKENS_PER_TASK = 280;
export const AI_OUTPUT_TOKEN_OVERHEAD = 400;
export const AI_MAX_OUTPUT_TOKENS = 8_000;
export const AI_MAX_PROMPT_TOKENS = 64_000;
export const AI_TRANSACTION_RETRIES = 4;
export const AI_SETTLEMENT_RETRIES = 3;

export type ScheduleRequestTask = {
  id: string;
  description: string;
  time: string;
};

export type ModelPricing = {
  version: string;
  inputMicrosPerMillionTokens: number;
  cachedInputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
};

export function validateScheduleRequest(
  hours: number,
  tasks: ScheduleRequestTask[],
): void {
  if (!Number.isFinite(hours) || hours < 1 || hours > 24) {
    throw new AiUsageError(
      400,
      "INVALID_INPUT",
      "Working hours must be between 1 and 24",
    );
  }

  if (tasks.length === 0 || tasks.length > AI_MAX_TASKS_PER_REQUEST) {
    throw new AiUsageError(
      400,
      "INVALID_INPUT",
      `A schedule must contain between 1 and ${AI_MAX_TASKS_PER_REQUEST} tasks`,
    );
  }

  const normalizedDescriptions = new Set<string>();
  for (const task of tasks) {
    const description = task.description.trim();
    const taskTime = task.time.trim();
    const taskHours = Number(taskTime);
    if (
      description.length === 0 ||
      description.length > AI_MAX_TASK_DESCRIPTION_LENGTH ||
      taskTime.length === 0 ||
      taskTime.length > AI_MAX_TASK_TIME_LENGTH ||
      !/^\d+(?:\.\d+)?$/.test(taskTime) ||
      !Number.isFinite(taskHours) ||
      taskHours <= 0 ||
      taskHours > 24
    ) {
      throw new AiUsageError(
        400,
        "INVALID_INPUT",
        "Each task must have a valid description and a decimal estimate greater than 0 and at most 24 hours",
      );
    }

    const normalizedDescription = description.toLocaleLowerCase("en-US");
    if (normalizedDescriptions.has(normalizedDescription)) {
      throw new AiUsageError(
        400,
        "INVALID_INPUT",
        "Task descriptions must be unique because schedule items reference them by name",
      );
    }
    normalizedDescriptions.add(normalizedDescription);
  }
}

export function hashScheduleRequest(
  hours: number,
  tasks: ScheduleRequestTask[],
): string {
  const canonicalTasks = tasks
    .map(({ id, description, time }) => ({ id, description, time }))
    .sort((left, right) => left.id.localeCompare(right.id));

  return createHash("sha256")
    .update(JSON.stringify({ hours, tasks: canonicalTasks }))
    .digest("hex");
}

export function calculateCostMicros(
  pricing: ModelPricing,
  promptTokens: number,
  completionTokens: number,
  cachedPromptTokens = 0,
): number {
  assertTokenCount(promptTokens);
  assertTokenCount(completionTokens);
  assertTokenCount(cachedPromptTokens);
  if (cachedPromptTokens > promptTokens) {
    throw new AiUsageError(
      400,
      "INVALID_INPUT",
      "Cached prompt tokens cannot exceed total prompt tokens",
    );
  }

  const uncachedPromptTokens = promptTokens - cachedPromptTokens;
  const numerator =
    BigInt(uncachedPromptTokens) * BigInt(pricing.inputMicrosPerMillionTokens) +
    BigInt(cachedPromptTokens) *
      BigInt(pricing.cachedInputMicrosPerMillionTokens) +
    BigInt(completionTokens) * BigInt(pricing.outputMicrosPerMillionTokens);
  const micros = (numerator + 999_999n) / 1_000_000n;
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AiUsageError(400, "INVALID_INPUT", "AI cost is too large");
  }
  return Number(micros);
}

export function outputTokenLimitForTaskCount(taskCount: number): number {
  if (
    !Number.isSafeInteger(taskCount) ||
    taskCount < 1 ||
    taskCount > AI_MAX_TASKS_PER_REQUEST
  ) {
    throw new AiUsageError(400, "INVALID_INPUT", "Invalid task count");
  }

  return Math.min(
    AI_MAX_OUTPUT_TOKENS,
    Math.max(
      AI_MIN_OUTPUT_TOKENS,
      AI_OUTPUT_TOKEN_OVERHEAD + taskCount * AI_OUTPUT_TOKENS_PER_TASK,
    ),
  );
}

export function startOfUtcDay(value: Date): Date {
  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

export function secondsUntil(target: Date, now: Date): number {
  return Math.max(1, Math.ceil((target.getTime() - now.getTime()) / 1_000));
}

export function isRetryableTransactionError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "P2034" || error.code === "P2002")
  );
}

export function isCreditExemptSubscription(
  subscriptionStatus: string | null,
): boolean {
  return (
    subscriptionStatus === "active" ||
    subscriptionStatus === "cancel_at_period_end"
  );
}

function assertTokenCount(value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AiUsageError(400, "INVALID_INPUT", "Invalid token count");
  }
}
