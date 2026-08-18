import { describe, expect, it } from "vitest";
import { getUtc8Day, getUtcMinute, previousUtcMinute, slidingWindowCount } from "./time";

describe("getUtc8Day", () => {
  it("按 Asia/Shanghai 日历日生成 date，并给出到次日零点的 TTL", () => {
    // 2026-08-17 23:30:00 UTC+8 = 2026-08-17 15:30:00 UTC
    const now = new Date("2026-08-17T15:30:00.000Z");
    const day = getUtc8Day(now);
    expect(day.date).toBe("2026-08-17");
    expect(day.ttlSeconds).toBe(30 * 60);
  });

  it("跨过上海零点后自动进入新的日期 key", () => {
    // 2026-08-18 00:00:01 UTC+8 = 2026-08-17 16:00:01 UTC
    const now = new Date("2026-08-17T16:00:01.000Z");
    const day = getUtc8Day(now);
    expect(day.date).toBe("2026-08-18");
    expect(day.ttlSeconds).toBeGreaterThan(23 * 60 * 60);
  });
});

describe("getUtcMinute", () => {
  it("生成 YYYY-MM-DDTHH:mm 分钟桶，并计算到分钟结束的 TTL", () => {
    const now = new Date("2026-08-17T12:34:20.000Z");
    const window = getUtcMinute(now);
    expect(window.minute).toBe("2026-08-17T12:34");
    expect(window.ttlSeconds).toBe(40);
  });

  it("整分时 TTL 回退为 60 秒", () => {
    const now = new Date("2026-08-17T12:34:00.000Z");
    expect(getUtcMinute(now).ttlSeconds).toBe(60);
  });
});

describe("previousUtcMinute", () => {
  it("跨小时回退到上一分钟", () => {
    expect(previousUtcMinute("2026-08-17T13:00")).toBe("2026-08-17T12:59");
  });
});

describe("slidingWindowCount", () => {
  it("分钟开始时上一分钟计数全部计入", () => {
    expect(slidingWindowCount(1, 5, 60)).toBe(6);
  });

  it("分钟结束时上一分钟计数权重接近 0", () => {
    expect(slidingWindowCount(4, 5, 1)).toBeCloseTo(4 + 5 / 60);
  });
});
