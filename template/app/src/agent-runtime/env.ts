import * as z from "zod";

// agentRuntimeEnvSchema validates runtime, budget, encryption, and alert settings at startup.
export const agentRuntimeEnvSchema = z.object({
  AI_AGENT_PROVIDER_MODE: z.enum(["openai", "fake"]).default("openai"),
  AI_AGENT_ENCRYPTION_KEY: z.string().min(44),
  AI_AGENT_ENCRYPTION_KEY_VERSION: z.coerce
    .number()
    .int()
    .positive()
    .default(1),
  AI_AGENT_OPTIMIZER_MODEL: z.string().min(1).default("gpt-4o-mini"),
  AI_AGENT_GENERATOR_MODEL: z.string().min(1).default("gpt-4o-mini"),
  AI_AGENT_DAILY_BUDGET_MICROS: z.coerce
    .number()
    .int()
    .positive()
    .default(500_000),
  AI_AGENT_MAX_RUN_COST_MICROS: z.coerce
    .number()
    .int()
    .positive()
    .default(100_000),
  AI_AGENT_MAX_OPTIMIZATION_COST_MICROS: z.coerce
    .number()
    .int()
    .positive()
    .default(25_000),
  AI_AGENT_PROMPT_DRAFT_TTL_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .default(24),
  AI_AGENT_INPUT_MICROS_PER_MILLION_TOKENS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(150_000),
  AI_AGENT_OUTPUT_MICROS_PER_MILLION_TOKENS: z.coerce
    .number()
    .int()
    .nonnegative()
    .default(600_000),
  AI_AGENT_PROVIDER_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(45_000),
  AI_AGENT_RUN_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  AI_AGENT_RETRY_LIMIT: z.coerce.number().int().min(0).max(5).default(2),
  AI_AGENT_QUEUE_ALERT_SECONDS: z.coerce.number().int().positive().default(30),
  AI_AGENT_HEARTBEAT_ALERT_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(30),
  AI_AGENT_FAILURE_RATE_PERCENT: z.coerce.number().min(0).max(100).default(25),
  AI_AGENT_FAILURE_RATE_MIN_RUNS: z.coerce
    .number()
    .int()
    .positive()
    .default(10),
  AI_AGENT_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  AI_VIDEO_RENDERER_MODE: z.enum(["playwright", "fake"]).default("playwright"),
  AI_VIDEO_STORAGE_MODE: z.enum(["local", "s3"]).default("local"),
  AI_VIDEO_LOCAL_STORAGE_DIR: z
    .string()
    .min(1)
    .default(".agent-runtime-videos"),
  AI_VIDEO_S3_BUCKET: z.string().min(1).optional(),
  AI_VIDEO_S3_PREFIX: z.string().min(1).default("agent-runtime-videos"),
  AI_VIDEO_FFMPEG_PATH: z.string().min(1).optional(),
  AI_VIDEO_DAILY_SECONDS: z.coerce.number().int().positive().default(30),
  AI_VIDEO_GLOBAL_CONCURRENCY: z.coerce.number().int().positive().default(1),
  AI_VIDEO_RETENTION_DAYS: z.coerce.number().int().positive().default(7),
  AI_VIDEO_MAX_OUTPUT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(100 * 1024 * 1024),
  AI_VIDEO_JOB_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 60 * 1_000),
});
