import { createClient } from "redis";
import { env } from "wasp/server";
import { AiUsageRedisError, guardRedis } from "./errors";
import {
  type AiUsageLimits,
  type AiUsageRedis,
  checkRateLimitOn,
  claimIdempotencyOn,
  completeIdempotencyOn,
  consumeQuotaOn,
  getRemainingQuotaOn,
  releaseIdempotencyOn,
  restoreQuotaOn,
  setRemainingQuotaOn,
} from "./store";

export { AiUsageRedisError } from "./errors";
export type { IdempotencyState } from "./store";

let client: ReturnType<typeof createClient> | undefined;
let connection:
  | Promise<ReturnType<typeof createClient> & AiUsageRedis>
  | undefined;

function limits(): AiUsageLimits {
  return {
    dailyQuota: env.AI_DAILY_FREE_QUOTA,
    rateLimitPerMinute: env.AI_RATE_LIMIT_PER_MINUTE,
  };
}

async function getClient() {
  if (client?.isOpen) return client as typeof client & AiUsageRedis;
  if (!connection) {
    const nextClient = createClient({ url: env.REDIS_URL });
    nextClient.on("error", (error) =>
      console.error("AI usage Redis error", error),
    );
    connection = nextClient.connect().then(() => {
      client = nextClient;
      return nextClient as typeof nextClient & AiUsageRedis;
    });
  }

  try {
    return await connection;
  } catch (error) {
    connection = undefined;
    throw new AiUsageRedisError(error);
  }
}

export async function withRedis<T>(
  operation: (redis: AiUsageRedis) => Promise<T>,
) {
  return guardRedis(async () => operation(await getClient()));
}

export async function getRemainingQuota(userId: string) {
  return withRedis((redis) => getRemainingQuotaOn(redis, limits(), userId));
}

export async function consumeQuota(userId: string) {
  return withRedis((redis) => consumeQuotaOn(redis, limits(), userId));
}

export async function restoreQuota(userId: string) {
  return withRedis((redis) => restoreQuotaOn(redis, userId));
}

export async function setRemainingQuota(userId: string, remaining: number) {
  return withRedis((redis) => setRemainingQuotaOn(redis, userId, remaining));
}

export async function checkRateLimit(userId: string) {
  return withRedis((redis) => checkRateLimitOn(redis, limits(), userId));
}

export async function claimIdempotency(userId: string, requestId: string) {
  return withRedis((redis) => claimIdempotencyOn(redis, userId, requestId));
}

export async function completeIdempotency(
  userId: string,
  requestId: string,
  result: string,
) {
  return withRedis((redis) =>
    completeIdempotencyOn(redis, userId, requestId, result),
  );
}

export async function releaseIdempotency(userId: string, requestId: string) {
  return withRedis((redis) => releaseIdempotencyOn(redis, userId, requestId));
}
