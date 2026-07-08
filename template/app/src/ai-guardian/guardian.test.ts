/**
 * AI Guardian — 单元测试
 *
 * 100% Mock 外部依赖（Redis、Prisma delegate），确保测试不依赖真实 I/O。
 * 覆盖 Happy Path（正常放行）和 Sad Path（并发锁、限流、额度不足、重复请求、系统异常）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock 外部依赖模块
const { mockGetRedis } = vi.hoisted(() => ({
  mockGetRedis: vi.fn().mockReturnValue(null),
}));

vi.mock("./redis-client", () => ({
  getRedis: mockGetRedis,
  isRedisAvailable: vi.fn().mockReturnValue(false),
}));

// vi.mock 工厂会被提升到文件顶部，因此不能在工厂内引用尚未初始化的变量。
// 使用 vi.hoisted() 确保 mockLockHandle 在 mock 工厂执行前已定义。
const { mockLockHandle } = vi.hoisted(() => ({
  mockLockHandle: { lockKey: "ai_guardian:lock:test", acquired: true, lockToken: "test-token-uuid" },
}));

vi.mock("./distributed-lock", () => ({
  DistributedLock: {
    acquire: vi.fn().mockResolvedValue(mockLockHandle),
    release: vi.fn().mockResolvedValue(undefined),
    extend: vi.fn().mockResolvedValue(true),
    requireExtend: vi.fn().mockResolvedValue(undefined),
    forceRelease: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("./stale-recovery", () => ({
  recoverStaleReservations: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./rate-limiter", () => ({
  RateLimiter: {
    check: vi.fn().mockResolvedValue({
      allowed: true,
      remainingRequests: 4,
      retryAfterSeconds: 0,
    }),
    commit: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("./idempotency-guard", () => ({
  IdempotencyGuard: {
    check: vi.fn().mockResolvedValue({ isDuplicate: false }),
    clear: vi.fn().mockResolvedValue(undefined),
    releaseAfterCompletion: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("./transaction", () => ({
  runInTransaction: vi.fn().mockImplementation(async (fn: (tx: unknown) => Promise<void>) =>
    fn({
      user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      gptResponse: { create: vi.fn().mockResolvedValue({ id: "gpt-001" }) },
      aiAuditLog: {
        delete: vi.fn().mockResolvedValue({ id: "audit-001" }),
        create: vi.fn().mockResolvedValue({ id: "audit-002" }),
      },
    }),
  ),
}));

vi.mock("./quota-service", () => ({
  QuotaService: {
    checkAndLock: vi.fn().mockResolvedValue({
      allowed: true,
      creditsRemaining: 9,
      dailyCallsRemaining: 48,
      monthlyCallsRemaining: 999,
      isPaidUser: false,
    }),
    settle: vi.fn().mockResolvedValue(undefined),
    rollback: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("./call-logger", () => ({
  CallLogger: {
    record: vi.fn().mockResolvedValue(undefined),
  },
}));

import { AiGuardian } from "./guardian";
import { DistributedLock } from "./distributed-lock";
import { IdempotencyGuard } from "./idempotency-guard";
import { RateLimiter } from "./rate-limiter";
import { QuotaService } from "./quota-service";
import { CallLogger } from "./call-logger";
import { runInTransaction } from "./transaction";
import type { AuditLogDelegate, UserDelegate } from "./types";

const mockRedisClient = { set: vi.fn() };

function createMockUserDelegate(overrides: Record<string, unknown> = {}) {
  return {
    findUnique: vi.fn().mockResolvedValue({
      id: "user-001",
      credits: 10,
      creditsVersion: 1,
      aiDailyCallCount: 2,
      aiDailyCallDate: new Date().toISOString().split("T")[0],
      aiMonthlyCallCount: 15,
      aiMonthlyCallMonth: new Date().toISOString().slice(0, 7),
      subscriptionStatus: null,
      ...overrides,
    }),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    update: vi.fn().mockResolvedValue({ id: "user-001" }),
  };
}

function createMockAuditDelegate() {
  return {
    findUnique: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: "audit-001" }),
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
    delete: vi.fn().mockResolvedValue({ id: "audit-001" }),
  };
}

describe("AiGuardian", () => {
  let userDelegate: ReturnType<typeof createMockUserDelegate>;
  let auditDelegate: ReturnType<typeof createMockAuditDelegate>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
    userDelegate = createMockUserDelegate();
    auditDelegate = createMockAuditDelegate();
  });

  describe("enter() — Happy Path", () => {
    it("正常请求应当放行并返回 traceId、lockHandle 和 quota", async () => {
      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-001",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(true);
      if (result.allowed) {
        expect(result.traceId).toMatch(/^tr_ai_/);
        expect(result.lockHandle).toEqual(mockLockHandle);
        expect(result.isPaidUser).toBe(false);
        expect(result.quota.creditsRemaining).toBe(9);
      }
      expect(RateLimiter.commit).toHaveBeenCalledWith("user-001");
    });

    it("付费用户应当正常通过额度检查", async () => {
      vi.mocked(QuotaService.checkAndLock).mockResolvedValueOnce({
        allowed: true,
        creditsRemaining: 0,
        dailyCallsRemaining: 48,
        monthlyCallsRemaining: 999,
        isPaidUser: true,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-002",
          isPaidUser: true,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(true);
      if (result.allowed) {
        expect(result.isPaidUser).toBe(true);
      }
    });
  });

  describe("enter() — Sad Path: 并发锁冲突", () => {
    it("分布式锁获取失败时应当返回 CONCURRENCY_LOCK", async () => {
      vi.mocked(DistributedLock.acquire).mockResolvedValueOnce({
        lockKey: "test",
        acquired: false,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-003",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("CONCURRENCY_LOCK");
        expect(result.retryAfterSeconds).toBe(2);
      }
      expect(auditDelegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "CONCURRENCY_LOCK" }),
        }),
      );
    });

    it("乐观锁冲突时应当返回 CONCURRENCY_LOCK 而非 QUOTA_EXCEEDED", async () => {
      vi.mocked(QuotaService.checkAndLock).mockResolvedValueOnce({
        allowed: false,
        creditsRemaining: 10,
        dailyCallsRemaining: 0,
        monthlyCallsRemaining: 0,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-003b",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("CONCURRENCY_LOCK");
      }
      expect(auditDelegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "CONCURRENCY_LOCK" }),
        }),
      );
    });
  });

  describe("enter() — Sad Path: 重复请求", () => {
    it("幂等检查发现重复时应当返回 DUPLICATE_REQUEST 并写审计", async () => {
      vi.mocked(IdempotencyGuard.check).mockResolvedValueOnce({
        isDuplicate: true,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-004",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("DUPLICATE_REQUEST");
      }
      expect(IdempotencyGuard.clear).not.toHaveBeenCalled();
      expect(DistributedLock.release).toHaveBeenCalled();
      expect(auditDelegate.create).toHaveBeenCalled();
    });
  });

  describe("enter() — Sad Path: 限流触发", () => {
    it("滑动窗口限流超限时应当返回 RATE_LIMIT_EXCEEDED 并写审计", async () => {
      vi.mocked(RateLimiter.check).mockResolvedValueOnce({
        allowed: false,
        remainingRequests: 0,
        retryAfterSeconds: 30,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-005",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("RATE_LIMIT_EXCEEDED");
        expect(result.retryAfterSeconds).toBe(30);
      }
      expect(IdempotencyGuard.clear).toHaveBeenCalledWith("req-uuid-005", auditDelegate);
      expect(DistributedLock.release).toHaveBeenCalled();
      expect(auditDelegate.create).toHaveBeenCalled();
      expect(RateLimiter.commit).not.toHaveBeenCalled();
    });
  });

  describe("enter() — Sad Path: 额度不足", () => {
    it("credits 耗尽时应当返回 QUOTA_EXCEEDED 并写审计", async () => {
      vi.mocked(QuotaService.checkAndLock).mockResolvedValueOnce({
        allowed: false,
        reason: "CREDITS_EXHAUSTED",
        creditsRemaining: 0,
        dailyCallsRemaining: 5,
        monthlyCallsRemaining: 80,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-006",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("QUOTA_EXCEEDED");
        expect(result.message).toContain("credits");
      }
      expect(auditDelegate.create).toHaveBeenCalled();
      expect(RateLimiter.commit).not.toHaveBeenCalled();
    });

    it("日调用上限达到时应当返回 QUOTA_EXCEEDED", async () => {
      vi.mocked(QuotaService.checkAndLock).mockResolvedValueOnce({
        allowed: false,
        reason: "DAILY_LIMIT_REACHED",
        creditsRemaining: 5,
        dailyCallsRemaining: 0,
        monthlyCallsRemaining: 80,
      });

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-007",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("QUOTA_EXCEEDED");
        expect(result.message).toContain("Daily");
      }
    });
  });

  describe("exit() — Happy Path", () => {
    it("成功退出时应当记录审计日志、结算 credit 并释放锁", async () => {
      const enterResult = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-008",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );
      expect(enterResult.allowed).toBe(true);
      if (!enterResult.allowed) return;

      await AiGuardian.exit(
        {
          userId: "user-001",
          action: "generate_schedule",
          traceId: enterResult.traceId,
          requestId: "req-uuid-008",
          lockHandle: enterResult.lockHandle,
          isPaidUser: enterResult.isPaidUser,
          promptTokens: 150,
          completionTokens: 80,
          model: "gpt-3.5-turbo",
          durationMs: 2340,
          status: "SUCCESS",
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(CallLogger.record).toHaveBeenCalled();
      expect(QuotaService.settle).toHaveBeenCalledWith(
        "user-001",
        false,
        userDelegate,
      );
      expect(DistributedLock.release).toHaveBeenCalledWith(
        enterResult.lockHandle,
      );
      expect(IdempotencyGuard.releaseAfterCompletion).toHaveBeenCalledWith(
        "req-uuid-008",
      );
    });

    it("businessTransaction 路径应当在同一事务内执行业务写入且不调用 settle", async () => {
      const gptCreate = vi.fn().mockResolvedValue({ id: "gpt-001" });
      vi.mocked(runInTransaction).mockImplementationOnce(async (fn) =>
        fn({
          user: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          gptResponse: { create: gptCreate },
          aiAuditLog: {
            delete: vi.fn().mockResolvedValue({ id: "audit-001" }),
            create: vi.fn().mockResolvedValue({ id: "audit-002" }),
          },
        }),
      );

      const enterResult = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-biz-tx",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );
      if (!enterResult.allowed) return;

      await AiGuardian.exit(
        {
          userId: "user-001",
          action: "generate_schedule",
          traceId: enterResult.traceId,
          requestId: "req-uuid-biz-tx",
          lockHandle: enterResult.lockHandle,
          isPaidUser: enterResult.isPaidUser,
          promptTokens: 100,
          completionTokens: 50,
          model: "gpt-3.5-turbo",
          durationMs: 1000,
          status: "SUCCESS",
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
        async (prisma) => {
          await prisma.gptResponse.create({
            data: { content: "{}" },
          });
        },
      );

      expect(gptCreate).toHaveBeenCalled();
      expect(QuotaService.settle).not.toHaveBeenCalled();
    });
  });

  describe("exit() — Sad Path: AI 调用失败", () => {
    it("ERROR 状态退出时应当记录审计、回滚配额但不扣减 credit", async () => {
      const enterResult = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-009",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );
      if (!enterResult.allowed) return;

      await AiGuardian.exit(
        {
          userId: "user-001",
          action: "generate_schedule",
          traceId: enterResult.traceId,
          requestId: "req-uuid-009",
          lockHandle: enterResult.lockHandle,
          isPaidUser: enterResult.isPaidUser,
          promptTokens: 0,
          completionTokens: 0,
          model: "gpt-3.5-turbo",
          durationMs: 5000,
          status: "ERROR",
          errorMessage: "OpenAI timeout",
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(CallLogger.record).toHaveBeenCalled();
      expect(QuotaService.settle).not.toHaveBeenCalled();
      expect(QuotaService.rollback).toHaveBeenCalledWith(
        "user-001",
        userDelegate,
      );
    });
  });

  describe("enter() — Sad Path: PROCESSING 占位失败", () => {
    it("Redis 模式下占位写入失败时应当回滚配额并返回 SYSTEM_ERROR", async () => {
      mockGetRedis.mockReturnValue(mockRedisClient);
      auditDelegate.create.mockRejectedValueOnce(new Error("DB write failed"));

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-reservation-fail",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("SYSTEM_ERROR");
      }
      expect(QuotaService.rollback).toHaveBeenCalledWith("user-001", userDelegate);
      expect(IdempotencyGuard.clear).toHaveBeenCalledWith(
        "req-uuid-reservation-fail",
        auditDelegate,
      );
      expect(DistributedLock.release).toHaveBeenCalled();
      expect(RateLimiter.commit).not.toHaveBeenCalled();
    });
  });

  describe("enter() — Sad Path: 系统异常", () => {
    it("未预期异常时应当返回 SYSTEM_ERROR 并清理资源", async () => {
      vi.mocked(RateLimiter.check).mockRejectedValueOnce(
        new Error("Unexpected DB failure"),
      );

      const result = await AiGuardian.enter(
        {
          userId: "user-001",
          action: "generate_schedule",
          requestId: "req-uuid-010",
          isPaidUser: false,
        },
        userDelegate as unknown as UserDelegate,
        auditDelegate as unknown as AuditLogDelegate,
      );

      expect(result.allowed).toBe(false);
      if (!result.allowed) {
        expect(result.reason).toBe("SYSTEM_ERROR");
      }
      expect(DistributedLock.release).toHaveBeenCalled();
      expect(auditDelegate.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: "ERROR" }),
        }),
      );
    });
  });
});
