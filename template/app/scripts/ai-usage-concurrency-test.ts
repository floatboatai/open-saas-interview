import { createClient } from "redis";

const redisUrl = process.env.REDIS_URL;
if (!redisUrl) throw new Error("REDIS_URL is required");

const userId = `concurrency-test-${Date.now()}`;
const quotaKey = `quota:${userId}:2099-01-01`;
const quotaLimit = 10;
const quotaTtlSeconds = 60;
const consumeQuotaScript = `
local quota = redis.call('GET', KEYS[1])
if not quota then
  redis.call('SET', KEYS[1], ARGV[1] - 1, 'EX', ARGV[2])
  return ARGV[1] - 1
end
if tonumber(quota) <= 0 then return -1 end
return redis.call('DECR', KEYS[1])
`;

const redis = createClient({ url: redisUrl });
await redis.connect();

try {
  // Promise.all 模拟 100 个请求同时竞争 10 次额度。
  const results = await Promise.all(
    Array.from({ length: 100 }, () =>
      redis.eval(consumeQuotaScript, {
        keys: [quotaKey],
        arguments: [String(quotaLimit), String(quotaTtlSeconds)],
      }),
    ),
  );
  const successfulRequests = results.filter(
    (value) => Number(value) >= 0,
  ).length;
  const remaining = await redis.get(quotaKey);

  if (successfulRequests !== quotaLimit || remaining !== "0") {
    throw new Error(
      `Atomic quota check failed: successes=${successfulRequests}, remaining=${remaining}`,
    );
  }
  console.log(
    "Atomic quota check passed: exactly 10 of 100 concurrent requests consumed quota.",
  );
} finally {
  await redis.del(quotaKey);
  await redis.quit();
}
