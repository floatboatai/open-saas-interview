import { describe, expect, it } from "vitest";
import { AiUsageRedisError, guardRedis } from "./errors";
import {
  type AiUsageRedis,
  checkRateLimitOn,
  claimIdempotencyOn,
  completeIdempotencyOn,
  consumeQuotaOn,
  getRemainingQuotaOn,
  quotaKey,
  rateKey,
  releaseIdempotencyOn,
  setRemainingQuotaOn,
} from "./store";

const limits = { dailyQuota: 10, rateLimitPerMinute: 5 };
const userId = "user-1";

class MemoryRedis implements AiUsageRedis {
  private values = new Map<string, string>();

  async get(key: string) {
    return this.values.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    options?: { NX?: boolean; EX?: number },
  ) {
    if (options?.NX && this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async incr(key: string) {
    const next = Number(this.values.get(key) ?? 0) + 1;
    this.values.set(key, String(next));
    return next;
  }

  async expire(_key?: string, _seconds?: number) {
    return 1;
  }

  async del(key: string) {
    return this.values.delete(key) ? 1 : 0;
  }

  async eval(
    _script: string,
    options: { keys: string[]; arguments: string[] },
  ) {
    const key = options.keys[0];
    const dailyLimit = Number(options.arguments[0]);
    const current = this.values.get(key);
    if (current === undefined) {
      this.values.set(key, String(dailyLimit - 1));
      return dailyLimit - 1;
    }
    const remaining = Number(current);
    if (remaining <= 0) return -1;
    const next = remaining - 1;
    this.values.set(key, String(next));
    return next;
  }

  multi() {
    const ops: Array<() => Promise<unknown>> = [];
    const pipeline = {
      incr: (key: string) => {
        ops.push(() => this.incr(key));
        return pipeline;
      },
      expire: (key: string, seconds: number, _mode?: "NX") => {
        ops.push(() => this.expire(key, seconds));
        return pipeline;
      },
      exec: async () => {
        for (const operation of ops) await operation();
      },
    };
    return pipeline;
  }
}

describe("quota", () => {
  it("新用户查询额度时返回每日上限", async () => {
    const redis = new MemoryRedis();
    await expect(
      getRemainingQuotaOn(redis, limits, userId, new Date("2026-08-18T04:00:00.000Z")),
    ).resolves.toBe(10);
  });

  it("首次消费后额度减一，且不会变成负数", async () => {
    const redis = new MemoryRedis();
    const now = new Date("2026-08-18T04:00:00.000Z");
    await expect(consumeQuotaOn(redis, limits, userId, now)).resolves.toBe(9);
    await expect(getRemainingQuotaOn(redis, limits, userId, now)).resolves.toBe(
      9,
    );
    await redis.set(quotaKey(userId, "2026-08-18"), "0");
    await expect(consumeQuotaOn(redis, limits, userId, now)).resolves.toBe(-1);
    await expect(getRemainingQuotaOn(redis, limits, userId, now)).resolves.toBe(
      0,
    );
  });

  it("管理员设置额度后查询返回新值", async () => {
    const redis = new MemoryRedis();
    const now = new Date("2026-08-18T04:00:00.000Z");
    await setRemainingQuotaOn(redis, userId, 3, now);
    await expect(getRemainingQuotaOn(redis, limits, userId, now)).resolves.toBe(
      3,
    );
  });
});

describe("rate limit", () => {
  it("同一分钟第 6 次请求被拒绝", async () => {
    const redis = new MemoryRedis();
    const now = new Date("2026-08-17T12:34:20.000Z");
    const results: Array<{ allowed: boolean; retryAfterSeconds: number }> = [];
    for (let index = 0; index < 6; index += 1) {
      results.push(await checkRateLimitOn(redis, limits, userId, now));
    }
    expect(results.slice(0, 5).every((result) => result.allowed)).toBe(true);
    expect(results[5]?.allowed).toBe(false);
  });

  it("上一分钟已打满时，新分钟刚开始的请求会被滑动窗口拦住", async () => {
    const redis = new MemoryRedis();
    const previousMinute = "2026-08-17T12:33";
    await redis.set(rateKey(userId, previousMinute), "5");
    const justAfter = new Date("2026-08-17T12:34:01.000Z");
    const result = await checkRateLimitOn(redis, limits, userId, justAfter);
    expect(result.allowed).toBe(false);
  });
});

describe("idempotency", () => {
  it("相同 requestId 首次 claimed，处理中 processing，完成后返回缓存", async () => {
    const redis = new MemoryRedis();
    const requestId = "11111111-1111-4111-8111-111111111111";
    await expect(claimIdempotencyOn(redis, userId, requestId)).resolves.toEqual(
      { state: "claimed" },
    );
    await expect(claimIdempotencyOn(redis, userId, requestId)).resolves.toEqual(
      { state: "processing" },
    );
    await completeIdempotencyOn(redis, userId, requestId, '{"ok":true}');
    await expect(claimIdempotencyOn(redis, userId, requestId)).resolves.toEqual({
      state: "completed",
      result: '{"ok":true}',
    });
  });

  it("释放后可以重新占用", async () => {
    const redis = new MemoryRedis();
    const requestId = "22222222-2222-4222-8222-222222222222";
    await claimIdempotencyOn(redis, userId, requestId);
    await releaseIdempotencyOn(redis, userId, requestId);
    await expect(claimIdempotencyOn(redis, userId, requestId)).resolves.toEqual(
      { state: "claimed" },
    );
  });
});

describe("redis errors", () => {
  it("连接或命令报错时 fail-closed，包装为 AiUsageRedisError", async () => {
    await expect(
      guardRedis(async () => {
        throw new Error("ECONNREFUSED");
      }),
    ).rejects.toBeInstanceOf(AiUsageRedisError);
  });
});
