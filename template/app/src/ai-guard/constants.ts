export const AI_ACTIONS = {
  GENERATE_GPT_RESPONSE: "generateGptResponse",
} as const;

export type AiAction = (typeof AI_ACTIONS)[keyof typeof AI_ACTIONS];

export const AI_USAGE_STATUS = {
  SUCCESS: "success",
  FAILED: "failed",
  RATE_LIMITED: "rate_limited",
  QUOTA_EXCEEDED: "quota_exceeded",
  PENDING: "pending",
} as const;

export type AiUsageStatus =
  (typeof AI_USAGE_STATUS)[keyof typeof AI_USAGE_STATUS];

export const RATE_LIMITS = {
  freeUserPerMinute: 5,
  subscribedUserPerMinute: 30,
} as const;

export const RATE_LIMIT_WINDOW_MS = 60_000;

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
