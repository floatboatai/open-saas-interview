import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  AiCallAdmission,
  AiCallSettlement,
  ScheduleProviderQuote,
} from "../application/ports";
import { AiUsageInvariantError } from "../domain/aiCall";
import { PrismaAiUsageStore } from "./prismaAiUsageStore";
import { assertDisposableTestDatabase } from "./testDatabaseSafety";

const db = new PrismaClient();
const store = new PrismaAiUsageStore(db);

const quote: ScheduleProviderQuote = {
  model: "test-model",
  pricing: {
    version: "test-pricing-v1",
    inputMicrosPerMillionTokens: 150_000,
    cachedInputMicrosPerMillionTokens: 75_000,
    outputMicrosPerMillionTokens: 600_000,
  },
  estimatedPromptTokens: 1_000,
  maxOutputTokens: 1_200,
  reservedCostMicros: 1_000,
};

const schedule = {
  tasks: [{ name: "Prepare release notes", priority: "high" as const }],
  taskItems: [
    {
      description: "Collect merged changes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Draft the release notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
    {
      description: "Review the release notes",
      time: 0.5,
      taskName: "Prepare release notes",
    },
  ],
};

const metadata = {
  model: "test-model",
  providerRequestId: "provider-request-1",
  providerResponseId: "provider-response-1",
  promptTokens: 100,
  cachedPromptTokens: 20,
  completionTokens: 50,
  totalTokens: 150,
  latencyMs: 25,
};

beforeAll(async () => {
  assertDisposableTestDatabase(
    process.env.DATABASE_URL,
    process.env.AI_USAGE_TEST_DATABASE_RESET,
  );
  await db.$connect();
});

beforeEach(async () => {
  await db.gptResponse.deleteMany();
  await db.aiCall.deleteMany();
  await db.aiBudget.deleteMany();
  await db.user.deleteMany();
});

afterAll(async () => {
  await db.$disconnect();
});

describe("Prisma AI usage store", () => {
  it("atomically reserves credit and budget, settles, and replays", async () => {
    const user = await createUser({ credits: 1 });
    const request = admissionInput(user.id);
    const admission = expectNew(await store.admit(request));

    await expectCredits(user.id, 0);
    await expectBudget(user.id, { reservedMicros: 1_000, spentMicros: 0 });
    expect(await claim(admission, user.id, "attempt-1")).toBe(true);
    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-1",
      settlement: successSettlement(45),
    });

    await expectBudget(user.id, { reservedMicros: 0, spentMicros: 45 });
    await expect(
      db.aiCall.findUniqueOrThrow({
        where: { id: admission.callId },
        include: { response: true },
      }),
    ).resolves.toMatchObject({
      status: "SUCCEEDED",
      creditReserved: true,
      creditCharged: true,
      actualCostMicros: 45,
      costEstimated: false,
      providerRequestId: metadata.providerRequestId,
      providerResponseId: metadata.providerResponseId,
      cachedPromptTokens: metadata.cachedPromptTokens,
      response: { content: JSON.stringify(schedule) },
    });
    await expect(store.admit(request)).resolves.toMatchObject({
      kind: "replay",
      callId: admission.callId,
      schedule,
    });
  });

  it("rejects an idempotency key reused with different input", async () => {
    const user = await createUser({ credits: 2 });
    const request = admissionInput(user.id);
    await store.admit(request);

    await expect(
      store.admit({ ...request, requestHash: "different-hash" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
    await expectCredits(user.id, 1);
  });

  it("deduplicates concurrent admission with the same request id", async () => {
    const user = await createUser({ credits: 2 });
    const request = admissionInput(user.id);

    const results = await Promise.allSettled([
      store.admit(request),
      store.admit(request),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results.find(({ status }) => status === "rejected")).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ code: "REQUEST_IN_PROGRESS" }),
    });
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(1);
    await expectCredits(user.id, 1);
  });

  it("rolls back budget creation when a user has no credit", async () => {
    const user = await createUser({ credits: 0 });

    await expect(store.admit(admissionInput(user.id))).rejects.toMatchObject({
      statusCode: 402,
      code: "NO_CREDITS",
    });
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.aiBudget.count({ where: { userId: user.id } })).toBe(0);
  });

  it("allows only one concurrent reservation for one remaining credit", async () => {
    const user = await createUser({ credits: 1 });

    const results = await Promise.allSettled([
      store.admit(admissionInput(user.id)),
      store.admit(admissionInput(user.id)),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(1);
    await expectCredits(user.id, 0);
  });

  it("applies concurrency control to subscribed users", async () => {
    const user = await createUser({
      credits: 0,
      subscriptionStatus: "active",
    });
    await store.admit(admissionInput(user.id));

    await expect(store.admit(admissionInput(user.id))).rejects.toMatchObject({
      statusCode: 429,
      code: "CONCURRENT_LIMIT",
    });
    await expectCredits(user.id, 0);
  });

  it("refunds product credit and provider budget for a safe failure", async () => {
    const user = await createUser({ credits: 1 });
    const admission = expectNew(await store.admit(admissionInput(user.id)));
    await claim(admission, user.id, "attempt-safe");

    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-safe",
      settlement: {
        kind: "SAFE_FAILURE",
        errorCode: "PROVIDER_FAILED",
      },
    });

    await expectCredits(user.id, 1);
    await expectBudget(user.id, { reservedMicros: 0, spentMicros: 0 });
    await expectCall(admission.callId, {
      status: "FAILED",
      creditCharged: false,
      actualCostMicros: 0,
      errorCode: "PROVIDER_FAILED",
    });
  });

  it("charges reported provider usage but refunds credit for invalid output", async () => {
    const user = await createUser({ credits: 1 });
    const admission = expectNew(await store.admit(admissionInput(user.id)));
    await claim(admission, user.id, "attempt-invalid");

    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-invalid",
      settlement: {
        kind: "BILLED_FAILURE",
        errorCode: "INVALID_PROVIDER_RESPONSE",
        metadata,
        actualCostMicros: 45,
        costEstimated: false,
      },
    });

    await expectCredits(user.id, 1);
    await expectBudget(user.id, { reservedMicros: 0, spentMicros: 45 });
    await expectCall(admission.callId, {
      status: "FAILED",
      creditCharged: false,
      actualCostMicros: 45,
      errorCode: "INVALID_PROVIDER_RESPONSE",
    });
  });

  it("conservatively charges reserved cost when provider outcome is unknown", async () => {
    const user = await createUser({ credits: 1 });
    const request = admissionInput(user.id);
    const admission = expectNew(await store.admit(request));
    await claim(admission, user.id, "attempt-timeout");

    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-timeout",
      settlement: {
        kind: "UNKNOWN",
        errorCode: "PROVIDER_TIMEOUT",
      },
    });

    await expectCredits(user.id, 0);
    await expectBudget(user.id, { reservedMicros: 0, spentMicros: 1_000 });
    await expectCall(admission.callId, {
      status: "OUTCOME_UNKNOWN",
      creditCharged: true,
      actualCostMicros: 1_000,
      costEstimated: true,
    });
    await expect(store.admit(request)).rejects.toMatchObject({
      code: "OUTCOME_UNKNOWN",
      statusCode: 409,
    });
  });

  it.each([
    { actualCostMicros: 45, expectedOverrun: 0 },
    { actualCostMicros: 1_200, expectedOverrun: 200 },
  ])(
    "reconciles actual cost $actualCostMicros against the reservation",
    async ({ actualCostMicros, expectedOverrun }) => {
      const user = await createUser({
        credits: 0,
        subscriptionStatus: "active",
      });
      const admission = expectNew(await store.admit(admissionInput(user.id)));
      await claim(admission, user.id, "attempt-cost");

      await store.settle({
        callId: admission.callId,
        userId: user.id,
        attemptId: "attempt-cost",
        settlement: successSettlement(actualCostMicros),
      });

      await expectBudget(user.id, {
        reservedMicros: 0,
        spentMicros: actualCostMicros,
      });
      await expectCall(admission.callId, {
        actualCostMicros,
        costOverrunMicros: expectedOverrun,
      });
    },
  );

  it("recovers pre-provider and post-provider lease expiry differently", async () => {
    const reservedUser = await createUser({ credits: 1 });
    const startedUser = await createUser({ credits: 1 });
    const reserved = expectNew(
      await store.admit(admissionInput(reservedUser.id)),
    );
    const started = expectNew(
      await store.admit(admissionInput(startedUser.id)),
    );
    await claim(started, startedUser.id, "attempt-started");
    const expiredAt = new Date(Date.now() - 60_000);
    await db.aiCall.updateMany({
      where: { id: { in: [reserved.callId, started.callId] } },
      data: { leaseExpiresAt: expiredAt },
    });

    const recovered = await store.recoverExpiredBatch(100);

    expect(recovered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          callId: reserved.callId,
          status: "FAILED",
          errorCode: "LEASE_EXPIRED_BEFORE_PROVIDER",
          actualCostMicros: 0,
        }),
        expect.objectContaining({
          callId: started.callId,
          status: "OUTCOME_UNKNOWN",
          errorCode: "LEASE_EXPIRED_AFTER_PROVIDER",
          actualCostMicros: 1_000,
        }),
      ]),
    );
    await expectCredits(reservedUser.id, 1);
    await expectCredits(startedUser.id, 0);
    await expectBudget(reservedUser.id, {
      reservedMicros: 0,
      spentMicros: 0,
    });
    await expectBudget(startedUser.id, {
      reservedMicros: 0,
      spentMicros: 1_000,
    });
    await expect(store.recoverExpiredBatch(100)).resolves.toEqual([]);
  });

  it("recovers an expired reservation inline before admitting new work", async () => {
    const user = await createUser({ credits: 1 });
    const expired = expectNew(await store.admit(admissionInput(user.id)));
    await db.aiCall.update({
      where: { id: expired.callId },
      data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
    });

    const next = await store.admit(admissionInput(user.id));

    expect(next.kind).toBe("new");
    await expectCredits(user.id, 0);
    await expectBudget(user.id, { reservedMicros: 1_000, spentMicros: 0 });
    await expectCall(expired.callId, {
      status: "FAILED",
      errorCode: "LEASE_EXPIRED_BEFORE_PROVIDER",
      creditCharged: false,
    });
  });

  it("enforces a shared daily budget under concurrent operations", async () => {
    const user = await createUser({
      credits: 0,
      subscriptionStatus: "active",
    });
    const first = admissionInput(user.id);
    const second = {
      ...admissionInput(user.id),
      operation: "OTHER_AI_OPERATION",
    };

    const results = await Promise.allSettled([
      store.admit({ ...first, dailyBudgetMicros: 1_500 }),
      store.admit({ ...second, dailyBudgetMicros: 1_500 }),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    const rejection = results.find(({ status }) => status === "rejected");
    expect(rejection).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ code: "BUDGET_EXCEEDED" }),
    });
    await expectBudget(user.id, { reservedMicros: 1_000, spentMicros: 0 });
  });

  it("enforces a changed daily budget policy for an existing period", async () => {
    const user = await createUser({
      credits: 0,
      subscriptionStatus: "active",
    });
    const first = expectNew(
      await store.admit({
        ...admissionInput(user.id),
        dailyBudgetMicros: 1_500,
      }),
    );
    await claim(first, user.id, "attempt-budget-policy");
    await store.settle({
      callId: first.callId,
      userId: user.id,
      attemptId: "attempt-budget-policy",
      settlement: { kind: "SAFE_FAILURE", errorCode: "PROVIDER_FAILED" },
    });

    await expect(
      store.admit({
        ...admissionInput(user.id),
        dailyBudgetMicros: 500,
      }),
    ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
  });

  it("rate limits completed calls without charging subscribed-user credits", async () => {
    const user = await createUser({
      credits: 0,
      subscriptionStatus: "active",
    });

    for (let index = 0; index < 5; index += 1) {
      const admission = expectNew(await store.admit(admissionInput(user.id)));
      const attemptId = `attempt-${index}`;
      await claim(admission, user.id, attemptId);
      await store.settle({
        callId: admission.callId,
        userId: user.id,
        attemptId,
        settlement: successSettlement(1),
      });
    }

    await expect(store.admit(admissionInput(user.id))).rejects.toMatchObject({
      statusCode: 429,
      code: "RATE_LIMITED",
      retryAfterSeconds: expect.any(Number),
    });
    await expectCredits(user.id, 0);
  });

  it("scopes idempotency and concurrency by operation", async () => {
    const user = await createUser({
      credits: 0,
      subscriptionStatus: "active",
    });
    const requestId = randomUUID();

    const first = await store.admit(
      admissionInput(user.id, requestId, "OPERATION_A"),
    );
    const second = await store.admit(
      admissionInput(user.id, requestId, "OPERATION_B"),
    );

    expect(first.kind).toBe("new");
    expect(second.kind).toBe("new");
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(2);
  });

  it("isolates active-call limits between users", async () => {
    const firstUser = await createUser({ credits: 1 });
    const secondUser = await createUser({ credits: 1 });

    await expect(
      store.admit(admissionInput(firstUser.id)),
    ).resolves.toMatchObject({ kind: "new" });
    await expect(
      store.admit(admissionInput(secondUser.id)),
    ).resolves.toMatchObject({ kind: "new" });
  });

  it("makes ownership claims and identical settlement retries idempotent", async () => {
    const user = await createUser({ credits: 1 });
    const admission = expectNew(await store.admit(admissionInput(user.id)));

    await expect(claim(admission, user.id, "attempt-1")).resolves.toBe(true);
    await expect(claim(admission, user.id, "attempt-1")).resolves.toBe(true);
    await expect(claim(admission, user.id, "attempt-2")).resolves.toBe(false);
    const settlement = successSettlement(45);
    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-1",
      settlement,
    });
    await expect(
      store.settle({
        callId: admission.callId,
        userId: user.id,
        attemptId: "attempt-1",
        settlement,
      }),
    ).resolves.toBeUndefined();
    expect(
      await db.gptResponse.count({ where: { aiCallId: admission.callId } }),
    ).toBe(1);
  });

  it("rejects a conflicting retry against an already settled call", async () => {
    const user = await createUser({ credits: 1 });
    const admission = expectNew(await store.admit(admissionInput(user.id)));
    await claim(admission, user.id, "attempt-1");
    await store.settle({
      callId: admission.callId,
      userId: user.id,
      attemptId: "attempt-1",
      settlement: successSettlement(45),
    });

    await expect(
      store.settle({
        callId: admission.callId,
        userId: user.id,
        attemptId: "attempt-1",
        settlement: successSettlement(46),
      }),
    ).rejects.toBeInstanceOf(AiUsageInvariantError);
  });

  it("lets the owning attempt recover ownership after its lease expires", async () => {
    const user = await createUser({ credits: 1 });
    const admission = expectNew(await store.admit(admissionInput(user.id)));
    await claim(admission, user.id, "attempt-1");
    await db.aiCall.update({
      where: { id: admission.callId },
      data: { leaseExpiresAt: new Date(Date.now() - 60_000) },
    });

    // A lost acknowledgement retry from the owning attempt still recovers it.
    await expect(claim(admission, user.id, "attempt-1")).resolves.toBe(true);
    // A competing attempt still cannot obtain ownership.
    await expect(claim(admission, user.id, "attempt-2")).resolves.toBe(false);
    await expectCredits(user.id, 0);
  });
});

