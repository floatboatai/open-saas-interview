/**
 * AI Guardian — 默认配置常量
 *
 * 将魔法数字集中管理，便于全局搜索和维护。
 * 这些常量作为 env 变量的 fallback 默认值，确保即使 env 缺失也有安全边界。
 */

/** 模块标识，用于结构化日志的 module 字段 */
export const MODULE_NAME = "ai-guardian" as const;

/** Redis key 前缀，防止与其他业务的 key 冲突 */
export const REDIS_KEY_PREFIX = {
  LOCK: "ai_guardian:lock:",
  RATE_LIMIT: "ai_guardian:ratelimit:",
  IDEMPOTENCY: "ai_guardian:idempotency:",
} as const;

/** 幂等键在 Redis 中的过期时间（秒），5 分钟内同一 requestId 视为重复 */
export const IDEMPOTENCY_TTL_SECONDS = 300;

/** 滑动窗口限流的 Redis key 过期时间（秒），略大于最大窗口即可 */
export const RATE_LIMIT_KEY_TTL_SECONDS = 3600;

/** 每分钟窗口的毫秒数 */
export const ONE_MINUTE_MS = 60_000;

/** 每小时窗口的毫秒数 */
export const ONE_HOUR_MS = 3_600_000;

/** 默认限流配置（env 变量缺失时的最终兜底） */
export const DEFAULT_RATE_LIMITS = {
  PER_MINUTE: 5,
  PER_HOUR: 30,
} as const;

/** 默认额度配置 */
export const DEFAULT_QUOTA_LIMITS = {
  DAILY_FREE: 10,
  DAILY_PAID: 50,
  MONTHLY_FREE: 100,
  MONTHLY_PAID: 1000,
} as const;

/**
 * 默认锁 TTL（毫秒）。
 * 默认 180s，覆盖 OpenAI P99 延迟；可通过 AI_GUARDIAN_LOCK_TTL_MS 覆盖。
 */
export const DEFAULT_LOCK_TTL_MS = 180_000;

/** 默认 Token 单价（USD / 1K tokens） */
export const DEFAULT_TOKEN_PRICES = {
  PROMPT_PER_1K: 0.0015,
  COMPLETION_PER_1K: 0.002,
} as const;
