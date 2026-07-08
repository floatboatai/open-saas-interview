/**
 * AI Guardian — QuotaService 单元测试
 *
 * 覆盖额度校验、乐观锁预扣、结算扣减和回滚的核心逻辑。
 * 100% Mock 外部依赖（UserDelegate），确保测试不依赖真实 I/O。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./transaction", () => ({
  runInTransaction: vi.fn().mockImplementation(async (fn: (tx: unknown) => Promise<void>) =>
    fn({
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    }),
  ),
}));

import { QuotaService } from "./quota-service";
import { runInTransaction } from "./transaction";
import type { UserDelegate, UserRecord } from "./types";

function createMockUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    id: "user-001",
    credits: 10,
    creditsVersion: 1,
    aiDailyCallCount: 2,
    aiDailyCallDate: new Date().toISOString().split("T")[0],
    aiMonthlyCallCount: 15,
    aiMonthlyCallMonth: new Date().toISOString().slice(0, 7),
    subscriptionStatus: null,
    ...overrides,
  };
}

function createMockUserDelegate(user: UserRecord) {
  return {
    findUnique: vi.fn().mockResolvedValue(user),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    update: vi.fn().mockResolvedValue(user),
  };
}

describe("QuotaService.checkAndLock", () => {
  it("免费用户有额度时应当放行并返回 isPaidUser=false", async () => {
    const user = createMockUser();
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(true);
    expect(result.isPaidUser).toBe(false);
    expect(result.creditsRemaining).toBe(9); // credits - 1
    expect(delegate.updateMany).toHaveBeenCalledTimes(1);
  });

  it("付费用户应当跳过 credits 检查", async () => {
    const user = createMockUser({ subscriptionStatus: "active", credits: 0 });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(true);
    expect(result.isPaidUser).toBe(true);
    expect(result.creditsRemaining).toBe(0); // 付费用户不扣 credits
  });

  it("credits 耗尽时应当返回 CREDITS_EXHAUSTED", async () => {
    const user = createMockUser({ credits: 0 });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("CREDITS_EXHAUSTED");
  });

  it("日调用上限达到时应当返回 DAILY_LIMIT_REACHED", async () => {
    const user = createMockUser({ aiDailyCallCount: 10 });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("DAILY_LIMIT_REACHED");
  });

  it("月调用上限达到时应当返回 MONTHLY_LIMIT_REACHED", async () => {
    const user = createMockUser({ aiMonthlyCallCount: 100 });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("MONTHLY_LIMIT_REACHED");
  });

  it("乐观锁冲突时应当返回 allowed=false 且 reason=undefined", async () => {
    const user = createMockUser();
    const delegate = createMockUserDelegate(user);
    delegate.updateMany.mockResolvedValue({ count: 0 }); // 乐观锁冲突

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toBeUndefined();
    expect(result.isPaidUser).toBe(false);
  });

  it("跨日时应当惰性重置日计数", async () => {
    const user = createMockUser({
      aiDailyCallCount: 9, // 昨日已超 9 次
      aiDailyCallDate: "2026-07-06", // 昨日
    });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(true);
    // 日计数应从 0 开始（惰性重置），预扣后 remaining = limit - 1
    expect(result.dailyCallsRemaining).toBe(9); // 10 - 0 - 1 = 9
  });

  it("跨月时应当惰性重置月计数", async () => {
    const user = createMockUser({
      aiMonthlyCallCount: 99, // 上月已超 99 次
      aiMonthlyCallMonth: "2026-06", // 上月
    });
    const delegate = createMockUserDelegate(user);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(true);
    expect(result.monthlyCallsRemaining).toBe(99); // 100 - 0 - 1 = 99
  });

  it("用户不存在时应当返回 CREDITS_EXHAUSTED", async () => {
    const delegate = createMockUserDelegate(createMockUser());
    delegate.findUnique.mockResolvedValue(null);

    const result = await QuotaService.checkAndLock(
      "user-001",
      delegate as unknown as UserDelegate,
    );

    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("CREDITS_EXHAUSTED");
  });
});

describe("QuotaService.settle", () => {
  it("付费用户应当跳过 credit 扣减", async () => {
    const delegate = createMockUserDelegate(createMockUser());

    await QuotaService.settle("user-001", true, delegate as unknown as UserDelegate);

    expect(delegate.updateMany).not.toHaveBeenCalled();
  });

  it("免费用户应当扣减 credit", async () => {
    const delegate = createMockUserDelegate(createMockUser());

    await QuotaService.settle("user-001", false, delegate as unknown as UserDelegate);

    expect(delegate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "user-001", credits: { gt: 0 } }),
      }),
    );
  });

  it("credits 为 0 时应当抛出异常", async () => {
    const delegate = createMockUserDelegate(createMockUser());
    delegate.updateMany.mockResolvedValue({ count: 0 }); // credits 已为 0

    await expect(
      QuotaService.settle("user-001", false, delegate as unknown as UserDelegate),
    ).rejects.toThrow("Credits exhausted during settlement");
  });
});

describe("QuotaService.rollback", () => {
  it("应当在事务中回滚日/月计数", async () => {
    const txUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    vi.mocked(runInTransaction).mockImplementationOnce(async (fn) => {
      await fn({ user: { updateMany: txUpdateMany } });
    });

    const delegate = createMockUserDelegate(createMockUser());

    await QuotaService.rollback("user-001", delegate as unknown as UserDelegate);

    expect(runInTransaction).toHaveBeenCalledTimes(1);
    expect(txUpdateMany).toHaveBeenCalledTimes(2);
  });

  it("事务失败时不应当抛出异常", async () => {
    vi.mocked(runInTransaction).mockRejectedValueOnce(new Error("DB failure"));
    const delegate = createMockUserDelegate(createMockUser());

    await expect(
      QuotaService.rollback("user-001", delegate as unknown as UserDelegate),
    ).resolves.toBeUndefined();
  });
});
