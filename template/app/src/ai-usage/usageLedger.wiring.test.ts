import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  aiCallLedger: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock("wasp/server", () => ({
  HttpError: class HttpError extends Error {
    statusCode: number;

    constructor(statusCode: number, message?: string) {
      super(message);
      this.statusCode = statusCode;
    }
  },
  prisma: mockPrisma,
}));

describe("AI usage ledger wiring", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("uses the oldest counted request to calculate the rate-limit retry-after message", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-08T06:00:30.000Z"));

    const { reserveAiCallQuota } = await import("./usageLedger");

    mockPrisma.aiCallLedger.findUnique.mockResolvedValue(null);
    mockPrisma.aiCallLedger.findFirst.mockResolvedValue(null);
    mockPrisma.$transaction.mockImplementation(async (callback) =>
      callback({
        aiCallLedger: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({
              createdAt: new Date("2026-07-08T06:00:00.000Z"),
            }),
          count: vi.fn().mockResolvedValue(5),
          create: vi.fn().mockResolvedValue({ id: "rate-limited-ledger" }),
        },
        user: {
          updateMany: vi.fn(),
        },
      }),
    );

    await expect(
      reserveAiCallQuota({
        user: { id: "user-1" } as never,
        operation: "generateGptResponse",
        idempotencyKey: "00000000-0000-4000-8000-000000000001",
        requestHash: "request-hash",
        isSubscribed: false,
      }),
    ).rejects.toMatchObject({
      statusCode: 429,
      message: "Too many AI requests. Try again in 30 seconds.",
    });
  });
});
