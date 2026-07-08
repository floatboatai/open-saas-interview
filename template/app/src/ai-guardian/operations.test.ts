/**
 * AI Guardian — Admin 查询单元测试
 *
 * 覆盖 getAiAuditLogs 和 getAiUsageStats 的核心逻辑：
 * - 权限校验（非 Admin 拒绝 403）
 * - 分页计算正确性
 * - 筛选条件组合
 * - 用量统计聚合
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// 构造 mock context
function createMockContext(overrides: {
  isAdmin?: boolean;
  logs?: Array<Record<string, unknown>>;
  count?: number;
} = {}) {
  const logs = overrides.logs ?? [];
  const count = overrides.count ?? logs.length;

  return {
    user: {
      id: "admin-user-001",
      isAdmin: overrides.isAdmin ?? true,
    },
    entities: {
      AiAuditLog: {
        findMany: vi.fn().mockResolvedValue(logs),
        count: vi.fn().mockResolvedValue(count),
      },
    },
  };
}

// 直接导入被测函数（Wasp 类型在测试中用 as never 绕过）
// 由于 getAiAuditLogs / getAiUsageStats 依赖 wasp/server/operations 类型，
// 此处通过动态导入避免编译期依赖
async function importOperations() {
  const mod = await import("./operations");
  return mod;
}

describe("getAiAuditLogs", () => {
  it("非 Admin 用户应被拒绝（403）", async () => {
    const { getAiAuditLogs } = await importOperations();
    const ctx = createMockContext({ isAdmin: false });

    await expect(
      getAiAuditLogs({ page: 1, pageSize: 20 } as never, ctx as never),
    ).rejects.toThrow("Admin access required");
  });

  it("未认证用户应被拒绝（401）", async () => {
    const { getAiAuditLogs } = await importOperations();
    const ctx = { user: null, entities: {} };

    await expect(
      getAiAuditLogs({ page: 1, pageSize: 20 } as never, ctx as never),
    ).rejects.toThrow("Authentication required");
  });

  it("应当正确计算分页参数", async () => {
    const { getAiAuditLogs } = await importOperations();
    const mockLogs = Array.from({ length: 5 }, (_, i) => ({
      id: `log-${i}`,
      createdAt: new Date(),
      userId: "user-001",
      traceId: `tr-${i}`,
      requestId: `req-${i}`,
      action: "generate_schedule",
      status: "SUCCESS",
      promptTokens: 100,
      completionTokens: 50,
      totalTokens: 150,
      model: "gpt-3.5-turbo",
      estimatedCostUsd: 0.001,
      durationMs: 1000,
      errorMessage: null,
    }));

    const ctx = createMockContext({ logs: mockLogs, count: 25 });

    const result = await getAiAuditLogs(
      { page: 2, pageSize: 5 } as never,
      ctx as never,
    );

    expect(result.pagination.page).toBe(2);
    expect(result.pagination.pageSize).toBe(5);
    expect(result.pagination.totalCount).toBe(25);
    expect(result.pagination.totalPages).toBe(5);
    expect(result.data).toHaveLength(5);
  });

  it("应当传递筛选条件到 findMany", async () => {
    const { getAiAuditLogs } = await importOperations();
    const ctx = createMockContext({ logs: [], count: 0 });

    await getAiAuditLogs(
      {
        userId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
        status: "ERROR",
        page: 1,
        pageSize: 20,
      } as never,
      ctx as never,
    );

    const findManyCall = (ctx.entities.AiAuditLog.findMany as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(findManyCall.where.userId).toBe("a1b2c3d4-e5f6-7890-abcd-ef1234567890");
    expect(findManyCall.where.status).toBe("ERROR");
  });
});

describe("getAiUsageStats", () => {
  it("非 Admin 用户应被拒绝（403）", async () => {
    const { getAiUsageStats } = await importOperations();
    const ctx = createMockContext({ isAdmin: false });

    await expect(
      getAiUsageStats({ period: "7d" } as never, ctx as never),
    ).rejects.toThrow("Admin access required");
  });

  it("应当正确聚合统计数据", async () => {
    const { getAiUsageStats } = await importOperations();
    const baseDate = new Date("2026-07-07T10:00:00Z");

    const mockLogs = [
      {
        id: "log-1",
        createdAt: baseDate,
        status: "SUCCESS",
        totalTokens: 200,
        estimatedCostUsd: 0.001,
      },
      {
        id: "log-2",
        createdAt: baseDate,
        status: "SUCCESS",
        totalTokens: 300,
        estimatedCostUsd: 0.002,
      },
      {
        id: "log-3",
        createdAt: baseDate,
        status: "RATE_LIMITED",
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
      {
        id: "log-4",
        createdAt: baseDate,
        status: "ERROR",
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
    ];

    const ctx = createMockContext({ logs: mockLogs });

    const result = await getAiUsageStats(
      { period: "7d" } as never,
      ctx as never,
    );

    expect(result.totalCalls).toBe(4);
    expect(result.successCalls).toBe(2);
    expect(result.rateLimitedCalls).toBe(1);
    expect(result.errorCalls).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.totalMatchingRecords).toBe(4);
    expect(result.totalTokensUsed).toBe(500);
    expect(result.estimatedCostUsd).toBe(0.003);
    expect(result.dailyBreakdown).toHaveLength(1);
    expect(result.dailyBreakdown[0].date).toBe("2026-07-07");
    expect(result.dailyBreakdown[0].calls).toBe(2);
  });

  it("应当按日期分组聚合多日数据", async () => {
    const { getAiUsageStats } = await importOperations();

    const mockLogs = [
      {
        id: "log-1",
        createdAt: new Date("2026-07-06T10:00:00Z"),
        status: "SUCCESS",
        totalTokens: 100,
        estimatedCostUsd: 0.001,
      },
      {
        id: "log-2",
        createdAt: new Date("2026-07-07T10:00:00Z"),
        status: "SUCCESS",
        totalTokens: 200,
        estimatedCostUsd: 0.002,
      },
      {
        id: "log-3",
        createdAt: new Date("2026-07-07T14:00:00Z"),
        status: "QUOTA_EXCEEDED",
        totalTokens: 0,
        estimatedCostUsd: 0,
      },
    ];

    const ctx = createMockContext({ logs: mockLogs });

    const result = await getAiUsageStats(
      { period: "7d" } as never,
      ctx as never,
    );

    expect(result.dailyBreakdown).toHaveLength(2);
    expect(result.dailyBreakdown[0].date).toBe("2026-07-06");
    expect(result.dailyBreakdown[0].calls).toBe(1);
    expect(result.dailyBreakdown[1].date).toBe("2026-07-07");
    expect(result.dailyBreakdown[1].calls).toBe(1);
    expect(result.quotaExceededCalls).toBe(1);
  });
});
