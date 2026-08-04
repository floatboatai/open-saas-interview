import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  admitAiCall,
  claimAiCall,
  ensurePolicyAndWindow,
  lockAiPolicies,
  recoverStaleAiCalls,
  runSerializableTransaction,
  settleAiCallFailure,
  settleAiCallSuccess,
  startOfUtcDay,
} from "./guard";

const operation = "generateGptResponse";
const model = "gpt-test";
const pricingVersion = "pricing-test";
const reservation = 100n;
const defaultPlatformBudget = "5000000";
let db: PrismaClient;

function assertSafeTestDatabase(): string {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error(
      "TEST_DATABASE_URL is required for server integration tests",
    );
  }
  if (process.env.DATABASE_URL === testUrl) {
    throw new Error("TEST_DATABASE_URL must differ from DATABASE_URL");
  }

  const parsed = new URL(testUrl);
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const schema = parsed.searchParams.get("schema") ?? "public";
  if (
    !databaseName.toLowerCase().includes("test") &&
    !schema.toLowerCase().includes("test")
  ) {
    throw new Error(
      "Refusing to run: TEST_DATABASE_URL database name or schema must include 'test'",
    );
  }
  return testUrl;
}

function admissionInput(
  userId: string,
  idempotencyKey: string,
  requestHash = `hash-${idempotencyKey}`,
) {
  return {
    userId,
    operation,
    idempotencyKey,
    requestHash,
    model,
    pricingVersion,
    reservedMicroUsd: reservation,
  };
}

async function createUser({
  credits = 3,
  subscribed = false,
}: {
  credits?: number;
  subscribed?: boolean;
} = {}) {
  return db.user.create({
    data: {
      email: `guard-${crypto.randomUUID()}@example.test`,
      credits,
      subscriptionStatus: subscribed ? "active" : null,
    },
  });
}

async function cleanGuardTables() {
  process.env.AI_SPEND_PLATFORM_DAILY_BUDGET_MICRO_USD = defaultPlatformBudget;
  await db.aiControlAudit.deleteMany();
  await db.aiCall.deleteMany();
  await db.gptResponse.deleteMany();
  await db.aiSpendWindow.deleteMany();
  await db.aiSpendPolicy.deleteMany();
  await db.user.deleteMany({ where: { email: { endsWith: "@example.test" } } });
}

function fulfilled<T>(results: PromiseSettledResult<T>[]): T[] {
  return results.flatMap((result) =>
    result.status === "fulfilled" ? [result.value] : [],
  );
}

async function windows() {
  return db.aiSpendWindow.findMany({ orderBy: [{ scope: "asc" }] });
}

beforeAll(async () => {
  const testUrl = assertSafeTestDatabase();
  process.env.DATABASE_URL = testUrl;
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["prisma", "db", "push", "--schema", "schema.prisma", "--skip-generate"],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: "pipe",
    },
  );
  db = new PrismaClient({ datasourceUrl: testUrl });
  await db.$connect();
  await cleanGuardTables();
});

afterEach(async () => {
  if (db) {
    await cleanGuardTables();
  }
});
afterAll(async () => db?.$disconnect());

describe("admitAiCall concurrency", () => {
  it("admits exactly one of 20 different keys for one credit and never makes credits negative", async () => {
    const user = await createUser({ credits: 1 });
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, index) =>
        admitAiCall(admissionInput(user.id, `credit-${index}`), db),
      ),
    );

    expect(fulfilled(results)).toHaveLength(1);
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(1);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
    ).toBe(0);
  });

  it("admits exactly one subscribed user when the platform budget fits one reservation", async () => {
    await db.aiSpendPolicy.create({
      data: {
        scope: "PLATFORM",
        scopeKey: "platform",
        dailyBudgetMicroUsd: reservation,
      },
    });
    const users = await Promise.all(
      Array.from({ length: 12 }, () => createUser({ subscribed: true })),
    );
    const results = await Promise.allSettled(
      users.map((user, index) =>
        admitAiCall(admissionInput(user.id, `budget-${index}`), db),
      ),
    );

    expect(fulfilled(results)).toHaveLength(1);
    expect(await db.aiCall.count()).toBe(1);
    const platform = (await windows()).find(
      ({ scope }) => scope === "PLATFORM",
    );
    expect(platform?.reservedMicroUsd).toBe(reservation);
    expect(platform?.spentMicroUsd).toBe(0n);
  });

  it("creates one AiCall for the same user, key, and hash under concurrency", async () => {
    const user = await createUser({ credits: 20 });
    const input = admissionInput(user.id, "same-key", "same-hash");
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => admitAiCall(input, db)),
    );

    expect(fulfilled(results)).toHaveLength(1);
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(1);
    expect(
      (await db.user.findUniqueOrThrow({ where: { id: user.id } })).credits,
    ).toBe(19);
  });

  it("rejects reuse of a key with a different request hash", async () => {
    const user = await createUser();
    await admitAiCall(admissionInput(user.id, "conflict", "hash-a"), db);

    await expect(
      admitAiCall(admissionInput(user.id, "conflict", "hash-b"), db),
    ).rejects.toMatchObject({
      statusCode: 409,
      data: expect.objectContaining({ code: "AI_IDEMPOTENCY_CONFLICT" }),
    });
    expect(await db.aiCall.count({ where: { userId: user.id } })).toBe(1);
  });

  it("rejects subscribed users while the platform policy is disabled", async () => {
    const user = await createUser({ subscribed: true });
    await db.aiSpendPolicy.create({
      data: {
        scope: "PLATFORM",
        scopeKey: "platform",
        enabled: false,
        dailyBudgetMicroUsd: 5000000n,
      },
    });

    await expect(
      admitAiCall(admissionInput(user.id, "disabled"), db),
    ).rejects.toMatchObject({
      statusCode: 503,
      data: expect.objectContaining({ code: "AI_PLATFORM_DISABLED" }),
    });
    expect(await db.aiCall.count()).toBe(0);
  });
});

