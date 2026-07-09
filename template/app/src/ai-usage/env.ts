import * as z from "zod";

export const aiUsageEnvSchema = z.object({
  OPENAI_BASE_URL: z.string().optional(),
  AI_GENERATE_SCHEDULE_MODEL: z.string().optional(),
  AI_FREE_USER_MAX_REQUESTS_PER_MINUTE: z.string().optional(),
  AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE: z.string().optional(),
  AI_RATE_LIMIT_WINDOW_MS: z.string().optional(),
  AI_PENDING_CALL_TIMEOUT_MS: z.string().optional(),
  AI_PENDING_CLEANUP_BATCH_SIZE: z.string().optional(),
});
