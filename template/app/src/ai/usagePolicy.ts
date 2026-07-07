export type AiRateLimitPolicy = {
  maxRequests: number;
  windowMs: number;
};

export type AiRateLimitConfig = {
  freeUserMaxRequestsPerMinute: number;
  subscribedUserMaxRequestsPerMinute: number;
  rateLimitWindowMs: number;
  pendingLogTimeoutMs: number;
};

export function getAiRateLimitPolicyFromConfig(
  config: Pick<
    AiRateLimitConfig,
    | "freeUserMaxRequestsPerMinute"
    | "subscribedUserMaxRequestsPerMinute"
    | "rateLimitWindowMs"
  >,
  isUserSubscribed: boolean,
): AiRateLimitPolicy {
  return isUserSubscribed
    ? {
        maxRequests: config.subscribedUserMaxRequestsPerMinute,
        windowMs: config.rateLimitWindowMs,
      }
    : {
        maxRequests: config.freeUserMaxRequestsPerMinute,
        windowMs: config.rateLimitWindowMs,
      };
}

export function isAiRateLimitExceeded({
  requestCount,
  policy,
}: {
  requestCount: number;
  policy: AiRateLimitPolicy;
}) {
  return requestCount >= policy.maxRequests;
}
