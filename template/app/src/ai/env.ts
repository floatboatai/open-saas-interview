import * as z from "zod";

function parsePositiveInt(value: string | undefined, fallback: number) {
  if (!value) {
    return fallback;
  }

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const aiEnvSchema = z.object({
  AI_FREE_USER_MAX_REQUESTS_PER_MINUTE: z.string().optional(),
  AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE: z.string().optional(),
  AI_RATE_LIMIT_WINDOW_MS: z.string().optional(),
  AI_PENDING_LOG_TIMEOUT_MS: z.string().optional(),
});

export function getAiEnvConfig(env: z.infer<typeof aiEnvSchema>) {
  return {
    freeUserMaxRequestsPerMinute: parsePositiveInt(
      env.AI_FREE_USER_MAX_REQUESTS_PER_MINUTE,
      5,
    ),
    subscribedUserMaxRequestsPerMinute: parsePositiveInt(
      env.AI_SUBSCRIBED_USER_MAX_REQUESTS_PER_MINUTE,
      20,
    ),
    rateLimitWindowMs: parsePositiveInt(env.AI_RATE_LIMIT_WINDOW_MS, 60_000),
    pendingLogTimeoutMs: parsePositiveInt(
      env.AI_PENDING_LOG_TIMEOUT_MS,
      15 * 60_000,
    ),
  };
}
