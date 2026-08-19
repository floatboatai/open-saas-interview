import * as z from "zod";

export const demoAiAppEnvSchema = z.object({
  OPENAI_API_KEY: z.string({
    error: "OPENAI_API_KEY is required for the demo AI app",
  }),

  // --- AI provider (OpenAI-compatible, e.g. DeepSeek) ---
  // If set, we use DeepSeek instead of OpenAI. DeepSeek is OpenAI-compatible,
  // so only the base URL + key + model name change.
  DEEPSEEK_API_KEY: z.string().optional(),
  DEEPSEEK_BASE_URL: z
    .string()
    .url()
    .optional()
    .default("https://api.deepseek.com"),
  AI_MODEL: z.string().optional().default("deepseek-chat"),

  // --- Cost & abuse control ---
  // Max LLM requests per user per rolling 60s window (rate limiting).
  AI_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(5),
  // Per-user daily spend cap, in cents. Requests are rejected with 429 once hit.
  AI_DAILY_BUDGET_CENTS: z.coerce.number().int().nonnegative().default(100),
  // Estimated price per 1K tokens, in cents. Used to compute estimatedCostCents.
  // Defaults to ~GPT-3.5-level pricing; adjust to your provider's real price.
  AI_COST_PER_1K_TOKENS_CENTS: z.coerce.number().nonnegative().default(0.2),
  // Upper-bound token estimate used to pre-reserve budget before each call, so a
  // burst of concurrent calls cannot overshoot the daily budget. Must be >= the
  // largest realistic response; reservedCost = AI_RESERVE_MAX_TOKENS/1000 * price.
  AI_RESERVE_MAX_TOKENS: z.coerce.number().int().positive().default(16000),
});
