/**
 * AI Guardian — IdempotencyGuard 单元测试
 *
 * 覆盖 DB 降级模式的占位写入与并发同 requestId 去重逻辑。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./redis-client", () => ({
  getRedis: vi.fn().mockReturnValue(null),
}));

import { IdempotencyGuard } from "./idempotency-guard";
import type { AuditLogDelegate } from "./types";

const P2002 = { code: "P2002" };

function createDbModeAuditDelegate() {
  const records = new Map<string, { id: string; status: string }>();

  return {
    findUnique: vi.fn().mockImplementation(async ({ where }: { where: { requestId: string } }) => {
      const record = records.get(where.requestId);
      return record ?? null;
    }),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn().mockImplementation(async ({ data }: { data: { requestId: string; status: string } }) => {
      if (records.has(data.requestId)) {
        throw P2002;
      }
      records.set(data.requestId, { id: "audit-placeholder", status: data.status });
      return { id: "audit-placeholder" };
    }),
    delete: vi.fn().mockImplementation(async ({ where }: { where: { requestId: string } }) => {
      records.delete(where.requestId);
      return { id: "audit-placeholder" };
    }),
    getRecordStatus(requestId: string) {
      return records.get(requestId)?.status;
    },
    hasRecord(requestId: string) {
      return records.has(requestId);
    },
  };
}

describe("IdempotencyGuard.check — DB 降级模式", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("首次请求应当写入 PROCESSING 占位并放行", async () => {
    const auditDelegate = createDbModeAuditDelegate();

    const result = await IdempotencyGuard.check(
      "req-uuid-001",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(result.isDuplicate).toBe(false);
    expect(auditDelegate.create).toHaveBeenCalledTimes(1);
    expect(auditDelegate.getRecordStatus("req-uuid-001")).toBe("PROCESSING");
  });

  it("并发同 requestId 应当识别为重复且不破坏首个请求的占位", async () => {
    const auditDelegate = createDbModeAuditDelegate();

    const first = await IdempotencyGuard.check(
      "req-uuid-002",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );
    const second = await IdempotencyGuard.check(
      "req-uuid-002",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(first.isDuplicate).toBe(false);
    expect(second.isDuplicate).toBe(true);
    expect(auditDelegate.create).toHaveBeenCalledTimes(1);
    expect(auditDelegate.getRecordStatus("req-uuid-002")).toBe("PROCESSING");
    expect(auditDelegate.delete).not.toHaveBeenCalled();
  });

  it("ERROR 终态后应当允许使用同一 requestId 重试", async () => {
    const auditDelegate = createDbModeAuditDelegate();
    auditDelegate.findUnique.mockImplementationOnce(async () => ({
      id: "audit-error",
      status: "ERROR",
    }));

    const result = await IdempotencyGuard.check(
      "req-uuid-retry",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(result.isDuplicate).toBe(false);
    expect(auditDelegate.delete).toHaveBeenCalledWith({
      where: { requestId: "req-uuid-retry" },
    });
    expect(auditDelegate.getRecordStatus("req-uuid-retry")).toBe("PROCESSING");
  });

  it("DB 异常时应当 fail-closed 拒绝请求", async () => {
    const auditDelegate = {
      findUnique: vi.fn().mockRejectedValue(new Error("DB unavailable")),
      create: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      delete: vi.fn(),
    };

    const result = await IdempotencyGuard.check(
      "req-uuid-fail",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(result.isDuplicate).toBe(true);
    expect(auditDelegate.create).not.toHaveBeenCalled();
  });
});

describe("IdempotencyGuard.clear — DB 降级模式", () => {
  it("仅应在调用方明确释放本请求占位时删除 PROCESSING 记录", async () => {
    const auditDelegate = createDbModeAuditDelegate();

    await IdempotencyGuard.check(
      "req-uuid-003",
      "user-001",
      auditDelegate as unknown as AuditLogDelegate,
    );
    await IdempotencyGuard.clear(
      "req-uuid-003",
      auditDelegate as unknown as AuditLogDelegate,
    );

    expect(auditDelegate.delete).toHaveBeenCalledWith({
      where: { requestId: "req-uuid-003" },
    });
    expect(auditDelegate.hasRecord("req-uuid-003")).toBe(false);
  });
});

describe("IdempotencyGuard.releaseAfterCompletion", () => {
  it("DB 降级模式下应当为 no-op", async () => {
    await expect(
      IdempotencyGuard.releaseAfterCompletion("req-uuid-004"),
    ).resolves.toBeUndefined();
  });
});
