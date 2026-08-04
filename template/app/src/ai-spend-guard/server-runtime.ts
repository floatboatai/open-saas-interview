import { PrismaClient } from "@prisma/client";

const requiredPositiveInteger = (name: string, fallback: number): number => {
  const raw = process.env[name];
  if (raw === undefined) {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
};

const requiredDigits = (name: string, fallback: string): string => {
  const value = process.env[name] ?? fallback;
  if (!/^\d+$/.test(value)) {
    throw new Error(`${name} must contain digits only`);
  }
  return value;
};

export const env = {
  AI_SPEND_PLATFORM_DAILY_BUDGET_MICRO_USD: requiredDigits(
    "AI_SPEND_PLATFORM_DAILY_BUDGET_MICRO_USD",
    "5000000",
  ),
  AI_SPEND_OPERATION_DAILY_BUDGET_MICRO_USD: requiredDigits(
    "AI_SPEND_OPERATION_DAILY_BUDGET_MICRO_USD",
    "1000000",
  ),
  AI_SPEND_USER_REQUESTS_PER_60_SECONDS: requiredPositiveInteger(
    "AI_SPEND_USER_REQUESTS_PER_60_SECONDS",
    5,
  ),
  AI_SPEND_LEASE_MS: requiredPositiveInteger("AI_SPEND_LEASE_MS", 120_000),
  AI_SPEND_RECOVERY_BATCH_SIZE: requiredPositiveInteger(
    "AI_SPEND_RECOVERY_BATCH_SIZE",
    100,
  ),
};

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message = "",
    public readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const prisma = new PrismaClient();
export type { PrismaClient } from "@prisma/client";
