import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAdminAiUsage, periodStart } from "./adminOperations";

const mocks = vi.hoisted(() => ({
  aiCall: {
    groupBy: vi.fn(),
    aggregate: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
  },
  aiBudget: {
    aggregate: vi.fn(),
  },
}));

vi.mock("wasp/server", () => ({
  prisma: mocks,
  HttpError: class HttpError extends Error {
    constructor(
      public readonly statusCode: number,
      message?: string,
      public readonly data?: unknown,
    ) {
      super(message);
    }
  },
}));

const now = new Date("2026-08-01T08:30:00.000Z");
const call = {
  id: "call-1",
  createdAt: new Date("2026-08-01T08:00:00.000Z"),
  updatedAt: new Date("2026-08-01T08:00:01.000Z"),
  providerStartedAt: new Date("2026-08-01T08:00:00.200Z"),
  leaseExpiresAt: new Date("2026-08-01T08:02:00.000Z"),
  completedAt: new Date("2026-08-01T08:00:01.000Z"),
  operation: "generateSchedule",
  requestId: "request-1",
  status: "SUCCEEDED",
  creditReserved: true,
  creditCharged: true,
  providerAttemptId: "attempt-1",
  pricingVersion: "test-v1",
  reservedCostMicros: 500,
  actualCostMicros: 120,
  costEstimated: false,
  costOverrunMicros: 0,
  model: "test-model",
  providerRequestId: "provider-request-1",
  providerResponseId: "provider-response-1",
  promptTokens: 100,
  cachedPromptTokens: 10,
  completionTokens: 50,
  totalTokens: 150,
  latencyMs: 800,
  errorCode: null,
  user: { id: "user-1", email: "admin@example.com", username: "admin" },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.aiCall.groupBy.mockResolvedValue([
    { status: "SUCCEEDED", _count: { _all: 3 } },
    { status: "FAILED", _count: { _all: 1 } },
    { status: "OUTCOME_UNKNOWN", _count: { _all: 1 } },
    { status: "PROVIDER_STARTED", _count: { _all: 1 } },
  ]);
  mocks.aiCall.aggregate.mockResolvedValue({
    _sum: { totalTokens: 1_250 },
    _avg: { latencyMs: 900 },
  });
  mocks.aiBudget.aggregate.mockResolvedValue({
    _count: 2,
    _sum: { limitMicros: 20_000, reservedMicros: 500, spentMicros: 1_200 },
  });
  mocks.aiCall.findMany
    .mockResolvedValueOnce([call])
    .mockResolvedValueOnce([{ operation: "generateSchedule" }]);
  mocks.aiCall.count.mockResolvedValue(21);
});

describe("admin AI usage query", () => {
  it("rejects unauthenticated and non-admin callers before database access", async () => {
    await expect(
      getAdminAiUsage({}, queryContext(undefined)),
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      getAdminAiUsage({}, queryContext({ id: "user-1", isAdmin: false })),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(mocks.aiCall.groupBy).not.toHaveBeenCalled();
  });

  it("returns aggregate accounting and a paginated, metadata-only call view", async () => {
    vi.setSystemTime(now);
    const result = await getAdminAiUsage(
      {
        page: 2,
        pageSize: 10,
        period: "LAST_7_DAYS",
        status: "SUCCEEDED",
        operation: "generateSchedule",
        search: "admin",
      },
      queryContext({ id: "admin-1", isAdmin: true }),
    );

    expect(result.summary).toEqual({
      totalCalls: 6,
      succeededCalls: 3,
      failedCalls: 1,
      unknownCalls: 1,
      activeCalls: 1,
      successRate: 0.6,
      totalTokens: 1_250,
      averageLatencyMs: 900,
      budgetLimitMicros: 20_000,
      budgetReservedMicros: 500,
      budgetSpentMicros: 1_200,
      budgetUserDays: 2,
    });
    expect(result.calls[0]).toMatchObject({
      id: "call-1",
      createdAt: "2026-08-01T08:00:00.000Z",
      status: "SUCCEEDED",
      user: { email: "admin@example.com" },
    });
    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 10,
      totalItems: 21,
      totalPages: 3,
    });
    expect(mocks.aiCall.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ skip: 10, take: 10 }),
    );
  });

  it("aligns report periods to UTC day boundaries", () => {
    expect(periodStart("TODAY", now).toISOString()).toBe(
      "2026-08-01T00:00:00.000Z",
    );
    expect(periodStart("LAST_7_DAYS", now).toISOString()).toBe(
      "2026-07-26T00:00:00.000Z",
    );
    expect(periodStart("LAST_30_DAYS", now).toISOString()).toBe(
      "2026-07-03T00:00:00.000Z",
    );
  });
});

function queryContext(user: { id: string; isAdmin: boolean } | undefined) {
  return { user } as never;
}
