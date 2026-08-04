import * as z from "zod";

const positiveInteger = (defaultValue: number) =>
  z.coerce.number().int().positive().default(defaultValue);

const positiveBigIntString = (defaultValue: string) =>
  z.string().regex(/^\d+$/).default(defaultValue);

export const aiSpendGuardEnvSchema = z.object({
  AI_SPEND_PLATFORM_DAILY_BUDGET_MICRO_USD: positiveBigIntString("5000000"),
  AI_SPEND_OPERATION_DAILY_BUDGET_MICRO_USD: positiveBigIntString("1000000"),
  AI_SPEND_USER_REQUESTS_PER_60_SECONDS: positiveInteger(5),
  AI_SPEND_PROVIDER_TIMEOUT_MS: positiveInteger(30_000),
  AI_SPEND_LEASE_MS: positiveInteger(120_000),
  AI_SPEND_RECOVERY_BATCH_SIZE: positiveInteger(100),
});
