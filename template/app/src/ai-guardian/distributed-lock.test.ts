import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetRedis } = vi.hoisted(() => ({
  mockGetRedis: vi.fn().mockReturnValue(null),
}));

vi.mock("./redis-client", () => ({
  getRedis: mockGetRedis,
}));

import { DistributedLock } from "./distributed-lock";

const acquiredHandle = {
  lockKey: "ai_guardian:lock:user:action",
  acquired: true as const,
  lockToken: "token-uuid",
};

describe("DistributedLock.acquire", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Redis 异常时应当 fail-closed 返回 acquired=false", async () => {
    const mockRedis = {
      set: vi.fn().mockRejectedValue(new Error("Redis down")),
    };
    mockGetRedis.mockReturnValue(mockRedis);

    const handle = await DistributedLock.acquire("user:action");

    expect(handle.acquired).toBe(false);
  });
});

describe("DistributedLock.requireExtend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRedis.mockReturnValue(null);
  });

  it("DB 降级模式下应当 no-op", async () => {
    await expect(DistributedLock.requireExtend(acquiredHandle)).resolves.toBeUndefined();
  });

  it("Redis 模式下续期失败时应当抛出", async () => {
    const mockRedis = {
      eval: vi.fn().mockResolvedValue(0),
    };
    mockGetRedis.mockReturnValue(mockRedis);

    await expect(DistributedLock.requireExtend(acquiredHandle)).rejects.toThrow(
      "Distributed lock extend failed",
    );
  });

  it("Redis 模式下续期成功时不应当抛出", async () => {
    const mockRedis = {
      eval: vi.fn().mockResolvedValue(1),
    };
    mockGetRedis.mockReturnValue(mockRedis);

    await expect(DistributedLock.requireExtend(acquiredHandle)).resolves.toBeUndefined();
  });
});