function admissionInput(
  userId: string,
  requestId = randomUUID(),
  operation = "GENERATE_SCHEDULE",
) {
  return {
    userId,
    requestId,
    requestHash: `hash-${requestId}`,
    operation,
    quote,
    dailyBudgetMicros: 100_000,
  };
}

function expectNew(admission: AiCallAdmission) {
  if (admission.kind !== "new") throw new Error("Expected a new admission");
  return admission;
}

function claim(
  admission: { callId: string },
  userId: string,
  attemptId: string,
) {
  return store.claimProviderStart({
    callId: admission.callId,
    userId,
    attemptId,
  });
}

function successSettlement(actualCostMicros: number): AiCallSettlement {
  return {
    kind: "SUCCESS",
    schedule,
    metadata,
    actualCostMicros,
    costEstimated: false,
  };
}

async function createUser(input: {
  credits: number;
  subscriptionStatus?: string;
}) {
  return db.user.create({
    data: {
      email: `${randomUUID()}@example.com`,
      credits: input.credits,
      subscriptionStatus: input.subscriptionStatus,
    },
  });
}

async function expectCredits(userId: string, credits: number): Promise<void> {
  await expect(
    db.user.findUniqueOrThrow({ where: { id: userId } }),
  ).resolves.toMatchObject({ credits });
}

async function expectBudget(
  userId: string,
  expected: { reservedMicros: number; spentMicros: number },
): Promise<void> {
  await expect(
    db.aiBudget.findFirstOrThrow({ where: { userId } }),
  ).resolves.toMatchObject(expected);
}

async function expectCall(
  id: string,
  expected: Record<string, unknown>,
): Promise<void> {
  await expect(
    db.aiCall.findUniqueOrThrow({ where: { id } }),
  ).resolves.toMatchObject(expected);
}
