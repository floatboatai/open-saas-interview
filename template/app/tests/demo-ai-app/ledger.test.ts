import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("wasp/server", () => ({ prisma: {} }));

import {
  AiCallOperation,
  completeAiCall,
  estimateCostUsd,
  failAiCall,
  isProviderAvailabilityFailure,
} from "../../src/demo-ai-app/callLog";
import { reserveAiCall } from "../../src/demo-ai-app/credits";

type TransactionCallback = (transaction: TestTransaction) => Promise<unknown>;

interface TestTransaction {
  $queryRaw: ReturnType<typeof vi.fn>;
  aiCallLog: {
    findUnique: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  user: {
    findUnique: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  gptResponse: {
    create: ReturnType<typeof vi.fn>;
  };
}

function createTransaction(overrides: Partial<TestTransaction> = {}) {
  const transaction: TestTransaction = {
    $queryRaw: overrides.$queryRaw ?? vi.fn().mockResolvedValue(undefined),
    aiCallLog: {
      findUnique: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: "log-1" }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
      ...overrides.aiCallLog,
    },
    user: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ credits: 1, subscriptionStatus: null }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
      ...overrides.user,
    },
    gptResponse: {
      create: vi.fn().mockResolvedValue({ id: "response-1" }),
      ...overrides.gptResponse,
    },
  };
  const database = {
    $transaction: vi.fn(async (callback: TransactionCallback) =>
      callback(transaction),
    ),
  };
  return { transaction, database };
}

function asReserveDatabase(database: object) {
  return database as unknown as Parameters<typeof reserveAiCall>[1];
}

function asCallLogDatabase(database: object) {
  return database as unknown as Parameters<typeof failAiCall>[1];
}

interface AdmissionLog {
  id: string;
  userId: string;
  operation: string;
  requestId: string;
  status: string;
  createdAt: Date;
}

function createConcurrentAdmissionDatabase(initialCredits: number) {
  let credits = initialCredits;
  const logs: AdmissionLog[] = [];
  let lockTail = Promise.resolve();

  const database = {
    $transaction: vi.fn(
      async (callback: (transaction: TestTransaction) => Promise<unknown>) => {
        let releaseLock: (() => void) | undefined;
        const transaction: TestTransaction = {
          $queryRaw: vi.fn(async () => {
            const previousLock = lockTail;
            lockTail = new Promise<void>((resolve) => {
              releaseLock = resolve;
            });
            await previousLock;
          }),
          aiCallLog: {
            findUnique: vi.fn(
              async (args: {
                where: {
                  userId_operation_requestId: {
                    userId: string;
                    operation: string;
                    requestId: string;
                  };
                };
              }) => {
                const key = args.where.userId_operation_requestId;
                const log = logs.find(
                  (candidate) =>
                    candidate.userId === key.userId &&
                    candidate.operation === key.operation &&
                    candidate.requestId === key.requestId,
                );
                return log ? { status: log.status, gptResponse: null } : null;
              },
            ),
            count: vi.fn(async () => logs.length),
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn(
              async (args: {
                data: Omit<AdmissionLog, "id" | "createdAt">;
              }) => {
                const log = {
                  ...args.data,
                  id: `log-${logs.length + 1}`,
                  createdAt: reservation.now,
                };
                logs.push(log);
                return { id: log.id };
              },
            ),
            updateMany: vi.fn(),
            update: vi.fn(),
          },
          user: {
            findUnique: vi.fn(async () => ({
              credits,
              subscriptionStatus: null,
            })),
            updateMany: vi.fn(
              async (args: { where: { credits: { gte: number } } }) => {
                const amount = args.where.credits.gte;
                if (credits < amount) {
                  return { count: 0 };
                }
                credits -= amount;
                return { count: 1 };
              },
            ),
            update: vi.fn(),
          },
          gptResponse: { create: vi.fn() },
        };

        try {
          return await callback(transaction);
        } finally {
          releaseLock?.();
        }
      },
    ),
  };

  return {
    database: asReserveDatabase(database),
    getCredits: () => credits,
    logs,
  };
}

const reservation = {
  userId: "user-1",
  operation: AiCallOperation.GenerateGptResponse,
  requestId: "2689193d-19b3-4a4c-9a9d-55f33c752b75",
  leaseExpiresAt: new Date("2026-08-01T12:01:00.000Z"),
  now: new Date("2026-08-01T12:00:00.000Z"),
};

