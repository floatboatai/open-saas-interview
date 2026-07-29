import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createPgAiCallDatabase,
  createTestPool,
} from "../test/serverTestInfrastructure";
import {
  admitAiCall,
  claimAiCallProviderStart,
  finalizeAiCallFailure,
  finalizeAiCallSuccess,
  recoverExpiredAiCalls,
  recoverExpiredAiCallsForUser,
} from "./aiCallControl";

const pool = createTestPool();
const database = createPgAiCallDatabase(pool);
const createdUserIds = new Set<string>();

async function createUser(
  client: Pool | PoolClient,
  {
    credits,
    subscriptionStatus = null,
  }: { credits: number; subscriptionStatus?: string | null },
): Promise<string> {
  const id = randomUUID();
  createdUserIds.add(id);
  await client.query(
    `INSERT INTO "User" (
       "id", "createdAt", "credits", "subscriptionStatus"
     )
     VALUES ($1, CURRENT_TIMESTAMP, $2, $3)`,
    [id, credits, subscriptionStatus],
  );
  return id;
}

function requestFor(userId: string, overrides: Record<string, string> = {}) {
  return {
    userId,
    operation: "generateGptResponse",
    idempotencyKey: randomUUID(),
    requestHash: "a".repeat(64),
    model: "gpt-4o-mini",
    ...overrides,
  };
}

async function insertCountedCall(
  userId: string,
  startedAtExpression = "CURRENT_TIMESTAMP",
): Promise<void> {
  await pool.query(
    `INSERT INTO "AiCall" (
       "id", "createdAt", "updatedAt", "userId", "operation",
       "idempotencyKey", "requestHash", "status", "startedAt",
       "completedAt", "errorCode"
     )
     VALUES (
       $1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2,
       'generateGptResponse', $3, $4, 'FAILED',
       ${startedAtExpression}, CURRENT_TIMESTAMP, 'TEST_FAILURE'
     )`,
    [randomUUID(), userId, randomUUID(), "b".repeat(64)],
  );
}

beforeAll(async () => {
  await pool.query('SELECT 1 FROM "AiCall" LIMIT 0');
});

afterEach(async () => {
  const userIds = [...createdUserIds];
  if (userIds.length === 0) {
    return;
  }
  await pool.query(`DELETE FROM "AiCall" WHERE "userId" = ANY($1::text[])`, [
    userIds,
  ]);
  await pool.query(
    `DELETE FROM "GptResponse" WHERE "userId" = ANY($1::text[])`,
    [userIds],
  );
  await pool.query(`DELETE FROM "User" WHERE "id" = ANY($1::text[])`, [
    userIds,
  ]);
  createdUserIds.clear();
});

afterAll(async () => {
  await pool.end();
});

