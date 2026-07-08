import { beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = vi.hoisted(() => ({
  aiCallLedger: {
    aggregate: vi.fn(),
    count: vi.fn(),
    groupBy: vi.fn(),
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

describe("AI usage admin operations wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("applies optional from/to filters to all summary queries", async () => {
    const { getAiUsageSummary } = await import("./adminOperations");
    const from = "2026-07-01T00:00:00.000Z";
    const to = "2026-07-08T23:59:59.000Z";
    const expectedCreatedAtWhere = {
      createdAt: {
        gte: new Date(from),
        lte: new Date(to),
      },
    };

    mockPrisma.aiCallLedger.count.mockReturnValue("count-query");
    mockPrisma.aiCallLedger.aggregate.mockReturnValue("aggregate-query");
    mockPrisma.aiCallLedger.groupBy.mockReturnValue("group-query");
    mockPrisma.$transaction.mockResolvedValue([
      10,
      6,
      1,
      2,
      1,
      0,
      { _sum: { estimatedCostCents: 12.3456, totalTokens: 9000 } },
      { _avg: { durationMs: 321.9 } },
      [],
      [],
      [],
    ]);

    await getAiUsageSummary(
      { from, to },
      { user: { isAdmin: true } },
    );

    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(1, {
      where: expectedCreatedAtWhere,
    });
    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(2, {
      where: {
        ...expectedCreatedAtWhere,
        status: "succeeded",
      },
    });
    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(3, {
      where: {
        ...expectedCreatedAtWhere,
        status: "failed",
      },
    });
    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(4, {
      where: {
        ...expectedCreatedAtWhere,
        status: "rate_limited",
      },
    });
    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(5, {
      where: {
        ...expectedCreatedAtWhere,
        status: "insufficient_credits",
      },
    });
    expect(mockPrisma.aiCallLedger.count).toHaveBeenNthCalledWith(6, {
      where: {
        ...expectedCreatedAtWhere,
        status: "pending",
      },
    });
    expect(mockPrisma.aiCallLedger.aggregate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          ...expectedCreatedAtWhere,
          status: "succeeded",
        },
      }),
    );
    expect(mockPrisma.aiCallLedger.aggregate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          ...expectedCreatedAtWhere,
          status: "succeeded",
        },
      }),
    );
    expect(mockPrisma.aiCallLedger.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["operation"],
        where: expectedCreatedAtWhere,
      }),
    );
    expect(mockPrisma.aiCallLedger.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["provider"],
        where: expectedCreatedAtWhere,
      }),
    );
    expect(mockPrisma.aiCallLedger.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ["model"],
        where: expectedCreatedAtWhere,
      }),
    );
  });
});