describe("claim and settlement lifecycle", () => {
  it("allows exactly one concurrent provider claim", async () => {
    const user = await createUser();
    const admission = await admitAiCall(admissionInput(user.id, "claim"), db);
    if (admission.kind !== "admitted") throw new Error("expected admission");

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => claimAiCall(admission.aiCallId, db)),
    );
    expect(fulfilled(results)).toHaveLength(1);
    expect(
      (await db.aiCall.findUniqueOrThrow({ where: { id: admission.aiCallId } }))
        .status,
    ).toBe("PROVIDER_STARTED");
  });

  it("refunds a definitive failure, releases reservations, and does not double-refund", async () => {
    const user = await createUser({ credits: 1 });
    const admission = await admitAiCall(admissionInput(user.id, "refund"), db);
    if (admission.kind !== "admitted") throw new Error("expected admission");
    await claimAiCall(admission.aiCallId, db);
    const failure = {
      aiCallId: admission.aiCallId,
      kind: "definitive" as const,
      errorCode: "OPENAI_400",
      errorMessage: "invalid request",
    };

    await Promise.all([
      settleAiCallFailure(failure, db),
      settleAiCallFailure(failure, db),
    ]);
    await settleAiCallFailure(failure, db);

    const [call, storedUser, spendWindows] = await Promise.all([
      db.aiCall.findUniqueOrThrow({ where: { id: admission.aiCallId } }),
      db.user.findUniqueOrThrow({ where: { id: user.id } }),
      windows(),
    ]);
    expect(call).toMatchObject({
      status: "FAILED",
      creditRefunded: true,
      settledMicroUsd: 0n,
    });
    expect(storedUser.credits).toBe(1);
    expect(spendWindows.every((window) => window.reservedMicroUsd === 0n)).toBe(
      true,
    );
    expect(spendWindows.every((window) => window.spentMicroUsd === 0n)).toBe(
      true,
    );
  });

  it("recovers stale RESERVED by releasing it and stale PROVIDER_STARTED as fully charged unknown", async () => {
    const first = await createUser({ credits: 1 });
    const second = await createUser({ credits: 1 });
    const reserved = await admitAiCall(
      admissionInput(first.id, "stale-reserved"),
      db,
    );
    const started = await admitAiCall(
      admissionInput(second.id, "stale-started"),
      db,
    );
    if (reserved.kind !== "admitted" || started.kind !== "admitted") {
      throw new Error("expected admissions");
    }
    await claimAiCall(started.aiCallId, db);
    await db.aiCall.updateMany({
      where: { id: { in: [reserved.aiCallId, started.aiCallId] } },
      data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
    });

    expect(await recoverStaleAiCalls(db)).toBe(2);

    const [reservedCall, startedCall, spendWindows, firstUser, secondUser] =
      await Promise.all([
        db.aiCall.findUniqueOrThrow({ where: { id: reserved.aiCallId } }),
        db.aiCall.findUniqueOrThrow({ where: { id: started.aiCallId } }),
        windows(),
        db.user.findUniqueOrThrow({ where: { id: first.id } }),
        db.user.findUniqueOrThrow({ where: { id: second.id } }),
      ]);
    expect(reservedCall).toMatchObject({
      status: "FAILED",
      settledMicroUsd: 0n,
    });
    expect(startedCall).toMatchObject({
      status: "OUTCOME_UNKNOWN",
      settledMicroUsd: reservation,
    });
    expect(firstUser.credits).toBe(1);
    expect(secondUser.credits).toBe(1);
    expect(spendWindows.every((window) => window.reservedMicroUsd === 0n)).toBe(
      true,
    );
    expect(
      spendWindows.every((window) => window.spentMicroUsd === reservation),
    ).toBe(true);
  });

  it("settles a success/recovery race to one terminal state without negative counters", async () => {
    const user = await createUser({ subscribed: true });
    const admission = await admitAiCall(admissionInput(user.id, "race"), db);
    if (admission.kind !== "admitted") throw new Error("expected admission");
    await claimAiCall(admission.aiCallId, db);
    await db.aiCall.update({
      where: { id: admission.aiCallId },
      data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
    });

    const success = settleAiCallSuccess(
      {
        aiCallId: admission.aiCallId,
        responseContent: JSON.stringify({ tasks: [], taskItems: [] }),
        inputTokens: 10,
        outputTokens: 5,
        latencyMs: 10,
        actualMicroUsd: 13n,
      },
      db,
    );
    await Promise.allSettled([success, recoverStaleAiCalls(db)]);

    const [call, spendWindows] = await Promise.all([
      db.aiCall.findUniqueOrThrow({ where: { id: admission.aiCallId } }),
      windows(),
    ]);
    expect(["SUCCEEDED", "OUTCOME_UNKNOWN"]).toContain(call.status);
    expect(await db.aiCall.count({ where: { id: admission.aiCallId } })).toBe(
      1,
    );
    for (const window of spendWindows) {
      expect(window.reservedMicroUsd).toBeGreaterThanOrEqual(0n);
      expect(window.spentMicroUsd).toBeGreaterThanOrEqual(0n);
      expect(
        window.reservedMicroUsd + window.spentMicroUsd,
      ).toBeLessThanOrEqual(window.budgetMicroUsd);
    }
  });
});

