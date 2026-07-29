import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestPool } from "../test/serverTestInfrastructure";

const pool = createTestPool();

async function withRollback(
  assertion: (client: PoolClient) => Promise<void>,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await assertion(client);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

async function insertUser(
  client: PoolClient,
  id = randomUUID(),
): Promise<string> {
  await client.query(
    `INSERT INTO "User" ("id", "createdAt", "credits")
     VALUES ($1, CURRENT_TIMESTAMP, 3)`,
    [id],
  );
  return id;
}

type AiCallFixture = {
  id?: string;
  userId: string;
  operation?: string;
  idempotencyKey?: string;
  requestHash?: string;
  gptResponseId?: string | null;
};

async function insertAiCall(
  client: PoolClient,
  fixture: AiCallFixture,
): Promise<string> {
  const id = fixture.id ?? randomUUID();
  await client.query(
    `INSERT INTO "AiCall" (
       "id", "createdAt", "updatedAt", "userId", "operation",
       "idempotencyKey", "requestHash", "status", "gptResponseId"
     )
     VALUES (
       $1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, $3,
       $4, $5, 'IN_PROGRESS', $6
     )`,
    [
      id,
      fixture.userId,
      fixture.operation ?? "generateGptResponse",
      fixture.idempotencyKey ?? randomUUID(),
      fixture.requestHash ?? "a".repeat(64),
      fixture.gptResponseId ?? null,
    ],
  );
  return id;
}

beforeAll(async () => {
  await pool.query('SELECT 1 FROM "AiCall" LIMIT 0');
});

afterAll(async () => {
  await pool.end();
});

describe("AiCall PostgreSQL schema", () => {
  it("preserves historical GptResponse rows without inventing AiCall rows", async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      const responseId = randomUUID();
      await client.query(
        `INSERT INTO "GptResponse" (
           "id", "createdAt", "updatedAt", "userId", "content"
         )
         VALUES ($1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, '{}')`,
        [responseId, userId],
      );

      const result = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM "AiCall"
         WHERE "gptResponseId" = $1`,
        [responseId],
      );

      expect(result.rows[0]?.count).toBe(0);
    });
  });

  it("rejects duplicate identities for one user and operation", async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      const idempotencyKey = randomUUID();
      await insertAiCall(client, { userId, idempotencyKey });

      await expect(
        insertAiCall(client, { userId, idempotencyKey }),
      ).rejects.toMatchObject({
        code: "23505",
        constraint: "AiCall_userId_operation_idempotencyKey_key",
      });
    });
  });

  it("isolates the same idempotency key between users", async () => {
    await withRollback(async (client) => {
      const firstUserId = await insertUser(client);
      const secondUserId = await insertUser(client);
      const idempotencyKey = randomUUID();

      await insertAiCall(client, { userId: firstUserId, idempotencyKey });
      await expect(
        insertAiCall(client, { userId: secondUserId, idempotencyKey }),
      ).resolves.toBeTypeOf("string");
    });
  });

  it("restricts deleting a user that owns an AiCall", async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      await insertAiCall(client, { userId });

      await expect(
        client.query(`DELETE FROM "User" WHERE "id" = $1`, [userId]),
      ).rejects.toMatchObject({
        code: "23503",
        constraint: "AiCall_userId_fkey",
      });
    });
  });

  it("links a successful GptResponse to at most one AiCall", async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      const responseId = randomUUID();
      await client.query(
        `INSERT INTO "GptResponse" (
           "id", "createdAt", "updatedAt", "userId", "content"
         )
         VALUES ($1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $2, '{}')`,
        [responseId, userId],
      );
      await insertAiCall(client, { userId, gptResponseId: responseId });

      await expect(
        insertAiCall(client, { userId, gptResponseId: responseId }),
      ).rejects.toMatchObject({
        code: "23505",
        constraint: "AiCall_gptResponseId_key",
      });
    });
  });

  it("creates the indexes needed by admission and stale recovery", async () => {
    const result = await pool.query<{ indexname: string }>(
      `SELECT indexname
       FROM pg_indexes
       WHERE schemaname = current_schema()
         AND tablename = 'AiCall'`,
    );
    const indexNames = result.rows.map(({ indexname }) => indexname);

    expect(indexNames).toEqual(
      expect.arrayContaining([
        "AiCall_userId_startedAt_idx",
        "AiCall_userId_status_createdAt_idx",
        "AiCall_status_leaseExpiresAt_idx",
      ]),
    );
  });
});
