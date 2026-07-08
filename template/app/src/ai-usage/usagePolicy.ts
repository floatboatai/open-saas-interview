import { createHash } from "node:crypto";
import { SubscriptionStatus } from "../payment/plans";

export const AI_CALL_OPERATION = {
  GenerateSchedule: "generateGptResponse",
} as const;

export const AI_CALL_STATUS = {
  Pending: "pending",
  Succeeded: "succeeded",
  Failed: "failed",
  RateLimited: "rate_limited",
  InsufficientCredits: "insufficient_credits",
} as const;

export type AiCallStatus = (typeof AI_CALL_STATUS)[keyof typeof AI_CALL_STATUS];

export const AI_PROVIDER_OPENAI = "openai";
export const DEFAULT_AI_GENERATE_SCHEDULE_MODEL = "gpt-3.5-turbo";
export const AI_CALL_RESERVED_CREDIT_AMOUNT = 1;

const DEFAULT_FREE_MAX_REQUESTS_PER_MINUTE = 5;
const DEFAULT_SUBSCRIBED_MAX_REQUESTS_PER_MINUTE = 20;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_PENDING_CALL_TIMEOUT_MS = 15 * 60_000;
export const DEFAULT_PENDING_CLEANUP_BATCH_SIZE = 100;

type AiQuotaEnv = Partial<
  Record<
    | "AI_FREE_USER_MAX_REQUESTS_PER_MINUTE"
    | "AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE"
    | "AI_RATE_LIMIT_WINDOW_MS"
    | "AI_PENDING_CALL_TIMEOUT_MS"
    | "AI_PENDING_CLEANUP_BATCH_SIZE"
    | "AI_GENERATE_SCHEDULE_MODEL",
    string | undefined
  >
>;

export type AiRateLimitPolicy = {
  maxRequests: number;
  windowMs: number;
};

export type AiTokenUsage = {
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
};

export function createAiRequestHash(payload: unknown): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

export function getAiRateLimitPolicy(
  isSubscribed: boolean,
  env: AiQuotaEnv = process.env,
): AiRateLimitPolicy {
  return {
    maxRequests: readPositiveInteger(
      isSubscribed
        ? env.AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE
        : env.AI_FREE_USER_MAX_REQUESTS_PER_MINUTE,
      isSubscribed
        ? DEFAULT_SUBSCRIBED_MAX_REQUESTS_PER_MINUTE
        : DEFAULT_FREE_MAX_REQUESTS_PER_MINUTE,
    ),
    windowMs: readPositiveInteger(
      env.AI_RATE_LIMIT_WINDOW_MS,
      DEFAULT_RATE_LIMIT_WINDOW_MS,
    ),
  };
}

export function getPendingCallTimeoutMs(env: AiQuotaEnv = process.env): number {
  return readPositiveInteger(
    env.AI_PENDING_CALL_TIMEOUT_MS,
    DEFAULT_PENDING_CALL_TIMEOUT_MS,
  );
}

export function getPendingCleanupBatchSize(
  env: AiQuotaEnv = process.env,
): number {
  return readPositiveInteger(
    env.AI_PENDING_CLEANUP_BATCH_SIZE,
    DEFAULT_PENDING_CLEANUP_BATCH_SIZE,
  );
}

export function getAiGenerateScheduleModel(
  env: AiQuotaEnv = process.env,
): string {
  return readNonEmptyString(
    env.AI_GENERATE_SCHEDULE_MODEL,
    DEFAULT_AI_GENERATE_SCHEDULE_MODEL,
  );
}

export function isAiRateLimitExceeded({
  requestCount,
  maxRequests,
}: {
  requestCount: number;
  maxRequests: number;
}): boolean {
  return requestCount >= maxRequests;
}

export function calculateRateLimitRetryAfterMs({
  oldestRequestCreatedAt,
  windowMs,
  now = new Date(),
}: {
  oldestRequestCreatedAt: Date | null;
  windowMs: number;
  now?: Date;
}): number {
  if (!oldestRequestCreatedAt) {
    return windowMs;
  }

  const oldestRequestAgeMs =
    now.getTime() - oldestRequestCreatedAt.getTime();

  return Math.max(0, windowMs - oldestRequestAgeMs);
}

export function isUserSubscribedForAi(
  subscriptionStatus: string | null | undefined,
): boolean {
  return (
    subscriptionStatus === SubscriptionStatus.Active ||
    subscriptionStatus === SubscriptionStatus.CancelAtPeriodEnd
  );
}

export function shouldCountStatusForRateLimit(status: string): boolean {
  return (
    status === AI_CALL_STATUS.Pending ||
    status === AI_CALL_STATUS.Succeeded ||
    status === AI_CALL_STATUS.Failed ||
    status === AI_CALL_STATUS.RateLimited
  );
}

export function shouldRefundReservedCredit({
  status,
  reservedCreditAmount,
  creditRefunded,
}: {
  status: string;
  reservedCreditAmount: number;
  creditRefunded: boolean;
}): boolean {
  return (
    status === AI_CALL_STATUS.Pending &&
    reservedCreditAmount > 0 &&
    !creditRefunded
  );
}

export function estimateOpenAiChatCompletionCostCents({
  model,
  promptTokens,
  completionTokens,
}: AiTokenUsage & { model: string }): number | null {
  if (promptTokens == null && completionTokens == null) {
    return null;
  }

  const price = getOpenAiModelPriceCentsPerMillionTokens(model);
  const inputCost = ((promptTokens ?? 0) * price.input) / 1_000_000;
  const outputCost = ((completionTokens ?? 0) * price.output) / 1_000_000;

  return Number((inputCost + outputCost).toFixed(6));
}

function getOpenAiModelPriceCentsPerMillionTokens(model: string): {
  input: number;
  output: number;
} {
  if (model === "gpt-3.5-turbo") {
    return { input: 50, output: 150 };
  }

  return { input: 0, output: 0 };
}

function readPositiveInteger(
  rawValue: string | undefined,
  fallback: number,
): number {
  if (!rawValue) {
    return fallback;
  }

  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readNonEmptyString(
  rawValue: string | undefined,
  fallback: string,
): string {
  const trimmed = rawValue?.trim();
  return trimmed ? trimmed : fallback;
}
