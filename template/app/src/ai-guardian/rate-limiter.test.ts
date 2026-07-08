/**
 * AI Guardian — RateLimiter 单元测试
 *
 * 覆盖 Redis 模式和 DB 降级模式的滑动窗口限流逻辑。
 * 100% Mock 外部依赖（Redis、AuditLogDelegate），确保测试不依赖真实 I/O。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock redis-client 模块
const mockGetRedis = vi.fn();
vi.mock("./redis-client", () => ({
  getRedis: () => mockGetRedis(),
}));

import { RateLimiter } from "./rate-limiter";
import type { AuditLogDelegate } from "./types";

function createMockAuditDelegate(count = 0) {
  return {
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: "audit-001" }),
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(count),
    delete: vi.fn().mockResolvedValue({ id: "audit-001" }),
    $transaction: vi.fn(),
  };
}

function createMockRedis(overrides: Record<string, unknown> = {}) {
  return {
    zremrangebyscore: vi.fn().mockResolvedValue(0),
    zcard: vi.fn().mockResolvedValue(0),
    zadd: vi.fn().mockResolvedValue(1),
    zrange: vi.fn().mockResolvedValue([]),
    expire: vi.fn().mockResolvedValue(1),
    ...overrides,
  };
}

describe("RateLimiter.check — Redis 模式", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("正常请求 check 时不应当写入 ZSET", async () => {
    const redis = createMockRedis({ zcard: vi.fn().mockResolvedValue(2) });
    mockGetRedis.mockReturnValue(redis);

    const result = await RateLimiter.check("user-001", createMockAuditDelegate());

    expect(result.allowed).toBe(true);
    expect(result.remainingRequests).toBe(2);
    expect(redis.zadd).not.toHaveBeenCalled();
  });

  it("commit 应当将请求写入分钟和小时窗口", async () => {
    const redis = createMockRedis();
    mockGetRedis.mockReturnValue(redis);

    await RateLimiter.commit("user-001");

    expect(redis.zadd).toHaveBeenCalledTimes(2);
    expect(redis.expire).toHaveBeenCalledTimes(2);
  });

  it("DB 降级模式下 commit 应当为 no-op", async () => {
    mockGetRedis.mockReturnValue(null);

    await expect(RateLimiter.commit("user-001")).resolves.toBeUndefined();
  });

  it("分钟窗口超限时应当拒绝并返回 retryAfterSeconds", async () => {
    const now = Date.now();
    const oldestScore = now - 30_000; // 30 秒前的记录
    const redis = createMockRedis({
      zcard: vi.fn().mockResolvedValue(5), // 分钟窗口已满
      zrange: vi.fn().mockResolvedValue(["member", String(oldestScore)]),
    });
    mockGetRedis.mockReturnValue(redis);

    const result = await RateLimiter.check("user-001", createMockAuditDelegate());

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(redis.zadd).not.toHaveBeenCalled();
  });

  it("小时窗口超限时应当拒绝", async () => {
    const redis = createMockRedis({
      zcard: vi.fn()
        .mockResolvedValueOnce(2) // 分钟窗口未满
        .mockResolvedValueOnce(30), // 小时窗口已满
    });
    mockGetRedis.mockReturnValue(redis);

    const result = await RateLimiter.check("user-001", createMockAuditDelegate());

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(60);
  });

  it("Redis 异常时应当降级到 DB 模式", async () => {
    const redis = createMockRedis({
      zremrangebyscore: vi.fn().mockRejectedValue(new Error("Redis down")),
    });
    mockGetRedis.mockReturnValue(redis);

    const result = await RateLimiter.check("user-001", createMockAuditDelegate());

    expect(result.allowed).toBe(true);
  });
});

describe("RateLimiter.check — DB 降级模式", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
  });

  it("未超限时应当放行", async () => {
    const delegate = createMockAuditDelegate(2);

    const result = await RateLimiter.check("user-001", delegate as unknown as AuditLogDelegate);

    expect(result.allowed).toBe(true);
    expect(result.remainingRequests).toBe(2); // 5 - 2 - 1 = 2
    // Fix #8: 验证查询条件使用 notIn 而非仅 SUCCESS
    const countWhere = (delegate.count as ReturnType<typeof vi.fn>).mock.calls[0][0].where;
    expect(countWhere.status).toEqual({ notIn: ["PROCESSING"] });
  });

  it("超限时应当拒绝", async () => {
    const delegate = createMockAuditDelegate(5);

    const result = await RateLimiter.check("user-001", delegate as unknown as AuditLogDelegate);

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(30);
  });

  it("DB 查询异常时应当拒绝（fail-closed）", async () => {
    const delegate = createMockAuditDelegate(0);
    (delegate.count as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("DB failure"),
    );

    const result = await RateLimiter.check("user-001", delegate as unknown as AuditLogDelegate);

    expect(result.allowed).toBe(false);
    expect(result.retryAfterSeconds).toBe(30);
  });
});
