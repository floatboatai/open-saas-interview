import * as z from "zod";

export const demoAiAppEnvSchema = z.object({
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),
  AI_MOCK_MODE: z.coerce.boolean().default(false),
  AI_MOCK_DELAY_MS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(5000),
  AI_OPENAI_TIMEOUT_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60),
  AI_RATE_LIMIT_WINDOW_MINUTES: z.coerce
    .number()
    .int()
    .positive()
    .default(10),
  AI_RATE_LIMIT_MAX_ATTEMPTS: z.coerce
    .number()
    .int()
    .positive()
    .default(5),
  AI_DUPLICATE_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(30),
  AI_LOCK_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(75),
});
