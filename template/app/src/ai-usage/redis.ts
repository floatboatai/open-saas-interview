import { createClient } from "redis";
import { env } from "wasp/server";
import { getUtc8Day, getUtcMinute } from "./time";

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;
const PROCESSING_TTL_SECONDS = 5 * 60;
// 单个 Lua 脚本完成初始化、额度判断和扣减，避免并发请求之间出现竞态条件。
const QUOTA_CONSUME_SCRIPT = `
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

let client: ReturnType<typeof createClient> | undefined;
let connection: Promise<ReturnType<typeof createClient>> | undefined;

export class AiUsageRedisError extends Error {
  constructor(cause: unknown) {
    super(
      "AI usage protection is temporarily unavailable. Please try again later.",
      {
        cause,
      },
    );
    this.name = "AiUsageRedisError";
  }
}

export type IdempotencyState =
  | { state: "claimed" }
  | { state: "completed"; result: string }
  | { state: "processing" };

function quotaKey(userId: string, date: string) {
  return `quota:${userId}:${date}`;
}

function rateKey(userId: string, minute: string) {
  return `rate:${userId}:${minute}`;
}

function idempotencyKey(userId: string, requestId: string) {
  return `idempotency:${userId}:${requestId}`;
}

async function getClient() {
  if (client?.isOpen) return client;
  if (!connection) {
    const nextClient = createClient({ url: env.REDIS_URL });
    nextClient.on("error", (error) =>
      console.error("AI usage Redis error", error),
    );
    connection = nextClient.connect().then(() => {
      client = nextClient;
      return nextClient;
    });
  }

  try {
    return await connection;
  } catch (error) {
    connection = undefined;
    throw new AiUsageRedisError(error);
  }
}

async function withRedis<T>(
  operation: (redis: Awaited<ReturnType<typeof getClient>>) => Promise<T>,
) {
  try {
    return await operation(await getClient());
  } catch (error) {
    if (error instanceof AiUsageRedisError) throw error;
    throw new AiUsageRedisError(error);
  }
}

export async function getRemainingQuota(userId: string) {
  return withRedis(async (redis) => {
    const day = getUtc8Day();
    const remaining = await redis.get(quotaKey(userId, day.date));
    return remaining === null ? env.AI_DAILY_FREE_QUOTA : Number(remaining);
  });
}

export async function consumeQuota(userId: string) {
  return withRedis(async (redis) => {
    const day = getUtc8Day();
    const remaining = Number(
      await redis.eval(QUOTA_CONSUME_SCRIPT, {
        keys: [quotaKey(userId, day.date)],
        arguments: [String(env.AI_DAILY_FREE_QUOTA), String(day.ttlSeconds)],
      }),
    );
    return remaining;
  });
}

export async function restoreQuota(userId: string) {
  return withRedis(async (redis) => {
    const day = getUtc8Day();
    const key = quotaKey(userId, day.date);
    const pipeline = redis.multi();
    pipeline.incr(key);
    pipeline.expire(key, day.ttlSeconds, "NX");
    await pipeline.exec();
  });
}

export async function setRemainingQuota(userId: string, remaining: number) {
  return withRedis(async (redis) => {
    const day = getUtc8Day();
    await redis.set(quotaKey(userId, day.date), String(remaining), {
      EX: day.ttlSeconds,
    });
  });
}

export async function checkRateLimit(userId: string) {
  return withRedis(async (redis) => {
    // 按分钟分桶的滑动计数窗口：INCR 原子累加，首次写入时设置到分钟结束的 TTL。
    const window = getUtcMinute();
    const key = rateKey(userId, window.minute);
    const requests = await redis.incr(key);
    if (requests === 1) await redis.expire(key, window.ttlSeconds);
    return {
      allowed: requests <= env.AI_RATE_LIMIT_PER_MINUTE,
      retryAfterSeconds: window.ttlSeconds,
    };
  });
}

export async function claimIdempotency(
  userId: string,
  requestId: string,
): Promise<IdempotencyState> {
  return withRedis(async (redis) => {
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
  });
}

export async function completeIdempotency(
  userId: string,
  requestId: string,
  result: string,
) {
  return withRedis(async (redis) => {
    await redis.set(idempotencyKey(userId, requestId), `COMPLETED:${result}`, {
      EX: IDEMPOTENCY_TTL_SECONDS,
    });
  });
}

export async function releaseIdempotency(userId: string, requestId: string) {
  return withRedis(async (redis) => {
    await redis.del(idempotencyKey(userId, requestId));
  });
}