describe("admitAiCall", () => {
  it("admits at most one concurrent request when a free user has one credit", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const requests = Array.from({ length: 10 }, () => requestFor(userId));

    const results = await Promise.all(
      requests.map((request) => admitAiCall(database, request)),
    );

    expect(results.filter(({ kind }) => kind === "ADMITTED")).toHaveLength(1);
    expect(
      results.filter(
        (result) =>
          result.kind === "REJECTED" && result.reason === "CONCURRENCY_LIMIT",
      ),
    ).toHaveLength(9);
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(0);
  });

  it("rejects zero credits without admitting a call", async () => {
    const userId = await createUser(pool, { credits: 0 });

    const result = await admitAiCall(database, requestFor(userId));

    expect(result).toMatchObject({ kind: "REJECTED", reason: "QUOTA" });
    const admitted = await pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM "AiCall"
       WHERE "userId" = $1 AND "startedAt" IS NOT NULL`,
      [userId],
    );
    expect(admitted.rows[0]?.count).toBe(0);
  });

  it("caps persistent rejection audit rows without binding later keys", async () => {
    const userId = await createUser(pool, { credits: 0 });
    const requests = Array.from({ length: 10 }, () => requestFor(userId));

    const results: Awaited<ReturnType<typeof admitAiCall>>[] = [];
    for (const request of requests) {
      results.push(await admitAiCall(database, request));
    }

    expect(
      results.filter(
        (result) => result.kind === "REJECTED" && result.persisted,
      ),
    ).toHaveLength(5);
    expect(
      results.filter(
        (result) => result.kind === "REJECTED" && !result.persisted,
      ),
    ).toHaveLength(5);
    const persisted = await pool.query<{ count: number }>(
      `SELECT COUNT(*)::int AS count
       FROM "AiCall"
       WHERE "userId" = $1 AND "status" = 'REJECTED'`,
      [userId],
    );
    expect(persisted.rows[0]?.count).toBe(5);

    await pool.query(`UPDATE "User" SET "credits" = 1 WHERE "id" = $1`, [
      userId,
    ]);
    await expect(admitAiCall(database, requests[9]!)).resolves.toMatchObject({
      kind: "ADMITTED",
    });
  });

  it("binds one concurrent duplicate key and reports the in-progress call", async () => {
    const userId = await createUser(pool, { credits: 2 });
    const request = requestFor(userId);

    const results = await Promise.all([
      admitAiCall(database, request),
      admitAiCall(database, request),
    ]);

    expect(results.filter(({ kind }) => kind === "ADMITTED")).toHaveLength(1);
    expect(
      results.filter(
        (result) =>
          result.kind === "IDEMPOTENCY_CONFLICT" &&
          result.code === "AI_IDEMPOTENCY_IN_PROGRESS",
      ),
    ).toHaveLength(1);
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(1);
  });

  it("rejects a reused key with a different request hash", async () => {
    const userId = await createUser(pool, { credits: 2 });
    const request = requestFor(userId);
    await admitAiCall(database, request);

    const result = await admitAiCall(database, {
      ...request,
      requestHash: "c".repeat(64),
    });

    expect(result).toMatchObject({
      kind: "IDEMPOTENCY_CONFLICT",
      code: "AI_IDEMPOTENCY_PAYLOAD_MISMATCH",
    });
  });

  it("enforces five admitted calls in a rolling 60-second window", async () => {
    const userId = await createUser(pool, {
      credits: 0,
      subscriptionStatus: "active",
    });
    for (let index = 0; index < 5; index += 1) {
      await insertCountedCall(userId);
    }

    const result = await admitAiCall(database, requestFor(userId));

    expect(result).toMatchObject({
      kind: "REJECTED",
      reason: "RATE_LIMIT",
    });
    expect(
      result.kind === "REJECTED" ? result.retryAfterSeconds : undefined,
    ).toBeGreaterThan(0);
  });

  it("does not count calls outside the rolling window", async () => {
    const userId = await createUser(pool, {
      credits: 0,
      subscriptionStatus: "active",
    });
    for (let index = 0; index < 5; index += 1) {
      await insertCountedCall(
        userId,
        "CURRENT_TIMESTAMP - INTERVAL '61 seconds'",
      );
    }

    await expect(
      admitAiCall(database, requestFor(userId)),
    ).resolves.toMatchObject({ kind: "ADMITTED", creditReserved: false });
  });

  it("applies concurrency control to subscribed users without charging credits", async () => {
    const userId = await createUser(pool, {
      credits: 0,
      subscriptionStatus: "cancel_at_period_end",
    });

    const first = await admitAiCall(database, requestFor(userId));
    const second = await admitAiCall(database, requestFor(userId));

    expect(first).toMatchObject({ kind: "ADMITTED", creditReserved: false });
    expect(second).toMatchObject({
      kind: "REJECTED",
      reason: "CONCURRENCY_LIMIT",
    });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(0);
  });

  it("isolates admission state between users", async () => {
    const firstUserId = await createUser(pool, { credits: 1 });
    const secondUserId = await createUser(pool, { credits: 1 });
    const idempotencyKey = randomUUID();

    const [first, second] = await Promise.all([
      admitAiCall(database, requestFor(firstUserId, { idempotencyKey })),
      admitAiCall(database, requestFor(secondUserId, { idempotencyKey })),
    ]);

    expect(first).toMatchObject({ kind: "ADMITTED" });
    expect(second).toMatchObject({ kind: "ADMITTED" });
  });

  it("claims provider start at most once", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const admitted = await admitAiCall(database, requestFor(userId));
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }

    const [first, second] = await Promise.all([
      claimAiCallProviderStart(database, {
        callId: admitted.callId,
        userId,
      }),
      claimAiCallProviderStart(database, {
        callId: admitted.callId,
        userId,
      }),
    ]);

    expect([first.claimed, second.claimed].sort()).toEqual([false, true]);
  });

  it("retains one reserved credit only after successful result persistence", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const request = requestFor(userId);
    const admitted = await admitAiCall(database, request);
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }
    await claimAiCallProviderStart(database, {
      callId: admitted.callId,
      userId,
    });

    const finalized = await finalizeAiCallSuccess(database, {
      callId: admitted.callId,
      userId,
      content: '{"schedule":[]}',
      metadata: {
        model: "gpt-4o-mini-2024-07-18",
        providerRequestId: "req_test",
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
        durationMs: 25,
      },
    });
    const replay = await admitAiCall(database, request);

    expect(finalized.finalized).toBe(true);
    expect(replay).toMatchObject({
      kind: "REPLAY",
      callId: admitted.callId,
      content: '{"schedule":[]}',
    });
    const persisted = await pool.query<{
      status: string;
      creditReserved: boolean;
      creditCharged: boolean;
      providerRequestId: string;
      totalTokens: number;
    }>(
      `SELECT
         "status"::text AS "status",
         "creditReserved",
         "creditCharged",
         "providerRequestId",
         "totalTokens"
       FROM "AiCall"
       WHERE "id" = $1`,
      [admitted.callId],
    );
    expect(persisted.rows[0]).toMatchObject({
      status: "SUCCEEDED",
      creditReserved: true,
      creditCharged: true,
      providerRequestId: "req_test",
      totalTokens: 15,
    });
  });

  it("refunds a failed reserved call at most once", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const admitted = await admitAiCall(database, requestFor(userId));
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }

    const first = await finalizeAiCallFailure(database, {
      callId: admitted.callId,
      userId,
      errorCode: "PROVIDER_TIMEOUT",
      metadata: { durationMs: 60_000 },
    });
    const second = await finalizeAiCallFailure(database, {
      callId: admitted.callId,
      userId,
      errorCode: "PROVIDER_TIMEOUT",
    });

    expect(first).toEqual({ finalized: true, refunded: true });
    expect(second).toEqual({ finalized: false, refunded: false });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(1);
  });

  it("does not manufacture credits when a subscribed call fails", async () => {
    const userId = await createUser(pool, {
      credits: 0,
      subscriptionStatus: "active",
    });
    const admitted = await admitAiCall(database, requestFor(userId));
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }

    const finalized = await finalizeAiCallFailure(database, {
      callId: admitted.callId,
      userId,
      errorCode: "PROVIDER_UNAVAILABLE",
    });

    expect(finalized).toEqual({ finalized: true, refunded: false });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(0);
  });

  it("recovers an expired reservation once and blocks late success", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const admitted = await admitAiCall(database, requestFor(userId));
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }
    await pool.query(
      `UPDATE "AiCall"
       SET "leaseExpiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE "id" = $1`,
      [admitted.callId],
    );

    const firstRecovery = await recoverExpiredAiCallsForUser(database, {
      userId,
    });
    const secondRecovery = await recoverExpiredAiCallsForUser(database, {
      userId,
    });
    const lateSuccess = await finalizeAiCallSuccess(database, {
      callId: admitted.callId,
      userId,
      content: '{"tooLate":true}',
    });

    expect(firstRecovery).toEqual([admitted.callId]);
    expect(secondRecovery).toEqual([]);
    expect(lateSuccess).toEqual({ finalized: false });
    const state = await pool.query<{
      credits: number;
      responseCount: number;
      status: string;
      errorCode: string;
    }>(
      `SELECT
         user_row."credits",
         COUNT(response."id")::int AS "responseCount",
         call."status"::text AS "status",
         call."errorCode"
       FROM "User" AS user_row
       JOIN "AiCall" AS call ON call."userId" = user_row."id"
       LEFT JOIN "GptResponse" AS response
         ON response."id" = call."gptResponseId"
       WHERE call."id" = $1
       GROUP BY
         user_row."credits",
         call."status",
         call."errorCode"`,
      [admitted.callId],
    );
    expect(state.rows[0]).toMatchObject({
      credits: 1,
      responseCount: 0,
      status: "FAILED",
      errorCode: "STALE_IN_PROGRESS",
    });
  });

  it("can reserve a credit refunded by stale recovery in the same admission", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const first = await admitAiCall(database, requestFor(userId));
    expect(first.kind).toBe("ADMITTED");
    if (first.kind !== "ADMITTED") {
      return;
    }
    await pool.query(
      `UPDATE "AiCall"
       SET "leaseExpiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE "id" = $1`,
      [first.callId],
    );

    const second = await admitAiCall(database, requestFor(userId));

    expect(second).toMatchObject({
      kind: "ADMITTED",
      creditReserved: true,
    });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(0);
  });

  it("recovers an expired same-key call before returning terminal conflict", async () => {
    const userId = await createUser(pool, { credits: 1 });
    const request = requestFor(userId);
    const admitted = await admitAiCall(database, request);
    expect(admitted.kind).toBe("ADMITTED");
    if (admitted.kind !== "ADMITTED") {
      return;
    }
    await pool.query(
      `UPDATE "AiCall"
       SET "leaseExpiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE "id" = $1`,
      [admitted.callId],
    );

    const retry = await admitAiCall(database, {
      ...request,
      requestHash: "d".repeat(64),
    });

    expect(retry).toMatchObject({
      kind: "IDEMPOTENCY_CONFLICT",
      code: "AI_IDEMPOTENCY_STALE_RECOVERED",
      callId: admitted.callId,
    });
    const user = await pool.query<{ credits: number }>(
      `SELECT "credits" FROM "User" WHERE "id" = $1`,
      [userId],
    );
    expect(user.rows[0]?.credits).toBe(1);
  });

  it("bounds the global recovery sweep and safely drains the remainder", async () => {
    const admittedCalls: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const userId = await createUser(pool, { credits: 1 });
      const admitted = await admitAiCall(database, requestFor(userId));
      expect(admitted.kind).toBe("ADMITTED");
      if (admitted.kind === "ADMITTED") {
        admittedCalls.push(admitted.callId);
      }
    }
    await pool.query(
      `UPDATE "AiCall"
       SET "leaseExpiresAt" = CURRENT_TIMESTAMP - INTERVAL '1 second'
       WHERE "id" = ANY($1::text[])`,
      [admittedCalls],
    );

    const firstSweep = await recoverExpiredAiCalls(database, { limit: 2 });
    const secondSweep = await recoverExpiredAiCalls(database, { limit: 2 });

    expect(firstSweep).toHaveLength(2);
    expect(secondSweep).toHaveLength(1);
    expect(new Set([...firstSweep, ...secondSweep])).toEqual(
      new Set(admittedCalls),
    );
  });
});
