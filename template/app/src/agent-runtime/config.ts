import { env } from "wasp/server";

export type AgentRuntimeConfig = {
  encryptionKey: string;
  encryptionKeyVersion: number;
  optimizerModel: string;
  generatorModel: string;
  dailyBudgetMicros: number;
  maxRunCostMicros: number;
  maxOptimizationCostMicros: number;
  promptDraftTtlHours: number;
  inputMicrosPerMillionTokens: number;
  outputMicrosPerMillionTokens: number;
  providerTimeoutMs: number;
  runTimeoutMs: number;
  retryLimit: number;
  queueAlertSeconds: number;
  heartbeatAlertSeconds: number;
  failureRatePercent: number;
  failureRateMinRuns: number;
  retentionDays: number;
  videoRendererMode: "playwright" | "fake";
  videoStorageMode: "local" | "s3";
  videoLocalStorageDir: string;
  videoS3Bucket?: string;
  videoS3Prefix: string;
  videoFfmpegPath?: string;
  videoDailySeconds: number;
  videoGlobalConcurrency: number;
  videoRetentionDays: number;
  videoMaxOutputBytes: number;
  videoJobTimeoutMs: number;
};

/** Reads the startup-validated Agent Runtime environment configuration. */
export function getAgentRuntimeConfig(): AgentRuntimeConfig {
  return {
    encryptionKey: env.AI_AGENT_ENCRYPTION_KEY,
    encryptionKeyVersion: env.AI_AGENT_ENCRYPTION_KEY_VERSION,
    optimizerModel: env.AI_AGENT_OPTIMIZER_MODEL,
    generatorModel: env.AI_AGENT_GENERATOR_MODEL,
    dailyBudgetMicros: env.AI_AGENT_DAILY_BUDGET_MICROS,
    maxRunCostMicros: env.AI_AGENT_MAX_RUN_COST_MICROS,
    maxOptimizationCostMicros: env.AI_AGENT_MAX_OPTIMIZATION_COST_MICROS,
    promptDraftTtlHours: env.AI_AGENT_PROMPT_DRAFT_TTL_HOURS,
    inputMicrosPerMillionTokens: env.AI_AGENT_INPUT_MICROS_PER_MILLION_TOKENS,
    outputMicrosPerMillionTokens: env.AI_AGENT_OUTPUT_MICROS_PER_MILLION_TOKENS,
    providerTimeoutMs: env.AI_AGENT_PROVIDER_TIMEOUT_MS,
    runTimeoutMs: env.AI_AGENT_RUN_TIMEOUT_MS,
    retryLimit: env.AI_AGENT_RETRY_LIMIT,
    queueAlertSeconds: env.AI_AGENT_QUEUE_ALERT_SECONDS,
    heartbeatAlertSeconds: env.AI_AGENT_HEARTBEAT_ALERT_SECONDS,
    failureRatePercent: env.AI_AGENT_FAILURE_RATE_PERCENT,
    failureRateMinRuns: env.AI_AGENT_FAILURE_RATE_MIN_RUNS,
    retentionDays: env.AI_AGENT_RETENTION_DAYS,
    videoRendererMode: env.AI_VIDEO_RENDERER_MODE,
    videoStorageMode: env.AI_VIDEO_STORAGE_MODE,
    videoLocalStorageDir: env.AI_VIDEO_LOCAL_STORAGE_DIR,
    videoS3Bucket: env.AI_VIDEO_S3_BUCKET,
    videoS3Prefix: env.AI_VIDEO_S3_PREFIX,
    videoFfmpegPath: env.AI_VIDEO_FFMPEG_PATH,
    videoDailySeconds: env.AI_VIDEO_DAILY_SECONDS,
    videoGlobalConcurrency: env.AI_VIDEO_GLOBAL_CONCURRENCY,
    videoRetentionDays: env.AI_VIDEO_RETENTION_DAYS,
    videoMaxOutputBytes: env.AI_VIDEO_MAX_OUTPUT_BYTES,
    videoJobTimeoutMs: env.AI_VIDEO_JOB_TIMEOUT_MS,
  };
}
