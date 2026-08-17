import * as z from "zod";

const positiveInteger = z.coerce.number().int().positive();

export const aiUsageEnvSchema = z.object({
  REDIS_URL: z.string().url(),
  AI_DAILY_FREE_QUOTA: positiveInteger.default(10),
  AI_RATE_LIMIT_PER_MINUTE: positiveInteger.default(5),
  AI_COST_PER_CALL: z.coerce.number().min(0).default(0),
});