describe("AI call admission ledger", () => {
  beforeEach(() => vi.clearAllMocks());

  it("debits and creates the pending ledger row in one transaction", async () => {
    const { transaction, database } = createTransaction();

    const result = await reserveAiCall(
      reservation,
      asReserveDatabase(database),
    );

    expect(database.$transaction).toHaveBeenCalledOnce();
    expect(transaction.$queryRaw).toHaveBeenCalledOnce();
    expect(transaction.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      transaction.aiCallLog.count.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(
      transaction.aiCallLog.count.mock.invocationCallOrder[0],
    ).toBeLessThan(
      transaction.aiCallLog.create.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(transaction.user.updateMany).toHaveBeenCalledWith({
      where: { id: "user-1", credits: { gte: 1 } },
      data: { credits: { decrement: 1 } },
    });
    expect(transaction.aiCallLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user-1",
        requestId: reservation.requestId,
        status: "pending",
        creditsCharged: 1,
      }),
      select: { id: true },
    });
    expect(result).toEqual({
      kind: "reserved",
      callLogId: "log-1",
      creditsCharged: 1,
    });
  });

  it("returns a completed duplicate without another debit", async () => {
    const { transaction, database } = createTransaction({
      aiCallLog: {
        findUnique: vi.fn().mockResolvedValue({
          status: "success",
          gptResponse: { content: '{"tasks":[],"taskItems":[]}' },
        }),
      } as TestTransaction["aiCallLog"],
    });

    const result = await reserveAiCall(
      reservation,
      asReserveDatabase(database),
    );

    expect(result).toEqual({
      kind: "existing_success",
      resultContent: '{"tasks":[],"taskItems":[]}',
    });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.aiCallLog.create).not.toHaveBeenCalled();
  });

  it("returns an in-flight duplicate without another debit", async () => {
    const { transaction, database } = createTransaction({
      aiCallLog: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ status: "pending", gptResponse: null }),
      } as TestTransaction["aiCallLog"],
    });

    await expect(
      reserveAiCall(reservation, asReserveDatabase(database)),
    ).resolves.toEqual({ kind: "existing_pending" });
    expect(transaction.user.findUnique).not.toHaveBeenCalled();
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
  });

  it("counts every recent attempt, not only successful calls", async () => {
    const count = vi.fn().mockResolvedValue(5);
    const oldest = new Date("2026-08-01T11:59:15.000Z");
    const { transaction, database } = createTransaction({
      aiCallLog: {
        count,
        findFirst: vi.fn().mockResolvedValue({ createdAt: oldest }),
      } as TestTransaction["aiCallLog"],
    });

    const result = await reserveAiCall(
      reservation,
      asReserveDatabase(database),
    );

    expect(count.mock.calls[0]?.[0].where).not.toHaveProperty("status");
    expect(result).toEqual({ kind: "rate_limited", retryAfterMs: 15_000 });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.aiCallLog.create).not.toHaveBeenCalled();
  });

  it("does not charge an active subscriber but still creates a ledger row", async () => {
    const { transaction, database } = createTransaction({
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ credits: 0, subscriptionStatus: "active" }),
      } as TestTransaction["user"],
    });

    const result = await reserveAiCall(
      reservation,
      asReserveDatabase(database),
    );

    expect(result).toEqual({
      kind: "reserved",
      callLogId: "log-1",
      creditsCharged: 0,
    });
    expect(transaction.user.updateMany).not.toHaveBeenCalled();
    expect(transaction.aiCallLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ creditsCharged: 0 }),
      }),
    );
  });

  it("does not create a ledger row when the conditional debit loses", async () => {
    const { transaction, database } = createTransaction({
      user: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      } as TestTransaction["user"],
    });

    await expect(
      reserveAiCall(reservation, asReserveDatabase(database)),
    ).resolves.toEqual({ kind: "insufficient_credits" });
    expect(transaction.aiCallLog.create).not.toHaveBeenCalled();
  });

  it("serializes duplicate concurrent reservations to one debit", async () => {
    const state = createConcurrentAdmissionDatabase(1);

    const results = await Promise.all([
      reserveAiCall(reservation, state.database),
      reserveAiCall(reservation, state.database),
    ]);

    expect(results.map((result) => result.kind).sort()).toEqual([
      "existing_pending",
      "reserved",
    ]);
    expect(state.getCredits()).toBe(0);
    expect(state.logs).toHaveLength(1);
  });

  it("serializes distinct concurrent reservations so credits cannot overdraw", async () => {
    const state = createConcurrentAdmissionDatabase(1);

    const results = await Promise.all([
      reserveAiCall(reservation, state.database),
      reserveAiCall(
        {
          ...reservation,
          requestId: "33b6aa00-d8d3-49cc-806f-45529f7a3ab8",
        },
        state.database,
      ),
    ]);

    expect(results.map((result) => result.kind).sort()).toEqual([
      "insufficient_credits",
      "reserved",
    ]);
    expect(state.getCredits()).toBe(0);
    expect(state.logs).toHaveLength(1);
  });
});