describe("policy administration persistence", () => {
  it("updates the current policy/window and records an audit snapshot", async () => {
    const admin = await db.user.create({
      data: {
        email: `guard-${crypto.randomUUID()}@example.test`,
        isAdmin: true,
      },
    });
    const periodStart = startOfUtcDay(new Date());

    await runSerializableTransaction(db, async (tx) => {
      await lockAiPolicies(tx);
      await ensurePolicyAndWindow(tx, "PLATFORM", "platform", periodStart);
      const before = await tx.aiSpendPolicy.findUniqueOrThrow({
        where: { scope_scopeKey: { scope: "PLATFORM", scopeKey: "platform" } },
      });
      const after = { enabled: false, dailyBudgetMicroUsd: 1234n };
      await tx.aiSpendPolicy.update({
        where: { scope_scopeKey: { scope: "PLATFORM", scopeKey: "platform" } },
        data: after,
      });
      await tx.aiSpendWindow.update({
        where: {
          scope_scopeKey_periodStart: {
            scope: "PLATFORM",
            scopeKey: "platform",
            periodStart,
          },
        },
        data: { budgetMicroUsd: after.dailyBudgetMicroUsd },
      });
      await tx.aiControlAudit.create({
        data: {
          actorUserId: admin.id,
          scope: "PLATFORM",
          scopeKey: "platform",
          action: "UPDATE_POLICY",
          before: {
            enabled: before.enabled,
            dailyBudgetMicroUsd: before.dailyBudgetMicroUsd.toString(),
          },
          after: {
            enabled: after.enabled,
            dailyBudgetMicroUsd: after.dailyBudgetMicroUsd.toString(),
          },
          reason: "integration test policy update",
        },
      });
    });

    const [policy, window, audit] = await Promise.all([
      db.aiSpendPolicy.findUniqueOrThrow({
        where: { scope_scopeKey: { scope: "PLATFORM", scopeKey: "platform" } },
      }),
      db.aiSpendWindow.findUniqueOrThrow({
        where: {
          scope_scopeKey_periodStart: {
            scope: "PLATFORM",
            scopeKey: "platform",
            periodStart,
          },
        },
      }),
      db.aiControlAudit.findFirstOrThrow({ where: { actorUserId: admin.id } }),
    ]);
    expect(policy).toMatchObject({
      enabled: false,
      dailyBudgetMicroUsd: 1234n,
    });
    expect(window.budgetMicroUsd).toBe(1234n);
    expect(audit).toMatchObject({
      action: "UPDATE_POLICY",
      before: expect.objectContaining({ enabled: true }),
      after: { enabled: false, dailyBudgetMicroUsd: "1234" },
    });
  });
});

describe("period accounting", () => {
  it("uses the UTC day boundary", () => {
    expect(startOfUtcDay(new Date("2026-08-04T23:59:59.999Z"))).toEqual(
      new Date("2026-08-04T00:00:00.000Z"),
    );
  });
});
