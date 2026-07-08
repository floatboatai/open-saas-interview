/**
 * AI Guardian — stale-recovery 单元测试
 *
 * 覆盖跨日僵死占位恢复时使用记录创建时刻的日期标记回滚配额。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./transaction", () => ({
  runInTransaction: vi.fn(),
}));

import { getQuotaDateStringsForDate } from "./config";
import { recoverStaleReservations } from "./stale-recovery";
import { runInTransaction } from "./transaction";
import type { AuditLogDelegate, UserDelegate } from "./types";

describe("recoverStaleReservations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("应当使用占位记录创建时刻的日期标记回滚日/月配额", async () => {
    const staleCreatedAt = new Date("2026-07-07T12:00:00.000Z");
    const { todayStr, currentMonth } = getQuotaDateStringsForDate(staleCreatedAt);

    const txUserUpdateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    const deleteAudit = vi.fn().mockResolvedValue({ id: "audit-001" });

    vi.mocked(runInTransaction).mockImplementationOnce(async (fn) => {
      await fn({
        user: { updateMany: txUserUpdateMany },
        aiAuditLog: { delete: deleteAudit },
      });
    });

    const auditDelegate = {
      findUnique: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn().mockResolvedValue([
        {
          id: "audit-001",
          createdAt: staleCreatedAt,
          userId: "user-001",
          traceId: "tr_stale",
          requestId: "req-stale-001",
          action: "generate_schedule",
          status: "PROCESSING",
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          model: "",
          estimatedCostUsd: 0,
          durationMs: 0,
          errorMessage: null,
        },
      ]),
      delete: vi.fn(),
    };

    const userDelegate = {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    };

    await recoverStaleReservations(
      "user-001",
      userDelegate as unknown as UserDelegate,
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(runInTransaction).toHaveBeenCalledTimes(1);
    expect(txUserUpdateMany).toHaveBeenCalledTimes(2);
    expect(txUserUpdateMany).toHaveBeenNthCalledWith(1, {
      where: {
        id: "user-001",
        AND: [{ aiDailyCallDate: todayStr }, { aiDailyCallCount: { gt: 0 } }],
      },
      data: { aiDailyCallCount: { decrement: 1 } },
    });
    expect(txUserUpdateMany).toHaveBeenNthCalledWith(2, {
      where: {
        id: "user-001",
        AND: [
          { aiMonthlyCallMonth: currentMonth },
          { aiMonthlyCallCount: { gt: 0 } },
        ],
      },
      data: { aiMonthlyCallCount: { decrement: 1 } },
    });
    expect(deleteAudit).toHaveBeenCalledWith({
      where: { requestId: "req-stale-001" },
    });

    const { todayStr: nowStr } = getQuotaDateStringsForDate(new Date());
    expect(todayStr).not.toBe(nowStr);
  });

  it("无僵死占位时不应执行回滚", async () => {
    const auditDelegate = {
      findUnique: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
    };
    const userDelegate = {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    };

    await recoverStaleReservations(
      "user-001",
      userDelegate as unknown as UserDelegate,
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(runInTransaction).not.toHaveBeenCalled();
  });
});
