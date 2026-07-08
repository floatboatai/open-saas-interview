/**
 * AI Guardian — config 单元测试
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  getLockTtlMs,
  getQuotaDateStrings,
  getRateLimitPerHour,
  getRateLimitPerMinute,
} from "./config";

describe("config", () => {
  afterEach(() => {
    delete process.env.AI_GUARDIAN_RATE_LIMIT_PER_MINUTE;
    delete process.env.AI_GUARDIAN_RATE_LIMIT_PER_HOUR;
    delete process.env.AI_GUARDIAN_LOCK_TTL_MS;
    delete process.env.AI_GUARDIAN_QUOTA_TIMEZONE;
  });

  it("限流 env=0 应当表示不限制而非回退默认值", () => {
    process.env.AI_GUARDIAN_RATE_LIMIT_PER_MINUTE = "0";
    process.env.AI_GUARDIAN_RATE_LIMIT_PER_HOUR = "0";
    expect(getRateLimitPerMinute()).toBe(0);
    expect(getRateLimitPerHour()).toBe(0);
  });

  it("锁 TTL 默认应为 180 秒", () => {
    expect(getLockTtlMs()).toBe(180_000);
  });

  it("应当支持配置时区切日", () => {
    process.env.AI_GUARDIAN_QUOTA_TIMEZONE = "Asia/Shanghai";
    const { todayStr } = getQuotaDateStrings();
    expect(todayStr).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