describe("AI call terminal transitions", () => {
  it("refunds the immutable charged amount exactly once", async () => {
    const updateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const { transaction, database } = createTransaction({
      aiCallLog: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ userId: "user-1", creditsCharged: 3 }),
        updateMany,
      } as TestTransaction["aiCallLog"],
    });
    const params = {
      callLogId: "log-1",
      durationMs: 123,
      errorMessage: "provider timeout",
      now: new Date("2026-08-01T12:00:30.000Z"),
    };

    await expect(failAiCall(params, asCallLogDatabase(database))).resolves.toBe(
      true,
    );
    await expect(failAiCall(params, asCallLogDatabase(database))).resolves.toBe(
      false,
    );

    expect(transaction.user.findUnique).not.toHaveBeenCalled();
    expect(transaction.user.update).toHaveBeenCalledOnce();
    expect(transaction.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { credits: { increment: 3 } },
    });
  });

  it("requires an expired lease when the cleanup worker claims a row", async () => {
    const leaseCutoff = new Date("2026-08-01T12:00:30.000Z");
    const { transaction, database } = createTransaction({
      aiCallLog: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ userId: "user-1", creditsCharged: 1 }),
      } as TestTransaction["aiCallLog"],
    });

    await failAiCall(
      {
        callLogId: "log-1",
        durationMs: 30_000,
        errorMessage: "lease expired",
        leaseExpiredAtOrBefore: leaseCutoff,
        now: leaseCutoff,
      },
      asCallLogDatabase(database),
    );

    expect(transaction.aiCallLog.findFirst).toHaveBeenCalledWith({
      where: {
        id: "log-1",
        status: "pending",
        leaseExpiresAt: { lte: leaseCutoff },
      },
      select: { userId: true, creditsCharged: true },
    });
    expect(transaction.aiCallLog.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "pending",
          leaseExpiresAt: { lte: leaseCutoff },
        }),
      }),
    );
  });

  it("does not create a response after another worker won the terminal state", async () => {
    const { transaction, database } = createTransaction({
      aiCallLog: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      } as TestTransaction["aiCallLog"],
    });

    const completed = await completeAiCall(
      {
        callLogId: "log-1",
        userId: "user-1",
        resultContent: "{}",
      },
      asCallLogDatabase(database),
    );

    expect(completed).toBe(false);
    expect(transaction.gptResponse.create).not.toHaveBeenCalled();
    expect(transaction.aiCallLog.update).not.toHaveBeenCalled();
  });

  it("commits the response link and success transition together", async () => {
    const { transaction, database } = createTransaction();

    const completed = await completeAiCall(
      {
        callLogId: "log-1",
        userId: "user-1",
        resultContent: '{"tasks":[],"taskItems":[]}',
        tokensUsed: 42,
      },
      asCallLogDatabase(database),
    );

    expect(completed).toBe(true);
    expect(transaction.gptResponse.create).toHaveBeenCalledOnce();
    expect(transaction.aiCallLog.update).toHaveBeenCalledWith({
      where: { id: "log-1" },
      data: { gptResponseId: "response-1" },
    });
  });
});

describe("cost and provider failure classification", () => {
  it("estimates configured model pricing", () => {
    expect(
      estimateCostUsd({
        model: "gpt-3.5-turbo",
        cacheMissTokens: 1_000_000,
        completionTokens: 1_000_000,
      }),
    ).toBe(2);
    expect(
      estimateCostUsd({
        model: "unknown-model",
        cacheMissTokens: 10,
        completionTokens: 10,
      }),
    ).toBeNull();
  });

  it("trips availability logic only for provider/network failures", () => {
    expect(isProviderAvailabilityFailure({ status: 429 })).toBe(true);
    expect(isProviderAvailabilityFailure({ status: 503 })).toBe(true);
    expect(
      isProviderAvailabilityFailure({ name: "APIConnectionTimeoutError" }),
    ).toBe(true);
    expect(isProviderAvailabilityFailure(new SyntaxError("bad JSON"))).toBe(
      false,
    );
    expect(isProviderAvailabilityFailure({ status: 400 })).toBe(false);
  });
});
