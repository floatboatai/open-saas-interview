import {
  getUtc8Day,
  getUtcMinute,
  previousUtcMinute,
  slidingWindowCount,
} from "./time";

export const QUOTA_CONSUME_SCRIPT = `
local quota = redis.call('GET', KEYS[1])
if not quota then
  redis.call('SET', KEYS[1], ARGV[1] - 1, 'EX', ARGV[2])
  return ARGV[1] - 1
end
if tonumber(quota) <= 0 then
  return -1
end
return redis.call('DECR', KEYS[1])
`;

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const PROCESSING_TTL_SECONDS = 5 * 60;
const RATE_KEY_TTL_SECONDS = 120;

export type IdempotencyState =
  | { state: "claimed" }
  | { state: "completed"; result: string }
  | { state: "processing" };

export type AiUsageRedis = {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    options?: { NX?: boolean; EX?: number },
  ): Promise<string | null>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] },
  ): Promise<unknown>;
  multi(): {
    incr(key: string): unknown;
    expire(key: string, seconds: number, mode?: "NX"): unknown;
    exec(): Promise<unknown>;
  };
};

export type AiUsageLimits = {
  dailyQuota: number;
  rateLimitPerMinute: number;
};

export function quotaKey(userId: string, date: string) {
  return `quota:${userId}:${date}`;
}

export function rateKey(userId: string, minute: string) {
  return `rate:${userId}:${minute}`;
}

export function idempotencyKey(userId: string, requestId: string) {
  return `idempotency:${userId}:${requestId}`;
}

export async function getRemainingQuotaOn(
  redis: AiUsageRedis,
  limits: AiUsageLimits,
  userId: string,
  now = new Date(),
) {
  const day = getUtc8Day(now);
  const remaining = await redis.get(quotaKey(userId, day.date));
  return remaining === null ? limits.dailyQuota : Number(remaining);
}

export async function consumeQuotaOn(
  redis: AiUsageRedis,
  limits: AiUsageLimits,
  userId: string,
  now = new Date(),
) {
  const day = getUtc8Day(now);
  return Number(
    await redis.eval(QUOTA_CONSUME_SCRIPT, {
      keys: [quotaKey(userId, day.date)],
      arguments: [String(limits.dailyQuota), String(day.ttlSeconds)],
    }),
  );
}

export async function restoreQuotaOn(
  redis: AiUsageRedis,
  userId: string,
  now = new Date(),
) {
  const day = getUtc8Day(now);
  const key = quotaKey(userId, day.date);
  const pipeline = redis.multi();
  pipeline.incr(key);
  pipeline.expire(key, day.ttlSeconds, "NX");
  await pipeline.exec();
}

export async function setRemainingQuotaOn(
  redis: AiUsageRedis,
  userId: string,
  remaining: number,
  now = new Date(),
) {
  const day = getUtc8Day(now);
  await redis.set(quotaKey(userId, day.date), String(remaining), {
    EX: day.ttlSeconds,
  });
}

export async function checkRateLimitOn(
  redis: AiUsageRedis,
  limits: AiUsageLimits,
  userId: string,
  now = new Date(),
) {
  const window = getUtcMinute(now);
  const currentKey = rateKey(userId, window.minute);
  const previousKey = rateKey(userId, previousUtcMinute(window.minute));
  const currentCount = await redis.incr(currentKey);
  if (currentCount === 1) await redis.expire(currentKey, RATE_KEY_TTL_SECONDS);
  const previousCount = Number((await redis.get(previousKey)) ?? 0);
  const usage = slidingWindowCount(
    currentCount,
    previousCount,
    window.ttlSeconds,
  );
  return {
    allowed: usage <= limits.rateLimitPerMinute,
    retryAfterSeconds: window.ttlSeconds,
  };
}

export async function claimIdempotencyOn(
  redis: AiUsageRedis,
  userId: string,
  requestId: string,
): Promise<IdempotencyState> {
  const key = idempotencyKey(userId, requestId);
  const claimed = await redis.set(key, "PROCESSING", {
    NX: true,
    EX: PROCESSING_TTL_SECONDS,
  });
  if (claimed === "OK") return { state: "claimed" };

  const value = await redis.get(key);
  if (value?.startsWith("COMPLETED:"))
    return { state: "completed", result: value.slice("COMPLETED:".length) };
  return { state: "processing" };
}

export async function completeIdempotencyOn(
  redis: AiUsageRedis,
  userId: string,
  requestId: string,
  result: string,
) {
  await redis.set(idempotencyKey(userId, requestId), `COMPLETED:${result}`, {
    EX: IDEMPOTENCY_TTL_SECONDS,
  });
}

export async function releaseIdempotencyOn(
  redis: AiUsageRedis,
  userId: string,
  requestId: string,
) {
  await redis.del(idempotencyKey(userId, requestId));
}
